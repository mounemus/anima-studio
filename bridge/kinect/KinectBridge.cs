// Pont Kinect v1 (Xbox 360 modèle 1414, Kinect for Windows) -> WebSocket local, pour DigiArt.
// Lit le capteur par le runtime Microsoft (Microsoft.Kinect.dll 1.x) et diffuse sur ws://127.0.0.1:8187 :
//   texte  {"t":"state"...}  état du capteur            {"t":"body"...}  squelettes (20 articulations, mètres)
//   binaire 16 octets d'en-tête [genre, drapeaux, largeur u16, hauteur u16, 0, image u32, 0]
//           puis la profondeur u16 (mm << 3 | numéro de joueur), puis RVB par point si drapeau 1.
//           genre 1 = direct (320 x 240), genre 2 = capture demandée (640 x 480, moyenne de plusieurs images).
//           genre 3 = maillage du scan autour d'un objet : [3, 1, 0, 0, sommets u32, triangles u32, 0] puis positions f32 x 3, indices u32 x 3, RVB
//           genre 4 = aperçu de ce scan, 320 x 240 : [4, 1, largeur u16, hauteur u16...] puis RVB.
//           dans "body", par personne, "h" = ses mains selon Kinect Interaction (Developer Toolkit 1.8) :
//           [main (1 gauche, 2 droite), suivie, active, x, y (0..1 dans la zone confortable devant le corps), poussée 0..1, fermée, pressée, principale]
//   texte  {"t":"fusion"...}  état du scan autour d'un objet (Kinect Fusion, Developer Toolkit 1.8)
// Commandes reçues : {"cmd":"tilt","angle":-27..27} {"cmd":"opts","color":bool,"seated":bool} {"cmd":"snap","frames":1..60}
//                    {"cmd":"fusion","on":bool,"size":m,"vox":256|384|512,"dist":m} {"cmd":"mesh","step":1..4}
// Compilation et lancement : lancer.cmd (ajouter --sim pour un capteur simulé).
#pragma warning disable 0649, 0169   // champs du scan autour d'un objet, inutilisés quand le Toolkit est absent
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
#if FUSION
using Microsoft.Kinect.Toolkit.Fusion;
#endif
#if INTERACT
using Microsoft.Kinect.Toolkit.Interaction;
#endif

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
    for (int i = 0; i < ring.Length; i++) { ring[i] = new byte[16 + (N / 4) * 5]; ring2[i] = new byte[16 + (N / 4) * 3]; }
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
      SendText(c, FusionJson());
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
    } else if (cmd == "fusion") {
      if (m.TryGetValue("on", out v) && v is bool && (bool)v) {
        fuSize = (float)Math.Max(0.4, Math.Min(4, Num(m, "size", 1.5)));
        double vox = Num(m, "vox", 384);
        fuVox = vox >= 448 ? 512 : vox >= 320 ? 384 : 256;
        fuDist = (float)Math.Max(0.5, Math.Min(3.5, Num(m, "dist", 1.1)));
        fuWant = 1;
      } else fuWant = 2;
    } else if (cmd == "mesh") {
      meshStep = (int)Math.Max(1, Math.Min(4, Num(m, "step", 1)));
      meshClient = c;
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
        InteractStart(k);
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
    InteractStop();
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
      if (color || interacting) d.CopyDepthImagePixelDataTo(dpix);
      InteractDepth(d.Timestamp);
      // Hors de portée, le capteur rend des codes (4095 = trop loin, 8191 = inconnu), pas des distances : on les efface.
      int lo = d.MinDepth, hi = d.MaxDepth;
      for (int i = 0; i < N; i++) { int mm = (ushort)raw[i] >> 3; if (mm < lo || mm > hi) raw[i] &= 7; }
    }
    using (var s = k.SkeletonStream.OpenNextFrame(0)) {
      if (s != null) { s.CopySkeletonDataTo(skels); InteractSkeleton(k, s.Timestamp); bodyJson = BodyJson(k.CoordinateMapper, s.FloorClipPlane); }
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
      string hj;
      if (handJson.TryGetValue(s.TrackingId, out hj) && hj.Length > 0) sb.Append(",\"h\":[").Append(hj).Append(']');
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
    // La main droite simulée : dans la zone, fermée deux secondes sur quatre.
    float hx = Math.Max(0, Math.Min(1, 0.5f + (sj[33] - sj[24] - 0.15f) / 0.5f)), hy = Math.Max(0, Math.Min(1, 0.5f - (sj[34] - sj[25]) / 0.5f));
    sb.Append("],\"h\":[[2,1,1,").Append(Fl(hx)).Append(',').Append(Fl(hy)).Append(",0,").Append((int)(t / 2) % 2).Append(",0,1]]");
    bodyJson = sb.Append("}]}").ToString();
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

  // ---------- mains : fermée, poussée, placée dans la zone confortable devant le corps (Kinect Interaction) ----------
  // Le Kinect v1 ne voit pas les doigts ; cette bibliothèque de Microsoft reconnaît la main qui se ferme et celle
  // qui avance, et rapporte chaque main à une zone devant l'épaule : on pointe sans marcher ni tendre le bras.

  static bool interacting;
  static readonly Dictionary<int, string> handJson = new Dictionary<int, string>();

#if INTERACT
  class Anywhere : IInteractionClient {   // tout l'écran se saisit et se presse : c'est l'atelier qui décide quoi en faire
    public InteractionInfo GetInteractionInfoAtLocation(int skeletonTrackingId, InteractionHandType handType, double x, double y) {
      return new InteractionInfo { IsGripTarget = true, IsPressTarget = true, PressTargetControlId = 1, PressAttractionPointX = x, PressAttractionPointY = y };
    }
  }
  static InteractionStream istream;
  static readonly UserInfo[] users = new UserInfo[6];
  static readonly Dictionary<int, bool> gripped = new Dictionary<int, bool>();
  static bool interactWarned;

  static void InteractStart(KinectSensor k) {
    try { istream = new InteractionStream(k, new Anywhere()); interacting = true; }
    catch (Exception e) { Console.WriteLine("Mains fermées indisponibles : " + e.Message); istream = null; interacting = false; }
  }
  static void InteractStop() {
    interacting = false; handJson.Clear(); gripped.Clear();
    var i = istream; istream = null;
    if (i != null) try { i.Dispose(); } catch { }
  }
  static void InteractDepth(long ts) {
    if (istream == null) return;
    try { istream.ProcessDepth(dpix, ts); } catch (Exception e) { InteractWarn(e); }
  }
  static void InteractWarn(Exception e) { if (!interactWarned) { interactWarned = true; Console.WriteLine("\rMains fermées : " + e.Message); } }

  static void InteractSkeleton(KinectSensor k, long ts) {
    if (istream == null) return;
    try {
      istream.ProcessSkeleton(skels, k.AccelerometerGetCurrentReading(), ts);
      using (var f = istream.OpenNextFrame(0)) {
        if (f == null) return;   // pas de nouvelle lecture : on garde les mains de l'image précédente
        f.CopyInteractionDataTo(users);
      }
      handJson.Clear();
      foreach (var u in users) {
        if (u == null || u.SkeletonTrackingId == 0) continue;
        var sb = new StringBuilder();
        foreach (var h in u.HandPointers) {
          if (h.HandType == InteractionHandType.None) continue;
          int key = u.SkeletonTrackingId * 4 + (int)h.HandType;
          // « Grip » et « GripRelease » ne sont dits qu'une fois : l'état se garde ici.
          if (h.HandEventType == InteractionHandEventType.Grip) gripped[key] = true;
          else if (h.HandEventType == InteractionHandEventType.GripRelease || !h.IsTracked) gripped[key] = false;
          bool g; gripped.TryGetValue(key, out g);
          if (sb.Length > 0) sb.Append(',');
          sb.Append('[').Append((int)h.HandType).Append(',').Append(h.IsTracked ? 1 : 0).Append(',').Append(h.IsActive ? 1 : 0).Append(',')
            .Append(Fl((float)h.X)).Append(',').Append(Fl((float)h.Y)).Append(',').Append(Fl((float)h.PressExtent)).Append(',')
            .Append(g ? 1 : 0).Append(',').Append(h.IsPressed ? 1 : 0).Append(',').Append(h.IsPrimaryForUser ? 1 : 0).Append(']');
        }
        handJson[u.SkeletonTrackingId] = sb.ToString();
      }
    } catch (Exception e) { InteractWarn(e); }
  }
#else
  static void InteractStart(KinectSensor k) { }
  static void InteractStop() { }
  static void InteractDepth(long ts) { }
  static void InteractSkeleton(KinectSensor k, long ts) { }
#endif

  // ---------- scan autour d'un objet, capteur tenu à la main (Kinect Fusion) ----------
  // Le capteur verse chaque image de profondeur dans un cube de voxels fixe dans la pièce, et retrouve
  // sa propre position en recalant l'image sur ce que le cube contient déjà. On tourne autour de l'objet.

  static volatile int fuWant;   // 1 = démarrer ou recommencer, 2 = arrêter
  static volatile Client meshClient;
  static float fuSize = 1.5f, fuDist = 1.1f;
  static int fuVox = 384, fuFrames, fuLost, meshStep = 1;
  static bool fuOn, fuOk;
  static string fuError = "", fuGpu = "";
  static readonly byte[][] ring2 = new byte[8][];
  static int ring2At;

  static string FusionJson() {
    return "{\"t\":\"fusion\",\"on\":" + (fuOn ? "true" : "false") + ",\"ok\":" + (fuOk ? "true" : "false") + ",\"frames\":" + fuFrames + ",\"lost\":" + fuLost +
      ",\"size\":" + fuSize.ToString("0.##", INV) + ",\"mm\":" + (fuSize * 1000 / fuVox).ToString("0.#", INV) + ",\"gpu\":\"" + Esc(fuGpu) + "\",\"error\":\"" + Esc(fuError) + "\"}";
  }

#if FUSION
  static ColorReconstruction vol;
  static FusionFloatImageFrame fDepth;
  static FusionColorImageFrame fColor, fShade;
  static FusionPointCloudImageFrame fCloud;
  static readonly int[] mapped = new int[N], shade = new int[N];

  static void Free(object o) { var d = o as IDisposable; if (d != null) d.Dispose(); }

  static void FusionStop() {
    fuOn = false; fuOk = false;
    Free(vol); Free(fDepth); Free(fColor); Free(fShade); Free(fCloud);
    vol = null; fDepth = null; fColor = null; fShade = null; fCloud = null;
  }

  static void FusionStart() {
    FusionStop();
    fuError = ""; fuFrames = 0; fuLost = 0;
    try {
      // Portable à deux cartes graphiques : prendre celle qui a le plus de mémoire, pas la première venue.
      int best = -1, bestKb = 0;
      for (int i = 0; i < 8; i++) {
        string desc, path; int kb;
        try { FusionDepthProcessor.GetDeviceInfo(ReconstructionProcessor.Amp, i, out desc, out path, out kb); } catch { break; }
        if (kb > bestKb) { bestKb = kb; best = i; fuGpu = desc; }
      }
      float vpm = fuVox / fuSize;
      vol = ColorReconstruction.FusionCreateReconstruction(new ReconstructionParameters(vpm, fuVox, fuVox, fuVox), ReconstructionProcessor.Amp, best, Matrix4.Identity);
      var w2v = vol.GetCurrentWorldToVolumeTransform();
      w2v.M43 -= Math.Max(0, fuDist - fuSize / 2) * vpm;   // le cube est centré sur l'objet, pas collé au capteur
      vol.ResetReconstruction(Matrix4.Identity, w2v);
      fDepth = new FusionFloatImageFrame(W, H); fColor = new FusionColorImageFrame(W, H); fShade = new FusionColorImageFrame(W, H); fCloud = new FusionPointCloudImageFrame(W, H);
      fuOn = true;
      Console.WriteLine("\rScan autour d'un objet : cube de " + fuSize.ToString("0.##", INV) + " m, voxels de " + (fuSize * 1000 / fuVox).ToString("0.#", INV) + " mm, sur " + fuGpu + "        ");
    } catch (Exception e) {
      fuError = "Kinect Fusion refuse de démarrer : " + e.Message;
      Console.WriteLine("\r" + fuError);
      FusionStop();
    }
    Broadcast(FusionJson());
  }

  static void FusionStep(Client[] cs) {
    int want = fuWant; fuWant = 0;
    if (want == 2) { FusionStop(); Broadcast(FusionJson()); }
    if (want == 1) FusionStart();
    if (vol == null) { meshClient = null; return; }
    try {
      if (!haveColor) return;
      vol.DepthToDepthFloatFrame(dpix, fDepth, 0.35f, fuDist + fuSize, false);
      // Kinect Fusion retourne lui-même l'image de profondeur (elle arrive en miroir) : la couleur doit l'être aussi.
      for (int y = 0; y < H; y++) {
        int row = y * W;
        for (int x = 0; x < W; x++) {
          var p = cpts[row + x];
          mapped[row + W - 1 - x] = (uint)p.X < W && (uint)p.Y < H ? BitConverter.ToInt32(bgra, (p.Y * W + p.X) * 4) : 0;
        }
      }
      fColor.CopyPixelDataFrom(mapped);
      fuOk = vol.ProcessFrame(fDepth, fColor, FusionDepthProcessor.DefaultAlignIterationCount, FusionDepthProcessor.DefaultIntegrationWeight,
        FusionDepthProcessor.DefaultColorIntegrationOfAllAngles, vol.GetCurrentWorldToCameraTransform());
      if (fuOk) { fuFrames++; fuLost = 0; } else fuLost++;
      if (frame % 2 == 0 && cs.Length > 0) {
        var pose = vol.GetCurrentWorldToCameraTransform();
        vol.CalculatePointCloud(fCloud, pose);
        FusionDepthProcessor.ShadePointCloud(fCloud, pose, fShade, null);
        fShade.CopyPixelDataTo(shade);
        var b = ring2[ring2At++ & 7];
        Array.Clear(b, 0, 16);
        b[0] = 4; b[1] = 1; b[2] = 64; b[3] = 1; b[4] = 240; b[5] = 0;   // 320 x 240
        int o = 16;
        for (int y = 0; y < H; y += 2) for (int x = 0; x < W; x += 2) { int c = shade[y * W + x]; b[o++] = (byte)(c >> 16); b[o++] = (byte)(c >> 8); b[o++] = (byte)c; }
        foreach (var c in cs) Send(c, b, o, WebSocketMessageType.Binary, false);
      }
      if (frame % 10 == 0) Broadcast(FusionJson());
      var mc = meshClient;
      if (mc != null) { meshClient = null; SendMesh(mc); }
    } catch (Exception e) {
      fuError = "Kinect Fusion s'est arrêté : " + e.Message;
      Console.WriteLine("\r" + fuError);
      FusionStop();
      Broadcast(FusionJson());
    }
  }

  struct VKey : IEquatable<VKey> {
    public float X, Y, Z;
    public bool Equals(VKey o) { return X == o.X && Y == o.Y && Z == o.Z; }
    public override int GetHashCode() { return X.GetHashCode() * 397 ^ Y.GetHashCode() * 31 ^ Z.GetHashCode(); }
  }

  // Le maillage sort avec trois sommets par triangle : on réunit les sommets identiques (égalité exacte, sans tolérance),
  // on passe dans le repère du squelette (demi-tour autour de l'axe du capteur) et on oriente les faces vers l'extérieur.
  static void SendMesh(Client c) {
    var sw = Stopwatch.StartNew();
    int nv = 0, nt = 0;
    var pos = new List<float>(); var col = new List<byte>(); int[] idx = new int[0];
    try {
      using (var mesh = vol.CalculateMesh(meshStep)) {
        var vs = mesh.GetVertices(); var ns = mesh.GetNormals(); var ti = mesh.GetTriangleIndexes(); var cl = mesh.GetColors();
        var map = new Dictionary<VKey, int>(vs.Count / 4 + 16);
        idx = new int[ti.Count - ti.Count % 3];
        int agree = 0, seen = 0;
        for (int i = 0; i < idx.Length; i++) {
          int src = ti[i];
          var v = vs[src];
          var key = new VKey { X = v.X, Y = v.Y, Z = v.Z };
          int id;
          if (!map.TryGetValue(key, out id)) {
            id = map.Count; map[key] = id;
            pos.Add(-v.X); pos.Add(-v.Y); pos.Add(v.Z);
            int k = cl[src];
            col.Add((byte)(k >> 16)); col.Add((byte)(k >> 8)); col.Add((byte)k);
          }
          idx[i] = id;
          if (i % 3 == 2 && seen < 300) {   // le tour des sommets donne-t-il la normale annoncée ?
            var a = vs[ti[i - 2]]; var b = vs[ti[i - 1]]; var n = ns[src];
            float ux = b.X - a.X, uy = b.Y - a.Y, uz = b.Z - a.Z, wx = v.X - a.X, wy = v.Y - a.Y, wz = v.Z - a.Z;
            float d = (uy * wz - uz * wy) * n.X + (uz * wx - ux * wz) * n.Y + (ux * wy - uy * wx) * n.Z;
            if (d != 0) { seen++; if (d > 0) agree++; }
          }
        }
        if (agree * 2 < seen) for (int i = 0; i + 2 < idx.Length; i += 3) { int t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
        nv = map.Count; nt = idx.Length / 3;
      }
    } catch (Exception e) { Console.WriteLine("\rMaillage : " + e.Message); nv = 0; nt = 0; }
    var buf = new byte[16 + nv * 12 + nt * 12 + nv * 3];
    buf[0] = 3; buf[1] = 1;
    Buffer.BlockCopy(BitConverter.GetBytes(nv), 0, buf, 4, 4);
    Buffer.BlockCopy(BitConverter.GetBytes(nt), 0, buf, 8, 4);
    if (nv > 0) {
      Buffer.BlockCopy(pos.ToArray(), 0, buf, 16, nv * 12);
      Buffer.BlockCopy(idx, 0, buf, 16 + nv * 12, nt * 12);
      col.CopyTo(buf, 16 + nv * 12 + nt * 12);
    }
    Send(c, buf, buf.Length, WebSocketMessageType.Binary, true);
    Console.WriteLine("\rMaillage envoyé : " + nv + " sommets, " + nt + " triangles, " + sw.ElapsedMilliseconds + " ms        ");
  }
#else
  static void FusionStep(Client[] cs) {
    if (fuWant == 1) { fuError = "Le scan autour d'un objet demande le « Kinect for Windows Developer Toolkit 1.8 » de Microsoft sur ce PC."; Broadcast(FusionJson()); }
    fuWant = 0; meshClient = null;
  }
#endif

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
      bool fusing = !sim && (fuOn || fuWant == 1);   // le scan autour d'un objet veut la couleur de chaque image
      bool colorNow = fusing || (wantColor && (snapping || frame % 3 == 0));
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

      if (sim) {
        if (fuWant == 1) { fuError = "Le scan autour d'un objet demande le vrai capteur."; Broadcast(FusionJson()); }
        fuWant = 0; meshClient = null;
      } else FusionStep(cs);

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
