/**
 * Télécommande : la tablette ou le téléphone devient un périphérique de l'Esquisse spatiale ouverte sur le PC.
 * Trois usages, au choix : tablette de dessin (le cadre est l'écran du PC), souris (pavé tactile), commande (boutons).
 * La liaison est directe entre les deux appareils, après un code à six chiffres affiché sur le PC.
 */
import { useEffect, useRef, useState } from 'react'
import { joinLink, resumeLink, type Link as Wire, type LinkState } from './link'
import { parseHello, parseView, padRect, padToView, moveCursor, MAX_VIEWS, type Hello, type Msg } from './protocol'
import { devicePose, twoFinger, steerDelta, penRubber } from '../spatial/tablet'
import { codeFromSearch } from './Qr'
import { AtelierMenu } from '../ui/ateliers'

type Mode = 'tablet' | 'mouse' | 'pad'
type Hold = '' | 'draw' | 'orbit'
type Held = 'draw' | 'orbit' | 'steer' | 'erase'
/** Sous cette durée, un appui sur un bouton à tenir est un toucher : il verrouille le bouton au lieu de le relâcher. */
const TAP_MS = 300
const SYM_NEXT = { none: 'mirror', mirror: 'radial', radial: 'none' } as const
type Pt = { x: number; y: number }
/** Ce que fait un doigt seul sur le cadre : dessiner, tourner la vue, ou rien (le stylet dessine, deux doigts manient la vue). */
type Finger = 'draw' | 'orbit' | 'off'
const FINGER: Record<Finger, { word: string; say: string; next: Finger }> = {
  draw: { word: 'dessine', say: 'Un doigt dessine.', next: 'orbit' },
  orbit: { word: 'tourne', say: 'Un doigt tourne la vue.', next: 'off' },
  off: { word: 'repos', say: 'Un doigt seul ne fait rien : la paume posée ne bouge plus la vue. Le stylet dessine, deux doigts manient la vue.', next: 'draw' },
}
const MODES: { id: Mode; icon: string; label: string; short: string }[] = [
  { id: 'tablet', icon: '✍️', label: 'Tablette de dessin', short: 'Dessin' },
  { id: 'mouse', icon: '🖱️', label: 'Souris', short: 'Souris' },
  { id: 'pad', icon: '🎛️', label: 'Commande', short: 'Commande' },
]
const PLANES: [string, string][] = [['front', 'Face'], ['top', 'Dessus'], ['side', 'Côté'], ['iso', '3/4']]
const STEP = Math.PI / 12
const WP_LABEL: Record<Hello['wp'], string> = { auto: 'Auto', floor: 'Sol', front: 'Face', side: 'Côté', screen: 'Écran' }
const AX_LABEL = ['côté', 'sol', 'face', 'écran']   // plan en vigueur annoncé par le PC
const ORB = 84                                      // côté du pavé d'orbite, en pixels
const fmtZ = (z: number) => `${z > 0 ? '+' : z < 0 ? '−' : ''}${Math.abs(z).toFixed(2)}`

