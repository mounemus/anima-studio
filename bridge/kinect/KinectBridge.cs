// Pont Kinect v1 (Xbox 360 modèle 1414, Kinect for Windows) -> WebSocket local, pour DigiArt.
// Lit le capteur par le runtime Microsoft (Microsoft.Kinect.dll 1.x) et diffuse sur ws://127.0.0.1:8187 :
//   texte  {"t":"state"...}  état du capteur            {"t":"body"...}  squelettes (20 articulations, mètres)
//   binaire 16 octets d'en-tête [genre, drapeaux, largeur u16, hauteur u16, 0, image u32, 0]
//           puis la profondeur u16 (mm << 3 | numéro de joueur), puis RVB par point si drapeau 1.
//           genre 1 = direct (320 x 240), genre 2 = capture demandée (640 x 480, moyenne de plusieurs images).
// Commandes reçues : {"cmd":"tilt","angle":-27..27} {"cmd":"opts","color":bool,"seated":bool} {"cmd":"snap","frames":1..60}
// Compilation et lancement : lancer.cmd (ajouter --sim pour un capteur simulé).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Net.WebSockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Microsoft.Kinect;

class Client {
  public WebSocket Ws;
  public Task Tail = Task.FromResult(0);
  public int Queued;
  public bool Color;
}

static class Bridge {
  const int W = 640, H = 480, N = W * H;
  const float F = 571.26f;   // focale nominale de la caméra de profondeur à 640 x 480 (constante du SDK : 285,63 à 320 x 240)
  const DepthImageFormat DFMT = DepthImageFormat.Resolution640x480Fps30;
  const ColorImageFormat CFMT = ColorImageFormat.RgbResolution640x480Fps30;
  static readonly CultureInfo INV = CultureInfo.InvariantCulture;

  static volatile bool running = true;
  static bool sim, seated;
  static int port = 8187;
  static readonly List<string> origins = new List<string> { "https://anima-studio-black.vercel.app" };
  static readonly List<Client> clients = new List<Client>();

  static KinectSensor sensor;
  static string sensorStatus = "Aucun";
  static int tilt, tilting;
  static float focal = F;   // focale signée : positive si l'image est en miroir (x du squelette vers la droite de l'image)
  static uint frame;

  static readonly short[] raw = new short[N];
  static readonly DepthImagePixel[] dpix = new DepthImagePixel[N];
  static readonly ColorImagePoint[] cpts = new ColorImagePoint[N];
  static readonly byte[] bgra = new byte[N * 4];
  static bool haveColor;
  static Skeleton[] skels = new Skeleton[6];
  static string bodyJson;

  // Tampons d'envoi tournants : un envoi en file ne doit pas voir son tampon réécrit par l'image suivante.
  static readonly byte[][] ring = new byte[8][];
  static int ringAt;

  // Capture : moyenne de plusieurs images, point par point.
  static readonly object snapLock = new object();
  static Client snapClient;
  static int snapLeft, snapTotal;
  static readonly int[] snapSum = new int[N];
  static readonly ushort[] snapCnt = new ushort[N], snapFirst = new ushort[N];

  static void Main(string[] args) {
    foreach (var a in args) {
      if (a == "--sim") sim = true;
      else if (a.StartsWith("--port=")) port = int.Parse(a.Substring(7));
      else if (a.StartsWith("--origin=")) origins.Add(a.Substring(9).TrimEnd('/'));
    }
    try { Console.OutputEncoding = Encoding.UTF8; } catch { }
    var http = new HttpListener();
    http.Prefixes.Add("http://127.0.0.1:" + port + "/");
    http.Prefixes.Add("http://localhost:" + port + "/");
    try { http.Start(); }
    catch (HttpListenerException e) { Console.WriteLine("Port " + port + " indisponible (un autre pont tourne déjà ?) : " + e.Message); Environment.Exit(1); }
    Console.WriteLine("Pont Kinect DigiArt : ws://127.0.0.1:" + port + (sim ? "   (CAPTEUR SIMULÉ)" : "") + "   Ctrl+C pour arrêter");
    Console.CancelKeyPress += (s, e) => { e.Cancel = true; running = false; };
    for (int i = 0; i < ring.Length; i++) ring[i] = new byte[16 + (N / 4) * 5];
    if (sim) { sensorStatus = "Simulation"; SimInit(); }
    AcceptLoop(http);
    CaptureLoop();
    DropSensor(null);
    try { http.Stop(); } catch { }
  }

