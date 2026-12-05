/**
 * Prise de vue pour le scan 3D d'après photos (`/capture`) : le téléphone photographie l'objet sous tous ses angles.
 * Deux usages : relié à un PC (chaque photo part à l'atelier « Acquisition 3D » par la liaison de la télécommande),
 * ou « sans PC » (les photos restent sur le téléphone, qui reconstruit l'objet lui-même : moteur silhouettes).
 * Chaque photo porte l'orientation de l'appareil lue au gyroscope : c'est elle qui dit d'où l'objet a été vu.
 * Sans PC, chaque photo est détourée aussitôt prise : la vignette montre ce que le moteur a pris pour le sujet.
 * Trois façons de prendre les vues : à la main (déclencheur, ou « Auto » qui attend que l'appareil soit stable), en
 * vidéo (on tourne lentement autour du sujet, une image tous les 10°), ou table tournante (appareil posé, un tour du
 * sujet est filmé : les images sont réparties d'après l'heure, donc à des angles exacts ; la fin du tour est
 * reconnue quand l'image ressemble de nouveau à la première).
 * Déclenchement à la main, ou tout seul : une photo chaque fois que l'appareil a tourné d'un dixième de quart
 * de tour et qu'il est stable (gyroscope), pour ne pas garder de photo floue.
 */
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { joinLink, type Link, type LinkState } from '../remote/link'
import { codeFromSearch } from '../remote/Qr'
import { angleDiff, devicePose } from '../spatial/tablet'
import { sendPhoto } from './photo'
import { cameraBasis, turnEnd, pickTurn, CAPTURES, SHAPES, SUBJECTS, captureOf, shapeOf, subjectOf, type Capture, type Shape, type Subject } from './hull'
import { givePhotos } from './handoff'
import { AtelierMenu } from '../ui/ateliers'
import { usePhone } from '../ui/phone'

const ACCENT = '#35e0c8'
const SECTORS = 36
/** Réglages à ajuster sur de vrais appareils : côté le plus long d'une photo (px), pas entre deux photos (rad),
 *  vitesse de rotation au-delà de laquelle l'appareil « bouge » (°/s), et temps de calme exigé avant de déclencher (ms). */
const LONG_SIDE = 2400, SOLO_SIDE = 1600, STEP = Math.PI / 18, MOVING = 14, CALM_MS = 280, MIN_GAP_MS = 700
/** Vidéo à la main : au-delà de `BLUR` °/s l'image serait floue, et pas plus d'une image toutes les `VIDEO_GAP_MS`.
 *  Table tournante : une image toutes les `TABLE_MS` (côté long `TABLE_SIDE` : le sujet n'occupe souvent qu'un quart de l'image, que le moteur recadre),
 *  `TABLE_VIEWS` gardées sur le tour, film arrêté d'office après `TABLE_MAX_MS`. */
const BLUR = 50, VIDEO_GAP_MS = 250, TABLE_SIDE = 1600, TABLE_MS = 200, TABLE_VIEWS = 36, TABLE_MAX_MS = 150000, SIG = 32

const draw = (src: CanvasImageSource, w: number, h: number, max: number, q: number) => new Promise<Blob | null>((res) => {
  const k = Math.min(1, max / Math.max(w, h)), c = document.createElement('canvas')
  c.width = Math.round(w * k); c.height = Math.round(h * k)
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height)
  c.toBlob(res, 'image/jpeg', q)
})

interface Kept { blob: Blob; basis: number[] | null; sector: number }
/** Ce que dit le contrôle d'une photo : couleur et consigne. */
const VERDICT: Record<string, [string, string]> = {
  '': ['#7ddc9a', 'Sujet trouvé'], 'objet coupé par le bord': ['#ffd200', 'Sujet coupé par le cadre : recule'],
  petit: ['#ffd200', 'Sujet petit dans l’image : rapprocher l’appareil'],
  'rien au centre': ['#ff6b6b', 'Rien au centre : vise le sujet'], 'détourage raté': ['#ff6b6b', 'Sujet noyé dans le décor : dégage le fond'],
}