export function RemotePage() {
  const [state, setState] = useState<LinkState>('off')
  const [note, setNote] = useState('')
  const [code, setCode] = useState(() => codeFromSearch(location.search))   // rempli par le QR code du PC
  const [mode, setMode] = useState<Mode>('tablet')
  const [hello, setHello] = useState<Hello | null>(null)
  const [gyro, setGyro] = useState(false)
  const [finger, setFinger] = useState<Finger>('draw')   // un doigt dessine ; dès qu'un stylet est vu, un doigt seul ne fait plus rien (paume)
  const [hold, setHold] = useState<Hold>('')
  const [box, setBox] = useState({ w: 0, h: 0 })
  const [view, setView] = useState('')                   // aperçu de la scène, envoyé par le PC
  const [scene, setScene] = useState<MediaStream | null>(null)   // la même scène en vidéo, quand la liaison directe ou le relais passe
  const [videoOn, setVideoOn] = useState(false)          // des images de la vidéo arrivent vraiment
  const [steer, setSteer] = useState(false)              // bouton tenu : le gyroscope oriente le plan de dessin
  const [padOn, setPadOn] = useState(false)              // pavé d'orbite tenu
  const [rub, setRub] = useState(false)                  // bouton tenu : le stylet ou le doigt efface au lieu de tracer
  const [zLocal, setZLocal] = useState<number | null>(null)   // profondeur du plan pendant qu'on tire le curseur (le PC confirme ensuite)
  const [latched, setLatched] = useState(false)          // bouton à tenir verrouillé : il reste enclenché jusqu'au prochain toucher
  const [wide, setWide] = useState(() => window.innerWidth > window.innerHeight * 1.15)   // appareil couché : boutons sur les côtés
  const [short, setShort] = useState(() => window.innerHeight < 500)   // téléphone couché : peu de hauteur, les colonnes se resserrent
  const [full, setFull] = useState(false)
  const [help, setHelp] = useState(false)
  const [palette, setPalette] = useState(false)          // réglages du trait ouverts par-dessus le cadre
  const [flip, setFlip] = useState(() => { try { return localStorage.getItem('digiart:remote-cotes') === 'inverses' } catch { return false } })   // gaucher : les colonnes s'échangent
  const canFull = typeof document.documentElement.requestFullscreen === 'function'
  const toggleFull = () => { if (document.fullscreenElement) void document.exitFullscreen(); else document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => setNote('Le navigateur a refusé le plein écran.')) }
  const swapSides = () => setFlip((v) => { try { localStorage.setItem('digiart:remote-cotes', v ? 'normaux' : 'inverses') } catch { /* stockage fermé : le choix vaut pour cette visite */ } return !v })
  useEffect(() => {
    const size = () => { setWide(window.innerWidth > window.innerHeight * 1.15); setShort(window.innerHeight < 500) }
    // en plein écran, l'affichage ne pivote plus quand on tourne ou penche l'appareil pour orienter le plan
    const fs = () => {
      const on = !!document.fullscreenElement; setFull(on)
      if (on) try { void (screen.orientation as any)?.lock?.(screen.orientation.type)?.catch?.(() => { /* non permis ici : l'affichage pivotera */ }) } catch { /* idem */ }
    }
    window.addEventListener('resize', size); document.addEventListener('fullscreenchange', fs)
    return () => { window.removeEventListener('resize', size); document.removeEventListener('fullscreenchange', fs) }
  }, [])
  const wire = useRef<Wire | null>(null), surface = useRef<HTMLDivElement>(null), inkRef = useRef<HTMLCanvasElement>(null)
  const g = useRef({
    touches: new Map<number, { x: number; y: number; x0: number; y0: number; t0: number }>(),
    two: null as null | { a: Pt; b: Pt; spread: number; twist: number; zooming: boolean; turning: boolean },
    drawing: false, orbit: false, multi: false, penDown: false, cur: { x: 0.5, y: 0.5 }, hold: '' as Hold,
    inkLast: null as Pt | null, inkTimer: 0, seen: false, tablet: true, erasing: false,
    held: null as null | { id: number; what: Held; t0: number; latched: boolean }, noteTimer: 0, viewIdx: 0, pad: null as null | { id: number; x: number; y: number }, tilt: { x: 0, y: 0 }, lastTap: { t: 0, x: 0, y: 0 }, frameAt: 0, videoOn: false, color: '#00f0ff', size: 8,
    rub: false, penAt: 0, gest: { n: 0, t0: 0, moved: false }, zWant: 0, zBusy: 0, zTimer: 0,
  }).current
  g.tablet = mode === 'tablet'; g.color = hello?.color ?? '#00f0ff'; g.size = hello?.size ?? 8
  const aspect = hello?.aspect ?? 16 / 9

  const send = (m: Msg) => wire.current?.send(m)
  /** L'encre sous le stylet, tout de suite : le trait du PC met un instant à revenir dans l'aperçu. Elle s'efface
   *  une fois l'aperçu à jour (ou tout de suite si le trait est jeté). */
  const clearInk = () => { const c = inkRef.current; c?.getContext('2d')?.clearRect(0, 0, c.width, c.height) }
  const ink = (v: Pt, d: boolean, p: number, dropped: boolean) => {
    const c = inkRef.current, ctx = g.tablet ? c?.getContext('2d') : null
    if (!c || !ctx) { g.inkLast = null; return }
    if (d) {
      clearTimeout(g.inkTimer)
      const a = g.inkLast ?? v
      ctx.lineCap = 'round'; ctx.strokeStyle = g.erasing || g.rub ? 'rgba(255,80,80,0.55)' : g.color; ctx.lineWidth = (c.width / 180) * (g.erasing || g.rub ? 3 : (g.size / 8) * (p >= 0 ? 0.35 + 1.3 * p : 1))   // couleur et épaisseur du trait réglé sur le PC
      ctx.beginPath(); ctx.moveTo(a.x * c.width, a.y * c.height); ctx.lineTo(v.x * c.width, v.y * c.height); ctx.stroke()
      g.inkLast = v
    } else if (g.inkLast) {
      g.inkLast = null
      if (dropped) clearInk(); else g.inkTimer = window.setTimeout(() => { if (!g.drawing && (g.seen || g.videoOn)) clearInk() }, g.videoOn ? 350 : 1200)   // en vidéo, le vrai trait est déjà là
    }
  }
  const ptr = (v: Pt, d: boolean, p = -1, c = false) => { ink(v, d, p, c); send({ t: 'ptr', x: v.x, y: v.y, d, p, c, e: d && (g.erasing || g.rub), tx: p >= 0 ? g.tilt.x : 0, ty: p >= 0 ? g.tilt.y : 0 }) }
  const nav = (o: Partial<Extract<Msg, { t: 'nav' }>>) => send({ t: 'nav', dx: 0, dy: 0, s: 1, r: 0, yaw: 0, pitch: 0, cx: 0.5, cy: 0.5, end: false, ...o })
  const cmd = (name: string, data?: unknown) => send({ t: 'cmd', name, data } as Msg)
  /** Profondeur du plan de dessin, au curseur : la valeur s'affiche tout de suite, le PC la reçoit au plus 14 fois par seconde. */
  const setDepth = (v: number) => {
    setZLocal(v); g.zWant = v
    clearTimeout(g.zTimer); g.zTimer = window.setTimeout(() => setZLocal(null), 800)
    if (!g.zBusy) g.zBusy = window.setTimeout(() => { g.zBusy = 0; cmd('depthto', g.zWant) }, 70)
  }
  const nextFinger = () => { const f = FINGER[finger].next; setFinger(f); flash(FINGER[f].say, 4000) }
  /** Un mot qui s'affiche puis s'efface tout seul. */
  const flash = (text: string, ms = 2500) => { setNote(text); clearTimeout(g.noteTimer); g.noteTimer = window.setTimeout(() => setNote(''), ms) }

  const join = async () => {
    if (code.length !== 6 || state === 'waiting') return
    setNote(''); setHello(null); setView(''); setScene(null); setVideoOn(false); g.videoOn = false; g.seen = false
    wire.current = await joinLink(code, handlers)
  }
  const handlers = {
      onState: (s: LinkState, n?: string) => { setState(s); if (s === 'off') { g.held = null; g.hold = ''; g.rub = false; setRub(false); setHold(''); setLatched(false); setGyro(false); setSteer(false); clearTimeout(g.noteTimer); setNote(n ?? '') } },
      onVideo: (stream: MediaStream) => setScene(stream),
      onMsg: (raw: string) => {
        const v = parseView(raw)
        if (v) { g.seen = true; setView(v); return }
        const h = parseHello(raw); if (h) setHello(h)
      },
  }
  useEffect(() => () => wire.current?.close(), [])  // arrivé par le QR code : la liaison part toute seule, et le code quitte l'adresse (il ne sert qu'une fois)
  const scanned = useRef(false)
  useEffect(() => {
    if (code.length === 6) { if (scanned.current) return; scanned.current = true; history.replaceState(null, '', location.pathname); void join(); return }
    // page rechargée pendant une liaison : elle reprend toute seule, sans nouveau code, si le PC écoute encore.
    // Lancée après coup et annulable : en développement React monte la page, la démonte et la remonte, et une
    // reprise lancée au premier montage serait fermée aussitôt (avec un « au revoir » qui couperait le PC).
    const t = window.setTimeout(() => { const again = resumeLink(handlers); if (again) wire.current = again }, 0)
    return () => clearTimeout(t)
  }, [])
  // l'écran ne se met pas en veille pendant qu'on pilote le PC
  useEffect(() => {
    if (state !== 'on') return
    let lock: any
    ;(navigator as any).wakeLock?.request('screen').then((l: any) => { lock = l }).catch(() => { /* refusé : tant pis */ })
    return () => { lock?.release?.().catch(() => { /* déjà relâché */ }) }
  }, [state])
  useEffect(() => {
    const el = surface.current; if (!el) return
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight })); ro.observe(el)
    return () => ro.disconnect()
  }, [state, mode, wide])

  const videoRef = useRef<HTMLVideoElement | null>(null)
  const bindVideo = (el: HTMLVideoElement | null) => {
    videoRef.current = el
    if (el && scene && el.srcObject !== scene) { el.srcObject = scene; void el.play().catch(() => { /* lecture refusée : l'image fixe reste */ }) }
  }
  useEffect(() => {
    if (!scene || state !== 'on') return
    let stop = false, id = 0
    const mark = () => { g.frameAt = performance.now(); if (!g.videoOn) { g.videoOn = true; setVideoOn(true); wire.current?.send({ t: 'vid', on: true }) } }
    const frame = () => { if (stop) return; mark(); id = (videoRef.current as any)?.requestVideoFrameCallback?.(frame) ?? 0 }
    // l'élément vidéo peut être remonté (écran qui pivote, changement d'usage) : on se rebranche sur lui chaque seconde
    let watched: HTMLVideoElement | null = null, beats = 0
    const tick = window.setInterval(() => {
      if (g.videoOn && ++beats % 2 === 0) wire.current?.send({ t: 'vid', on: true })   // confirmé toutes les 2 s : sans cela le PC reprend l'image fixe
      const el = videoRef.current
      if (el && el !== watched) { watched = el; if ('requestVideoFrameCallback' in el) (el as any).requestVideoFrameCallback(frame); else (el as HTMLVideoElement).ontimeupdate = mark }
      if (g.videoOn && performance.now() - g.frameAt > 2500) { g.videoOn = false; setVideoOn(false); wire.current?.send({ t: 'vid', on: false }) }   // plus d'images : retour à l'image fixe
    }, 1000)
    return () => { stop = true; clearInterval(tick); void id; if (g.videoOn) { g.videoOn = false; setVideoOn(false) } }
  }, [scene, state])

  /** Le gyroscope ne se lit qu'après un geste, et sur iPhone et iPad après accord. */
  const askGyro = async (): Promise<boolean> => {
    const D = (window as any).DeviceOrientationEvent
    if (!D) { setNote("Cet appareil n'a pas de gyroscope lisible par le navigateur."); return false }
    try { if (typeof D.requestPermission === 'function' && (await D.requestPermission()) !== 'granted') { setNote('Accès au gyroscope refusé : autorise « Mouvement et orientation » pour ce site.'); return false } }
    catch { setNote("Le navigateur n'a pas voulu ouvrir l'accès au gyroscope."); return false }
    setNote(''); return true
  }
  const toggleGyro = async () => {
    if (gyro) { setGyro(false); return }
    if (await askGyro()) setGyro(true)
  }
  // ───────── boutons à tenir ─────────
  // Trois boutons s'enclenchent tant qu'on les tient : orienter le plan (embrayage du gyroscope), tracer, tourner.
  // Le relâchement se lit sur la fenêtre, pas sur le bouton : il arrive même si le bouton a changé de place (écran
  // qui pivote) ou si le doigt en a glissé. Et quand le téléphone interrompt lui-même le toucher (stylet qui
  // s'approche, écran qui pivote : il n'y aura alors jamais de « relâché »), le bouton reste enclenché au lieu de
  // lâcher tout seul ; un toucher le relâche. Un toucher bref le verrouille de la même façon.
  const engage = async (what: Held) => {
    if (what === 'steer') {
      const ok = await askGyro()
      if (g.held?.what !== 'steer') return                       // relâché pendant la demande d'accord
      if (!ok) { g.held = null; setLatched(false); return }
      setGyro(false); setSteer(true)
    } else if (what === 'erase') { g.rub = true; setRub(true) }
    else { g.hold = what; setHold(what); if (what === 'draw') ptr(g.cur, true) }
    navigator.vibrate?.(10)
  }
  const drop = () => {
    const h = g.held; if (!h) return
    g.held = null; setLatched(false)
    if (h.what === 'steer') setSteer(false)
    else if (h.what === 'erase') { g.rub = false; setRub(false) }
    else { if (g.hold === 'draw') ptr(g.cur, false); else if (g.hold === 'orbit') nav({ end: true }); g.hold = ''; setHold('') }
    navigator.vibrate?.(10)
  }
  const grab = (what: Held) => (e: React.PointerEvent) => {
    const h = g.held
    if (h) { const unlock = h.latched && h.what === what; drop(); if (unlock) return }   // verrouillé : ce toucher le relâche
    g.held = { id: e.pointerId, what, t0: performance.now(), latched: false }
    void engage(what)
  }
  const dropRef = useRef(drop); dropRef.current = drop
  useEffect(() => {
    const end = (e: PointerEvent) => {
      const h = g.held; if (!h || h.latched || e.pointerId !== h.id) return
      const cut = e.type === 'pointercancel'
      if (!cut && performance.now() - h.t0 >= TAP_MS) return dropRef.current()
      h.latched = true; setLatched(true)
      if (cut) flash('Le téléphone a interrompu le toucher (stylet tout près, ou écran qui pivote) : le bouton reste enclenché, touche-le pour le relâcher.', 6000)
    }
    window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end)
    return () => { window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end) }
  }, [])
  /** Embrayage : tant que le bouton est enclenché, tourner ou pencher l'appareil oriente le plan de dessin du PC ;
   *  le relâcher fixe le plan là où il est. On peut s'y reprendre à plusieurs fois, comme avec une clé à cliquet. */
  useEffect(() => {
    if (!steer) return
    let prev: { heading: number; tilt: number } | null = null, yaw = 0, pitch = 0
    const on = (e: DeviceOrientationEvent) => {
      if (e.alpha == null || e.beta == null || e.gamma == null) return
      const cur = devicePose(e.alpha, e.beta, e.gamma, screen.orientation?.angle ?? 0)
      if (prev && !g.drawing) {   // pendant un trait, le plan ne bouge pas
        const d = steerDelta(prev, cur); yaw += d.yaw; pitch += d.pitch
        if (Math.abs(yaw) > 0.004 || Math.abs(pitch) > 0.004) { nav({ yaw, pitch }); yaw = pitch = 0 }   // en dessous, c'est la main qui tremble
      }
      prev = cur
    }
    window.addEventListener('deviceorientation', on)
    return () => { window.removeEventListener('deviceorientation', on); nav({ end: true }) }
  }, [steer])
  useEffect(() => {
    if (!gyro) return
    const on = (e: DeviceOrientationEvent) => {
      if (e.alpha == null || e.beta == null || e.gamma == null) return
      const p = devicePose(e.alpha, e.beta, e.gamma, screen.orientation?.angle ?? 0)
      send({ t: 'gyro', on: true, h: p.heading, tilt: p.tilt })
    }
    window.addEventListener('deviceorientation', on)
    return () => { window.removeEventListener('deviceorientation', on); send({ t: 'gyro', on: false, h: 0, tilt: 0 }) }
  }, [gyro])

  const switchMode = (m: Mode) => {
    drop()
    if (g.drawing) ptr(g.cur, false, -1, true)
    g.touches.clear(); g.two = null; g.drawing = g.orbit = g.multi = false; setMode(m)
  }

  // ───────── surface tactile ─────────
  /** Où le pointeur se trouve dans la vue du PC, et la largeur (en pixels d'ici) qui vaut une largeur de vue. */
  const where = (x: number, y: number) => {
    const b = surface.current!.getBoundingClientRect(), r = padRect(b.width, b.height, aspect)
    return { ...padToView(x - b.left, y - b.top, r), w: mode === 'mouse' ? b.width : r.w }
  }
  const asFinger = (e: React.PointerEvent) => e.pointerType === 'touch' || mode === 'mouse'   // en mode souris, tout pointeur glisse comme un doigt
  const onDown = (e: React.PointerEvent) => {
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* pointeur déjà relâché */ }
    if (asFinger(e)) {
      // la paume : posée pendant qu'on dessine au stylet, ou juste après (le stylet vient de s'éloigner), elle ne compte pas
      if (g.penDown || (e.pointerType === 'touch' && performance.now() - g.penAt < 600)) return
      g.touches.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t0: performance.now() })
      if (g.touches.size === 1) g.gest = { n: 1, t0: performance.now(), moved: false }; else g.gest.n = Math.max(g.gest.n, g.touches.size)
      if (g.touches.size === 1) {
        g.multi = false
        if (mode === 'tablet') { if (finger === 'draw') { g.drawing = true; ptr(where(e.clientX, e.clientY), true) } else if (finger === 'orbit') g.orbit = true }
      } else if (g.touches.size === 2) {
        // un deuxième doigt : ce n'était pas un trait, c'est un geste sur l'espace
        if (g.drawing) { g.drawing = false; ptr(where(e.clientX, e.clientY), false, -1, true) }
        g.orbit = false; g.multi = true
        const [a, b] = [...g.touches.values()]
        g.two = { a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y }, spread: 1, twist: 0, zooming: false, turning: false }
      }
      return
    }
    const pen = e.pointerType === 'pen'
    if (pen) { g.penDown = true; g.penAt = performance.now(); g.erasing = penRubber(e); g.tilt = { x: e.tiltX || 0, y: e.tiltY || 0 }; g.touches.clear(); g.two = null; if (g.orbit) { g.orbit = false; nav({ end: true }) } if (finger === 'draw') { setFinger('off'); flash('Stylet vu : un doigt seul ne fait plus rien (paume ignorée). Deux doigts manient la vue ; bouton ☝️ pour changer.', 5000) } }   // le stylet dessine, deux doigts manient l'espace
    g.drawing = true; ptr(where(e.clientX, e.clientY), true, pen ? e.pressure || 0.5 : -1)
  }
  const onMove = (e: React.PointerEvent) => {
    if (asFinger(e)) {
      const t = g.touches.get(e.pointerId); if (!t) return
      const dx = e.clientX - t.x, dy = e.clientY - t.y; t.x = e.clientX; t.y = e.clientY
      if (Math.hypot(t.x - t.x0, t.y - t.y0) > 14) g.gest.moved = true
      const v = where(e.clientX, e.clientY)
      if (g.touches.size === 1 && !g.multi) {
        if (mode === 'mouse') {
          if (g.hold === 'orbit') nav({ yaw: dx * 0.006, pitch: dy * 0.006 })
          else { g.cur = moveCursor(g.cur, dx, dy, v.w, aspect); ptr(g.cur, g.hold === 'draw') }
        } else if (g.drawing) ptr(v, true)
        else if (g.orbit) nav({ yaw: dx * 0.006, pitch: dy * 0.006 })
      } else if (g.touches.size === 2 && g.two && g.gest.moved) {   // tant que les doigts n'ont pas bougé, c'est peut-être un toucher (annuler) : la vue attend
        const [a, b] = [...g.touches.values()], k = twoFinger(g.two.a, g.two.b, a, b)
        // zoom et rotation ne s'engagent qu'après un vrai écart : déplacer la vue ne la fait ni zoomer ni pivoter
        g.two.spread *= k.scale; g.two.twist += k.twist
        if (!g.two.zooming && Math.abs(g.two.spread - 1) > 0.06) g.two.zooming = true
        if (!g.two.turning && Math.abs(g.two.twist) > 0.14) g.two.turning = true
        const c = mode === 'mouse' ? g.cur : where(k.cx, k.cy)
        nav({ dx: k.dx / v.w, dy: k.dy / v.w, s: g.two.zooming ? k.scale : 1, r: g.two.turning ? k.twist : 0, cx: c.x, cy: c.y })
        g.two.a = { x: a.x, y: a.y }; g.two.b = { x: b.x, y: b.y }
      }
      return
    }
    // stylet ou souris : posé, il trace ; en survol, il montre le curseur sur le PC
    if (e.pointerType === 'pen') { g.tilt = { x: e.tiltX || 0, y: e.tiltY || 0 }; g.penAt = performance.now() }   // le ruban penche comme le stylet
    if (g.drawing && e.pointerType === 'pen') {
      const all = e.nativeEvent.getCoalescedEvents?.() ?? []
      if (all.length > 1) { for (const c of all) ptr(where(c.clientX, c.clientY), true, c.pressure || 0.5); return }
    }
    ptr(where(e.clientX, e.clientY), g.drawing, g.drawing && e.pointerType === 'pen' ? e.pressure || 0.5 : -1)
  }
  const onUp = (e: React.PointerEvent) => {
    if (asFinger(e)) {
      const t = g.touches.get(e.pointerId); if (!t) return
      g.touches.delete(e.pointerId)
      if (e.type === 'pointercancel') g.gest.moved = true          // toucher interrompu par l'appareil (paume, stylet qui approche) : pas un geste
      if (!g.touches.size && g.gest.n >= 2) {
        // deux doigts posés puis levés sans bouger : annuler ; trois : refaire. Jamais juste après le stylet (paume posée).
        if (!g.gest.moved && performance.now() - g.gest.t0 < 400 && performance.now() - g.penAt > 600) {
          const redo = g.gest.n >= 3; cmd(redo ? 'redo' : 'undo'); flash(redo ? '↷ Refait (trois doigts).' : '↶ Annulé (deux doigts).', 1200); navigator.vibrate?.(8)
        }
        g.gest.n = 0
      }
      // toucher bref et immobile d'un seul doigt : choisir l'objet dessous
      const tap = e.type === 'pointerup' && !g.multi && performance.now() - t.t0 < 280 && Math.hypot(t.x - t.x0, t.y - t.y0) < 12
      const v = mode === 'mouse' ? g.cur : where(e.clientX, e.clientY)
      if (g.drawing) { g.drawing = false; ptr(v, false, -1, tap) }
      if (g.orbit) { g.orbit = false; if (!tap) nav({ end: true }) }
      if (g.two && g.touches.size < 2) { g.two = null; nav({ end: true }) }
      if (tap) {
        send({ t: 'tap', x: v.x, y: v.y })
        // second toucher au même endroit : le plan de dessin vient se poser sur l'objet qu'on vient de choisir
        const now = performance.now(), l = g.lastTap, twice = now - l.t < 400 && Math.hypot(e.clientX - l.x, e.clientY - l.y) < 30
        g.lastTap = { t: twice ? 0 : now, x: e.clientX, y: e.clientY }
        if (twice) { cmd('onobj'); flash("Plan de dessin posé au centre de l'objet.") }
      }
      return
    }
    if (e.pointerType === 'pen') g.penDown = false
    if (g.drawing) { g.drawing = false; ptr(where(e.clientX, e.clientY), false) }
    g.erasing = false
  }

  // ───────── écran d'appairage ─────────
  if (state !== 'on') return (
    <div style={page}>
      <form onSubmit={(e) => { e.preventDefault(); void join() }} style={{ margin: 'auto', width: 'min(420px, calc(100vw - 32px))', display: 'flex', flexDirection: 'column', gap: 14 }}>
        <strong style={{ color: '#00f0ff', textTransform: 'uppercase', letterSpacing: 1, fontSize: 16 }}>📲 Télécommande</strong>
        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5, color: '#bbb' }}>
          Cet appareil devient la <b>tablette de dessin</b>, la <b>souris</b> ou la <b>commande</b> de l'Esquisse spatiale ouverte sur ton PC.<br />
          Sur le PC : ouvre l'Esquisse spatiale, clique <b>📲 Télécommande</b>, puis scanne le QR code qui s'affiche, ou tape ici son code à six chiffres.
        </p>
        <p style={{ margin: 0, fontSize: 12, lineHeight: 1.45, color: '#8d8d99' }}>
          Si le navigateur demande l'accès au <b>micro</b>, accepte : rien n'est écouté ni enregistré. Sans cet accord, il cache l'adresse de cet appareil sur le Wi-Fi et le PC ne peut pas le trouver.
        </p>
        <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" aria-label="Code à six chiffres affiché sur le PC" placeholder="000000"
          style={{ fontSize: 34, letterSpacing: 8, textAlign: 'center', padding: 12, borderRadius: 12, border: '1px solid rgba(255,255,255,0.25)', background: 'rgba(255,255,255,0.08)', color: '#fff', fontVariantNumeric: 'tabular-nums' }} />
        <button type="submit" disabled={code.length !== 6 || state === 'waiting'} style={{ ...btn, padding: 14, fontSize: 16, background: '#00f0ff', color: '#04121a', opacity: code.length === 6 && state !== 'waiting' ? 1 : 0.45 }}>
          {state === 'waiting' ? 'Liaison en cours…' : 'Relier au PC'}
        </button>
        <div role="status" style={{ minHeight: 20, fontSize: 13, color: '#ff8a8a', lineHeight: 1.4 }}>{note}</div>
        <AtelierMenu />
      </form>
    </div>
  )

  // ───────── télécommande ─────────
  // Téléphone couché : le cadre prend toute la hauteur, les boutons vont dans deux colonnes. À gauche (pour un
  // droitier) ce qui se tient ou se tape du pouce de la main qui porte l'appareil ; à droite, les réglages.
  // Téléphone debout : une barre en haut, deux rangées en bas, le cadre au milieu.
  const rect = padRect(box.w, box.h, aspect)
  const room = box.h - rect.y - rect.h                       // place libre sous le cadre
  const tip = mode === 'tablet'
    ? "Le cadre montre l'écran du PC. Le stylet dessine : appuyer épaissit le trait, effleurer l'affine ; bouton du stylet tenu, ou « 🧽 Tenir : gomme » : il efface. Deux doigts : déplacer, zoomer, pivoter. Deux doigts posés brièvement : annuler ; trois : refaire. Toucher bref : choisir un objet, le plan de dessin se pose dessus. Dès que le stylet sert, un doigt seul ne fait plus rien (la paume ne bouge pas la vue) ; le bouton ☝️ le change."
    : 'Glisse un doigt : le curseur bouge sur le PC. Toucher bref : choisir l\'objet sous le curseur. Deux doigts : déplacer, zoomer, pivoter. Deux doigts posés brièvement : annuler ; trois : refaire.'
  const small: React.CSSProperties = wide ? cell : { ...btn, minWidth: 44, padding: '8px 10px', fontSize: 17 }
  const lab = (icon: string, text: string) => wide ? <><span style={{ fontSize: 19, lineHeight: 1 }}>{icon}</span>{text}</> : icon

  const tabs = (
    <div role="tablist" aria-label="Usage de cet appareil" style={{ display: wide ? 'contents' : 'flex', gap: 6 }}>
      {MODES.map((m, i) => <button key={m.id} role="tab" aria-selected={mode === m.id} aria-label={m.label} onClick={() => switchMode(m.id)} style={{ ...(wide ? cell : { ...btn, whiteSpace: 'nowrap' }), ...(wide && !short && i === 2 ? { gridColumn: 'span 2' } : null), ...(mode === m.id ? on : null) }}>
        {wide ? lab(m.icon, m.short) : mode === m.id ? `${m.icon} ${m.short}` : m.icon}
      </button>)}
    </div>
  )
  const settings = <>
    <button onClick={() => void toggleGyro()} aria-pressed={gyro} aria-label="Gyroscope en continu" title="La vue du PC suit l'inclinaison de cet appareil : à plat = dessus, debout = face" style={{ ...small, ...(gyro ? warm : null) }}>{lab('📱', 'Gyro')}</button>
    {wide && mode === 'tablet' && <button onClick={nextFinger} aria-label={`Un doigt seul : ${FINGER[finger].word}`} title="Ce que fait un doigt seul sur le cadre : dessiner, tourner la vue, ou rien (paume ignorée)" style={{ ...small, ...(finger === 'orbit' ? warm : null) }}>{lab('☝️', FINGER[finger].word)}</button>}
    {canFull && <button onClick={toggleFull} aria-pressed={full} aria-label={full ? 'Quitter le plein écran' : 'Plein écran'} style={{ ...small, ...(full ? on : null) }}>{lab('⛶', 'Écran')}</button>}
    <button onClick={() => setHelp(true)} aria-label="Aide" style={small}>{lab('?', 'Aide')}</button>
    <button onClick={() => wire.current?.close()} aria-label="Quitter" style={small}>{lab('✕', 'Quitter')}</button>
  </>
  const four: React.CSSProperties = { ...btn, flex: 1, minWidth: 0, padding: '8px 4px' }
  // profondeur du plan de dessin : la valeur vient du PC (`hello`), sauf pendant qu'on tire le curseur
  const z = zLocal ?? hello?.depth ?? 0
  const planeEl = <>
    <div role="group" aria-label="Profondeur du plan de dessin" style={{ display: 'flex', gap: 6 }}>
      <button onClick={() => cmd('depth', -1)} aria-label="Reculer le plan de dessin" style={{ ...four, flex: '0 0 30px', padding: 0, color: '#ffd200', fontSize: 16, ...(wide ? { minHeight: 38 } : null) }}>◂</button>
      <button onClick={() => setDepth(0)} aria-label={`Plan de dessin à ${fmtZ(z)} : le remettre au centre`} title="Profondeur du plan de dessin. Toucher : le remettre au centre." style={{ ...(wide ? { ...cell, flex: 1, minHeight: 38, fontSize: 13 } : four), color: z ? '#ffd200' : '#fff', fontVariantNumeric: 'tabular-nums' }}>{fmtZ(z)}</button>
      <button onClick={() => cmd('depth', 1)} aria-label="Avancer le plan de dessin" style={{ ...four, flex: '0 0 30px', padding: 0, color: '#ffd200', fontSize: 16, ...(wide ? { minHeight: 38 } : null) }}>▸</button>
    </div>
    {!(wide && short) && <input type="range" min={-3} max={3} step={0.05} value={z} onChange={(e) => setDepth(+e.target.value)} aria-label="Profondeur du plan de dessin : à gauche plus loin, à droite plus près" style={{ width: '100%', minWidth: 0, height: 32, flexShrink: 0, margin: 0, accentColor: '#ffd200', touchAction: 'pan-y' }} />}
  </>
  const undoEl = (
    <div style={{ display: 'flex', gap: 6 }}>
      <button onClick={() => cmd('undo')} aria-label="Annuler" style={{ ...four, fontSize: 20 }}>↶</button>
      <button onClick={() => cmd('redo')} aria-label="Refaire" style={{ ...four, fontSize: 20 }}>↷</button>
    </div>
  )
  // les outils du PC, sous le pouce : couché, une grille de deux colonnes ; debout, une bande qui défile
  const toolsEl = (
    <div role="toolbar" aria-label="Outil" style={wide ? { display: 'grid', gridTemplateColumns: short ? '1fr 1fr 1fr' : '1fr 1fr', gap: 6 } : { display: 'flex', gap: 6, overflowX: 'auto' }}>
      {(hello?.tools ?? []).map((t) => <button key={t.id} onClick={() => { cmd('tool', t.id); flash(`Outil : ${t.label}.`, 1200) }} aria-pressed={hello?.tool === t.id} aria-label={t.label} style={{ ...cell, minHeight: wide && short ? 36 : 42, ...(wide ? null : { flex: '0 0 58px' }), ...(hello?.tool === t.id ? on : null) }}><span style={{ fontSize: 18, lineHeight: 1 }}>{t.icon}</span>{!(wide && short) && t.label}</button>)}
    </div>
  )
  const locked = (what: Held) => latched && g.held?.what === what
  const side = wide && short                                  // gomme et orientation côte à côte : libellés courts
  const steerBtn = (
    <button onPointerDown={grab('steer')} aria-pressed={steer} aria-label="Orienter le plan de dessin" title="Tiens ce bouton et tourne ou penche l'appareil : le plan de dessin du PC suit. Relâche : il reste où il est. Un toucher bref le verrouille."
      style={{ ...btn, ...big, ...(steer ? { ...warm, background: 'rgba(255,210,0,0.18)' } : null) }}>{locked('steer') ? (side ? '🔒 Fixer' : '🔒 Verrouillé : tourne ou penche, touche pour fixer') : steer ? (side ? '🧭 Relâche' : '🧭 Tourne ou penche… relâche pour fixer') : side ? '🧭 Orienter' : '🧭 Tenir : orienter le plan'}</button>
  )
  const rubBtn = (
    <button onPointerDown={grab('erase')} aria-pressed={rub} aria-label="Gomme tant que le bouton est tenu" title="Tiens ce bouton : le stylet ou le doigt efface au lieu de tracer. Un toucher bref le verrouille."
      style={{ ...btn, ...big, minHeight: 48, ...(rub ? { borderColor: '#ff5050', color: '#ff8a8a', background: 'rgba(255,80,80,0.18)' } : null) }}>{locked('erase') ? (side ? '🔒 Gomme' : '🔒 Gomme : touche pour arrêter') : rub ? '🧽 Efface…' : side ? '🧽 Gomme' : '🧽 Tenir : gomme'}</button>
  )
  const holds = mode === 'mouse' && <>
    <button onPointerDown={grab('draw')} aria-pressed={hold === 'draw'} aria-label="Tracer" style={{ ...btn, ...big, ...(hold === 'draw' ? on : null) }}>{locked('draw') ? '🔒 Trace : touche pour arrêter' : '✏️ Tenir : tracer'}</button>
    <button onPointerDown={grab('orbit')} aria-pressed={hold === 'orbit'} aria-label="Tourner la vue" style={{ ...btn, ...big, ...(hold === 'orbit' ? warm : null) }}>{locked('orbit') ? '🔒 Tourne : touche pour arrêter' : '🔄 Tenir : tourner'}</button>
  </>
  // symétrie du dessin et vues mémorisées : l'état vient du PC (`hello`), les boutons ne font qu'envoyer la demande
  const sym = hello?.sym ?? 'none', symN = hello?.symN ?? 6, nViews = hello?.views ?? 0
  const symName = sym === 'none' ? 'aucune' : sym === 'mirror' ? 'miroir' : `radiale × ${symN}`
  const nextSym = () => { const s = SYM_NEXT[sym]; cmd('sym', s); flash(s === 'none' ? 'Symétrie coupée.' : s === 'mirror' ? 'Symétrie miroir : chaque trait a son reflet.' : `Symétrie radiale : chaque trait est répété ${symN} fois.`) }
  const memorize = () => { if (nViews >= MAX_VIEWS) return flash(`Déjà ${MAX_VIEWS} vues mémorisées : oublies-en une dans « Commande ».`, 4000); cmd('mem'); flash(`Vue ${nViews + 1} mémorisée.`) }
  const goView = (i: number) => { cmd('view', i); g.viewIdx = i; flash(`Vue ${i + 1} sur ${nViews}.`) }
  const nextView = () => { if (nViews) goView((g.viewIdx + 1) % nViews) }
  const strokeEl = <>
    <Group label="Couleur">
      {(hello?.swatches ?? []).map((c) => <button key={c} onClick={() => cmd('color', c)} aria-label={`Couleur ${c}`} aria-pressed={hello?.color === c} style={{ ...btn, minHeight: 48, background: c, borderColor: hello?.color === c ? '#fff' : 'rgba(255,255,255,0.25)', borderWidth: hello?.color === c ? 3 : 1 }} />)}
      <label style={{ ...btn, ...key, minHeight: 48, position: 'relative', boxSizing: 'border-box' }}>Autre<input type="color" value={hello?.color ?? '#00f0ff'} onChange={(e) => cmd('color', e.target.value)} aria-label="Autre couleur" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0 }} /></label>
    </Group>
    <div role="group" aria-label="Épaisseur">
      <div style={{ color: '#00f0ff', fontSize: 11, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6 }}>Épaisseur — {hello?.size ?? 8}</div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <button onClick={() => cmd('size', Math.max(1, (hello?.size ?? 8) - 1))} aria-label="Trait plus fin" style={{ ...btn, minWidth: 52, fontSize: 20 }}>−</button>
        <input type="range" min={1} max={40} value={hello?.size ?? 8} onChange={(e) => cmd('size', +e.target.value)} aria-label="Épaisseur du trait" style={{ flex: 1, minWidth: 0, height: 44, accentColor: '#00f0ff' }} />
        <button onClick={() => cmd('size', Math.min(40, (hello?.size ?? 8) + 1))} aria-label="Trait plus épais" style={{ ...btn, minWidth: 52, fontSize: 20 }}>+</button>
      </div>
    </div>
    <Group label="Section du trait">
      {(hello?.sections ?? []).map((c) => <button key={c.id} onClick={() => cmd('section', c.id)} aria-pressed={hello?.section === c.id} style={{ ...btn, ...key, minHeight: 48, ...(hello?.section === c.id ? on : null) }}>{c.label}</button>)}
    </Group>
    <Group label="Matière">
      {(hello?.mats ?? []).map((c) => <button key={c.id} onClick={() => cmd('mat', c.id)} aria-pressed={hello?.mat === c.id} style={{ ...btn, ...key, minHeight: 48, ...(hello?.mat === c.id ? on : null) }}>{c.label}</button>)}
    </Group>
  </>
  const symBtn = (
    <button onClick={nextSym} aria-pressed={sym !== 'none'} aria-label={`Symétrie : ${symName}`} title="Symétrie du dessin : aucune, miroir, radiale" style={{ ...(wide ? cell : four), ...(sym !== 'none' ? on : null) }}>{wide ? lab(sym === 'radial' ? '✳️' : '🪞', sym === 'none' ? 'Sym.' : sym === 'mirror' ? 'Miroir' : `× ${symN}`) : sym === 'none' ? '🪞 Sym.' : sym === 'mirror' ? '🪞 Miroir' : `✳️ × ${symN}`}</button>
  )
  const paletteBtn = (
    <button onClick={() => setPalette(true)} aria-label="Réglages du trait" title="Couleur, épaisseur, section et matière du trait" style={wide ? cell : four}>{wide ? <><span style={{ width: 18, height: 18, borderRadius: 9, boxSizing: 'border-box', background: hello?.color ?? '#00f0ff', border: '2px solid rgba(255,255,255,0.85)' }} />Couleur</> : <><span style={{ display: 'inline-block', width: 12, height: 12, borderRadius: 6, background: hello?.color ?? '#00f0ff', marginRight: 5 }} />Couleur</>}</button>
  )
  // plan de travail, là où tombe le trait : l'état vient du PC ; en « auto » il dit lequel des trois plans est en vigueur
  const wp = hello?.wp ?? 'screen', wpText = wp === 'auto' ? `Auto · ${AX_LABEL[hello?.wax ?? 3]}` : WP_LABEL[wp]
  const wpBtn = (
    <button onClick={() => cmd('wplane', 'next')} aria-label={`Plan de travail : ${wpText}. Passer au suivant`} title="Plan de travail, là où tombe le trait : automatique (le plan droit du dessin qui regarde la vue), sol, face, côté, ou face à l'écran"
      style={{ ...(wide ? { ...cell, gridColumn: 'span 2', flexDirection: 'row', gap: 6, fontSize: 12, minHeight: 38 } : four), borderColor: '#ffd200', color: '#ffd200' }}>▦ {wpText}</button>
  )
  // pavé d'orbite : glisser dessus tourne la vue du PC, sans passer par le cadre de dessin (ni par la paume qui s'y pose)
  const padDown = (e: React.PointerEvent<HTMLDivElement>) => { e.stopPropagation(); if (g.pad || g.penDown) return; try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* pointeur déjà relâché */ } g.pad = { id: e.pointerId, x: e.clientX, y: e.clientY }; setPadOn(true) }
  const padMove = (e: React.PointerEvent<HTMLDivElement>) => { e.stopPropagation(); const p = g.pad; if (!p || p.id !== e.pointerId || g.penDown) return; nav({ yaw: (e.clientX - p.x) * 0.006, pitch: (e.clientY - p.y) * 0.006 }); p.x = e.clientX; p.y = e.clientY }
  const padUp = (e: React.PointerEvent<HTMLDivElement>) => { e.stopPropagation(); if (g.pad?.id !== e.pointerId) return; g.pad = null; setPadOn(false); nav({ end: true }) }   // en lâchant près d'une vue droite, le PC s'y pose
  const orbEl = mode === 'tablet' && (
    <div role="application" aria-label="Pavé d'orbite : glisser pour tourner la vue du PC" onPointerDown={padDown} onPointerMove={padMove} onPointerUp={padUp} onPointerCancel={padUp}
      style={{ position: 'absolute', [flip ? 'right' : 'left']: 6, bottom: 6, width: ORB, height: ORB, borderRadius: ORB / 2, boxSizing: 'border-box', zIndex: 2, touchAction: 'none', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2, fontSize: 10, fontWeight: 600,
        border: `2px solid ${padOn ? '#ffaa3c' : 'rgba(0,240,255,0.7)'}`, background: padOn ? 'rgba(255,170,60,0.28)' : 'rgba(10,12,18,0.78)', color: padOn ? '#ffaa3c' : '#cfeff5' }}>
      <span style={{ fontSize: 24, lineHeight: 1 }}>🔄</span>Tourner
    </div>
  )
  const viewBtns = <>
    <button onClick={memorize} aria-label="Mémoriser la vue" title="Mémoriser la vue en cours (orientation, position et zoom)" style={wide ? cell : four}>{wide ? lab('📌', 'Mémo') : '📌 Mémo'}</button>
    <button onClick={nextView} disabled={!nViews} aria-label="Vue mémorisée suivante" title="Passer à la vue mémorisée suivante" style={{ ...(wide ? cell : four), opacity: nViews ? 1 : 0.4 }}>{wide ? lab('👁', nViews ? `Vue ${(g.viewIdx + 1) % nViews + 1}/${nViews}` : 'Vue') : nViews ? `👁 Vue ${(g.viewIdx + 1) % nViews + 1}/${nViews}` : '👁 Vue'}</button>
  </>
  // couché : les plans de dessin et le cadrage, sans passer par « Commande »
  const planeBtns = <>
    {PLANES.map(([id, label]) => <button key={id} onClick={() => { cmd('plane', id); flash(`Plan de dessin : ${label}.`, 1200) }} aria-label={`Plan de dessin : ${label}`} style={cell}>{label}</button>)}
    <button onClick={() => cmd('fit')} aria-label="Tout voir" style={cell}>{lab('⤢', 'Tout voir')}</button>
    <button onClick={() => cmd('recenter')} aria-label="Recentrer la vue" style={cell}>{lab('⊙', 'Centre')}</button>
  </>
  // un objet est choisi sur le PC : ce qu'on peut lui faire, au pied du cadre
  const chip: React.CSSProperties = { ...btn, minHeight: 40, padding: '6px 10px', fontSize: 12, background: 'rgba(10,12,18,0.9)', whiteSpace: 'nowrap' }
  const stop = (e: React.SyntheticEvent) => e.stopPropagation()
  const tight = rect.w - ORB < 540                           // cadre étroit : libellés courts
  const selEl = hello?.sel && mode !== 'pad' && (
    <div role="group" aria-label="Objet choisi" onPointerDown={stop} onPointerMove={stop} onPointerUp={stop} style={{ position: 'absolute', left: rect.x + rect.w / 2 + (mode === 'tablet' ? (flip ? -ORB : ORB) / 2 : 0), top: Math.max(0, rect.y + rect.h - 50), transform: 'translateX(-50%)', display: 'flex', gap: 6, zIndex: 2, maxWidth: '100%' }}>
      <button onClick={() => { cmd('raise'); flash('Tracé élevé : sa copie est montée, reliée par des montants. Touche encore pour un étage de plus.', 3500) }} aria-label="Élever le trait choisi" title="Sa copie monte à la hauteur du plan horizontal, reliée par des montants aux bouts et aux coins" style={{ ...chip, borderColor: '#ffd200', color: '#ffd200' }}>⬆ Élever</button>
      <button onClick={() => { cmd('onobj'); flash("Plan de travail posé au centre de l'objet.") }} aria-label="Poser le plan de dessin au centre de l'objet" style={chip}>🎯 {tight ? 'Plan' : 'Plan au centre'}</button>
      <button onClick={() => { cmd('apply'); flash("L'objet prend la couleur, la matière et l'épaisseur du trait.") }} aria-label="Donner à l'objet les réglages du trait" style={chip}>🎨 {tight ? 'Trait' : 'Lui donner le trait'}</button>
      <button onClick={() => cmd('delete')} aria-label="Supprimer l'objet choisi" style={{ ...chip, color: '#ff8a8a' }}>🗑{tight ? '' : ' Supprimer'}</button>
    </div>
  )
  const fingerBtn = mode === 'tablet' && <button onClick={nextFinger} aria-label={`Un doigt seul : ${FINGER[finger].word}`} style={{ ...btn, minHeight: 56, ...(finger === 'orbit' ? warm : null) }}>☝️ {FINGER[finger].word}</button>

  const surfaceEl = (
    <div ref={surface} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} aria-label={mode === 'tablet' ? "Surface de dessin : le cadre est l'écran du PC" : 'Pavé tactile'}
      style={{ flex: 1, position: 'relative', touchAction: 'none', minWidth: 0, minHeight: 0, background: mode === 'mouse' ? 'rgba(255,255,255,0.04)' : 'transparent' }}>
      {view && <img src={view} alt="Aperçu de la scène du PC" draggable={false} style={{ position: 'absolute', left: rect.x, top: rect.y, width: rect.w, height: rect.h, borderRadius: 6, pointerEvents: 'none', opacity: mode === 'tablet' ? 1 : 0.6 }} />}
      {scene && <video ref={bindVideo} muted autoPlay playsInline aria-label="Scène du PC en direct" style={{ position: 'absolute', left: rect.x, top: rect.y, width: rect.w, height: rect.h, objectFit: 'fill', borderRadius: 6, pointerEvents: 'none', background: '#0a0c12', opacity: videoOn ? (mode === 'tablet' ? 1 : 0.6) : 0 }} />}
      {mode === 'tablet' && <canvas ref={inkRef} width={Math.round(rect.w * 2)} height={Math.round(rect.h * 2)} style={{ position: 'absolute', left: rect.x, top: rect.y, width: rect.w, height: rect.h, pointerEvents: 'none' }} />}
      {mode === 'tablet' && <div style={{ position: 'absolute', left: rect.x, top: rect.y, width: rect.w, height: rect.h, boxSizing: 'border-box', border: `1px solid ${steer ? '#ffd200' : 'rgba(0,240,255,0.6)'}`, borderRadius: 6, background: view ? 'transparent' : 'rgba(0,240,255,0.05)', pointerEvents: 'none' }} />}
      {/* le rappel ne s'affiche que s'il tient sous le cadre : il ne passe jamais par-dessus le dessin */}
      {selEl}{orbEl}
      {room >= 64 && <div style={{ position: 'absolute', left: ORB + 14, right: ORB + 14, top: rect.y + rect.h + 8, fontSize: 11, lineHeight: 1.4, color: '#8d8d99', pointerEvents: 'none', textAlign: 'center' }}>{tip}</div>}
    </div>
  )
  const padEl = (
    <div style={{ flex: 1, minWidth: 0, overflowY: 'auto', padding: 12, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <Group label="Outil">
        {(hello?.tools ?? []).map((t) => <button key={t.id} onClick={() => cmd('tool', t.id)} aria-pressed={hello?.tool === t.id} style={{ ...btn, ...key, ...(hello?.tool === t.id ? on : null) }}><span style={{ fontSize: 22 }}>{t.icon}</span>{t.label}</button>)}
      </Group>
      <Group label="Corriger">
        <button onClick={() => cmd('undo')} style={{ ...btn, ...key }}><span style={{ fontSize: 22 }}>↶</span>Annuler</button>
        <button onClick={() => cmd('redo')} style={{ ...btn, ...key }}><span style={{ fontSize: 22 }}>↷</span>Refaire</button>
        <button onClick={() => cmd('delete')} style={{ ...btn, ...key, color: '#ff8a8a' }}><span style={{ fontSize: 22 }}>🗑</span>Objet choisi</button>
      </Group>
      {strokeEl}
      <Group label={`Plan de travail (où tombe le trait) — ${wpText}`}>
        {(Object.keys(WP_LABEL) as Hello['wp'][]).map((id) => <button key={id} onClick={() => cmd('wplane', id)} aria-pressed={wp === id} style={{ ...btn, ...key, ...(wp === id ? on : null) }}>{WP_LABEL[id]}</button>)}
      </Group>
      <Group label="Vue et position du plan">
        {PLANES.map(([id, label]) => <button key={id} onClick={() => cmd('plane', id)} style={{ ...btn, ...key }}>{label}</button>)}
        <button onClick={() => cmd('depth', -1)} style={{ ...btn, ...key }}><span style={{ fontSize: 22 }}>−</span>Reculer</button>
        <button onClick={() => cmd('depth', 1)} style={{ ...btn, ...key }}><span style={{ fontSize: 22 }}>+</span>Avancer</button>
        <button onClick={() => cmd('onobj')} title="Le plan passe par le centre de l'objet choisi" style={{ ...btn, ...key }}><span style={{ fontSize: 22 }}>🎯</span>Sur l'objet</button>
      </Group>
      <Group label={`Symétrie du dessin — ${symName}`}>
        <button onClick={() => cmd('sym', 'none')} aria-pressed={sym === 'none'} style={{ ...btn, ...key, ...(sym === 'none' ? on : null) }}><span style={{ fontSize: 22 }}>∅</span>Aucune</button>
        <button onClick={() => cmd('sym', 'mirror')} aria-pressed={sym === 'mirror'} style={{ ...btn, ...key, ...(sym === 'mirror' ? on : null) }}><span style={{ fontSize: 22 }}>🪞</span>Miroir</button>
        <button onClick={() => cmd('sym', 'radial')} aria-pressed={sym === 'radial'} style={{ ...btn, ...key, ...(sym === 'radial' ? on : null) }}><span style={{ fontSize: 22 }}>✳️</span>Radiale</button>
        {sym === 'radial' && <>
          <button onClick={() => cmd('symn', Math.max(2, symN - 1))} aria-label="Moins de répétitions" style={{ ...btn, ...key }}><span style={{ fontSize: 22 }}>−</span>× {symN}</button>
          <button onClick={() => cmd('symn', Math.min(24, symN + 1))} aria-label="Plus de répétitions" style={{ ...btn, ...key }}><span style={{ fontSize: 22 }}>+</span>× {symN}</button>
        </>}
      </Group>
      <Group label={`Vues mémorisées — ${nViews}`}>
        <button onClick={memorize} style={{ ...btn, ...key }}><span style={{ fontSize: 22 }}>📌</span>Mémoriser</button>
        {Array.from({ length: nViews }, (_, i) => <button key={i} onClick={() => goView(i)} style={{ ...btn, ...key }}><span style={{ fontSize: 22 }}>👁</span>Vue {i + 1}</button>)}
        {nViews > 0 && <button onClick={() => { cmd('forget', nViews - 1); flash(`Vue ${nViews} oubliée.`) }} aria-label="Oublier la dernière vue" style={{ ...btn, ...key, color: '#ff8a8a' }}><span style={{ fontSize: 22 }}>🗑</span>Dernière</button>}
      </Group>
      <Group label="Vue">
        <button onClick={() => cmd('zoom', 0.8)} aria-label="Dézoomer" style={{ ...btn, ...key }}><span style={{ fontSize: 22 }}>−</span>Zoom</button>
        <button onClick={() => cmd('zoom', 1.25)} aria-label="Zoomer" style={{ ...btn, ...key }}><span style={{ fontSize: 22 }}>+</span>Zoom</button>
        <button onClick={() => cmd('fit')} style={{ ...btn, ...key }}><span style={{ fontSize: 22 }}>⤢</span>Tout voir</button>
        <button onClick={() => cmd('recenter')} style={{ ...btn, ...key }}><span style={{ fontSize: 22 }}>⊙</span>Recentrer</button>
        <button onClick={() => cmd('orbit', [-STEP, 0])} aria-label="Tourner à gauche" style={{ ...btn, ...key, fontSize: 22 }}>←</button>
        <button onClick={() => cmd('orbit', [0, -STEP])} aria-label="Basculer vers le haut" style={{ ...btn, ...key, fontSize: 22 }}>↑</button>
        <button onClick={() => cmd('orbit', [0, STEP])} aria-label="Basculer vers le bas" style={{ ...btn, ...key, fontSize: 22 }}>↓</button>
        <button onClick={() => cmd('orbit', [STEP, 0])} aria-label="Tourner à droite" style={{ ...btn, ...key, fontSize: 22 }}>→</button>
      </Group>
    </div>
  )
  const overlays = <>
    {note && <div role="status" style={{ position: 'absolute', top: wide ? 8 : 62, left: '50%', transform: 'translateX(-50%)', zIndex: 4, maxWidth: '80%', padding: '6px 12px', borderRadius: 8, background: 'rgba(20,18,4,0.92)', border: '1px solid rgba(255,210,0,0.5)', fontSize: 12, color: '#ffd200', pointerEvents: 'none' }}>{note}</div>}
    {palette && (
      <div role="dialog" aria-label="Réglages du trait" onClick={() => setPalette(false)} style={{ position: 'absolute', inset: 0, zIndex: 5, background: 'rgba(7,8,13,0.9)', overflowY: 'auto', padding: 14, display: 'flex' }}>
        <div onClick={(e) => e.stopPropagation()} style={{ margin: 'auto', width: 'min(560px, 100%)', display: 'flex', flexDirection: 'column', gap: 12 }}>
          {strokeEl}
          <button onClick={() => setPalette(false)} style={{ ...btn, ...on }}>Fermer</button>
        </div>
      </div>
    )}
    {help && (
      <div role="dialog" aria-label="Aide de la télécommande" onClick={() => setHelp(false)} style={{ position: 'absolute', inset: 0, zIndex: 5, background: 'rgba(7,8,13,0.94)', overflowY: 'auto', padding: 20, display: 'flex' }}>
        <div style={{ margin: 'auto', maxWidth: 520, fontSize: 14, lineHeight: 1.55, color: '#ddd' }}>
          <strong style={{ color: '#00f0ff', textTransform: 'uppercase', letterSpacing: 1 }}>{MODES.find((m) => m.id === mode)?.label}</strong>
          {mode !== 'pad' && <p style={{ margin: '8px 0' }}>{tip}</p>}
          <p style={{ margin: '8px 0' }}><b>↶ ↷</b> annuler, refaire (ou deux doigts, trois doigts posés brièvement). <b>◂ Plan ▸</b> et son curseur : reculer ou avancer le plan de dessin ; toucher la valeur le remet au centre. Commencer un trait sur un trait déjà posé, ou le toucher : le plan vient s'y poser. <b>🧭 Tenir</b> : tant que le bouton est tenu, tourner ou pencher l'appareil oriente le plan ; relâcher le fixe. Un toucher bref le <b>verrouille</b> : il reste enclenché jusqu'au toucher suivant.</p>
          <p style={{ margin: '8px 0' }}><b>🪞 Symétrie</b> : aucune, miroir, puis radiale ; elle vaut pour les traits qui suivent. <b>📌 Mémo</b> garde la vue en cours, <b>👁 Vue</b> passe à la vue mémorisée suivante. Le détail (répétitions, oublier une vue) est dans « Commande ».</p>
          <p style={{ margin: '8px 0' }}><b>📱 Gyro</b> : la vue suit l'appareil en continu. <b>⛶</b> plein écran : l'affichage ne pivote plus. Téléphone couché : le cadre est plus grand.</p>
          <p style={{ margin: '8px 0' }}><b>Couleur</b> : couleur, épaisseur, section et matière des traits suivants. Les <b>outils</b> du PC sont dans la colonne (ou la bande) des boutons. <b>🧽 Tenir : gomme</b> : tant qu'il est tenu, le stylet efface. Un objet touché affiche au pied du cadre <b>⬆ Élever</b>, <b>Plan au centre</b>, <b>Lui donner le trait</b> et <b>Supprimer</b>.</p>
          <p style={{ margin: '8px 0' }}><b>🔄 Tourner</b> (le rond au coin du cadre) : glisser dessus tourne la vue, la paume posée sur le cadre n'y change rien. <b>▦ Plan de travail</b> : là où tombe le trait. En <b>Auto</b>, c'est le plan droit du dessin (sol, face ou côté) qui regarde la vue : pas besoin de tourner pile, le trait reste droit. Pour monter : trace au sol vu de dessus, tourne vers la face, commence le trait sur un coin, il part à la verticale de ce coin. <b>⬆ Élever</b> fait monter d'un coup la copie d'un tracé, avec ses montants.</p>
          {wide && <button onClick={(e) => { e.stopPropagation(); swapSides() }} aria-pressed={flip} aria-label="Inverser les côtés : gaucher ou droitier" style={{ ...btn, marginTop: 6 }}>⇄ Échanger les deux colonnes de boutons</button>}
          <p style={{ margin: '12px 0 0', color: '#8d8d99', fontSize: 12 }}>Touche l'écran pour fermer.</p>
        </div>
      </div>
    )}
  </>

  if (wide) return (
    <div style={{ ...page, flexDirection: flip ? 'row-reverse' : 'row' }} onContextMenu={(e) => e.preventDefault()}>
      {/* d'un côté ce qui dessine (annuler, outils, trait, plan, boutons à tenir), de l'autre ce qui montre (usage, vues, réglages) */}
      {mode !== 'pad' && <div style={{ ...rail, overflowY: 'auto', scrollbarWidth: 'none', [flip ? 'borderLeft' : 'borderRight']: '1px solid rgba(255,255,255,0.12)' }}>
        {undoEl}{toolsEl}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>{paletteBtn}{symBtn}{!short && wpBtn}</div>
        {planeEl}{holds}
        {side ? <div style={{ display: 'flex', gap: 6, flex: 1 }}>{rubBtn}{steerBtn}</div> : <>{rubBtn}{steerBtn}</>}
      </div>}
      {mode === 'pad' ? padEl : surfaceEl}
      <div style={{ ...rail, display: 'grid', gridTemplateColumns: '1fr 1fr', alignContent: 'start', overflowY: 'auto', scrollbarWidth: 'none', [flip ? 'borderRight' : 'borderLeft']: '1px solid rgba(255,255,255,0.12)' }}>{tabs}{mode !== 'pad' && <>{short && wpBtn}{!short && planeBtns}{viewBtns}</>}{settings}</div>
      {overlays}
    </div>
  )
  return (
    <div style={page} onContextMenu={(e) => e.preventDefault()}>
      <div style={{ display: 'flex', gap: 6, padding: 8, alignItems: 'center', borderBottom: '1px solid rgba(255,255,255,0.12)' }}>
        {tabs}<span style={{ flex: 1 }} />{settings}
      </div>
      {mode === 'pad' ? padEl : <>
        {surfaceEl}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 8 }}>
          {toolsEl}
          <div style={{ display: 'flex', gap: 6 }}><div style={{ flex: 1, minWidth: 0 }}>{undoEl}</div><div style={{ flex: 2, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>{planeEl}</div></div>
          <div style={{ display: 'flex', gap: 6 }}>{wpBtn}{symBtn}{paletteBtn}{viewBtns}</div>
          <div style={{ display: 'flex', gap: 6 }}>{fingerBtn}{holds}{rubBtn}{steerBtn}</div>
        </div>
      </>}
      {overlays}
    </div>
  )
}

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label}>
      <div style={{ color: '#00f0ff', fontSize: 11, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6 }}>{label}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(84px, 1fr))', gap: 8 }}>{children}</div>
    </div>
  )
}