  // ---------- réseau ----------

  static bool OriginOk(string o) {
    if (string.IsNullOrEmpty(o)) return true;   // pas un navigateur : un programme local peut déjà lire le capteur lui-même
    Uri u;
    if (!Uri.TryCreate(o, UriKind.Absolute, out u)) return false;
    if (u.IsLoopback) return true;
    return origins.Contains(o.TrimEnd('/'));
  }

  static async void AcceptLoop(HttpListener http) {
    while (running) {
      HttpListenerContext ctx;
      try { ctx = await http.GetContextAsync(); } catch { return; }
      try {
        if (!ctx.Request.IsWebSocketRequest) {
          var b = Encoding.UTF8.GetBytes("Pont Kinect DigiArt - capteur : " + sensorStatus);
          ctx.Response.ContentType = "text/plain; charset=utf-8";
          ctx.Response.OutputStream.Write(b, 0, b.Length);
          ctx.Response.Close();
        } else if (!OriginOk(ctx.Request.Headers["Origin"])) {
          Console.WriteLine("Refusé : page " + ctx.Request.Headers["Origin"] + " (ajouter --origin=... pour l'autoriser)");
          ctx.Response.StatusCode = 403;
          ctx.Response.Close();
        } else Serve(ctx);
      } catch { }
    }
  }

  static async void Serve(HttpListenerContext ctx) {
    Client c = null;
    try {
      var wsc = await ctx.AcceptWebSocketAsync(null);
      c = new Client { Ws = wsc.WebSocket };
      lock (clients) clients.Add(c);
      Console.WriteLine("Page reliée (" + (ctx.Request.Headers["Origin"] ?? "locale") + ")");
      SendText(c, StateJson());
      var buf = new byte[4096];
      while (c.Ws.State == WebSocketState.Open) {
        var r = await c.Ws.ReceiveAsync(new ArraySegment<byte>(buf), CancellationToken.None);
        if (r.MessageType == WebSocketMessageType.Close) break;
        if (r.MessageType == WebSocketMessageType.Text && r.EndOfMessage) Command(c, Encoding.UTF8.GetString(buf, 0, r.Count));
      }
    } catch { }
    finally {
      if (c != null) {
        lock (clients) clients.Remove(c);
        lock (snapLock) if (snapClient == c) { snapClient = null; snapLeft = 0; }
        try { c.Ws.Abort(); } catch { }
        Console.WriteLine("Page partie");
      }
    }
  }

  static void Send(Client c, byte[] data, int len, WebSocketMessageType type, bool must) {
    if (c.Ws.State != WebSocketState.Open) return;
    if (!must && c.Queued >= 4) return;   // page en retard : on saute l'image, on n'empile pas
    Interlocked.Increment(ref c.Queued);
    lock (c) {
      c.Tail = c.Tail
        .ContinueWith(_ => c.Ws.SendAsync(new ArraySegment<byte>(data, 0, len), type, true, CancellationToken.None)).Unwrap()
        .ContinueWith(t => { Interlocked.Decrement(ref c.Queued); var ignored = t.Exception; });
    }
  }
  static void SendText(Client c, string s) { var b = Encoding.UTF8.GetBytes(s); Send(c, b, b.Length, WebSocketMessageType.Text, true); }
  static Client[] Clients() { lock (clients) return clients.ToArray(); }
  static void Broadcast(string s) { foreach (var c in Clients()) SendText(c, s); }

  static void Command(Client c, string text) {
    Dictionary<string, object> m;
    try { m = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(text); } catch { return; }
    if (m == null) return;
    object v;
    string cmd = m.TryGetValue("cmd", out v) ? v as string : null;
    if (cmd == "tilt") Tilt((int)Math.Round(Num(m, "angle", 0)));
    else if (cmd == "opts") {
      if (m.TryGetValue("color", out v) && v is bool) c.Color = (bool)v;
      if (m.TryGetValue("seated", out v) && v is bool) SetSeated((bool)v);
    } else if (cmd == "snap") {
      lock (snapLock) {
        if (snapLeft > 0) return;
        Array.Clear(snapSum, 0, N); Array.Clear(snapCnt, 0, N); Array.Clear(snapFirst, 0, N);
        snapClient = c;
        snapTotal = snapLeft = (int)Math.Max(1, Math.Min(60, Num(m, "frames", 15)));
      }
    }
  }
  static double Num(Dictionary<string, object> m, string k, double def) {
    object v;
    if (!m.TryGetValue(k, out v) || v == null) return def;
    try { double d = Convert.ToDouble(v, INV); return double.IsNaN(d) || double.IsInfinity(d) ? def : d; } catch { return def; }
  }