export function CapturePage() {
  const navigate = useNavigate(), { fit } = usePhone()
  // venu de l'atelier ouvert sur ce téléphone (« Scanner avec ce téléphone ») : sujet et forme déjà choisis, on photographie tout de suite
  const start = useLocation().state as { solo?: boolean; sujet?: string; forme?: string; prise?: string } | null
  const [state, setState] = useState<LinkState>('off')
  const [solo, setSolo] = useState(!!start?.solo)    // sans PC : les photos restent ici, ce téléphone reconstruit
  const [subject, setSubject] = useState<Subject>(() => subjectOf(start?.sujet).id), [shape, setShape] = useState<Shape>(() => shapeOf(start?.forme).id)
  const [prise, setPrise] = useState<Capture>(() => captureOf(start?.prise).id), table = prise === 'table'
  const [seen, setSeen] = useState<{ src: string; flag: string } | null>(null)   // contrôle de la dernière photo
  const [rec, setRec] = useState<'idle' | 'on' | 'done'>('idle'), [secs, setSecs] = useState(0), [turnInfo, setTurnInfo] = useState(''), [ghost, setGhost] = useState('')
  const form = shapeOf(shape), SOLO_MIN = form.min
  const [note, setNote] = useState('')
  const [code, setCode] = useState(() => codeFromSearch(location.search))
  const [cam, setCam] = useState<'off' | 'on' | 'refus'>('off')
  const [res, setRes] = useState('')
  const [shot, setShot] = useState(0), [got, setGot] = useState(0)
  const [pace, setPace] = useState<'main' | 'auto' | 'video'>('main'), auto = pace === 'auto'   // déclenchement : à la main, tout seul à l'arrêt, ou en continu
  const [slow, setSlow] = useState(false)
  const [ring, setRing] = useState<number[]>(() => Array(SECTORS).fill(0))
  const [here, setHere] = useState(-1)       // secteur vers lequel l'appareil est tourné
  const [flash, setFlash] = useState(false)
  const video = useRef<HTMLVideoElement>(null), link = useRef<Link | null>(null)
  const g = useRef({ n: 0, queue: [] as { n: number; blob: Blob }[], pumping: false, heading: NaN, lastHeading: NaN, lastShot: 0, fastAt: 0, sensed: false, busy: false, auto: false, solo: false, asked: false,
    basis: null as number[] | null, kept: [] as Kept[], subject, video: false, blurAt: 0, checking: false, turns: undefined as number[] | undefined,
    film: { frames: [] as { blob: Blob; sig: Float32Array }[], d: [] as number[], times: [] as number[], timer: 0, moved: false, busy: false } }).current
  g.auto = auto; g.video = pace === 'video'; g.solo = solo; g.subject = subject
  const active = state === 'on' || solo

  const handlers = {
    onState: (s: LinkState, n?: string) => { setState(s); if (s === 'off') setNote(n ?? '') },
    onMsg: (raw: string) => { try { const m = JSON.parse(raw); if (m?.t === 'recu' && Number.isInteger(m.total)) setGot(m.total) } catch { /* pas pour nous */ } },
  }
  // iPhone et iPad : l'accès au gyroscope se demande, depuis un toucher
  const askGyro = async () => { g.asked = true; for (const E of [(window as any).DeviceOrientationEvent, (window as any).DeviceMotionEvent]) try { await E?.requestPermission?.() } catch { /* refusé : les photos partiront sans orientation */ } }
  const join = async () => { if (code.length === 6 && state !== 'waiting') { setNote(''); link.current = await joinLink(code, handlers) } }
  const startSolo = () => { void askGyro(); g.n = 0; g.kept = []; setShot(0); setSeen(null); setRing(Array(SECTORS).fill(0)); setNote(''); setSolo(true) }
  // Contrôle immédiat, comme le font les applications de scan : la photo est détourée dès qu'elle est prise. Le
  // détourage est gardé avec la photo (`cutOut`) : la reconstruction ne le refait pas.
  const check = async (item: Kept) => {
    if (g.checking) return            // un détourage à la fois : en vidéo, les images arrivent plus vite que lui
    g.checking = true
    try {
      const { cutOut, cutPreview } = await import('./segment')
      const c = await cutOut(item.blob, g.subject)
      if (g.kept[g.kept.length - 1] === item) setSeen({ src: cutPreview(c, 128), flag: c.flag || (c.area < 0.05 ? 'petit' : '') })
    } catch { /* détourage injoignable (hors ligne) : pas de contrôle ici, la reconstruction le dira */ }
    g.checking = false
    const last = g.kept[g.kept.length - 1]; if (last && last !== item) void check(last)
  }
  const undo = () => {
    if (table) { g.kept = []; g.n = 0; g.turns = undefined; setShot(0); setSeen(null); setRec('idle'); setTurnInfo(''); return }   // table tournante : on refait le tour
    const k = g.kept.pop()
    if (!k) return
    g.n = g.kept.length; setShot(g.n); setSeen(null)
    if (k.sector >= 0) setRing((r) => r.map((c, i) => (i === k.sector ? Math.max(0, c - 1) : c)))
    const prev = g.kept[g.kept.length - 1]; if (prev) void check(prev)
  }
  const finish = () => { givePhotos({ photos: g.kept.map((k) => k.blob), bases: g.kept.map((k) => k.basis), sujet: subject, forme: shape, prise, tours: g.turns }); navigate('/kinect') }

  // ───────── table tournante : l'appareil est posé, un tour du sujet est filmé ─────────
  const film = g.film, sigCanvas = useRef<HTMLCanvasElement | null>(null)
  /** Empreinte d'une image : le carré central en 32 × 32, en couleur (deux faces de même clarté s'y distinguent),
   *  moyenne de chaque couleur retirée (l'exposition peut bouger pendant le tour). */
  const signature = (v: HTMLVideoElement) => {
    const c = (sigCanvas.current ??= Object.assign(document.createElement('canvas'), { width: SIG, height: SIG })), x = c.getContext('2d', { willReadFrequently: true })!, side = 0.6 * Math.min(v.videoWidth, v.videoHeight)
    x.drawImage(v, (v.videoWidth - side) / 2, (v.videoHeight - side) / 2, side, side, 0, 0, SIG, SIG)
    const d = x.getImageData(0, 0, SIG, SIG).data, out = new Float32Array(SIG * SIG * 3), mean = [0, 0, 0]
    for (let i = 0; i < SIG * SIG; i++) for (let k = 0; k < 3; k++) { out[i * 3 + k] = d[i * 4 + k]; mean[k] += d[i * 4 + k] / (SIG * SIG) }
    return out.map((v, i) => v - mean[i % 3])
  }
  const stopTurn = (end: number, byHand = false) => {
    clearInterval(film.timer); film.timer = 0
    const { ids, turns } = pickTurn(film.times, end, TABLE_VIEWS), basis = g.basis
    const took = Math.round(((end < film.times.length ? film.times[end] : film.times[film.times.length - 1] ?? 0) - (film.times[0] ?? 0)) / 1000)
    g.kept = ids.map((i) => ({ blob: film.frames[i].blob, basis, sector: -1 })); g.n = g.kept.length; g.turns = turns
    film.frames = []                                // les images non gardées sont rendues à la mémoire
    setGhost((u) => { if (u) URL.revokeObjectURL(u); return '' })
    setShot(g.n); setRec('done'); navigator.vibrate?.([40, 60, 40])
    setTurnInfo(`Tour de ${took} s${byHand ? ' (arrêté à la main)' : ''} : ${g.n} images gardées.${film.moved ? ' Le téléphone a bougé pendant le film : refaire, appareil bien posé.' : ''}${basis ? '' : ' Pas de gyroscope : régler la hauteur de prise de vue dans l’atelier.'}`)
    if (g.solo) { const last = g.kept[g.kept.length - 1]; if (last) void check(last) }
    else g.kept.forEach((k, n) => { if (k.basis) link.current?.send({ t: 'pose', n, b: k.basis }); g.queue.push({ n, blob: k.blob }); void pump() })   // relié à un PC : y choisir « Table tournante »
  }
  const tick = async () => {
    const v = video.current
    if (!v?.videoWidth || film.busy) return
    film.busy = true
    const at = performance.now(), sig = signature(v), blob = await draw(v, v.videoWidth, v.videoHeight, TABLE_SIDE, 0.85)
    film.busy = false
    if (!blob || !film.timer) return
    film.frames.push({ blob, sig }); film.times.push(at)
    film.d.push(film.frames.length === 1 ? 0 : sig.reduce((s, x, i) => s + Math.abs(x - film.frames[0].sig[i]), 0) / sig.length)
    if (film.frames.length === 1) setGhost(URL.createObjectURL(blob))
    setShot(film.frames.length); setSecs(Math.round((at - film.times[0]) / 1000))
    const end = turnEnd(film.d)
    if (end !== null) stopTurn(end)
    else if (at - film.times[0] > TABLE_MAX_MS) {   // rien ne ressemble au départ : mieux vaut le dire que répartir des images sur un tour inconnu
      clearInterval(film.timer); film.timer = 0; film.frames = []; setGhost((u) => { if (u) URL.revokeObjectURL(u); return '' }); setShot(0); setRec('idle')
      setNote('Fin du tour non reconnue. Refaire, et toucher ⏹ au moment où le sujet retrouve sa position de départ.')
    }
  }
  const startTurn = () => {
    void askGyro()
    film.frames = []; film.d = []; film.times = []; film.moved = false; g.kept = []; g.n = 0; g.turns = undefined
    setShot(0); setSecs(0); setSeen(null); setNote(''); setTurnInfo(''); setRec('on')
    film.timer = window.setInterval(() => void tick(), TABLE_MS)
  }
  useEffect(() => () => clearInterval(g.film.timer), [])
  if (import.meta.env.DEV) (window as any).__capture = g   // essais : la courbe du film est dans `__capture.film.d`
  // arrivé par le QR code : la liaison part toute seule, et le code quitte l'adresse (il ne sert qu'une fois)
  const scanned = useRef(false)
  useEffect(() => { if (code.length === 6 && !scanned.current) { scanned.current = true; history.replaceState(null, '', location.pathname); void join() } }, [])
  useEffect(() => () => link.current?.close(), [])

  // ───────── appareil photo (celui du dos), à la plus haute définition que le navigateur accorde ─────────
  useEffect(() => {
    if (!active) return
    let stream: MediaStream | null = null, dead = false, lock: any
    navigator.mediaDevices?.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } } }).then((s) => {
      if (dead) { s.getTracks().forEach((t) => t.stop()); return }
      stream = s; setCam('on')
      const v = video.current; if (v) { v.srcObject = s; void v.play().catch(() => { /* lancée au premier toucher */ }) }
    }, () => setCam('refus'))
    ;(navigator as any).wakeLock?.request('screen').then((l: any) => { lock = l }).catch(() => { /* refusé : l'écran pourra s'éteindre */ })
    return () => { dead = true; stream?.getTracks().forEach((t) => t.stop()); setCam('off'); lock?.release?.().catch(() => { /* déjà relâché */ }) }
  }, [active])

  // ───────── envoi, une photo à la fois ─────────
  const pump = async () => {
    if (g.pumping) return
    g.pumping = true
    while (g.queue.length && link.current) {
      const { n, blob } = g.queue.shift()!
      const how = await sendPhoto(link.current, n, blob, async () => { const bmp = await createImageBitmap(blob); const b = await draw(bmp, bmp.width, bmp.height, 1280, 0.72); bmp.close(); return b ?? blob })
      setSlow(how === 'lente')
    }
    g.pumping = false
  }
  const shoot = async () => {
    const v = video.current
    if (!v?.videoWidth || g.busy) return
    g.busy = true
    if (!g.asked) await askGyro()           // arrivé par le QR code : premier toucher de la page
    const basis = g.basis                   // l'orientation au moment du déclenchement, pas après le tirage de l'image
    // ponytail: image tirée du flux vidéo (nette et droite partout) ; `ImageCapture.takePhoto()` donnerait la pleine
    // définition du capteur là où il existe, au prix d'une demi-seconde par photo et d'une orientation à corriger.
    const blob = await draw(v, v.videoWidth, v.videoHeight, g.solo ? SOLO_SIDE : LONG_SIDE, 0.9)
    g.busy = false
    if (!blob) return
    g.lastShot = performance.now(); g.lastHeading = g.heading
    const at = Number.isFinite(g.heading) ? sector(g.heading) : -1
    if (g.solo) { const item = { blob, basis, sector: at }; g.kept.push(item); g.n++; void check(item) }
    else { const n = g.n++; if (basis) link.current?.send({ t: 'pose', n, b: basis }); g.queue.push({ n, blob }); void pump() }   // l'orientation précède sa photo
    setShot(g.n)
    if (at >= 0) setRing((r) => r.map((c, i) => (i === at ? c + 1 : c)))
    navigator.vibrate?.(25); setFlash(true); setTimeout(() => setFlash(false), 90)
  }
  const sector = (h: number) => ((Math.floor(((h + Math.PI) / (2 * Math.PI)) * SECTORS) % SECTORS) + SECTORS) % SECTORS

  // ───────── gyroscope : cap de l'appareil (anneau) et déclenchement automatique ─────────
  useEffect(() => {
    if (cam !== 'on') return
    const turn = (e: DeviceOrientationEvent) => {
      if (e.alpha === null || e.beta === null || e.gamma === null) return
      g.sensed = true
      const turned = screen.orientation?.angle ?? 0
      g.heading = devicePose(e.alpha, e.beta, e.gamma, turned).heading
      g.basis = cameraBasis(e.alpha, e.beta, e.gamma, turned)
      setHere(sector(g.heading))
      const now = performance.now()
      const far = !Number.isFinite(g.lastHeading) || Math.abs(angleDiff(g.heading, g.lastHeading)) >= STEP
      // Auto : on avance, on s'arrête, la photo part. Vidéo : en continu, tant que l'appareil ne tourne pas trop vite pour être net.
      if (far && ((g.auto && now - g.fastAt > CALM_MS && now - g.lastShot > MIN_GAP_MS) || (g.video && now - g.blurAt > 120 && now - g.lastShot > VIDEO_GAP_MS))) void shoot()
    }
    const move = (e: DeviceMotionEvent) => {
      const r = e.rotationRate, rate = r ? Math.hypot(r.alpha ?? 0, r.beta ?? 0, r.gamma ?? 0) : 0
      if (rate > MOVING) { g.fastAt = performance.now(); if (g.film.timer) g.film.moved = true }
      if (rate > BLUR) g.blurAt = performance.now()
    }
    window.addEventListener('deviceorientation', turn); window.addEventListener('devicemotion', move)
    return () => { window.removeEventListener('deviceorientation', turn); window.removeEventListener('devicemotion', move) }
  }, [cam])
  const choosePace = async (p: 'auto' | 'video') => {
    if (pace === p) { setPace('main'); return }
    await askGyro()
    setPace(p)
    setTimeout(() => { if (!g.sensed) { setPace('main'); setNote('Pas de gyroscope sur cet appareil : déclenche à la main.') } }, 1500)
  }

  const btn: React.CSSProperties = { background: 'rgba(20,22,32,0.78)', border: '1px solid rgba(255,255,255,0.25)', color: '#fff', borderRadius: 12, padding: '10px 14px', fontSize: 14, fontWeight: 600, justifyContent: 'center', cursor: 'pointer' }
  const pick: React.CSSProperties = { display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 4, padding: '9px 8px', borderRadius: 10, border: '1px solid rgba(255,255,255,0.25)', background: '#0e1018', color: '#fff', fontSize: 14, colorScheme: 'dark' }, opt: React.CSSProperties = { color: '#f2f2f5', background: '#16171f' }
  const shell: React.CSSProperties = { position: 'fixed', inset: 0, background: '#05060d', color: '#ddd', fontFamily: 'system-ui', overflow: 'hidden' }

  if (!active) return (
    <div style={{ ...shell, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ zoom: fit, width: 'min(360px, 100%)', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><strong style={{ color: '#fff', fontSize: 18 }}>Prise de vue 3D</strong><AtelierMenu /></div>
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 8 }}>
          <label style={{ fontSize: 12, color: '#aaa' }}>Sujet
            <select value={subject} onChange={(e) => setSubject(e.target.value as Subject)} style={pick}>{SUBJECTS.map((x) => <option key={x.id} value={x.id} style={opt}>{x.label}</option>)}</select>
          </label>
          <label style={{ fontSize: 12, color: '#aaa' }}>Forme
            <select value={shape} onChange={(e) => setShape(e.target.value as Shape)} style={pick}>{SHAPES.map((x) => <option key={x.id} value={x.id} style={opt}>{x.label}</option>)}</select>
          </label>
        </div>
        <label style={{ fontSize: 12, color: '#aaa' }}>Prise de vue
          <select value={prise} onChange={(e) => setPrise(e.target.value as Capture)} style={pick}>{CAPTURES.map((x) => <option key={x.id} value={x.id} style={opt}>{x.label}</option>)}</select>
        </label>
        <p style={{ fontSize: 13, lineHeight: 1.5, margin: 0 }}><strong style={{ color: '#fff' }}>{table ? captureOf(prise).hint : form.hint}</strong> {subjectOf(subject).hint}</p>
        <button onClick={startSolo} style={{ ...btn, background: ACCENT, color: '#000' }}>📱 Scanner sans PC</button>
        <p style={{ fontSize: 13, lineHeight: 1.5, margin: 0 }}>Les photos restent sur ce téléphone, qui reconstruit le sujet lui-même. Rien à installer.</p>
        <div style={{ borderTop: '1px solid rgba(255,255,255,0.15)', margin: '6px 0' }} />
        <p style={{ fontSize: 13, lineHeight: 1.5, margin: 0 }}>… ou envoyer les photos à un PC : atelier Acquisition 3D → Scan 3D → Photos → « Relier le téléphone ». Scanne son QR code, ou tape ici le code à six chiffres.</p>
        <input inputMode="numeric" autoComplete="one-time-code" aria-label="Code à six chiffres affiché sur le PC" placeholder="000000" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          onKeyDown={(e) => { if (e.key === 'Enter') void join() }} style={{ width: '100%', boxSizing: 'border-box', fontSize: 30, letterSpacing: 8, textAlign: 'center', padding: 10, borderRadius: 12, border: '1px solid rgba(255,255,255,0.25)', background: '#0e1018', color: '#fff' }} />
        <button onClick={() => { void askGyro(); void join() }} disabled={code.length !== 6 || state === 'waiting'} style={{ ...btn, opacity: code.length === 6 ? 1 : 0.5 }}>{state === 'waiting' ? 'Liaison…' : 'Relier au PC'}</button>
        {note && <div role="status" style={{ fontSize: 13, color: '#ffb86b', lineHeight: 1.45 }}>{note}</div>}
      </div>
    </div>
  )

  return (
    <div style={shell}>
      <video ref={video} playsInline muted autoPlay onLoadedMetadata={(e) => setRes(`${e.currentTarget.videoWidth} × ${e.currentTarget.videoHeight}`)} onClick={() => void video.current?.play()}
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', background: '#000' }} />
      {/* la visée : l'objet entier dans le cercle, à chaque photo. Le moteur silhouettes prend ce qui est au centre. */}
      <svg viewBox="-50 -50 100 100" aria-hidden style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}>
        <circle r={30} fill="none" stroke="rgba(255,255,255,0.75)" strokeWidth={0.5} strokeDasharray="2.5 2.5" /><path d="M-3 0H3M0 -3V3" stroke="rgba(255,255,255,0.75)" strokeWidth={0.5} />
      </svg>
      {/* table tournante : la première image en transparence, pour voir le sujet revenir à sa position de départ */}
      {ghost && rec === 'on' && <img src={ghost} alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', opacity: 0.35, pointerEvents: 'none' }} />}
      {flash && <div style={{ position: 'absolute', inset: 0, background: '#fff', opacity: 0.55, pointerEvents: 'none' }} />}
      <div style={{ zoom: fit, position: 'absolute', top: 0, left: 0, right: 0, padding: '10px 12px', display: 'flex', gap: 10, alignItems: 'flex-start', justifyContent: 'space-between', background: 'linear-gradient(rgba(0,0,0,0.65), transparent)' }}>
        <div role="status" style={{ fontSize: 13, lineHeight: 1.4, color: '#fff', textShadow: '0 1px 3px #000' }}>
          <strong style={{ fontSize: 16 }}>{shot} {table ? 'image' : 'photo'}{shot > 1 ? 's' : ''}</strong> · {rec === 'on' ? `film en cours, ${secs} s` : solo ? (shot < SOLO_MIN ? `il en faut au moins ${SOLO_MIN}` : 'sur ce téléphone') : `${got} reçue${got > 1 ? 's' : ''} par le PC`}
          <div style={{ color: '#cfd3dc', fontSize: 12 }}>{cam === 'refus' ? 'Appareil photo refusé : l’autoriser pour ce site (cadenas de la barre d’adresse), puis recharger.'
            : slow ? 'Liaison lente (par le serveur) : les photos partent réduites à 1280 px.'
            : table ? (rec === 'on' ? 'Ne touche à rien. Le film s’arrête seul quand le sujet retrouve sa position de départ (image fantôme) ; sinon, touche ⏹ à ce moment-là.' : rec === 'done' ? turnInfo : 'Table tournante : téléphone posé (trépied, appui), 20 à 30° au-dessus du sujet, sujet au centre du cercle, table en marche. Touche ⏺ : un tour est filmé.')
            : pace === 'video' ? 'Vidéo : tourne lentement autour du sujet, à la même distance ; une image est prise tous les 10°. Sujet seul dans le cercle.' : solo ? `Sujet seul et entier dans le cercle, même distance, fond dégagé. ${form.hint}` : `Sujet seul et entier dans le cercle, même distance, fond dégagé. Le nombre de photos dépend de la forme choisie sur le PC.${res ? ` Image ${res}.` : ''}`}</div>
          {note && <div style={{ color: '#ffd200', fontSize: 12 }}>{note}</div>}
        </div>
        <div style={{ display: 'grid', gap: 8, flexShrink: 0 }}>
          {solo && <button onClick={finish} disabled={shot < SOLO_MIN || rec === 'on'} title={shot < SOLO_MIN ? `Il faut au moins ${SOLO_MIN} photos` : undefined} style={{ ...btn, padding: '8px 12px', background: ACCENT, color: '#000', opacity: shot < SOLO_MIN || rec === 'on' ? 0.45 : 1 }}>Reconstruire ▶</button>}
          <button onClick={() => (!solo ? link.current?.close() : start?.solo ? navigate('/kinect') : setSolo(false))} style={{ ...btn, padding: '8px 12px' }}>Quitter</button>
        </div>
      </div>
      <div style={{ zoom: fit, position: 'absolute', left: 0, right: 0, bottom: 0, padding: '14px 16px calc(18px + env(safe-area-inset-bottom))', display: 'grid', gridTemplateColumns: '1fr auto 1fr', gap: 12, alignItems: 'center', justifyItems: 'center', background: 'linear-gradient(transparent, rgba(0,0,0,0.7))' }}>
        {table ? <div style={{ minWidth: 96, fontSize: 12, lineHeight: 1.35, color: '#cfd3dc', textAlign: 'center' }}>{rec === 'on' ? `${secs} s` : 'Table tournante'}</div>
          : <div style={{ display: 'grid', gap: 6 }}>
            <button onClick={() => void choosePace('auto')} aria-pressed={auto} title="Avance, arrête-toi : la photo part seule" style={{ ...btn, minWidth: 96, padding: '8px 12px', background: auto ? ACCENT : btn.background, color: auto ? '#000' : '#fff' }}>{auto ? 'Auto : oui' : 'Auto'}</button>
            <button onClick={() => void choosePace('video')} aria-pressed={pace === 'video'} title="Tourne lentement autour du sujet : une image tous les 10°" style={{ ...btn, minWidth: 96, padding: '8px 12px', background: pace === 'video' ? '#ff4d4d' : btn.background }}>{pace === 'video' ? '⏺ Vidéo : oui' : '⏺ Vidéo'}</button>
          </div>}
        {table ? (
          <button onClick={() => (rec === 'on' ? stopTurn(turnEnd(film.d, true)!, true) : startTurn())} disabled={cam !== 'on'} aria-label={rec === 'on' ? 'Arrêter : le tour est complet' : 'Filmer un tour de table'} style={{ width: 104, height: 104, borderRadius: '50%', border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', justifyContent: 'center' }}>
            <svg viewBox="-52 -52 104 104" width={104} height={104} aria-hidden>
              <circle r={47} fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth={5} />
              {rec === 'on' ? <rect x={-17} y={-17} width={34} height={34} rx={6} fill="#ff4d4d" /> : <circle r={35} fill={cam === 'on' ? '#ff4d4d' : '#666'} />}
            </svg>
          </button>
        ) : (
        <button onClick={() => void shoot()} disabled={cam !== 'on'} aria-label="Prendre une photo" style={{ position: 'relative', width: 104, height: 104, borderRadius: '50%', border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', justifyContent: 'center' }}>
          {/* l'anneau : un secteur par dixième de quart de tour, allumé quand une photo y a été prise ; le trait blanc = où l'appareil est tourné */}
          <svg viewBox="-52 -52 104 104" width={104} height={104} aria-hidden style={{ position: 'absolute', inset: 0 }}>
            {ring.map((c, i) => { const a = (i / SECTORS) * 2 * Math.PI - Math.PI / 2, b = ((i + 0.8) / SECTORS) * 2 * Math.PI - Math.PI / 2
              return <path key={i} d={`M${48 * Math.cos(a)} ${48 * Math.sin(a)}A48 48 0 0 1 ${48 * Math.cos(b)} ${48 * Math.sin(b)}`} fill="none" strokeWidth={i === here ? 8 : 6} stroke={i === here ? '#fff' : c ? ACCENT : 'rgba(255,255,255,0.22)'} /> })}
            <circle r={36} fill={cam === 'on' ? '#fff' : '#666'} />
          </svg>
        </button>
        )}
        {solo && seen ? (
          // la partie claire de la vignette = ce que le moteur a pris pour le sujet dans la dernière photo
          <div role="status" style={{ display: 'grid', gap: 4, justifyItems: 'center', maxWidth: 124 }}>
            <img src={seen.src} alt="Dernière photo : en clair, ce que le moteur a pris pour le sujet" style={{ width: 60, height: 80, objectFit: 'cover', borderRadius: 8, border: `2px solid ${(VERDICT[seen.flag] ?? VERDICT[''])[0]}` }} />
            <div style={{ fontSize: 11, lineHeight: 1.25, textAlign: 'center', color: (VERDICT[seen.flag] ?? VERDICT[''])[0] }}>{(VERDICT[seen.flag] ?? VERDICT[''])[1]}</div>
            <button onClick={undo} style={{ ...btn, padding: '8px 12px', fontSize: 13 }}>{table ? 'Refaire' : 'Retirer'}</button>
          </div>
        ) : <div style={{ maxWidth: 120, fontSize: 12, lineHeight: 1.35, color: '#cfd3dc', textAlign: 'center' }}>{table ? (rec === 'on' ? 'Tour en cours…' : rec === 'done' && solo ? 'Contrôle de l’image…' : 'Un tour filmé, arrêt automatique') : solo && shot > 0 && !g.video ? 'Contrôle de la photo…' : auto ? 'Avance un peu, arrête-toi : la photo part seule.' : `${ring.filter(Boolean).length} / ${SECTORS} du tour`}</div>}
      </div>
    </div>
  )
}