const page: React.CSSProperties = { position: 'fixed', inset: 0, boxSizing: 'border-box', paddingLeft: 'env(safe-area-inset-left)', paddingRight: 'env(safe-area-inset-right)', paddingBottom: 'env(safe-area-inset-bottom)', display: 'flex', flexDirection: 'column', background: '#07080d', color: '#fff', fontFamily: 'system-ui', userSelect: 'none', WebkitUserSelect: 'none', overscrollBehavior: 'none', touchAction: 'manipulation' }
// `justifyContent` : le style commun des boutons du studio (`index.css`) les met en ligne flexible, contenu à gauche
const btn: React.CSSProperties = { minHeight: 44, padding: '8px 12px', textAlign: 'center', justifyContent: 'center', borderRadius: 10, cursor: 'pointer', border: '1px solid rgba(255,255,255,0.2)', background: 'rgba(255,255,255,0.08)', color: '#fff', fontWeight: 600, fontSize: 13 }
const on: React.CSSProperties = { borderColor: '#00f0ff', background: 'rgba(0,240,255,0.22)' }
const warm: React.CSSProperties = { borderColor: '#ffd200', color: '#ffd200' }
const big: React.CSSProperties = { flex: 1, minWidth: 0, minHeight: 56, fontSize: 13, touchAction: 'none' }
/** Colonne de boutons, appareil couché. */
const rail: React.CSSProperties = { width: 132, flexShrink: 0, boxSizing: 'border-box', padding: 6, display: 'flex', flexDirection: 'column', gap: 6 }
/** Case d'une colonne : une icône et un mot dessous. */
const cell: React.CSSProperties = { minHeight: 46, minWidth: 0, padding: 2, borderRadius: 10, cursor: 'pointer', border: '1px solid rgba(255,255,255,0.2)', background: 'rgba(255,255,255,0.08)', color: '#fff', fontWeight: 600, fontSize: 10, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 3 }
const key: React.CSSProperties = { minHeight: 64, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2, fontSize: 12 }