  static string Esc(string s) { return s.Replace("\\", "\\\\").Replace("\"", "'").Replace("\r", " ").Replace("\n", " "); }
  static string StateJson() {
    return "{\"t\":\"state\",\"sensor\":\"" + Esc(sensorStatus) + "\",\"sim\":" + (sim ? "true" : "false") +
      ",\"live\":" + (sim || sensor != null ? "true" : "false") + ",\"tilt\":" + tilt + ",\"seated\":" + (seated ? "true" : "false") +
      ",\"w\":" + W + ",\"h\":" + H + ",\"f\":" + focal.ToString("0.##", INV) + "}";
  }

  // ---------- capteur ----------

  static void TrySensor() {
    KinectSensor k = null;
    string st = "Aucun";
    foreach (var s in KinectSensor.KinectSensors) { st = s.Status.ToString(); if (s.Status == KinectStatus.Connected) { k = s; break; } }
    if (k != null) {
      try {
        k.DepthStream.Enable(DFMT);
        k.ColorStream.Enable(CFMT);
        k.SkeletonStream.Enable(new TransformSmoothParameters { Smoothing = 0.5f, Correction = 0.5f, Prediction = 0.5f, JitterRadius = 0.05f, MaxDeviationRadius = 0.04f });
        k.SkeletonStream.TrackingMode = seated ? SkeletonTrackingMode.Seated : SkeletonTrackingMode.Default;
        k.Start();
        sensor = k;
        try { tilt = k.ElevationAngle; } catch { }
        try {   // la focale et le sens de l'image, mesurés sur le capteur lui-même
          var a = k.CoordinateMapper.MapSkeletonPointToDepthPoint(new SkeletonPoint { X = -0.5f, Y = 0, Z = 2 }, DFMT);
          var b = k.CoordinateMapper.MapSkeletonPointToDepthPoint(new SkeletonPoint { X = 0.5f, Y = 0, Z = 2 }, DFMT);
          if (a.X != b.X) focal = (b.X - a.X) * 2f;
        } catch { }
      } catch (Exception e) { st = "Erreur : " + e.Message; try { k.Stop(); } catch { } }
    }
    if (st != sensorStatus) { sensorStatus = st; Console.WriteLine("Capteur : " + st); Broadcast(StateJson()); }
  }

  static void DropSensor(string why) {
    var k = sensor; sensor = null; haveColor = false;
    if (k == null) return;
    try { k.Stop(); } catch { }
    if (why != null) { sensorStatus = why; Console.WriteLine("Capteur perdu : " + why); Broadcast(StateJson()); }
  }

  static void Tilt(int angle) {
    angle = Math.Max(-27, Math.Min(27, angle));
    if (sim) { tilt = angle; Broadcast(StateJson()); return; }
    var k = sensor;
    if (k == null || Interlocked.Exchange(ref tilting, 1) == 1) return;   // le moteur n'accepte qu'un ordre à la fois
    ThreadPool.QueueUserWorkItem(_ => {
      try { k.ElevationAngle = angle; Thread.Sleep(1200); tilt = k.ElevationAngle; }
      catch (Exception e) { Console.WriteLine("Inclinaison refusée : " + e.Message); }
      finally { tilting = 0; Broadcast(StateJson()); }
    });
  }

  static void SetSeated(bool on) {
    seated = on;
    var k = sensor;
    try { if (k != null) k.SkeletonStream.TrackingMode = on ? SkeletonTrackingMode.Seated : SkeletonTrackingMode.Default; } catch { }
    Broadcast(StateJson());
  }

  static bool SensorFrame(bool color) {
    var k = sensor;
    using (var d = k.DepthStream.OpenNextFrame(200)) {
      if (d == null) return false;
      d.CopyPixelDataTo(raw);
      if (color) d.CopyDepthImagePixelDataTo(dpix);
      // Hors de portée, le capteur rend des codes (4095 = trop loin, 8191 = inconnu), pas des distances : on les efface.
      int lo = d.MinDepth, hi = d.MaxDepth;
      for (int i = 0; i < N; i++) { int mm = (ushort)raw[i] >> 3; if (mm < lo || mm > hi) raw[i] &= 7; }
    }
    using (var s = k.SkeletonStream.OpenNextFrame(0)) {
      if (s != null) { s.CopySkeletonDataTo(skels); bodyJson = BodyJson(k.CoordinateMapper, s.FloorClipPlane); }
    }
    if (color) {
      using (var c = k.ColorStream.OpenNextFrame(0)) { if (c != null) { c.CopyPixelDataTo(bgra); haveColor = true; } }
      if (haveColor) k.CoordinateMapper.MapDepthFrameToColorFrame(DFMT, dpix, CFMT, cpts);
    }
    return true;
  }

  static string Fl(float v) { return float.IsNaN(v) || float.IsInfinity(v) ? "0" : v.ToString("0.###", INV); }

  static string BodyJson(CoordinateMapper map, Tuple<float, float, float, float> floor) {
    var sb = new StringBuilder(2048);
    sb.Append("{\"t\":\"body\",\"n\":").Append(frame).Append(",\"floor\":[")
      .Append(Fl(floor.Item1)).Append(',').Append(Fl(floor.Item2)).Append(',').Append(Fl(floor.Item3)).Append(',').Append(Fl(floor.Item4)).Append("],\"people\":[");
    bool first = true;
    for (int i = 0; i < skels.Length; i++) {
      var s = skels[i];
      if (s == null || s.TrackingState == SkeletonTrackingState.NotTracked) continue;
      if (!first) sb.Append(','); first = false;
      sb.Append("{\"i\":").Append(i + 1).Append(",\"id\":").Append(s.TrackingId).Append(",\"k\":").Append((int)s.TrackingState)
        .Append(",\"p\":[").Append(Fl(s.Position.X)).Append(',').Append(Fl(s.Position.Y)).Append(',').Append(Fl(s.Position.Z)).Append(']');
      if (s.TrackingState == SkeletonTrackingState.Tracked) {
        sb.Append(",\"j\":[");
        for (int t = 0; t < 20; t++) {
          var j = s.Joints[(JointType)t];
          var dp = map.MapSkeletonPointToDepthPoint(j.Position, DFMT);
          if (t > 0) sb.Append(',');
          sb.Append('[').Append(Fl(j.Position.X)).Append(',').Append(Fl(j.Position.Y)).Append(',').Append(Fl(j.Position.Z)).Append(',')
            .Append((int)j.TrackingState).Append(',').Append(Fl(dp.X / (float)W)).Append(',').Append(Fl(dp.Y / (float)H)).Append(']');
        }
        sb.Append(']');
      }
      sb.Append('}');
    }
    return sb.Append("]}").ToString();
  }

  // ---------- capteur simulé : un mur à 3 m, une personne à 2 m qui se balance et salue ----------

  static readonly short[] wall = new short[N];
  static readonly float[] sj = new float[20 * 3];
  static readonly float[,] POSE = {
    {0,0},{0,.15f},{0,.45f},{0,.65f}, {-.2f,.42f},{-.28f,.15f},{-.3f,-.08f},{-.3f,-.15f}, {.2f,.42f},{0,0},{0,0},{0,0},
    {-.1f,-.05f},{-.12f,-.5f},{-.12f,-.9f},{-.14f,-.95f}, {.1f,-.05f},{.12f,-.5f},{.12f,-.9f},{.14f,-.95f} };
  static readonly int[,] BONES = { {0,1},{1,2},{2,3},{2,4},{4,5},{5,6},{6,7},{2,8},{8,9},{9,10},{10,11},{0,12},{12,13},{13,14},{14,15},{0,16},{16,17},{17,18},{18,19} };
  static readonly Stopwatch simClock = Stopwatch.StartNew();

  static void SimInit() { for (int i = 0; i < N; i++) wall[i] = (short)(3000 << 3); }

  static bool SimFrame() {
    Thread.Sleep(30);
    float t = simClock.ElapsedMilliseconds / 1000f, sway = 0.35f * (float)Math.Sin(t * 0.5), z = 2f + 0.25f * (float)Math.Sin(t * 0.23);
    for (int j = 0; j < 20; j++) { sj[j * 3] = POSE[j, 0] + sway; sj[j * 3 + 1] = POSE[j, 1]; sj[j * 3 + 2] = z; }
    float a = 0.3f + 0.8f * (float)Math.Sin(t), b = a + 0.8f + 0.5f * (float)Math.Sin(t * 1.7);
    sj[27] = sj[24] + 0.28f * (float)Math.Cos(a); sj[28] = sj[25] + 0.28f * (float)Math.Sin(a);
    sj[30] = sj[27] + 0.24f * (float)Math.Cos(b); sj[31] = sj[28] + 0.24f * (float)Math.Sin(b);
    sj[33] = sj[30] + 0.07f * (float)Math.Cos(b); sj[34] = sj[31] + 0.07f * (float)Math.Sin(b);
    Buffer.BlockCopy(wall, 0, raw, 0, N * 2);
    for (int k = 0; k < 19; k++) {
      int p = BONES[k, 0] * 3, q = BONES[k, 1] * 3;
      float r = k < 2 ? 0.15f : k == 2 ? 0.11f : 0.05f;
      for (int s = 0; s <= 8; s++) { float u = s / 8f; Stamp(sj[p] + (sj[q] - sj[p]) * u, sj[p + 1] + (sj[q + 1] - sj[p + 1]) * u, z, r); }
    }
    var sb = new StringBuilder(1024);
    sb.Append("{\"t\":\"body\",\"n\":").Append(frame).Append(",\"floor\":[0,1,0,1],\"people\":[{\"i\":1,\"id\":1,\"k\":2,\"p\":[")
      .Append(Fl(sj[0])).Append(',').Append(Fl(sj[1])).Append(',').Append(Fl(z)).Append("],\"j\":[");
    for (int j = 0; j < 20; j++) {
      if (j > 0) sb.Append(',');
      sb.Append('[').Append(Fl(sj[j * 3])).Append(',').Append(Fl(sj[j * 3 + 1])).Append(',').Append(Fl(z)).Append(",2,")
        .Append(Fl((W / 2 + sj[j * 3] * F / z) / W)).Append(',').Append(Fl((H / 2 - sj[j * 3 + 1] * F / z) / H)).Append(']');
    }
    bodyJson = sb.Append("]}]}").ToString();
    return true;
  }

  static void Stamp(float x, float y, float z, float r) {
    float k = F / z, R = r * k;
    int cx = (int)(W / 2 + x * k), cy = (int)(H / 2 - y * k), Ri = (int)R + 1;
    for (int py = Math.Max(0, cy - Ri); py <= Math.Min(H - 1, cy + Ri); py++)
      for (int px = Math.Max(0, cx - Ri); px <= Math.Min(W - 1, cx + Ri); px++) {
        float dx = px - cx, dy = py - cy, dd = dx * dx + dy * dy;
        if (dd >= R * R) continue;
        int mm = (int)((z - Math.Sqrt(r * r - dd / (k * k))) * 1000);
        int i = py * W + px;
        if (mm < ((ushort)raw[i] >> 3)) raw[i] = (short)((mm << 3) | 1);
      }
  }

  // ---------- boucle : lire, emballer, envoyer ----------

  static void Rgb(byte[] dst, int o, short[] depth, int step) {
    for (int y = 0; y < H; y += step)
      for (int x = 0; x < W; x += step, o += 3) {
        int i = y * W + x;
        if (sim) {
          if ((depth[i] & 7) != 0) { dst[o] = 230; dst[o + 1] = 120; dst[o + 2] = 40; }
          else { byte g = (byte)(60 + y * 100 / H); dst[o] = g; dst[o + 1] = g; dst[o + 2] = (byte)(g + 20); }
        } else {
          var p = cpts[i];
          if ((uint)p.X < W && (uint)p.Y < H) { int k = (p.Y * W + p.X) * 4; dst[o] = bgra[k + 2]; dst[o + 1] = bgra[k + 1]; dst[o + 2] = bgra[k]; }
          else { dst[o] = 0; dst[o + 1] = 0; dst[o + 2] = 0; }
        }
      }
  }

  static int Pack(byte[] b, byte kind, short[] depth, int step, bool color) {
    int w = W / step, h = H / step, o = 16;
    Array.Clear(b, 0, 16);
    b[0] = kind; b[1] = (byte)(color ? 1 : 0);
    b[2] = (byte)w; b[3] = (byte)(w >> 8); b[4] = (byte)h; b[5] = (byte)(h >> 8);
    b[8] = (byte)frame; b[9] = (byte)(frame >> 8); b[10] = (byte)(frame >> 16); b[11] = (byte)(frame >> 24);
    if (step == 1) { Buffer.BlockCopy(depth, 0, b, 16, N * 2); o += N * 2; }
    else for (int y = 0; y < H; y += step) for (int x = 0; x < W; x += step) { short s = depth[y * W + x]; b[o++] = (byte)s; b[o++] = (byte)(s >> 8); }
    if (color) { Rgb(b, o, depth, step); o += w * h * 3; }
    return o;
  }

  static void CaptureLoop() {
    var sw = Stopwatch.StartNew();
    long lastTry = -9999, lastState = 0, lastFps = 0;
    int miss = 0, shown = 0;
    while (running) {
      long now = sw.ElapsedMilliseconds;
      if (now - lastState > 2000) { lastState = now; Broadcast(StateJson()); }
      if (!sim && sensor == null) {
        if (now - lastTry > 2000) { lastTry = now; TrySensor(); }
        if (sensor == null) { Thread.Sleep(100); continue; }
      }
      var cs = Clients();
      bool snapping = snapLeft > 0, wantColor = snapping;
      foreach (var c in cs) wantColor |= c.Color;
      bool colorNow = wantColor && (snapping || frame % 3 == 0);
      bool ok;
      try { ok = sim ? SimFrame() : SensorFrame(colorNow); }
      catch (Exception e) { DropSensor("Erreur : " + e.Message); continue; }
      if (!ok) { if (++miss > 25) { miss = 0; DropSensor("Plus d'images"); } continue; }
      miss = 0; frame++; shown++;
      if (now - lastFps > 5000) { Console.Write("\r" + (shown * 1000 / Math.Max(1, now - lastFps)) + " images/s, " + cs.Length + " page(s)   "); lastFps = now; shown = 0; }
      bool colorOk = colorNow && (sim || haveColor);

      if (cs.Length > 0) {
        if (bodyJson != null) { var jb = Encoding.UTF8.GetBytes(bodyJson); foreach (var c in cs) Send(c, jb, jb.Length, WebSocketMessageType.Text, false); bodyJson = null; }
        byte[] plain = ring[ringAt++ & 7], tinted = null;
        int nPlain = Pack(plain, 1, raw, 2, false), nTinted = 0;
        foreach (var c in cs) {
          if (c.Color && colorOk) {
            if (tinted == null) { tinted = ring[ringAt++ & 7]; nTinted = Pack(tinted, 1, raw, 2, true); }
            Send(c, tinted, nTinted, WebSocketMessageType.Binary, false);
          } else Send(c, plain, nPlain, WebSocketMessageType.Binary, false);
        }
      }

      if (snapping) lock (snapLock) {
        if (snapLeft > 0) {
          for (int i = 0; i < N; i++) {
            int d = (ushort)raw[i] >> 3;
            if (d == 0) continue;
            if (snapFirst[i] == 0) snapFirst[i] = (ushort)d;
            if (Math.Abs(d - snapFirst[i]) <= 40) { snapSum[i] += d; snapCnt[i]++; }   // un point qui saute entre l'objet et le fond n'est pas moyenné
          }
          if (--snapLeft == 0 && snapClient != null) {
            var outD = new short[N];
            int need = Math.Max(1, snapTotal / 3);
            for (int i = 0; i < N; i++) if (snapCnt[i] >= need) outD[i] = (short)(((snapSum[i] / snapCnt[i]) << 3) | (raw[i] & 7));
            var b = new byte[16 + N * 5];
            int n = Pack(b, 2, outD, 1, colorOk);
            Send(snapClient, b, n, WebSocketMessageType.Binary, true);
            Console.WriteLine("\rCapture envoyée (" + snapTotal + " images moyennées)        ");
            snapClient = null;
          }
        }
      }
    }
  }
}
