/**
 * Esquisse spatiale — dessin et modelage 3D en réalité augmentée, piloté par les mains
 * seulement : Leap Motion (profondeur réelle, en millimètres) ou caméra (MediaPipe).
 *
 * Même famille d'outils qu'un logiciel de croquis 3D en réalité virtuelle, sans casque ni
 * manette : trait (tube, ruban, barre), révolution, surface entre deux bords, volumes,
 * saisie à une ou deux mains, édition des points de contrôle, peinture, gomme, symétrie
 * miroir ou radiale, calques, aimantation à la grille, vues mémorisées, export.
 *
 * Gestes : PINCE = agir avec l'outil · POING = attraper le monde (un poing le déplace,
 * deux poings le tournent et le redimensionnent) · PAUME OUVERTE de l'autre main =
 * palette d'outils autour de la paume (pince un outil avec la main qui dessine).
 *
 * Tout objet reste paramétrique (voir build.ts) : annulation, sauvegarde et réédition
 * rejouent simplement la liste des objets. Route /spatial, protégée par FrontGate.
 */
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import * as THREE from 'three'
import { FilesetResolver, GestureRecognizer } from '@mediapipe/tasks-vision'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js'
import { pollHands, handClock, autoConnectLeap, leapWidthPerMm, isPinching, type LeapHand, type HandFrame } from '../senses/Leap'
import { recognize, dehook, snapEnds, pathLen, handScale, depthFromScale, deadzone, type Guess } from './assist'
import { devicePose, angleDiff, twoFinger, pressureScale, pressureWidth, smoothWidths, stretch, penNormal } from './tablet'
import { hostLink, type Link as RemoteLink, type LinkState } from '../remote/link'
import { parse as parseRemote, MAX_VIEWS, type Msg as RemoteMsg } from '../remote/protocol'
import { Qr, pairUrl } from '../remote/Qr'
import { LeapToggle } from '../ui/LeapToggle'
import { buildGeometry, makeMaterial, symMatrices, objMatrix, simplify, relax, bakeForExport, type Obj, type P3, type Kind, type Section, type Prim, type Mat, type Sym } from './build'
import { AtelierMenu } from '../ui/ateliers'
import { corners, crossings, depthNear, facingAxis } from './plane'

const WASM_BASE = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm'
const GESTURE_MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task'
const FINGER_CHAINS = [[0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [0, 9, 10, 11, 12], [0, 13, 14, 15, 16], [0, 17, 18, 19, 20]]
const SAVE_KEY = 'digiart:spatial'
const CAM_Z = 5, FOV = 50
const FIST_MS = 60, OPEN_MS = 300     // temps de tenue avant qu'un poing ou une paume ouverte compte
const DWELL_MS = 550                  // temps de pointage sur un bouton de la palette pour le choisir
const ZOOM_MIN = 0.2, ZOOM_MAX = 8, ORBIT = 3.5   // bornes du zoom ; radians de rotation par largeur d'écran parcourue
const _e = new THREE.Vector3()

/** Plans de dessin : on dessine toujours dans le plan qui fait face à l'écran, donc changer de plan
 *  = tourner le monde pour amener la face voulue devant soi. */
const PLANES: { id: string; label: string; hint: string; quat: [number, number, number, number] }[] = [
  { id: 'front', label: 'Face', hint: 'Dessiner sur le plan de face', quat: [0, 0, 0, 1] },
  { id: 'top', label: 'Dessus', hint: 'Dessiner sur le sol, vu de dessus', quat: [Math.SQRT1_2, 0, 0, Math.SQRT1_2] },
  { id: 'side', label: 'Côté', hint: 'Dessiner sur le plan de côté', quat: [0, -Math.SQRT1_2, 0, Math.SQRT1_2] },
  { id: 'iso', label: '3/4', hint: 'Vue de trois quarts, pour juger le volume', quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(0.45, -0.6, 0)).toArray() as [number, number, number, number] },
]

/** Filtre « 1 € » : lisse fort quand la main est lente (plus de tremblement dans le trait), peu quand
 *  elle va vite (pas de retard). `smooth` 0..1 règle le compromis. */
class Euro {
  private x: THREE.Vector3 | null = null
  private v = new THREE.Vector3()
  private t = 0
  reset() { this.x = null }
  next(p: THREE.Vector3, now: number, smooth: number): THREE.Vector3 {
    if (!this.x) { this.x = p.clone(); this.v.set(0, 0, 0); this.t = now; return this.x }
    const dt = clamp(0.001, 0.1, (now - this.t) / 1000); this.t = now
    const alpha = (cut: number) => { const r = 2 * Math.PI * cut * dt; return r / (r + 1) }
    this.v.lerp(_e.subVectors(p, this.x).divideScalar(dt), alpha(1))
    this.x.lerp(p, alpha(3 - 2.4 * smooth + (1.2 - 0.85 * smooth) * this.v.length()))
    return this.x
  }
}
const clamp = (a: number, b: number, v: number) => Math.max(a, Math.min(b, v))

type Tool = 'stroke' | 'revolve' | 'surface' | 'prim' | 'grab' | 'edit' | 'paint' | 'erase'
const MAKES: Tool[] = ['stroke', 'revolve', 'surface', 'prim']   // les outils qui posent de la matière : eux seuls accrochent le plan de dessin
type Bg = 'webcam' | 'dark' | 'studio'
interface Layer { id: string; name: string; visible: boolean; locked: boolean }
/** Vue mémorisée : pose du monde, zoom, et profondeur du plan de dessin (`z`, absente des vues d'avant le 2026-12-01). */
interface View { id: string; pos: P3; quat: [number, number, number, number]; scale: number; z?: number }
const VIEWS_KEY = 'digiart:spatial:vues'
/** Plan de travail : où tombe le trait. Il est attaché au dessin, pas à l'écran : il passe par un point d'ancrage
 *  du dessin et il est horizontal, de face ou de côté. « Auto » prend celui des trois qui regarde le plus la caméra :
 *  une vue tournée à peu près suffit, le trait tombe quand même dans un plan droit. « Écran » garde l'ancienne façon,
 *  un plan face à l'écran à profondeur fixe. */
type WorkPlane = 'auto' | 'floor' | 'front' | 'side' | 'screen'
const WPLANES: { id: WorkPlane; label: string; hint: string }[] = [
  { id: 'auto', label: 'Auto', hint: 'Le plan droit du dessin (sol, face ou côté) qui regarde le plus la caméra : tourner la vue le fait basculer' },
  { id: 'floor', label: 'Sol', hint: 'Plan horizontal du dessin, quelle que soit la vue' },
  { id: 'front', label: 'Face', hint: 'Plan vertical de face du dessin, quelle que soit la vue' },
  { id: 'side', label: 'Côté', hint: 'Plan vertical de côté du dessin, quelle que soit la vue' },
  { id: 'screen', label: 'Écran', hint: "Plan face à l'écran, à profondeur fixe (comme avant) : il penche avec la vue" },
]
const WP_AXIS: Record<WorkPlane, number> = { auto: 2, floor: 1, front: 2, side: 0, screen: 2 }
const AXIS_NAME = ['côté', 'sol', 'face', 'écran']   // axe x, y, z du dessin ; 3 = plan d'écran
const PREFS_KEY = 'digiart:spatial:reglages'   // ce qui se garde d'une visite à l'autre : capture des mains, fond, plan de travail
/** Réglages gardés par ce navigateur. Sans rien de gardé : mains suivies, fond « Caméra », plan de travail automatique. */
const readPrefs = (): { mains: boolean; fond: Bg; plan: WorkPlane } => {
  try { const p = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'); return { mains: p.mains !== false, fond: p.fond === 'dark' || p.fond === 'studio' ? p.fond : 'webcam', plan: WPLANES.some((w) => w.id === p.plan) ? p.plan : 'auto' } }
  catch { return { mains: true, fond: 'webcam', plan: 'auto' } }
}
/** Les vues gardées par le navigateur, relues avec méfiance : tout ce qui n'a pas la bonne forme est laissé de côté. */
function savedViews(): View[] {
  try {
    const fin = (a: unknown, n: number) => Array.isArray(a) && a.length === n && a.every((x) => typeof x === 'number' && Number.isFinite(x))
    const raw = JSON.parse(localStorage.getItem(VIEWS_KEY) ?? '[]')
    return (Array.isArray(raw) ? raw : []).filter((v: any) => v && typeof v.id === 'string' && fin(v.pos, 3) && fin(v.quat, 4) && typeof v.scale === 'number' && v.scale > 0 && Number.isFinite(v.scale))
      .slice(0, MAX_VIEWS).map((v: any) => ({ id: v.id, pos: v.pos, quat: v.quat, scale: v.scale, ...(typeof v.z === 'number' && Number.isFinite(v.z) ? { z: Math.max(-3, Math.min(3, v.z)) } : null) }))
  } catch { return [] }
}
interface Cmd { type: string; data?: any }

const TOOLS: { id: Tool; icon: string; label: string; hint: string }[] = [
  { id: 'stroke', icon: '✏️', label: 'Trait', hint: 'Pince et déplace la main : le trait suit ta pince dans l\'espace.' },
  { id: 'revolve', icon: '🏺', label: 'Révolution', hint: 'Trace un profil : il tourne autour de l\'axe. Pose ton autre main là où tu veux l\'axe.' },
  { id: 'surface', icon: '🪁', label: 'Surface', hint: 'Deux mains : pince des deux et balaie. Une main : trace un bord, puis le second.' },
  { id: 'prim', icon: '🧊', label: 'Volume', hint: 'Pince au centre, écarte pour donner la taille, relâche.' },
  { id: 'grab', icon: '🤏', label: 'Saisir', hint: 'Pince un objet pour le déplacer ; pince aussi de l\'autre main pour le tourner et le redimensionner.' },
  { id: 'edit', icon: '🎯', label: 'Points', hint: 'Pince un objet pour afficher ses points, puis tire un point.' },
  { id: 'paint', icon: '🎨', label: 'Peindre', hint: 'Pince un objet : il prend la couleur et la matière choisies.' },
  { id: 'erase', icon: '🧽', label: 'Gomme', hint: 'Pince un objet pour l\'effacer.' },
]
const PRIMS: { id: Prim; label: string }[] = [
  { id: 'sphere', label: 'Sphère' }, { id: 'box', label: 'Boîte (coin à coin)' }, { id: 'cylinder', label: 'Cylindre' }, { id: 'cone', label: 'Cône' },
  { id: 'pyramid', label: 'Pyramide' }, { id: 'torus', label: 'Tore' }, { id: 'capsule', label: 'Capsule' }, { id: 'plane', label: 'Plaque' },
]
const MATS: { id: Mat; label: string }[] = [
  { id: 'matte', label: 'Mat (argile)' }, { id: 'gloss', label: 'Laqué brillant' }, { id: 'metal', label: 'Métal' },
  { id: 'neon', label: 'Néon' }, { id: 'glass', label: 'Verre' }, { id: 'wire', label: 'Fil de fer' },
]
/** Palette à la main : les 8 outils, plus trois actions qu'on veut sans lâcher le dessin. */
const MENU: { id: string; icon: string; label: string }[] = [
  ...TOOLS.map((t) => ({ id: t.id as string, icon: t.icon, label: t.label })),
  { id: 'undo', icon: '↶', label: 'Annuler' }, { id: 'plane', icon: '🧭', label: 'Plan' }, { id: 'home', icon: '⊙', label: 'Centre' },
]
const SECTIONS: { id: Section; label: string }[] = [{ id: 'round', label: 'Tube rond' }, { id: 'ribbon', label: 'Ruban plat' }, { id: 'square', label: 'Barre carrée' }]
const SWATCHES = ['#00f0ff', '#ff2d78', '#ffd200', '#7cff00', '#ff7a00', '#8a5cff', '#ffffff', '#20232b']

function loadSaved(): { objs: Obj[]; layers: Layer[] } | null {
  try { const s = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null'); return s && Array.isArray(s.objs) && Array.isArray(s.layers) && s.layers.length ? s : null } catch { return null }
}

/** Une main suivie (0 et 1) ou la souris (2). */
interface Slot {
  has: boolean; seen: number
  pinch: boolean; was: boolean
  fist: number; open: number; fistAt: number; openAt: number   // millisecondes de tenue du poing / de la paume ouverte
  raw: boolean; rawAt: number; since: number   // pince brute, depuis quand, et depuis quand la main est là
  scr: { x: number; y: number }; palmScr: { x: number; y: number }
  cur: { x: number; y: number }; tip: { x: number; y: number }; palmS: { x: number; y: number }   // point d'action lissé, bout de l'index, paume lissée
  ndc: THREE.Vector2; p: THREE.Vector3; fresh: boolean; euro: Euro
  lm: { x: number; y: number }[]; leap?: LeapHand
  peak: number; hold: boolean   // serrage maximal de la pince en cours ; pince qui se desserre : le point d'action ne bouge plus
  glitch: number                // images d'affilée où le capteur a sauté
  zf: number | null; scaleRef: number   // profondeur lissée ; taille apparente de la main à son entrée (caméra)
}
const mkSlot = (): Slot => ({ has: false, seen: 0, pinch: false, was: false, fist: 0, open: 0, fistAt: 0, openAt: 0, raw: false, rawAt: 0, since: 0, scr: { x: 0, y: 0 }, palmScr: { x: 0, y: 0 }, cur: { x: 0, y: 0 }, tip: { x: 0, y: 0 }, palmS: { x: 0, y: 0 }, ndc: new THREE.Vector2(), p: new THREE.Vector3(), fresh: true, euro: new Euro(), lm: [], peak: 0, hold: false, glitch: 0, zf: null, scaleRef: 0 })
/** La main a quitté le champ : tout remettre à zéro. */
const dropSlot = (s: Slot) => { s.has = false; s.pinch = false; s.raw = false; s.fist = 0; s.open = 0; s.fistAt = 0; s.openAt = 0; s.fresh = true; s.lm = []; s.euro.reset(); s.peak = 0; s.hold = false; s.glitch = 0; s.zf = null; s.scaleRef = 0 }

export function SpatialStudio() {
  const [saved] = useState(loadSaved)
  const [tool, setTool] = useState<Tool>('stroke')
  const [section, setSection] = useState<Section>('round')
  const [straight, setStraight] = useState(false)
  const [size, setSize] = useState(8)
  const [taper, setTaper] = useState(0.4)
  const [color, setColor] = useState('#00f0ff')
  const [mat, setMat] = useState<Mat>('matte')
  const [prim, setPrim] = useState<Prim>('sphere')
  const [sym, setSym] = useState<Sym>('none')
  const [symN, setSymN] = useState(6)
  const [sides, setSides] = useState(48)
  const [sweepDeg, setSweepDeg] = useState(360)
  const [snap, setSnap] = useState(false)
  const [snapStep, setSnapStep] = useState(0.25)
  const [duplicate, setDuplicate] = useState(false)
  const [layers, setLayers] = useState<Layer[]>(saved?.layers ?? [{ id: 'L1', name: 'Calque 1', visible: true, locked: false }])
  const [activeLayer, setActiveLayer] = useState(saved?.layers?.[0]?.id ?? 'L1')
  const [bg, setBg] = useState<Bg>(() => readPrefs().fond)
  const [showGrid, setShowGrid] = useState(true)
  const [planeView, setPlaneView] = useState(true)   // aperçu du plan de dessin, vu de côté
  const [touchUi] = useState(() => navigator.maxTouchPoints > 0)   // tablette ou téléphone : stylet, doigts, gyroscope
  const [gyro, setGyro] = useState(false)             // le plan de dessin suit l'inclinaison de l'appareil
  const [fingerDraws, setFingerDraws] = useState(true)   // un doigt dessine ; dès qu'un stylet est vu, un doigt tourne la vue
  /** Le gyroscope ne se lit qu'après un geste de l'utilisateur, et sur iPhone et iPad après son accord. */
  const toggleGyro = async () => {
    if (gyro) { setGyro(false); setStatus('Gyroscope arrêté : la vue ne suit plus la tablette.'); return }
    const D = (window as any).DeviceOrientationEvent
    if (!D) { setStatus("Cet appareil n'a pas de gyroscope lisible par le navigateur."); return }
    try { if (typeof D.requestPermission === 'function' && (await D.requestPermission()) !== 'granted') { setStatus('Accès au gyroscope refusé : autorise « Mouvement et orientation » pour ce site.'); return } }
    catch { setStatus("Le navigateur n'a pas voulu ouvrir l'accès au gyroscope."); return }
    setGyro(true); setStatus('Gyroscope : la tablette est le plan de dessin. À plat = vue de dessus, debout = vue de face ; tourne-toi avec elle pour tourner autour du dessin.')
  }
  const [showHands, setShowHands] = useState(true)
  const [depthGain, setDepthGain] = useState(1)
  const [views, setViews] = useState<View[]>(savedViews)
  useEffect(() => { try { localStorage.setItem(VIEWS_KEY, JSON.stringify(views)) } catch { /* stockage fermé : les vues valent pour cette visite */ } }, [views])
  const [panelOpen, setPanelOpen] = useState(() => window.innerWidth > 700)   // sur téléphone, le panneau couvrirait la scène
  const [status, setStatus] = useState('Chargement…')
  const [error, setError] = useState<string | null>(null)
  const [count, setCount] = useState(0)
  const [selected, setSelected] = useState(false)
  const [flat, setFlat] = useState(true)        // dessiner à plat sur le plan face à l'écran (précis), ou libre en profondeur
  const [smooth, setSmooth] = useState(0.6)     // lissage du tracé
  const [assist, setAssist] = useState<0 | 1 | 2>(1)   // assistant de tracé : éteint, léger, fort
  const [zoom, setZoom] = useState(1)
  const [depth, setDepth] = useState(0)         // profondeur du plan de dessin (0 = au centre, + = vers soi)
  const [planeSnap, setPlaneSnap] = useState(true)   // le plan de dessin vient se poser sur le trait que l'on touche
  const [plan, setPlan] = useState<WorkPlane>(() => readPrefs().plan)   // plan de travail choisi (gardé)
  const [planAxis, setPlanAxis] = useState(2)   // plan en vigueur : 0 côté, 1 sol, 2 face, 3 écran (en « auto », il suit la vue)
  const [handsOn, setHandsOn] = useState(() => readPrefs().mains)   // capture des mains (caméra, Leap Motion) : coupée, plus rien n'est suivi ; le choix est gardé

  const P = { tool, section, straight, size, taper, color, mat, prim, sym, symN, sides, sweepDeg, snap, snapStep, duplicate, layers, activeLayer, bg, showGrid, showHands, depthGain, views, handsOn, flat, assist, planeView, gyro, fingerDraws, smooth, planeSnap, depth, selected, plan, planAxis }
  const paramsRef = useRef(P); paramsRef.current = P
  const cmdRef = useRef<Cmd[]>([])
  const send = (type: string, data?: any) => { cmdRef.current.push({ type, data }) }
  useEffect(() => { send('autosave') }, [layers])   // noms, visibilité et verrous des calques font partie du projet

  // ───────── télécommande : une tablette ou un téléphone pilote cette page (tablette de dessin, souris, commande) ─────────
  const [remote, setRemote] = useState<{ state: LinkState; code?: string; note?: string }>({ state: 'off' })
  const remoteLink = useRef<RemoteLink | null>(null), remoteIn = useRef<(m: RemoteMsg | 'off') => void>(() => {})
  const remoteLive = useRef({ on: false, shot: '' })   // télécommande reliée, et dernier aperçu qui lui a été envoyé
  const handsWere = useRef(false)                        // suivi des mains mis en pause par la liaison : à reprendre quand elle se ferme
  // capture des mains et fond : gardés pour la prochaine visite (pas la pause posée par une tablette reliée, qui se lève toute seule)
  useEffect(() => { if (handsWere.current) return; try { localStorage.setItem(PREFS_KEY, JSON.stringify({ mains: handsOn, fond: bg, plan })) } catch { /* stockage fermé : le choix vaut pour cette visite */ } }, [handsOn, bg, plan])
  const remoteScene = useRef<MediaStream | null>(null)  // la scène filmée pour la télécommande (vidéo par la liaison directe ou le relais)
  const remoteHello = () => remoteLink.current?.send({ t: 'hello', aspect: window.innerWidth / window.innerHeight, tool: paramsRef.current.tool, tools: TOOLS.map(({ id, icon, label }) => ({ id, icon, label })), sym: paramsRef.current.sym, symN: paramsRef.current.symN, views: paramsRef.current.views.length,
    color: paramsRef.current.color, size: paramsRef.current.size, section: paramsRef.current.section, mat: paramsRef.current.mat, sections: SECTIONS, mats: MATS, swatches: SWATCHES, depth: paramsRef.current.depth, sel: paramsRef.current.selected, wp: paramsRef.current.plan, wax: paramsRef.current.planAxis })
  const toggleRemote = () => {
    if (remote.state !== 'off') { remoteLink.current?.close(); return }
    setRemote({ state: 'waiting' })
    // la scène elle-même, sans l'image de la caméra : la télécommande la reçoit en vidéo quand la liaison le permet
    const stopScene = () => { remoteScene.current?.getTracks().forEach((t) => t.stop()); remoteScene.current = null }
    stopScene()
    try { remoteScene.current = (mountRef.current?.querySelector('canvas') as HTMLCanvasElement | null)?.captureStream?.(30) ?? null } catch { remoteScene.current = null }
    void hostLink({
      onCode: (code) => setRemote((r) => ({ ...r, code })),
      onState: (state, note) => {
        remoteLive.current = { on: state === 'on', shot: '' }
        if (state === 'off') stopScene()
        if (state === 'off') { remoteIn.current('off'); setRemote({ state, note }) } else setRemote((r) => ({ ...r, state }))
        // La caméra du PC voit la main qui tient le stylet : un poing fermé y fait tourner la vue (et l'empêche de se
        // poser sur le plan demandé), une pince y trace. Tant qu'une tablette pilote, le suivi des mains se tait.
        if (state === 'on' && paramsRef.current.handsOn) { handsWere.current = true; setHandsOn(false) }
        if (state === 'off' && handsWere.current) { handsWere.current = false; setHandsOn(true) }
        // liaison neuve ou reprise : image fixe d'abord, la tablette dira si la vidéo lui arrive
        if (state === 'on') { remoteIn.current({ t: 'vid', on: false }); remoteHello(); setStatus('Tablette reliée : elle pilote le pointeur et la vue de cette page. Capture des mains coupée le temps de la liaison (bouton « Mains » pour la reprendre).') }
      },
      onMsg: (raw) => { const m = parseRemote(raw); if (m) remoteIn.current(m) },
    }, remoteScene.current ?? undefined).then((l) => { remoteLink.current = l })
  }
  useEffect(() => {   // la télécommande connaît l'outil en cours, la symétrie, les vues mémorisées, la profondeur du plan, l'objet choisi et les proportions de cette fenêtre
    remoteHello(); window.addEventListener('resize', remoteHello)
    return () => window.removeEventListener('resize', remoteHello)
  }, [tool, sym, symN, views.length, color, size, section, mat, depth, selected, plan, planAxis])
  useEffect(() => () => remoteLink.current?.close(), [])

  const videoRef = useRef<HTMLVideoElement>(null), mountRef = useRef<HTMLDivElement>(null), overlayRef = useRef<HTMLCanvasElement>(null)
  const fileRef = useRef<HTMLInputElement>(null), imgRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const video = videoRef.current!, mount = mountRef.current!, overlay = overlayRef.current!
    const octx = overlay.getContext('2d')!
    let rafId = 0, running = true
    let landmarker: GestureRecognizer | null = null, stream: MediaStream | null = null
    const clock = handClock(); autoConnectLeap()

    // ───────── scène ─────────
    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true })
    renderer.setClearColor(0x000000, 0); renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    mount.appendChild(renderer.domElement)
    const el = renderer.domElement; el.style.cssText = 'position:absolute;inset:0;width:100vw;height:100vh;touch-action:none;user-select:none;'
    const scene = new THREE.Scene()
    const pmrem = new THREE.PMREMGenerator(renderer), envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    scene.environment = envTex; scene.environmentIntensity = 0.45   // reflets pour le métal et le laqué, sans délaver les couleurs
    const camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 200); camera.position.set(0, 0, CAM_Z)
    const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(3, 5, 4); scene.add(sun, new THREE.HemisphereLight(0xffffff, 0x2a3340, 0.45))
    // `world` = ce qu'on attrape avec les poings ; `content` = les objets dessinés.
    const world = new THREE.Group(), content = new THREE.Group(); scene.add(world); world.add(content)
    const grid = new THREE.GridHelper(8, 32, 0x00f0ff, 0x4a6578); grid.position.y = -1.6
    ;(grid.material as THREE.Material).transparent = true; (grid.material as THREE.Material).opacity = 0.4; world.add(grid)
    const mirrorPlane = new THREE.Mesh(new THREE.PlaneGeometry(7, 4.4), new THREE.MeshBasicMaterial({ color: 0xff2d78, transparent: true, opacity: 0.07, side: THREE.DoubleSide, depthWrite: false }))
    mirrorPlane.rotation.y = Math.PI / 2; mirrorPlane.position.y = 0.6; world.add(mirrorPlane)
    // le plan de travail : un cadre quadrillé discret, là où le trait se pose. `rig` le porte : son origine est sur le
    // plan, son axe z en est la normale ; il suit le dessin (plan attaché) ou reste face à l'écran (plan « écran »).
    const rig = new THREE.Object3D(); scene.add(rig)
    const drawPlane = new THREE.GridHelper(5, 10, 0xffd200, 0xffd200); drawPlane.rotation.x = Math.PI / 2
    ;(drawPlane.material as THREE.Material).transparent = true; (drawPlane.material as THREE.Material).opacity = 0.16; (drawPlane.material as THREE.Material).depthWrite = false
    rig.add(drawPlane)
    const lineOf = (hex: number) => { const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 1, 0)]), new THREE.LineBasicMaterial({ color: hex, transparent: true, opacity: 0.8, depthTest: false })); l.renderOrder = 9; l.frustumCulled = false; return l }
    const axisLine = lineOf(0xffd200), dropLine = lineOf(0xffffff); world.add(axisLine, dropLine)
    const setLine = (l: THREE.Line, a: THREE.Vector3, b: THREE.Vector3) => { const at = l.geometry.getAttribute('position') as THREE.BufferAttribute; at.setXYZ(0, a.x, a.y, a.z); at.setXYZ(1, b.x, b.y, b.z); at.needsUpdate = true }
    const cursorGeo = new THREE.SphereGeometry(1, 16, 12)
    // L'aperçu du plan de dessin : son cadre dans la vue, et dans un coin la même scène vue de côté, où l'on voit
    // le plan, ce que l'écran en couvre, l'œil, la main et le dessin. En Libre 3D, l'ombre de la main sur le plan
    // et le fil qui les relie montrent de combien on s'en écarte.
    const planeFrame = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([[-2.5, -2.5], [2.5, -2.5], [2.5, 2.5], [-2.5, 2.5]].map(([x, y]) => new THREE.Vector3(x, y, 0))), new THREE.LineBasicMaterial({ color: 0xffd200, transparent: true, opacity: 0.55, depthTest: false }))
    planeFrame.renderOrder = 8; rig.add(planeFrame)
    const planeFill = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0xffd200, transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false })); planeFill.visible = false; rig.add(planeFill)
    const fillMat = planeFill.material as THREE.MeshBasicMaterial
    // là où le plan de dessin coupe les traits déjà posés : un anneau jaune par traversée, dans la vue et dans l'aperçu de côté
    const dotTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 32; const g = c.getContext('2d')!; g.beginPath(); g.arc(16, 16, 10, 0, 7); g.lineWidth = 7; g.strokeStyle = '#fff'; g.stroke(); return new THREE.CanvasTexture(c) })()
    const cutGeo = new THREE.BufferGeometry(); cutGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3 * 400), 3)); cutGeo.setDrawRange(0, 0)
    const cutDots = new THREE.Points(cutGeo, new THREE.PointsMaterial({ color: 0xffd200, map: dotTex, size: 15, sizeAttenuation: false, transparent: true, depthTest: false })); cutDots.renderOrder = 9; cutDots.frustumCulled = false; rig.add(cutDots)
    const eyeLines = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 8 }, () => new THREE.Vector3())), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.4 })); eyeLines.visible = false; eyeLines.frustumCulled = false; scene.add(eyeLines)
    const sideCam = new THREE.PerspectiveCamera(42, 4 / 3, 0.1, 200); sideCam.position.set(8, 4.5, 7.5); sideCam.lookAt(0, 0, 2)
    const shadowRing = new THREE.Mesh(new THREE.RingGeometry(0.55, 1, 28), new THREE.MeshBasicMaterial({ color: 0xffd200, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthTest: false })); shadowRing.renderOrder = 9; shadowRing.visible = false; scene.add(shadowRing)
    const depthLine = lineOf(0xffd200); depthLine.visible = false; scene.add(depthLine)
    let inset: { x: number; y: number; w: number; h: number } | null = null
    const cursors = [0, 1, 2].map(() => { const m = new THREE.Mesh(cursorGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, depthTest: false })); m.renderOrder = 10; m.visible = false; scene.add(m); return m })
    const handles = new THREE.Group(); content.add(handles)
    const handleMat = new THREE.MeshBasicMaterial({ color: 0xffd200, depthTest: false, transparent: true, opacity: 0.95 })
    const railMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7 })
    const ray = new THREE.Raycaster()

    const resize = () => { const w = window.innerWidth, h = window.innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); overlay.width = w; overlay.height = h }
    resize(); window.addEventListener('resize', resize)
    const visW = () => 2 * CAM_Z * Math.tan(FOV * Math.PI / 360) * camera.aspect   // largeur visible au centre de la scène

    // ───────── objets (liste paramétrique + nœuds three) ─────────
    let objs: Obj[] = saved?.objs ?? []
    const nodes = new Map<string, THREE.Group>()
    const past: string[] = []
    let future: string[] = [], seq = 0
    const disposeNode = (g: THREE.Object3D) => {
      g.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose(); const mt = m.material as (THREE.Material & { map?: THREE.Texture }) | undefined; if (mt && mt !== handleMat && mt !== railMat) { mt.map?.dispose(); mt.dispose() } })
      g.removeFromParent()
    }
    const buildNode = (o: Obj): THREE.Group | null => {
      const geo = buildGeometry(o); if (!geo) return null
      let material: THREE.Material
      if (o.kind === 'image') { const tex = new THREE.TextureLoader().load(o.img ?? ''); tex.colorSpace = THREE.SRGBColorSpace; material = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, transparent: true, opacity: 0.85, toneMapped: false }) }
      else material = makeMaterial(o.mat, o.color)
      const node = new THREE.Group(), own = objMatrix(o)
      for (const S of symMatrices(o.kind === 'image' ? 'none' : o.sym, o.symN)) { const m = new THREE.Mesh(geo, material); m.matrixAutoUpdate = false; m.matrix.copy(S).multiply(own); m.userData.id = o.id; node.add(m) }
      return node
    }
    const refresh = (o: Obj) => { const old = nodes.get(o.id); if (old) disposeNode(old); const n = buildNode(o); if (n) { content.add(n); nodes.set(o.id, n) } else nodes.delete(o.id) }
    const setPose = (o: Obj) => { const n = nodes.get(o.id); if (!n) return; const own = objMatrix(o), S = symMatrices(o.kind === 'image' ? 'none' : o.sym, o.symN); n.children.forEach((m, k) => { m.matrix.copy(S[k] ?? S[0]).multiply(own); m.matrixWorldNeedsUpdate = true }) }
    const syncAll = () => { nodes.forEach(disposeNode); nodes.clear(); objs.forEach(refresh); setCount(objs.length) }
    const autosave = () => { try { localStorage.setItem(SAVE_KEY, JSON.stringify({ objs, layers: paramsRef.current.layers })) } catch { /* quota : le projet reste en mémoire, « Enregistrer » le met dans un fichier */ } }
    const pushHistory = () => { past.push(JSON.stringify(objs)); if (past.length > 60) past.shift(); future = [] }
    const commit = (o: Obj) => { pushHistory(); objs.push(o); refresh(o); setCount(objs.length); autosave() }
    const remove = (id: string) => { objs = objs.filter((o) => o.id !== id); const n = nodes.get(id); if (n) { disposeNode(n); nodes.delete(id) } if (selId === id) select(null); setCount(objs.length) }
    const newObj = (kind: Kind, extra: Partial<Obj>): Obj => {
      const p = paramsRef.current
      return { id: `o${(seq++).toString(36)}${Date.now().toString(36)}`, kind, layer: p.activeLayer, color: p.color, mat: p.mat, pts: [], size: 0.02, section: p.section, taper: p.taper, sym: p.sym, symN: p.symN, pos: [0, 0, 0], quat: [0, 0, 0, 1], scale: 1, ...extra }
    }
    const layerOf = (id: string) => paramsRef.current.layers.find((l) => l.id === id)
    const usable = (o: Obj) => { const l = layerOf(o.layer); return !!l && l.visible && !l.locked }

    // ───────── sélection et points de contrôle ─────────
    let selId: string | null = null
    const handleGeo = new THREE.SphereGeometry(1, 10, 8)
    const ctrlPts = (o: Obj): P3[] => o.kind === 'image' ? [] : [...o.pts, ...(o.pts2 ?? [])]
    const showHandles = () => {
      handles.clear()
      const o = objs.find((x) => x.id === selId); if (!o) return
      const own = objMatrix(o)
      for (const pt of ctrlPts(o).slice(0, 300)) { const h = new THREE.Mesh(handleGeo, handleMat); h.position.fromArray(pt).applyMatrix4(own); h.renderOrder = 11; handles.add(h) }
    }
    const select = (id: string | null) => { selId = id; showHandles(); setSelected(!!id) }

    // ───────── mains ─────────
    const slots: Slot[] = [mkSlot(), mkSlot(), mkSlot()]
    let planeZ = 0                              // profondeur du plan « écran », face à l'écran
    let zRef: number | null = null
    const suppress = [false, false, false]      // pince consommée par la palette
    const dist2 = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y)
    const tmp = new THREE.Vector3(), dirV = new THREE.Vector3()
    /** Point 3D sous la position écran `ndc`, sur le plan de profondeur `dz` face à la caméra. */
    const pointAt = (ndc: THREE.Vector2, dz: number, out: THREE.Vector3) => {
      dirV.set(ndc.x, ndc.y, 0.5).unproject(camera).sub(camera.position).normalize()
      return out.copy(camera.position).addScaledVector(dirV, (dz - camera.position.z) / dirV.z)
    }
    // ───────── plan de travail : où il est, et ce qui le change ─────────
    let wp: WorkPlane = paramsRef.current.plan  // plan choisi
    let axis = WP_AXIS[wp]                      // axe du dessin perpendiculaire au plan en vigueur (0 x, 1 y, 2 z)
    const anchor = new THREE.Vector3()          // point d'ancrage, dans le repère du dessin : les trois plans droits passent par lui
    const planeN = new THREE.Vector3(0, 0, 1), planeP = new THREE.Vector3()   // le plan dans la scène : normale, un point
    let anchorZ = 0                             // profondeur de l'ancrage dans la scène (repli quand le plan est vu par la tranche)
    const AXQ = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0)].map((a) => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), a)).concat(new THREE.Quaternion())
    const shown = { c: NaN, a: -1 }             // ce que l'interface affiche déjà (valeur, plan en vigueur)
    let planeAt = -1e9                          // instant du dernier changement : la feuille du plan se montre un moment dans la vue
    let planeWas: { a: THREE.Vector3; z: number } | null = null   // plan d'avant, quand le trait en cours l'a accroché (rendu si le trait est jeté)
    /** Position du plan le long de sa normale : profondeur d'écran, ou coordonnée de l'ancrage sur l'axe en vigueur. */
    const coord = () => wp === 'screen' ? planeZ : anchor.getComponent(axis)
    /** Met le plan (et ses repères) là où le disent le plan choisi, l'ancrage et la vue. En « auto », le plan en vigueur
     *  ne bascule pas pendant un trait. */
    const syncRig = () => {
      if (wp === 'screen') { rig.position.set(0, 0, planeZ); rig.quaternion.identity(); rig.scale.setScalar(1); anchorZ = planeZ }
      else {
        if (wp !== 'auto') axis = WP_AXIS[wp]
        else if (!act && drag !== 'draw') axis = facingAxis([0, 1, 2].map((i) => Math.abs(tmp.set(0, 0, 0).setComponent(i, 1).applyQuaternion(world.quaternion).z)), axis)
        content.updateWorldMatrix(true, false)
        anchorZ = content.localToWorld(tmp.copy(anchor)).z
        rig.position.copy(content.localToWorld(tmp.set(0, 0, 0).setComponent(axis, anchor.getComponent(axis))))
        rig.quaternion.copy(world.quaternion).multiply(AXQ[axis]); rig.scale.copy(world.scale)
      }
      rig.updateMatrixWorld(true); planeN.set(0, 0, 1).applyQuaternion(rig.quaternion); planeP.copy(rig.position)
      const c = Math.round(coord() * 100) / 100, a = wp === 'screen' ? 3 : axis
      if (c !== shown.c) { shown.c = c; setDepth(c) }
      if (a !== shown.a) { if (shown.a >= 0) planeAt = performance.now(); shown.a = a; setPlanAxis(a) }   // le plan bascule : sa feuille se montre
    }
    /** Point 3D sous la position écran `ndc`, sur le plan de travail décalé de `lift` le long de sa normale. Plan vu
     *  presque par la tranche, ou rencontré derrière l'œil ou très loin : on retombe sur le plan face à l'écran qui
     *  passe par l'ancrage, pour que le trait ne file pas à l'infini. */
    const pointOn = (ndc: THREE.Vector2, lift: number, out: THREE.Vector3) => {
      dirV.set(ndc.x, ndc.y, 0.5).unproject(camera).sub(camera.position).normalize()
      const dn = dirV.dot(planeN)
      if (Math.abs(dn) > 0.12) {
        const t = (planeP.dot(planeN) + lift - camera.position.dot(planeN)) / dn
        if (t > 0.2 && t < 25) return out.copy(camera.position).addScaledVector(dirV, t)
      }
      return pointAt(ndc, clamp(-3.5, 3.5, anchorZ + lift), out)
    }
    const planeLabel = () => wp === 'screen' ? "face à l'écran" : `${AXIS_NAME[axis]}${wp === 'auto' ? ' (auto)' : ''}`
    /** Pose le plan de travail à la position `v` le long de sa normale. `say` : le message affiché ; `null` = en silence, sans montrer la feuille. */
    const setPlane = (v: number, say?: string | null) => {
      const lim = wp === 'screen' ? 3 : 12
      v = clamp(-lim, lim, Math.round(v * 100) / 100)
      if (v !== coord()) { if (wp === 'screen') planeZ = v; else anchor.setComponent(axis, v); syncRig(); if (say !== null) planeAt = performance.now() }
      if (say !== null) setStatus(say ?? `Plan de travail ${planeLabel()} à ${v.toFixed(2)}.`)
    }
    /** Ancre le plan de travail au point `q` de la scène : en plan attaché, les trois plans droits passent désormais par lui. */
    const anchorAt = (q: THREE.Vector3, say: string) => {
      if (wp === 'screen') { if (Math.abs(q.z - planeZ) >= 0.02) setPlane(q.z, say); return }
      content.updateWorldMatrix(true, false); content.worldToLocal(q); q.set(clamp(-12, 12, q.x), clamp(-12, 12, q.y), clamp(-12, 12, q.z))
      if (q.distanceTo(anchor) < 0.02 * k) return
      const moved = Math.abs(q.getComponent(axis) - anchor.getComponent(axis)) >= 0.02 * k
      anchor.copy(q); syncRig()
      if (moved) { planeAt = performance.now(); setStatus(say) }
    }
    const m4 = new THREE.Matrix4()
    /** Profondeur, dans la scène, de ce qui est dessiné sous le pointeur : le trait le plus proche à l'écran (à 18 px près,
     *  on vise sa ligne et pas sa peau), sinon la surface ou le volume que le rayon rencontre. `null` : rien dessous. */
    const depthUnder = (s: Slot): number | null => {
      const W = overlay.width, H = overlay.height
      let best = 18, z: number | null = null
      content.updateWorldMatrix(true, false)
      for (const o of objs) {
        if (!usable(o) || (o.kind !== 'stroke' && o.kind !== 'surface')) continue
        const own = objMatrix(o)
        for (const S of symMatrices(o.sym, o.symN)) {
          m4.multiplyMatrices(content.matrixWorld, S).multiply(own)
          for (const line of [o.pts, o.pts2 ?? []]) {
            const hit = depthNear(line.map((pt) => { tmp.fromArray(pt).applyMatrix4(m4); const zz = tmp.z; tmp.project(camera); return { x: (tmp.x * 0.5 + 0.5) * W, y: (-tmp.y * 0.5 + 0.5) * H, z: zz } }), s.scr)
            if (hit.d < best) { best = hit.d; z = hit.z }
          }
        }
      }
      if (z !== null) return z
      ray.setFromCamera(s.ndc, camera)
      for (const hit of ray.intersectObjects([...nodes.values()], true)) { const o = objs.find((x) => x.id === hit.object.userData.id); if (o && usable(o) && o.kind !== 'image') return hit.point.z }
      return null
    }
    /** Le plan de travail vient passer par ce qui est dessiné sous le pointeur. Rend faux s'il n'y a rien dessous. */
    const planeToPointer = (s: Slot): boolean => {
      const z = depthUnder(s); if (z === null) return false
      anchorAt(pointAt(s.ndc, z, new THREE.Vector3()), 'Plan de travail posé sur le trait touché : ce que tu traces maintenant passe par là.')
      return true
    }
    let cutBuf = new Float32Array(3 * 256), cutTick = 0
    const cutM = new THREE.Matrix4(), cutR = new THREE.Matrix4(), rigInv = new THREE.Matrix4(), cutOut = cutGeo.getAttribute('position').array as Float32Array
    /** Recalcule les repères de coupe : chaque endroit où un trait (ou un bord de surface) traverse le plan de travail.
     *  Tout est compté dans le repère du plan, où il est à la cote zéro. */
    const markCuts = () => {
      // ponytail: seuls les traits et les bords de surface sont coupés ; pour les volumes et les révolutions il faudrait couper leur maillage
      let n = 0
      content.updateWorldMatrix(true, false); rigInv.copy(rig.matrixWorld).invert()
      for (const o of objs) {
        if ((o.kind !== 'stroke' && o.kind !== 'surface') || !layerOf(o.layer)?.visible) continue
        const own = objMatrix(o)
        for (const S of symMatrices(o.sym, o.symN)) {
          m4.multiplyMatrices(rigInv, content.matrixWorld).multiply(S).multiply(own)
          for (const line of [o.pts, o.pts2 ?? []]) {
            if (line.length < 2) continue
            if (cutBuf.length < line.length * 3) cutBuf = new Float32Array(line.length * 3)
            for (let i = 0; i < line.length; i++) { tmp.fromArray(line[i]).applyMatrix4(m4); cutBuf[i * 3] = tmp.x; cutBuf[i * 3 + 1] = tmp.y; cutBuf[i * 3 + 2] = tmp.z }
            n = crossings(cutBuf, line.length, 0, 0.012, cutOut, n)
          }
        }
      }
      cutGeo.setDrawRange(0, n); cutGeo.getAttribute('position').needsUpdate = true
    }
    /** Jalon (0..1 dans l'image de la caméra) → pixel de l'écran. La vidéo est affichée en miroir et
     *  en « cover » : elle déborde en haut et en bas (ou sur les côtés) quand la fenêtre n'a pas ses proportions. */
    const toScreen = (x: number, y: number) => {
      const W = overlay.width, H = overlay.height, va = video.videoWidth > 0 ? video.videoWidth / video.videoHeight : W / H
      return W / H > va ? { x: (1 - x) * W, y: H / 2 + (y - 0.5) * W / va } : { x: W / 2 + (0.5 - x) * H * va, y: y * H }
    }
    const readHands = (res: HandFrame, p: typeof P, now: number) => {
      const W = overlay.width, H = overlay.height
      const hands = (res.landmarks ?? []).slice(0, 2)
      const palms = hands.map((lm) => toScreen(lm[9].x, lm[9].y))
      // garder chaque main dans sa case d'une image à l'autre (la plus proche de sa position précédente)
      const cost = (i: number, s: number) => (slots[s].has ? dist2(palms[i], slots[s].palmScr) : 0)
      let order = [0, 1]
      if (hands.length === 2) { if (cost(0, 1) + cost(1, 0) < cost(0, 0) + cost(1, 1)) order = [1, 0] }
      else if (hands.length === 1) order = [slots[1].has && (!slots[0].has || cost(0, 1) < cost(0, 0)) ? 1 : 0]
      const used = new Set<number>()
      hands.forEach((lm, i) => {
        const s = slots[order[i]], leap = res.leap?.[i], g = res.gestures?.[i]?.[0]?.categoryName ?? 'None'
        used.add(order[i])
        const hs = Math.max(0.02, Math.hypot(lm[0].x - lm[9].x, lm[0].y - lm[9].y))
        if (g === 'Closed_Fist') { if (!s.fistAt) s.fistAt = now } else s.fistAt = 0
        if (g === 'Open_Palm') { if (!s.openAt) s.openAt = now } else s.openAt = 0
        s.fist = s.fistAt ? now - s.fistAt : 0; s.open = s.openAt ? now - s.openAt : 0
        const raw = isPinching(res, i, s.pinch) && s.fist < FIST_MS
        // anti-rebond : 50 ms pour fermer, 90 ms pour rouvrir, et rien pendant le quart de seconde où la
        // main entre dans le champ (détection encore instable) : fini les traits parasites
        if (!s.has) s.since = now
        if (raw !== s.raw) { s.raw = raw; s.rawAt = now }
        if (s.fist >= FIST_MS) s.pinch = false
        else if (raw && !s.pinch && now - s.rawAt >= 50 && now - s.since >= 250) s.pinch = true
        else if (!raw && s.pinch && now - s.rawAt >= 90) s.pinch = false
        // point d'action : milieu pouce-index (la paume quand le poing est fermé, plus stable)
        const ax = s.fist >= FIST_MS ? lm[9].x : (lm[4].x + lm[8].x) / 2, ay = s.fist >= FIST_MS ? lm[9].y : (lm[4].y + lm[8].y) / 2
        const scr = toScreen(ax, ay), dt = clamp(0.004, 0.1, (now - s.seen) / 1000)
        // Saut du capteur : un point d'action qui traverse 16 % de l'écran en une image, ou une main que le Leap dit
        // ne presque plus voir, n'est pas un geste. On garde l'ancien point. Si le saut dure, la main a vraiment
        // changé de place : le trait en cours s'arrête là plutôt que de filer d'un bout à l'autre de l'écran.
        const far = s.has && !s.fresh && (dist2(scr, s.scr) > 0.16 * W || (!!leap && (res.gestures?.[i]?.[0]?.score ?? 1) < 0.15))
        const wild = far && s.glitch < 3
        if (far && !wild) { s.pinch = false; s.raw = false; s.since = now; s.euro.reset() }
        s.glitch = wild ? s.glitch + 1 : 0
        if (!wild) s.scr = scr
        s.palmScr = palms[i]; s.tip = toScreen(lm[8].x, lm[8].y)
        // Serrage de la pince, de 0 (ouverte) à 1 (doigts qui se touchent). Dès qu'elle se desserre nettement, les
        // doigts sont en train de s'écarter : leur milieu se déplace sans que la main ait bougé. On fige le point.
        const w3 = res.worldLandmarks?.[i]
        const tight = leap ? leap.pinch : w3 && w3.length >= 21 ? clamp(0, 1, 1 - (Math.hypot(w3[4].x - w3[8].x, w3[4].y - w3[8].y, w3[4].z - w3[8].z) * 1000 - 20) / 30) : clamp(0, 1, 1 - (Math.hypot(lm[4].x - lm[8].x, lm[4].y - lm[8].y) / hs - 0.2) / 0.3)
        s.peak = s.pinch ? Math.max(tight, s.peak - 0.4 * dt) : tight
        s.hold = s.pinch && tight < s.peak - 0.25
        if (!s.has) s.palmS = { ...palms[i] }; else { s.palmS.x += (palms[i].x - s.palmS.x) * 0.45; s.palmS.y += (palms[i].y - s.palmS.y) * 0.45 }
        s.ndc.set(s.scr.x / W * 2 - 1, -(s.scr.y / H * 2 - 1))
        // Profondeur. À plat : tout se dessine sur le plan de dessin, face à l'écran (le plus précis). Libre :
        // millimètres réels du Leap, ou taille apparente de la main à la caméra (main poussée vers l'écran =
        // plus loin dans la scène), autour du plan de dessin.
        if (leap && zRef === null) zRef = leap.pinchMm.z   // la profondeur zéro = là où la main se tient d'abord
        // À la caméra, la profondeur vient de la taille apparente de la main, mesurée sur ses 21 jalons (une main
        // qui s'incline ne passe plus pour une main qui recule), rapportée à sa taille à l'entrée dans le champ.
        const va = video.videoWidth > 0 ? video.videoWidth / video.videoHeight : W / H
        const sc = !leap && w3 && w3.length >= 21 ? handScale(lm, w3, va) : 0
        if (sc && (!s.scaleRef || now - s.since < 250)) s.scaleRef = sc
        let dz = 0
        if (p.flat) s.zf = null
        else {
          // zone morte : près du plan de dessin la profondeur reste à zéro, le trait ne quitte le plan que si on le veut
          if (leap) dz = deadzone(leap.pinchMm.z - (zRef ?? 0), 12) * visW() * leapWidthPerMm() * p.depthGain
          else dz = -deadzone(sc ? depthFromScale(sc, s.scaleRef) : clamp(-1, 1, (hs - 0.16) / 0.12), 0.08) * 1.2 * p.depthGain
          s.zf = s.zf === null ? dz : s.zf + (dz - s.zf) * (1 - Math.exp(-dt * 2 * Math.PI * (leap ? 6 : 1.8)))   // la profondeur tremble plus que le reste : filtre à part
          dz = s.zf
        }
        pointOn(s.ndc, wp === 'screen' ? clamp(-3.5, 3.5, planeZ + dz) - planeZ : dz * (planeN.z < 0 ? -1 : 1), tmp)   // la main qui avance vers soi écarte le trait du plan, vers soi
        if (s.fresh || !s.has) s.euro.reset()
        if (!wild && !s.hold) s.p.copy(s.euro.next(tmp, now, p.smooth))
        _e.copy(s.p).project(camera); s.cur = { x: (_e.x * 0.5 + 0.5) * W, y: (-_e.y * 0.5 + 0.5) * H }
        s.fresh = false; s.has = true; s.seen = now; s.leap = leap
        s.lm = lm.map((k: { x: number; y: number }) => toScreen(k.x, k.y))
      })
      for (let i = 0; i < 2; i++) if (!used.has(i)) dropSlot(slots[i])
    }

    // ───────── tourner et zoomer autour de ce qu'on regarde ─────────
    const X_AXIS = new THREE.Vector3(1, 0, 0), Y_AXIS = new THREE.Vector3(0, 1, 0), qa = new THREE.Quaternion(), qb = new THREE.Quaternion()
    /** Les points de tout ce qui est dessiné (calques visibles), dans le repère dessiné. */
    const drawnPoints = (): THREE.Vector3[] => objs.filter((o) => usable(o)).flatMap((o) => { const m = objMatrix(o); return [...o.pts, ...(o.pts2 ?? [])].map((pt) => new THREE.Vector3().fromArray(pt).applyMatrix4(m)) })
    /** Centre du dessin, dans la scène : le pivot des rotations (le centre de l'écran s'il n'y a rien). */
    const pivotOf = (): THREE.Vector3 => { const pts = drawnPoints(); return pts.length ? content.localToWorld(new THREE.Box3().setFromPoints(pts).getCenter(new THREE.Vector3())) : new THREE.Vector3() }
    /** Tourne la vue comme une table tournante : `yaw` autour de la verticale du dessin, `pitch` autour de l'horizontale
     *  de l'écran, bornée entre la vue de dessous et la vue de dessus. L'horizon ne penche jamais, et `pivot` reste
     *  à sa place à l'écran : le dessin tourne sur lui-même au lieu de partir sur le côté. */
    const orbitBy = (yaw: number, pitch: number, pivot: THREE.Vector3) => {
      const before = world.quaternion.clone(), up = Y_AXIS.clone().applyQuaternion(before), tilt = Math.atan2(up.z, up.y)
      const dp = clamp(Math.min(0, -Math.PI / 2 - tilt), Math.max(0, Math.PI / 2 - tilt), pitch)
      world.quaternion.premultiply(qa.setFromAxisAngle(X_AXIS, dp)).multiply(qb.setFromAxisAngle(Y_AXIS, yaw))
      world.position.sub(pivot).applyQuaternion(qa.copy(world.quaternion).multiply(before.invert())).add(pivot)
    }
    /** Zoom autour d'un point de l'écran (en pixels) : ce qui est sous le curseur ou entre les poings y reste. */
    const zoomAt = (factor: number, x: number, y: number) => {
      const z = clamp(ZOOM_MIN, ZOOM_MAX, world.scale.x * factor), kz = z / world.scale.x, u = visW() / window.innerWidth, cx = (x - window.innerWidth / 2) * u, cy = -(y - window.innerHeight / 2) * u
      world.position.set(cx + (world.position.x - cx) * kz, cy + (world.position.y - cy) * kz, world.position.z * kz); world.scale.setScalar(z)
    }
    let dragPivot = new THREE.Vector3()

    // ───────── souris, stylet et doigts (case 2) : même chemin que les mains ─────────
    // Souris et stylet dessinent. Les doigts gèrent l'espace : un doigt tourne la vue (ou dessine, tant qu'aucun
    // stylet n'a été vu), deux doigts zooment, déplacent et pivotent, un toucher bref choisit un objet.
    let drag: null | 'draw' | 'orbit' | 'pan' = null, lastPtr = { x: 0, y: 0 }
    const touches = new Map<number, { x: number; y: number; x0: number; y0: number; t0: number }>()
    const pen = { down: false, pressure: 0, n: 0, now: 0.5, tx: 0, ty: 0 }   // pression cumulée du trait en cours, pression à l'instant, inclinaison du stylet (degrés)
    let two: { a: { x: number; y: number }; b: { x: number; y: number }; spread: number; twist: number; zooming: boolean; turning: boolean; pivot: THREE.Vector3 } | null = null
    let multi = false, dropStroke = false             // geste à plusieurs doigts en cours ; trait à jeter (c'était un toucher ou un début de pincement)
    const ptrNdc = (e: { clientX: number; clientY: number }) => slots[2].ndc.set((e.clientX / window.innerWidth) * 2 - 1, -((e.clientY / window.innerHeight) * 2 - 1))
    const startDraw = (e: { clientX: number; clientY: number }) => {
      lastPtr = { x: e.clientX, y: e.clientY }; ptrNdc(e); drag = 'draw'
      const s = slots[2]; s.scr = { x: e.clientX, y: e.clientY }
      // commencer sur un trait déjà posé : le plan de dessin vient passer par ce point, le nouveau trait s'y attache
      const pp = paramsRef.current, was = { a: anchor.clone(), z: planeZ }
      planeWas = null
      if (pp.planeSnap && MAKES.includes(pp.tool) && !(rem.down && rem.erase) && planeToPointer(s) && (planeZ !== was.z || !anchor.equals(was.a))) planeWas = was
      pointOn(s.ndc, 0, s.p); s.cur = s.scr; s.has = true; s.pinch = true
    }
    const stopDraw = (drop: boolean) => {
      if (drop && planeWas !== null) { anchor.copy(planeWas.a); planeZ = planeWas.z; syncRig() }   // ce n'était pas un trait (deuxième doigt, toucher) : le plan revient où il était
      planeWas = null
      if (drop && act && act.slot === 2) dropStroke = true; drag = null; slots[2].pinch = false; slots[2].has = false
    }
    const onDown = (e: PointerEvent) => {
      if (e.pointerType === 'touch') {
        if (pen.down) return                                   // la paume posée pendant qu'on dessine au stylet ne compte pas
        try { el.setPointerCapture?.(e.pointerId) } catch { /* pointeur déjà relâché */ }
        touches.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t0: performance.now() })
        if (touches.size === 1) {
          multi = false
          if (paramsRef.current.fingerDraws) startDraw(e)
          else { drag = 'orbit'; dragPivot = pivotOf(); lastPtr = { x: e.clientX, y: e.clientY } }
        } else if (touches.size === 2) {
          // un deuxième doigt : ce n'était pas un trait, c'est un geste sur l'espace
          if (drag === 'draw') stopDraw(true)
          drag = null; multi = true
          const [a, b] = [...touches.values()]
          two = { a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y }, spread: 1, twist: 0, zooming: false, turning: false, pivot: pivotOf() }
        }
        return
      }
      try { el.setPointerCapture?.(e.pointerId) } catch { /* pointeur déjà relâché */ }
      if (e.pointerType === 'pen') {
        // un stylet est là : il dessine, les doigts ne servent plus qu'à manier l'espace
        pen.down = true; pen.pressure = pen.now = e.pressure || 0.5; pen.n = 1; pen.tx = e.tiltX || 0; pen.ty = e.tiltY || 0
        touches.clear(); two = null
        if (paramsRef.current.fingerDraws) setFingerDraws(false)
      }
      lastPtr = { x: e.clientX, y: e.clientY }; ptrNdc(e)
      drag = e.button === 2 ? 'orbit' : (e.button === 1 || e.altKey) ? 'pan' : 'draw'
      if (drag === 'orbit') dragPivot = pivotOf()
      if (drag === 'draw') startDraw(e)
    }
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') {
        const t = touches.get(e.pointerId); if (!t) return
        const dx = e.clientX - t.x, dy = e.clientY - t.y; t.x = e.clientX; t.y = e.clientY
        if (touches.size === 1 && !multi) {
          if (drag === 'draw') { ptrNdc(e); slots[2].scr = { x: e.clientX, y: e.clientY } }
          else if (drag === 'orbit') { orbitBy(dx * 0.006, dy * 0.006, dragPivot); viewGoal = null }
        } else if (touches.size === 2 && two) {
          const [a, b] = [...touches.values()], g = twoFinger(two.a, two.b, a, b), u = visW() / window.innerWidth
          world.position.x += g.dx * u; world.position.y -= g.dy * u
          // zoom et rotation ne s'engagent qu'après un vrai écart : déplacer la vue ne la fait ni zoomer ni pivoter
          two.spread *= g.scale; two.twist += g.twist
          if (!two.zooming && Math.abs(two.spread - 1) > 0.06) two.zooming = true
          if (!two.turning && Math.abs(two.twist) > 0.14) two.turning = true
          if (two.zooming) zoomAt(g.scale, g.cx, g.cy)
          if (two.turning) orbitBy(-g.twist, 0, two.pivot)       // doigts dans le sens des aiguilles : le dessin aussi (vu de dessus)
          two.a = { x: a.x, y: a.y }; two.b = { x: b.x, y: b.y }; viewGoal = null
        }
        return
      }
      if (e.pointerType === 'pen' && pen.down) { pen.now = e.pressure || 0.5; pen.pressure += pen.now; pen.n++; pen.tx = e.tiltX || 0; pen.ty = e.tiltY || 0 }
      const dx = e.clientX - lastPtr.x, dy = e.clientY - lastPtr.y; lastPtr = { x: e.clientX, y: e.clientY }
      ptrNdc(e); slots[2].scr = { x: e.clientX, y: e.clientY }
      if (drag === 'orbit') { orbitBy(dx * 0.006, dy * 0.006, dragPivot); viewGoal = null }
      else if (drag === 'pan') { const u = visW() / window.innerWidth; world.position.x += dx * u; world.position.y -= dy * u; viewGoal = null }
    }
    const onUp = (e: PointerEvent) => {
      if (e.pointerType === 'touch') {
        const t = touches.get(e.pointerId); if (!t) return
        touches.delete(e.pointerId)
        // toucher bref et immobile d'un seul doigt : on choisit l'objet dessous (ou on lâche la sélection)
        const tap = e.type === 'pointerup' && !multi && performance.now() - t.t0 < 280 && Math.hypot(t.x - t.x0, t.y - t.y0) < 12
        if (drag === 'draw') stopDraw(tap)
        else if (drag === 'orbit') { if (!tap) settle(dragPivot); drag = null }
        if (two && touches.size < 2) { if (two.turning) settle(two.pivot); two = null }
        if (tap) { ptrNdc(e); slots[2].scr = { x: e.clientX, y: e.clientY }; const o = pick(slots[2]); select(o ? o.id : null); setStatus(o ? 'Objet choisi : ses points sont affichés, le panneau peut lui appliquer les réglages ou le supprimer.' : 'Rien sous le doigt.'); if (paramsRef.current.planeSnap) planeToPointer(slots[2]) }
        return
      }
      if (e.pointerType === 'pen') pen.down = false
      if (drag === 'orbit') settle(dragPivot)
      stopDraw(false)
    }
    // ───────── gyroscope : le plan de dessin suit l'inclinaison de la tablette ─────────
    const gy = { has: false, on: false, remote: false, heading: 0, tilt: 0, last: 0, since: 0, count: -1, pivot: new THREE.Vector3() }
    const onOrient = (e: DeviceOrientationEvent) => {
      if (gy.remote || e.alpha == null || e.beta == null || e.gamma == null) return   // la télécommande, si elle envoie sa pose, a la main
      const pose = devicePose(e.alpha, e.beta, e.gamma, screen.orientation?.angle ?? 0)
      gy.heading = pose.heading; gy.tilt = pose.tilt; gy.has = true
    }
    window.addEventListener('deviceorientation', onOrient)
    /** À chaque image : la vue glisse vers la pose de la tablette. À plat = vue de dessus, debout = vue de face ;
     *  se tourner avec elle fait tourner autour du dessin. Rien ne bouge pendant qu'on trace ou qu'on manie la vue. */
    const followDevice = (p: typeof P, now: number) => {
      if (!p.gyro && !gy.remote) { gy.on = false; gy.since = 0; return }
      if (!gy.since) gy.since = now
      if (!gy.has) { if (now - gy.since > 2500) { setGyro(false); setStatus("Aucune mesure du gyroscope : cet appareil n'en a pas, ou le navigateur ne le laisse pas lire.") } return }
      if (!gy.on) { gy.on = true; gy.last = gy.heading; gy.count = -1 }                 // le cap de départ sert de repère
      if (act || drag || two || viewGoal) return
      if (gy.count !== objs.length) { gy.count = objs.length; gy.pivot = pivotOf() }
      const up = Y_AXIS.clone().applyQuaternion(world.quaternion), dTilt = gy.tilt - Math.atan2(up.z, up.y), dYaw = -angleDiff(gy.heading, gy.last)
      if (Math.abs(dYaw) < 0.002 && Math.abs(dTilt) < 0.002) return                    // la main qui tient la tablette tremble : on ne fait pas vibrer la vue
      orbitBy(dYaw * 0.22, dTilt * 0.22, gy.pivot); gy.last += angleDiff(gy.heading, gy.last) * 0.22   // un cinquième du chemin par image : pas de saut
    }
    // ───────── télécommande : la tablette ou le téléphone pilote la case 2, comme la souris et le stylet ─────────
    const rem = { down: false, hover: false, navAt: 0, pivot: new THREE.Vector3(), inbox: [] as Extract<RemoteMsg, { t: 'ptr' }>[], seenAt: 0, shotAt: 0, erase: false, video: false, videoAt: 0 }
    const remAt = (m: { x: number; y: number }) => ({ clientX: m.x * window.innerWidth, clientY: m.y * window.innerHeight })
    const remPoint = (m: { x: number; y: number }) => { const e = remAt(m); ptrNdc(e); slots[2].scr = { x: e.clientX, y: e.clientY } }
    const remUp = (drop: boolean) => { if (!rem.down) return; rem.down = false; pen.down = false; stopDraw(drop) }
    remoteIn.current = (m) => {
      if (m === 'off') { rem.video = false; rem.inbox.length = 0; remUp(false); if (rem.hover) { rem.hover = false; slots[2].has = false } gy.remote = false; gy.has = false; return }
      if (m.t === 'vid') { rem.video = m.on; rem.videoAt = performance.now(); if (!m.on) remoteLive.current.shot = ''; return }   // sans vidéo : l'image fixe reprend, même inchangée
      rem.seenAt = performance.now()
      if (m.t === 'ptr') rem.inbox.push(m)                              // lu par la boucle d'image (`drainRemote`)
      else if (m.t === 'tap') {
        remPoint(m); const o = pick(slots[2]); select(o ? o.id : null)
        setStatus(o ? 'Objet choisi : ses points sont affichés, le panneau peut lui appliquer les réglages ou le supprimer.' : 'Rien sous le pointeur.')
        if (paramsRef.current.planeSnap) planeToPointer(slots[2])
      } else if (m.t === 'nav') {
        const now = performance.now(); if (now - rem.navAt > 300) rem.pivot = pivotOf(); rem.navAt = now   // un pivot par geste
        const w = visW(); world.position.x += m.dx * w; world.position.y -= m.dy * w
        if (m.s !== 1) zoomAt(m.s, m.cx * window.innerWidth, m.cy * window.innerHeight)
        if (m.r || m.yaw || m.pitch) orbitBy(m.yaw - m.r, m.pitch, rem.pivot)
        viewGoal = null; if (m.end) settle(rem.pivot)
      } else if (m.t === 'gyro') {
        gy.remote = m.on; gy.has = m.on; if (m.on) { gy.heading = m.h; gy.tilt = m.tilt }
      } else if (m.name === 'tool') { if (TOOLS.some((t) => t.id === m.data)) setTool(m.data as Tool) }
      else if (m.name === 'plane') { if (PLANES.some((pl) => pl.id === m.data)) send('plane', m.data) }
      else if (m.name === 'sym') { setSym(m.data); setStatus(m.data === 'none' ? 'Symétrie coupée.' : m.data === 'mirror' ? 'Symétrie miroir : chaque nouveau trait a son reflet.' : `Symétrie radiale : chaque nouveau trait est répété ${paramsRef.current.symN} fois autour de l'axe vertical.`) }
      else if (m.name === 'symn') { setSymN(m.data); setStatus(`Symétrie radiale : ${m.data} répétitions.`) }
      else if (m.name === 'mem') { const n = paramsRef.current.views.length; if (n >= MAX_VIEWS) setStatus(`Déjà ${MAX_VIEWS} vues mémorisées : oublies-en une d'abord.`); else { send('view:add'); setStatus(`Vue ${n + 1} mémorisée.`) } }
      else if (m.name === 'view') { const v = paramsRef.current.views[m.data]; if (v) { send('view:go', v.id); setStatus(`Vue ${m.data + 1}.`) } }
      else if (m.name === 'onobj') send('plane:obj')
      else if (m.name === 'depthto') send('depth:set', m.data)
      else if (m.name === 'wplane') send('wplane', m.data)
      else if (m.name === 'color') setColor(m.data)
      else if (m.name === 'size') setSize(m.data)
      else if (m.name === 'section') { if (SECTIONS.some((x) => x.id === m.data)) setSection(m.data as Section) }
      else if (m.name === 'mat') { if (MATS.some((x) => x.id === m.data)) setMat(m.data as Mat) }
      else if (m.name === 'forget') { const v = paramsRef.current.views[m.data]; if (v) { setViews((vs) => vs.filter((x) => x.id !== v.id)); setStatus(`Vue ${m.data + 1} oubliée.`) } }
      else send(m.name, 'data' in m ? m.data : undefined)
    }
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      if (e.shiftKey) { send('depth', -Math.sign(e.deltaY || e.deltaX)); return }
      zoomAt(clamp(0.5, 2, Math.exp(-e.deltaY * 0.0012)), e.clientX, e.clientY); viewGoal = null   // autour du pointeur
    }
    const noMenu = (e: Event) => e.preventDefault()
    el.addEventListener('pointerdown', onDown); el.addEventListener('pointermove', onMove); el.addEventListener('pointerup', onUp); el.addEventListener('pointercancel', onUp)
    el.addEventListener('wheel', onWheel, { passive: false }); el.addEventListener('contextmenu', noMenu)

    // ───────── repères et outils de géométrie ─────────
    let k = 1                                               // 1 / échelle du monde : taille d'une unité écran en unités dessinées
    const toLocal = (v: THREE.Vector3, snapIt = true): P3 => {
      const q = content.worldToLocal(v.clone()), p = paramsRef.current
      if (snapIt && p.snap) { const st = p.snapStep; q.set(Math.round(q.x / st) * st, Math.round(q.y / st) * st, Math.round(q.z / st) * st) }
      return [q.x, q.y, q.z]
    }
    const d3 = (a: P3, b: P3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
    const invWorldQ = new THREE.Quaternion()
    /** Normale du plat du ruban, dans le repère dessiné : paume (Leap) ou face à l'écran. */
    const palmNormal = (s: Slot): P3 => {
      const n = s.leap ? tmp.set(s.leap.normal.x, s.leap.normal.y, s.leap.normal.z) : s === slots[2] && pen.down ? tmp.fromArray(penNormal(pen.tx, pen.ty)) : tmp.set(0, 0, 1)   // au stylet, le ruban penche comme lui
      n.applyQuaternion(invWorldQ).normalize(); return [n.x, n.y, n.z]
    }
    /** Transformation qui amène le segment (a0, b0) sur (a1, b1) : translation + rotation + échelle. */
    const twoHand = (a0: THREE.Vector3, b0: THREE.Vector3, a1: THREE.Vector3, b1: THREE.Vector3) => {
      const e0 = b0.clone().sub(a0), e1 = b1.clone().sub(a1)
      const s = clamp(0.25, 4, e1.length() / Math.max(1e-4, e0.length()))
      const q = new THREE.Quaternion().setFromUnitVectors(e0.normalize(), e1.normalize())
      const m0 = a0.clone().add(b0).multiplyScalar(0.5), m1 = a1.clone().add(b1).multiplyScalar(0.5)
      return new THREE.Matrix4().makeTranslation(m1.x, m1.y, m1.z).multiply(new THREE.Matrix4().makeRotationFromQuaternion(q)).multiply(new THREE.Matrix4().makeScale(s, s, s)).multiply(new THREE.Matrix4().makeTranslation(-m0.x, -m0.y, -m0.z))
    }
    const scrOf = (pt: P3, own: THREE.Matrix4) => { tmp.fromArray(pt).applyMatrix4(own).applyMatrix4(content.matrixWorld).project(camera); return { x: (tmp.x * 0.5 + 0.5) * overlay.width, y: (-tmp.y * 0.5 + 0.5) * overlay.height } }
    /** Objet sous la position écran : rayon d'abord, sinon point de contrôle le plus proche (traits fins). */
    const pick = (s: Slot): Obj | null => {
      ray.setFromCamera(s.ndc, camera)
      for (const hit of ray.intersectObjects([...nodes.values()], true)) { const o = objs.find((x) => x.id === hit.object.userData.id); if (o && usable(o)) return o }
      let best: Obj | null = null, bd = 34
      for (const o of objs) { if (!usable(o)) continue; const own = objMatrix(o); for (const pt of ctrlPts(o)) { const d = dist2(scrOf(pt, own), s.scr); if (d < bd) { bd = d; best = o } } }
      return best
    }

    // ───────── action en cours (de la pince au relâchement) ─────────
    let draft: Obj | null = null, draftNode: THREE.Group | null = null
    let quiet = false, stale = false   // plusieurs points d'un coup : le brouillon n'est redessiné qu'une fois, à la fin
    const showDraft = () => { if (quiet) { stale = true; return } if (draftNode) disposeNode(draftNode); draftNode = draft ? buildNode(draft) : null; if (draftNode) content.add(draftNode) }
    interface Act { tool: Tool; slot: number; railB: P3[]; ts: number[]; obj?: Obj; start?: P3; pos0?: P3; two?: { a0: THREE.Vector3; b0: THREE.Vector3; m0: THREE.Matrix4 }; handle?: number; pts0?: P3; changed?: boolean; pen?: boolean }
    let act: Act | null = null
    let pendingRail: P3[] | null = null, railNode: THREE.Group | null = null
    let axisO: P3 = [0, 0, 0]
    const setRail = (pts: P3[] | null) => { pendingRail = pts; if (railNode) { disposeNode(railNode); railNode = null } if (pts) { const g = buildGeometry(newObj('stroke', { pts, size: 0.008 * k, section: 'round', taper: 0, sym: 'none' })); if (g) { railNode = new THREE.Group(); railNode.add(new THREE.Mesh(g, railMat)); content.add(railNode) } } }
    const other = (i: number) => (i === 2 ? null : slots[1 - i])
    // l'assistant de tracé : pendant qu'on dessine, un fil blanc montre la forme reconnue
    const ghostMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, depthTest: false })
    let ghostNode: THREE.Mesh | null = null, ghostAt = 0, ghostKind = ''
    const setGhost = (pts: P3[] | null) => {
      if (ghostNode) { ghostNode.geometry.dispose(); ghostNode.removeFromParent(); ghostNode = null }
      const g = pts ? buildGeometry(newObj('stroke', { pts, size: 0.0035 * k, section: 'round', taper: 0, sym: 'none' })) : null
      if (g) { ghostNode = new THREE.Mesh(g, ghostMat); ghostNode.renderOrder = 12; content.add(ghostNode) }
    }
    /** Bouts des traits déjà posés, dans le repère dessiné : là où un nouveau trait peut venir s'accrocher. */
    const anchors = (): P3[] => objs.filter((o) => o.kind === 'stroke' && o.pts.length >= 2 && usable(o)).flatMap((o) => { const m = objMatrix(o); return [o.pts[0], o.pts[o.pts.length - 1]].map((q) => tmp.fromArray(q).applyMatrix4(m).toArray() as P3) })
    const thin = (o: Obj, eps: number) => { const keep = simplify(o.pts, eps); if (o.nrm) o.nrm = keep.map((i) => o.nrm![i]); if (o.w && o.w.length === o.pts.length) o.w = keep.map((i) => o.w![i]); o.pts = keep.map((i) => o.pts[i]) }

    const begin = (i: number, p: typeof P) => {
      const tool: Tool = i === 2 && rem.down && rem.erase ? 'erase' : p.tool   // bouton du stylet tenu sur la télécommande : gomme, le temps du geste
      const s = slots[i], cur = toLocal(s.p), r = Math.max(0.002, p.size * 0.004) * k
      const creating = tool === 'stroke' || tool === 'revolve' || tool === 'surface' || tool === 'prim'
      const lay = layerOf(p.activeLayer)
      if (creating && (!lay || !lay.visible || lay.locked)) { setStatus('Le calque actif est masqué ou verrouillé : choisis-en un autre pour dessiner.'); return }
      act = { tool: tool, slot: i, railB: [], ts: [performance.now()], pen: i === 2 && pen.down }; if (i < 2) lastHand = i
      if (tool === 'stroke') draft = newObj('stroke', { pts: [cur], nrm: [palmNormal(s)], size: r, ...(act.pen ? { w: [pressureWidth(pen.now)] } : null) })   // au stylet, l'épaisseur suit la pression point par point
      else if (tool === 'revolve') { const o2 = other(i); if (o2?.has && !o2.pinch && o2.fist < FIST_MS) axisO = toLocal(o2.p); draft = newObj('revolve', { pts: [cur], axisO, axisD: [0, 1, 0], sides: p.sides, sweep: p.sweepDeg }) }
      else if (tool === 'surface') draft = newObj('stroke', { pts: [cur], size: 0.008 * k, section: 'round', taper: 0 })
      else if (tool === 'prim') draft = newObj('prim', { prim: p.prim, pts: [cur, cur] })
      else if (tool === 'grab') {
        let o = pick(s); if (!o) { act = null; setStatus('Rien sous la pince : vise un objet.'); return }
        pushHistory()
        if (p.duplicate) { o = { ...JSON.parse(JSON.stringify(o)), id: `o${(seq++).toString(36)}${Date.now().toString(36)}` } as Obj; objs.push(o); refresh(o); setCount(objs.length) }
        act.obj = o; act.start = toLocal(s.p, false); act.pos0 = [...o.pos] as P3
      } else if (tool === 'edit') {
        const sel = objs.find((x) => x.id === selId)
        if (sel) { const own = objMatrix(sel); let bi = -1, bd = 30; ctrlPts(sel).forEach((pt, j) => { const d = dist2(scrOf(pt, own), s.scr); if (d < bd) { bd = d; bi = j } })
          if (bi >= 0) { pushHistory(); act.obj = sel; act.handle = bi; act.start = toLocal(s.p, false); act.pts0 = [...ctrlPts(sel)[bi]] as P3; return } }
        const o = pick(s); select(o ? o.id : null); act = null
        setStatus(o ? 'Objet sélectionné : tire un point jaune, ou « Appliquer les réglages » dans le panneau.' : 'Rien sous la pince.')
      }
      if (draft) showDraft()
    }

    const update = (p: typeof P) => {
      const a = act!, s = slots[a.slot], cur = toLocal(s.p), o2 = other(a.slot)
      if (draft && (a.tool === 'stroke' || a.tool === 'revolve' || a.tool === 'surface')) {
        const last = draft.pts[draft.pts.length - 1], step = Math.max(0.006 * k, draft.size * 0.6)
        if (a.tool === 'stroke' && p.straight) {
          // trait droit ; avec l'aimant, il s'aligne sur l'axe le plus proche (à moins de 12°)
          const a0 = draft.pts[0], v = [cur[0] - a0[0], cur[1] - a0[1], cur[2] - a0[2]], len = Math.hypot(v[0], v[1], v[2])
          let end = cur
          if (p.snap && len > 1e-6) { const ax = v.map((x) => Math.abs(x) / len), m = ax.indexOf(Math.max(...ax)); if (ax[m] > Math.cos(12 * Math.PI / 180)) { end = [...a0] as P3; end[m] = cur[m] } }
          draft.pts = [a0, end]; draft.nrm = [draft.nrm![0], draft.nrm![0]]; delete draft.w; showDraft()
        } else if (d3(cur, last) > step && !s.hold) {
          draft.pts.push(cur); draft.nrm?.push(palmNormal(s)); draft.w?.push(pressureWidth(pen.now)); a.ts.push(performance.now())
          if (a.tool === 'surface' && o2?.has && o2.pinch) { a.railB.push(toLocal(o2.p)); if (a.railB.length >= 2) { draft.kind = 'surface'; draft.pts2 = a.railB } }
          showDraft()
          if (p.assist && a.tool !== 'surface' && draft.pts.length >= 6 && performance.now() - ghostAt > 120) {
            ghostAt = performance.now()
            const g = recognize(a.slot < 2 ? dehook(draft.pts, draft.size) : draft.pts, p.assist)
            setGhost(g.kind === 'free' ? null : g.pts)
            if (g.kind !== ghostKind) { const before = ghostKind; ghostKind = g.kind; if (g.kind !== 'free') setStatus(`Assistant : ${g.label}. Relâche pour l'obtenir.`); else if (before) setStatus('Assistant : courbe libre.') }
          }
        }
      } else if (draft && a.tool === 'prim') { draft.pts[1] = cur; showDraft() }
      else if (a.tool === 'grab' && a.obj) {
        const o = a.obj, c = toLocal(s.p, false)
        if (o2?.has && o2.pinch) {
          const A = new THREE.Vector3().fromArray(c), B = new THREE.Vector3().fromArray(toLocal(o2.p, false))
          if (!a.two) a.two = { a0: A, b0: B, m0: objMatrix(o) }
          else { const m = twoHand(a.two.a0, a.two.b0, A, B).multiply(a.two.m0), pos = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3(); m.decompose(pos, q, sc); o.pos = pos.toArray() as P3; o.quat = q.toArray() as Obj['quat']; o.scale = sc.x }
        } else {
          if (a.two) { a.two = undefined; a.start = c; a.pos0 = [...o.pos] as P3 }   // la 2e main a lâché : repartir de la pose actuelle
          let np: P3 = [a.pos0![0] + c[0] - a.start![0], a.pos0![1] + c[1] - a.start![1], a.pos0![2] + c[2] - a.start![2]]
          if (p.snap) np = np.map((x) => Math.round(x / p.snapStep) * p.snapStep) as P3
          o.pos = np
        }
        setPose(o); if (selId === o.id) showHandles()
      } else if (a.tool === 'edit' && a.obj && a.handle !== undefined) {
        // déplacement du point = déplacement de la main, ramené dans le repère propre de l'objet
        const o = a.obj, c = toLocal(s.p, false)
        const dlt = tmp.set(c[0] - a.start![0], c[1] - a.start![1], c[2] - a.start![2]).applyQuaternion(new THREE.Quaternion().fromArray(o.quat).invert()).divideScalar(o.scale)
        let np: P3 = [a.pts0![0] + dlt.x, a.pts0![1] + dlt.y, a.pts0![2] + dlt.z]
        if (p.snap) np = np.map((x) => Math.round(x / p.snapStep) * p.snapStep) as P3
        if (a.handle < o.pts.length) o.pts[a.handle] = np; else o.pts2![a.handle - o.pts.length] = np
        refresh(o); showHandles()
      } else if (a.tool === 'paint' || a.tool === 'erase') {
        const o = pick(s); if (!o) return
        if (a.tool === 'erase') { if (!a.changed) pushHistory(); a.changed = true; remove(o.id) }
        else if (o.kind !== 'image' && (o.color !== p.color || o.mat !== p.mat)) { if (!a.changed) pushHistory(); a.changed = true; o.color = p.color; o.mat = p.mat; refresh(o) }
      }
    }

    const devLog: any[] = []
    const end = () => {
      const a = act!; act = null
      if (dropStroke) { dropStroke = false; draft = null; showDraft(); setGhost(null); ghostKind = ''; return }   // c'était un toucher ou le début d'un geste à deux doigts
      const d = draft, hinted = ghostKind !== '' && ghostKind !== 'free'; draft = null; showDraft(); setGhost(null); ghostKind = ''
      let shaped: Guess | null = null
      const note: any = { tool: a.tool, slot: a.slot, n0: d?.pts.length ?? 0, out: 'rien' }; if (import.meta.env.DEV) { devLog.push(note); if (devLog.length > 300) devLog.shift() }   // journal des fins de trait, pour les essais
      if (d) {
        // À la main, les derniers points sont ceux des doigts qui s'écartent (la pince ne se déclare ouverte
        // qu'après 90 ms) : on les retire, sinon chaque trait finit par un crochet.
        if (a.slot < 2 && d.kind !== 'surface' && a.ts.length === d.pts.length) {
          const cut = performance.now() - 110
          let n = d.pts.length
          while (n > 2 && a.ts[n - 1] > cut) n--
          d.pts.length = n; if (d.nrm) d.nrm.length = n
        }
        note.n1 = d.pts.length
        const drawn = { pts: d.pts.slice(), nrm: d.nrm?.slice(), w: d.w?.slice() }, drawnLen = pathLen(drawn.pts)   // le geste tel qu'il a été fait
        const sound = (q: P3[]) => q.length >= 2 && q.every((v) => v.every(Number.isFinite)) && pathLen(q) >= drawnLen * 0.4
        const pa = paramsRef.current, soften = Math.round(pa.smooth * 3)
        const helped = !!pa.assist && d.kind !== 'surface' && d.kind !== 'prim' && (a.tool === 'revolve' || (a.tool === 'stroke' && !pa.straight)) && d.pts.length >= 4
        // à la main, ce qui reste du crochet de début ou de fin s'en va, assistant ou pas
        if (a.slot < 2 && (a.tool === 'stroke' || a.tool === 'revolve') && !pa.straight && d.kind !== 'surface') { const cut = dehook(d.pts, d.size), from = d.pts.indexOf(cut[0]); if (d.nrm) d.nrm = d.nrm.slice(from, from + cut.length); d.pts = cut }
        note.n2 = d.pts.length
        if (helped) {
          // l'assistant : la forme voulue (droite, arc, cercle, polygone) ou la courbe nettoyée
          const g = recognize(d.pts, pa.assist as 1 | 2), tol = 0.02 * visW() * k
          const hooked = g.closed ? { pts: g.pts, snapped: 0 } : snapEnds(g.pts, anchors(), tol)
          const fitted: Guess = { ...g, pts: hooked.pts }
          note.kind = g.kind; note.snapped = hooked.snapped
          if (g.kind === 'free' || a.tool === 'revolve') { const n0 = d.nrm; d.pts = fitted.pts; if (n0) d.nrm = fitted.pts.map((_, i) => n0[Math.min(i, n0.length - 1)]); if (a.tool === 'revolve' && g.kind !== 'free') setStatus(`Assistant : profil en ${g.label}.`); else if (hinted) setStatus(g.closed ? 'Assistant : courbe libre, boucle refermée.' : 'Assistant : courbe libre, gardée telle que dessinée.') }
          else shaped = sound(fitted.pts) ? fitted : null
        } else if (soften && d.kind === 'stroke' && d.pts.length > 3 && a.ts.length >= d.pts.length) d.pts = relax(d.pts, soften)
        if (a.tool === 'stroke') {
          // à la main, un trait plus court que deux fois son épaisseur est une pince involontaire : on ne le garde pas
          const len = d.pts.reduce((e, q, i) => (i ? e + d3(q, d.pts[i - 1]) : 0), 0)
          note.len = len; note.size = d.size
          if (a.slot < 2 && len < d.size * 4) { note.out = 'trop bref'; setStatus('Pince trop brève : rien de tracé.'); return }
          // stylet : appuyer épaissit le trait, point par point (pleins et déliés) ; trait droit ou trop bref : pression moyenne
          if (a.pen && pen.n > 3) { if (d.w) d.w = smoothWidths(stretch(d.w, d.pts.length)); else d.size *= pressureScale(pen.pressure / pen.n) } else delete d.w
          if (d.pts.length > 2) thin(d, d.size * 0.25)
          // garde-fou : si le nettoyage a abîmé le trait (points confondus, valeurs impossibles), on pose le geste d'origine
          if (!sound(d.pts)) { d.pts = drawn.pts; d.nrm = drawn.nrm; if (d.w) d.w = drawn.w; note.sauve = true }
          commit(d)
          if (shaped) {   // le trait d'origine est posé, puis remplacé : un « Annuler » le rend tel qu'il a été dessiné
            pushHistory(); const n0 = d.nrm?.[0]
            d.pts = shaped.pts; if (n0) d.nrm = shaped.pts.map(() => n0); if (d.w) d.w = stretch(d.w, d.pts.length)
            refresh(d); autosave(); setStatus(`Assistant : ${shaped.label}. « Annuler » rend ton trait d'origine.`)
          }
          note.out = 'posé'; note.n3 = d.pts.length; note.fini = d.pts.every((q) => q.every(Number.isFinite)); note.long = d.pts.reduce((e, q, i) => (i ? e + d3(q, d.pts[i - 1]) : 0), 0)
        }
        else if (a.tool === 'revolve') { thin(d, 0.004 * k); if (d.pts.length >= 2) commit(d); else setStatus('Profil trop court : pince et déplace la main pour tracer le profil.') }
        else if (a.tool === 'prim') { if (d3(d.pts[0], d.pts[1]) > 0.03 * k) commit(d); else setStatus('Volume trop petit : pince, écarte la main, puis relâche.') }
        else if (a.tool === 'surface') {
          const p = paramsRef.current, mk = (A: P3[], B: P3[]) => newObj('surface', { pts: A, pts2: B, section: p.section })
          if (d.kind === 'surface' && d.pts2 && d.pts2.length >= 2) { const kA = simplify(d.pts, 0.004 * k), kB = simplify(d.pts2, 0.004 * k); commit(mk(kA.map((i) => d.pts[i]), kB.map((i) => d.pts2![i]))); setRail(null) }
          else if (d.pts.length >= 2) {
            thin(d, 0.004 * k)
            if (pendingRail) { commit(mk(pendingRail, d.pts)); setRail(null); setStatus('Surface tendue entre les deux bords.') }
            else { setRail(d.pts); setStatus('Premier bord posé : trace maintenant le second bord.') }
          }
        }
      }
      if ((a.tool === 'grab' || a.tool === 'edit' || a.changed) && (a.obj || a.changed)) autosave()
    }

    // ───────── navigation à la main ─────────
    // Un poing : tourner la vue, donc changer de plan de dessin. Deux poings : zoomer en les écartant
    // et déplacer en les bougeant ensemble, comme sur un écran tactile. Tout se lit sur la position
    // des poings à l'écran : la profondeur estimée, trop bruitée, n'entre pas en jeu.
    let nav: { key: string; a: { x: number; y: number }; b: { x: number; y: number }; pivot: THREE.Vector3; tx: number; ty: number; d00: number; zooming: boolean } | null = null
    let navMode = ''
    let viewGoal: View | null = null
    /** En lâchant, si la vue est à moins de 8° d'un plan de dessin, elle s'y pose exactement. */
    const settle = (pivot: THREE.Vector3) => {
      for (const pl of PLANES) {
        const q = new THREE.Quaternion().fromArray(pl.quat), ang = world.quaternion.angleTo(q)
        if (ang < 0.002 || ang > 0.14) continue
        const delta = q.clone().multiply(world.quaternion.clone().invert())
        viewGoal = { id: '', pos: world.position.clone().sub(pivot).applyQuaternion(delta).add(pivot).toArray() as P3, quat: pl.quat, scale: world.scale.x }
        planeIdx = PLANES.indexOf(pl); setStatus(`Vue posée sur le plan : ${pl.label}.`); return
      }
    }
    const navigate = () => {
      navMode = ''
      const f = [slots[0], slots[1]].filter((s) => s.has && s.fist >= FIST_MS)
      if (act || !f.length) { if (nav && !nav.key.includes(',') && !act) settle(nav.pivot); nav = null; return }
      viewGoal = null
      const key = f.map((s) => slots.indexOf(s)).join(), A = f[0].palmS, B = (f[1] ?? f[0]).palmS
      const W = overlay.width, u = visW() / W
      if (!nav || nav.key !== key) nav = { key, a: { ...A }, b: { ...B }, pivot: pivotOf(), tx: 0, ty: 0, d00: dist2(A, B), zooming: false }
      else if (f.length === 1) {
        // Un poing : la vue tourne autour du dessin. Un geste franchement horizontal ne fait que tourner, un geste
        // franchement vertical ne fait que basculer : plus de vue qui penche quand on voulait seulement pivoter.
        const dx = A.x - nav.a.x, dy = A.y - nav.a.y
        nav.tx += dx; nav.ty += dy
        const far = Math.hypot(nav.tx, nav.ty) > 24, onlyYaw = far && Math.abs(nav.tx) > 2 * Math.abs(nav.ty), onlyPitch = far && Math.abs(nav.ty) > 2 * Math.abs(nav.tx)
        orbitBy(onlyPitch ? 0 : dx / W * ORBIT, onlyYaw ? 0 : dy / W * ORBIT, nav.pivot)
        navMode = onlyYaw ? 'tourner' : onlyPitch ? 'basculer' : 'tourner la vue'
      } else {
        // Deux poings : on déplace en les bougeant ensemble. Le zoom ne s'engage que si leur écart a changé de 8 %
        // depuis le début du geste : déplacer la vue ne la fait plus zoomer par accident.
        const d0 = dist2(nav.a, nav.b), d1 = dist2(A, B), mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2
        world.position.x += (mx - (nav.a.x + nav.b.x) / 2) * u; world.position.y -= (my - (nav.a.y + nav.b.y) / 2) * u
        if (!nav.zooming && nav.d00 > 60 && Math.abs(d1 / nav.d00 - 1) > 0.08) nav.zooming = true
        if (nav.zooming && d0 > 60 && d1 > 60) zoomAt(d1 / d0, mx, my)
        navMode = nav.zooming ? `zoom ×${world.scale.x.toFixed(2)}` : 'déplacer'
      }
      nav.a = { ...A }; nav.b = { ...B }
    }

    // ───────── palette autour de la paume ouverte ─────────
    // On pointe un bouton avec l'index de l'autre main et on attend une demi-seconde : pas de pince à
    // réussir pendant qu'on vise.
    let menu: { slot: number; hover: number; since: number; fired: number } | null = null, lastHand = -1   // dernière main qui a agi
    const menuItem = (c: { x: number; y: number }, j: number) => { const a = -Math.PI / 2 + j / MENU.length * Math.PI * 2; return { x: c.x + Math.cos(a) * 138, y: c.y + Math.sin(a) * 138 } }
    /** La main `i` est-elle en train de viser la palette ? (alors elle ne dessine pas) */
    const aiming = (i: number) => !!menu && i === 1 - menu.slot && dist2(slots[i].tip, slots[menu.slot].palmS) < 200
    const palette = (now: number) => {
      const prev = menu; menu = null
      if (act) return
      const m = [0, 1].find((i) => i !== lastHand && slots[i].has && slots[i].open >= OPEN_MS && !slots[i].pinch && slots[1 - i].has)
      if (m === undefined) return
      const h = slots[1 - m], c = slots[m].palmS
      let hover = -1
      MENU.forEach((_, j) => { if (dist2(menuItem(c, j), h.tip) < 40) hover = j })
      const same = !!prev && prev.slot === m && prev.hover === hover
      menu = { slot: m, hover, since: same ? prev!.since : now, fired: same ? prev!.fired : 0 }
      if (hover < 0) return
      const it = MENU[hover]
      // premier déclenchement après le temps de pointage ; « Annuler » se répète tant qu'on reste dessus
      if (!(menu.fired ? it.id === 'undo' && now - menu.fired >= 900 : now - menu.since >= DWELL_MS)) return
      menu.fired = now
      if (it.id === 'undo') send('undo'); else if (it.id === 'plane') send('plane', 'next'); else if (it.id === 'home') send('recenter')
      else { setTool(it.id as Tool); setStatus(`Outil : ${it.label}`) }
    }

    // ───────── commandes venues du panneau ─────────
    const download = (blob: Blob, name: string) => { const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1500) }
    const visibleObjs = () => objs.filter((o) => layerOf(o.layer)?.visible)
    let planeIdx = 0, lastZoom = 1
    const run = (c: Cmd, p: typeof P) => {
      const restore = (json: string) => { objs = JSON.parse(json); select(null); setRail(null); syncAll(); autosave() }
      switch (c.type) {
        case 'undo': if (past.length) { future.push(JSON.stringify(objs)); restore(past.pop()!); setStatus('↶ Annulé.') } else setStatus('Rien à annuler.'); break
        case 'redo': if (future.length) { past.push(JSON.stringify(objs)); restore(future.pop()!); setStatus('↷ Refait.') } else setStatus('Rien à refaire.'); break
        case 'clearAll': if (objs.length) {   // toute la scène, tous calques confondus ; un seul « Annuler » la rend
          const n = objs.length; pushHistory(); [...objs].forEach((o) => remove(o.id)); setRail(null); autosave()
          setStatus(`Scène effacée : ${n} objet${n > 1 ? 's' : ''} retiré${n > 1 ? 's' : ''}. « Annuler » pour tout retrouver.`)
        } else setStatus('La scène est déjà vide.'); break
        case 'clear': if (objs.some((o) => o.layer === p.activeLayer)) { pushHistory(); objs.filter((o) => o.layer === p.activeLayer).forEach((o) => remove(o.id)); autosave(); setStatus('Calque actif vidé (Annuler pour le retrouver).') } break
        case 'delete': if (selId) { pushHistory(); remove(selId); autosave() } break
        case 'apply': { const o = objs.find((x) => x.id === selId); if (!o || o.kind === 'image') break
          pushHistory(); const sc = p.size * 0.004 * k
          Object.assign(o, { color: p.color, mat: p.mat, sym: p.sym, symN: p.symN, section: p.section, taper: p.taper })
          if (o.kind === 'stroke') o.size = sc
          if (o.kind === 'revolve') { o.sides = p.sides; o.sweep = p.sweepDeg }
          refresh(o); showHandles(); autosave(); setStatus('Réglages appliqués à la sélection.'); break }
        case 'axis': axisO = [0, 0, 0]; setStatus('Axe de révolution remis au centre.'); break
        case 'recenter': viewGoal = { id: '', pos: [0, 0, 0], quat: [0, 0, 0, 1], scale: 1 }; anchor.set(0, 0, 0); planeZ = 0; syncRig(); planeIdx = 0; setStatus('Vue recentrée : plan de face, zoom ×1.'); break
        case 'depth': setPlane(coord() + c.data * (wp === 'screen' ? 0.15 : Math.max(0.01, 0.15 * k) * (planeN.z < 0 ? -1 : 1))); break   // avancer (vers soi) ou reculer le plan, d'un pas constant à l'écran (boutons, clavier, télécommande)
        case 'wplane': {   // changer de plan de travail ; 'next' = le suivant de la liste
          const w = c.data === 'next' ? WPLANES[(WPLANES.findIndex((x) => x.id === wp) + 1) % WPLANES.length] : WPLANES.find((x) => x.id === c.data); if (!w) break
          wp = w.id; syncRig(); setPlan(wp); planeAt = performance.now(); setStatus(`Plan de travail « ${w.label} » : ${w.hint}.`); break }
        case 'depth:set': setPlane(+c.data || 0); break          // le curseur de la barre « Plan »
        case 'plane:under': if (!planeToPointer(slots[2])) setStatus('Aucun trait sous le pointeur : vise un trait, puis appuie sur P.'); break
        case 'plane': {   // amener un plan de dessin face à l'écran, sans toucher au zoom
          planeIdx = c.data === 'next' ? (planeIdx + 1) % PLANES.length : Math.max(0, PLANES.findIndex((x) => x.id === c.data))
          viewGoal = { id: '', pos: [0, 0, 0], quat: PLANES[planeIdx].quat, scale: world.scale.x }; setStatus(`Plan de dessin : ${PLANES[planeIdx].label}.`); break }
        case 'fit': {   // tout le dessin dans le cadre, sans changer l'orientation
          const pts = drawnPoints(); if (!pts.length) { setStatus('Rien à cadrer : la scène est vide.'); break }
          const ctr = new THREE.Box3().setFromPoints(pts).getCenter(new THREE.Vector3()), rad = Math.max(0.05, ...pts.map((q) => q.distanceTo(ctr)))
          const z = clamp(ZOOM_MIN, ZOOM_MAX, 0.36 * Math.min(visW(), visW() / camera.aspect) / rad)   // de la marge pour la barre d'outils
          viewGoal = { id: '', pos: ctr.applyQuaternion(world.quaternion).multiplyScalar(-z).toArray() as P3, quat: world.quaternion.toArray() as View['quat'], scale: z }
          setStatus('Tout le dessin est dans le cadre.'); break }
        case 'orbit': viewGoal = null; orbitBy(c.data[0], c.data[1], pivotOf()); break
        case 'zoom': { const z = clamp(ZOOM_MIN, ZOOM_MAX, world.scale.x * c.data), kz = z / world.scale.x
          viewGoal = { id: '', pos: world.position.clone().multiplyScalar(kz).toArray() as P3, quat: world.quaternion.toArray() as View['quat'], scale: z }; break }
        case 'view:add': setViews((v) => [...v, { id: `v${Date.now()}`, pos: world.position.toArray() as P3, quat: world.quaternion.toArray() as View['quat'], scale: world.scale.x, z: wp === 'screen' ? planeZ : undefined }]); break
        case 'view:go': { const v = p.views.find((x) => x.id === c.data) ?? null; viewGoal = v; if (v && typeof v.z === 'number' && wp === 'screen') setPlane(v.z, null); break }   // plan « écran » : la vue revient avec sa profondeur
        case 'raise': {   // élever le trait choisi : sa copie à la hauteur du plan horizontal, reliée à lui par des montants (bouts et coins)
          const o = objs.find((x) => x.id === selId)
          if (!o || o.kind !== 'stroke' || o.pts.length < 2 || !usable(o)) { setStatus("Choisis d'abord un trait (un toucher bref dessus), puis élève-le : sa copie monte, reliée par des montants."); break }
          const own = objMatrix(o), base = o.pts.map((q) => tmp.fromArray(q).applyMatrix4(own).toArray() as P3)
          const y0 = base.reduce((a, q) => a + q[1], 0) / base.length
          const h = wp !== 'screen' && Math.abs(anchor.y - y0) > 0.05 * k ? anchor.y : y0 + 0.6 * k   // la hauteur du plan horizontal ; s'il est resté sur le tracé : un cran au-dessus
          const same = { layer: o.layer, color: o.color, mat: o.mat, size: o.size, section: o.section, taper: o.taper, sym: o.sym, symN: o.symN }
          const up = (q: P3): P3 => [q[0], q[1] + h - y0, q[2]]
          pushHistory()
          const top = newObj('stroke', { ...same, pts: base.map(up), w: o.w }), posts = corners(base).map((i) => newObj('stroke', { ...same, pts: [base[i], up(base[i])] }))
          for (const n of [top, ...posts]) { objs.push(n); refresh(n) }
          setCount(objs.length); autosave(); select(top.id)
          if (wp !== 'screen') { anchor.y = clamp(-12, 12, h); syncRig() }
          setStatus(`Tracé élevé de ${Math.abs(h - y0).toFixed(2)} : ${posts.length} montant${posts.length > 1 ? 's' : ''}. La copie du haut est choisie (« Élever » encore pour un étage de plus), le plan horizontal est à sa hauteur.`); break }
        case 'plane:obj': {   // le plan de dessin passe par le centre de l'objet choisi, sans changer la vue
          const o = objs.find((x) => x.id === selId), pts = o ? ctrlPts(o) : []
          if (!o || !pts.length) { setStatus("Choisis d'abord un objet (un toucher bref dessus), puis pose le plan dessus."); break }
          const own = objMatrix(o), box = new THREE.Box3().setFromPoints(pts.map((q) => new THREE.Vector3().fromArray(q).applyMatrix4(own)))
          anchorAt(content.localToWorld(box.getCenter(new THREE.Vector3())), "Plan de travail posé sur l'objet choisi : les traits suivants passent par son centre."); break }
        case 'image': { const lay = layerOf(p.activeLayer); if (!lay || lay.locked) { setStatus('Calque actif verrouillé.'); break }
          commit(newObj('image', { pts: [toLocal(tmp.set(0, 0, 0), false)], size: 1.2 * k, img: c.data.url, ratio: c.data.ratio, sym: 'none' })); setStatus('Image posée : outil Saisir pour la placer.'); break }
        case 'autosave': autosave(); break
        case 'load': { pushHistory(); const ls: Layer[] = Array.isArray(c.data.layers) && c.data.layers.length ? c.data.layers : p.layers, ids = new Set(ls.map((l) => l.id))
          restore(JSON.stringify((c.data.objs as Obj[]).map((o) => (ids.has(o.layer) ? o : { ...o, layer: ls[0].id })))); if (Array.isArray(c.data.layers) && c.data.layers.length) { setLayers(c.data.layers); setActiveLayer(c.data.layers[0].id) } setStatus(`Projet chargé : ${objs.length} objets.`); break }
        case 'save': download(new Blob([JSON.stringify({ app: 'digiart-esquisse-spatiale', version: 1, objs, layers: p.layers })], { type: 'application/json' }), `esquisse-${Date.now()}.json`); break
        case 'export': {
          const root = bakeForExport(visibleObjs()); if (!root.children.length) { setStatus('Rien à exporter.'); break }
          const done = () => root.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose(); (m.material as THREE.Material | undefined)?.dispose() })
          if (c.data === 'stl') { download(new Blob([new STLExporter().parse(root, { binary: true }) as unknown as BlobPart], { type: 'model/stl' }), `esquisse-${Date.now()}.stl`); done() }
          else if (c.data === 'obj') { download(new Blob([new OBJExporter().parse(root)], { type: 'text/plain' }), `esquisse-${Date.now()}.obj`); done() }
          else new GLTFExporter().parse(root, (res) => { download(new Blob([res as ArrayBuffer], { type: 'model/gltf-binary' }), `esquisse-${Date.now()}.glb`); done() }, (e) => { setStatus(`Export GLB impossible : ${(e as any)?.message ?? e}`); done() }, { binary: true })
          setStatus(`Export .${c.data} : ${root.children.length} maillages.`); break }
      }
    }

    // ───────── caméra et modèle des mains : allumés seulement quand ils servent ─────────
    // La caméra sert aux mains et au fond « Caméra ». Capture coupée et autre fond : elle est éteinte (son voyant aussi),
    // et le modèle des mains n'est jamais chargé. La boucle la rallume dès qu'un des deux la redemande.
    let cam: 'off' | 'starting' | 'on' | 'failed' = 'off', modelBusy = false
    const wantCam = () => paramsRef.current.handsOn || paramsRef.current.bg === 'webcam'
    const camFail = (e: any) => { setError(`Caméra ou modèle indisponible (${e?.message ?? e}). Le Leap Motion et la souris restent utilisables.`); setStatus('Prêt : souris ou Leap Motion.') }
    const startCam = async () => {
      cam = 'starting'
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }, audio: false }).catch(() => navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false }))
        if (!running || !wantCam()) { s.getTracks().forEach((t) => t.stop()); cam = 'off'; return }   // coupée pendant la demande d'accord
        stream = s; video.srcObject = s; await new Promise<void>((res) => { video.onloadedmetadata = () => res() }); await video.play(); cam = 'on'
      } catch (e) { cam = 'failed'; camFail(e) }
    }
    const stopCam = () => { stream?.getTracks().forEach((t) => t.stop()); stream = null; video.srcObject = null; cam = 'off'; setError(null) }
    const loadModel = async () => {
      modelBusy = true
      try {
        const files = await FilesetResolver.forVisionTasks(WASM_BASE)
        const lm = await GestureRecognizer.createFromOptions(files, { baseOptions: { modelAssetPath: GESTURE_MODEL_URL, delegate: 'GPU' }, runningMode: 'VIDEO', numHands: 2, minHandDetectionConfidence: 0.45, minHandPresenceConfidence: 0.3, minTrackingConfidence: 0.3 })
        if (!running) { lm.close(); return }
        landmarker = lm; setStatus('Prêt : pince pour dessiner, ferme le poing pour attraper le monde ✦')
      } catch (e) { camFail(e) }
    }
    const tendCam = (p: typeof P) => {
      const want = p.handsOn || p.bg === 'webcam'
      if (want && cam === 'off') void startCam()
      else if (!want && (cam === 'on' || cam === 'failed')) stopCam()   // un échec s'oublie aussi : rallumer la capture redemande la caméra
      if (p.handsOn && cam === 'on' && !landmarker && !modelBusy) void loadModel()
    }

    // ───────── boucle ─────────
    let layerSig = ''
    /** Les positions de la télécommande arrivent par paquets (plusieurs par image, surtout par le serveur) : chaque
     *  point posé entre dans le trait, pas seulement le dernier de l'image. Poser et lever le stylet prennent chacun
     *  une image, pour que la pince soit vue se fermer puis s'ouvrir même quand tout arrive d'un coup. */
    const drainRemote = (p: typeof P) => {
      while (rem.inbox.length) {
        const m = rem.inbox.shift()!
        if (m.d && !rem.down) { rem.down = true; rem.erase = m.e; pen.down = m.p >= 0; pen.pressure = Math.max(0, m.p); pen.n = 1; pen.now = m.p >= 0 ? m.p : 0.5; pen.tx = m.tx; pen.ty = m.ty; startDraw(remAt(m)); break }
        if (!m.d) { const was = rem.down; remUp(m.c); remPoint(m); rem.hover = true; if (was) break; continue }   // levé : le curseur reste visible là où pointe la télécommande
        remPoint(m); if (m.p >= 0) { pen.now = m.p; pen.pressure += m.p; pen.n++; pen.tx = m.tx; pen.ty = m.ty }
        if (act && act.slot === 2 && rem.inbox.length) { pointOn(slots[2].ndc, 0, slots[2].p); quiet = true; update(p); quiet = false }   // le dernier point suit le chemin normal de l'image
      }
      if (stale) { stale = false; showDraft() }
    }
    /** Aperçu pour la télécommande : la scène en petit (sans l'image de la caméra), assez légère pour passer en un message. */
    const shotCanvas = document.createElement('canvas'), shotCtx = shotCanvas.getContext('2d')
    const snapshot = (): string => {
      const src = renderer.domElement
      if (!shotCtx || !src.width || !src.height) return ''
      // du plus net au plus léger : la première image qui tient dans un message du secours
      for (const [w, q] of [[560, 0.6], [560, 0.4], [440, 0.5], [360, 0.5], [360, 0.3], [360, 0.2]] as const) {
        const h = clamp(60, 900, Math.round(w * src.height / src.width))
        if (shotCanvas.width !== w || shotCanvas.height !== h) { shotCanvas.width = w; shotCanvas.height = h }
        shotCtx.fillStyle = '#0a0c12'; shotCtx.fillRect(0, 0, w, h); shotCtx.drawImage(src, 0, 0, w, h)
        const s = shotCanvas.toDataURL('image/jpeg', q); if (s.length <= 12_000) return s
      }
      return ''
    }

    const loop = () => {
      if (!running) return
      const p = paramsRef.current, now = performance.now()
      world.updateMatrixWorld(true); k = 1 / world.scale.x; invWorldQ.copy(world.quaternion).invert()
      for (const c of cmdRef.current.splice(0)) run(c, p)
      syncRig()

      // calques : visibilité, et retrait des objets d'un calque supprimé
      const sig = p.layers.map((l) => `${l.id}${l.visible ? 1 : 0}`).join('|')
      if (sig !== layerSig) { layerSig = sig; const dead = objs.filter((o) => !layerOf(o.layer)); dead.forEach((o) => remove(o.id)); if (dead.length) autosave() }
      for (const o of objs) { const n = nodes.get(o.id); if (n) n.visible = !!layerOf(o.layer)?.visible }

      tendCam(p)
      const res = p.handsOn ? pollHands(video, landmarker, clock) : null   // Leap Motion s'il est connecté, sinon caméra
      if (res) readHands(res, p, now)
      for (let i = 0; i < 2; i++) if (slots[i].has && now - slots[i].seen > 350) dropSlot(slots[i])
      if (lastHand >= 0 && !slots[lastHand].has) lastHand = -1   // la main qui dessinait est sortie du champ : la palette peut s'ouvrir sur n'importe laquelle
      drainRemote(p)
      if (rem.hover && !drag) slots[2].has = true                    // télécommande en survol : son curseur se montre
      if (drag === 'draw' || rem.hover) { pointOn(slots[2].ndc, 0, slots[2].p); slots[2].cur = slots[2].scr }

      if (viewGoal) {   // glisser vers la vue demandée (position, orientation et zoom), puis s'y poser exactement
        const gq = new THREE.Quaternion().fromArray(viewGoal.quat)
        world.position.lerp(tmp.fromArray(viewGoal.pos), 0.18); world.quaternion.slerp(gq, 0.18); world.scale.setScalar(world.scale.x + (viewGoal.scale - world.scale.x) * 0.18)
        if (world.position.distanceTo(tmp) < 0.003 && Math.abs(world.scale.x - viewGoal.scale) < 0.003 && world.quaternion.angleTo(gq) < 0.004) {
          world.position.copy(tmp); world.quaternion.copy(gq); world.scale.setScalar(viewGoal.scale); viewGoal = null
        }
        world.updateMatrixWorld(true)
      }
      followDevice(p, now)
      navigate()
      palette(now)
      { const z = Math.round(world.scale.x * 20) / 20; if (z !== lastZoom) { lastZoom = z; setZoom(z) } }

      // de la pince au relâchement
      if (act) { const s = slots[act.slot]; if (s.has && s.pinch) update(p); else end() }
      else for (let i = 0; i < 3; i++) { const s = slots[i]; if (s.has && s.pinch && !s.was && !suppress[i] && !(menu && menu.slot === i) && !(i < 2 && aiming(i))) { begin(i, p); if (act) break } }
      for (let i = 0; i < 3; i++) { const s = slots[i]; if (!s.pinch) suppress[i] = false; s.was = s.pinch }

      // repères
      grid.visible = p.showGrid; mirrorPlane.visible = p.sym === 'mirror'
      syncRig()                                                      // la vue a pu tourner depuis le début de l'image
      drawPlane.visible = p.showGrid; planeFrame.visible = p.showGrid || p.planeView
      axisLine.visible = p.tool === 'revolve' || p.sym === 'radial'
      const ao: P3 = p.tool === 'revolve' ? axisO : [0, 0, 0]
      if (axisLine.visible) setLine(axisLine, tmp.set(ao[0], -1.6, ao[2]).clone(), new THREE.Vector3(ao[0], 2.6, ao[2]))
      const r = Math.max(0.012, p.size * 0.004)
      let lead: Slot | null = null
      slots.forEach((s, i) => {
        const c = cursors[i]; c.visible = s.has && (i < 2 || drag === 'draw' || rem.hover)
        if (!c.visible) return
        if (!lead) lead = s
        c.position.copy(s.p); c.scale.setScalar(s.fist >= FIST_MS ? 0.05 : r)
        ;(c.material as THREE.MeshBasicMaterial).color.set(s.fist >= FIST_MS ? '#ffffff' : p.tool === 'erase' || (i === 2 && rem.down && rem.erase) ? '#ff5050' : p.color)
        ;(c.material as THREE.MeshBasicMaterial).opacity = s.pinch ? 0.95 : 0.45
      })
      dropLine.visible = !!lead && p.showGrid
      if (lead) { const q = world.worldToLocal((lead as Slot).p.clone()); setLine(dropLine, q, new THREE.Vector3(q.x, -1.6, q.z)) }
      handles.children.forEach((h) => h.scale.setScalar(0.028 * k))
      // en Libre 3D : l'ombre de la main sur le plan, reliée à la main
      const off = !p.flat && lead ? (lead as Slot).p : null
      const gap = off ? tmp.copy(off).sub(planeP).dot(planeN) : 0
      shadowRing.visible = depthLine.visible = Math.abs(gap) > 0.01
      if (off && shadowRing.visible) { shadowRing.position.copy(off).addScaledVector(planeN, -gap); shadowRing.quaternion.copy(rig.quaternion); shadowRing.scale.setScalar(0.06); setLine(depthLine, off, shadowRing.position) }

      // le plan de dessin dans la vue de face : des anneaux jaunes là où il coupe les traits, et la feuille du plan,
      // qui se montre un moment quand il change de profondeur (ce qui est devant reste net, ce qui est derrière se voile)
      const scr = wp === 'screen', vh = 2 * (CAM_Z - planeZ) * Math.tan(FOV * Math.PI / 360), vw = vh * camera.aspect   // plan « écran » : ce que l'écran en couvre
      cutDots.visible = p.planeView
      world.updateMatrix()
      if (p.planeView && (cutTick++ % 10 === 0 || !rig.matrixWorld.equals(cutR) || !world.matrix.equals(cutM))) { cutR.copy(rig.matrixWorld); cutM.copy(world.matrix); markCuts() }
      const glow = clamp(0, 1, 1 - (now - planeAt - 900) / 900)   // pleine pendant 0,9 s, puis s'efface en 0,9 s
      planeFill.visible = glow > 0; planeFill.scale.set(scr ? vw : 5, scr ? vh : 5, 1); fillMat.opacity = 0.2 * glow   // plan attaché : la feuille a la taille de son cadre
      renderer.render(scene, camera)
      // aperçu du plan de dessin : la même scène vue de côté, dans le coin en bas à droite
      inset = null
      { const W = window.innerWidth, H = window.innerHeight
        if (p.planeView && W >= 700) {
          const iw = Math.round(Math.min(280, W * 0.2)), ih = Math.round(iw * 0.75), ix = W - iw - 16, iy = 96
          planeFill.visible = true; eyeLines.visible = scr; fillMat.opacity = 0.18
          const at = eyeLines.geometry.getAttribute('position') as THREE.BufferAttribute
          ;[[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sy], c) => { at.setXYZ(c * 2, 0, 0, CAM_Z); at.setXYZ(c * 2 + 1, sx * vw / 2, sy * vh / 2, planeZ) }); at.needsUpdate = true
          const sizes = cursors.map((c) => c.scale.x); cursors.forEach((c) => c.scale.setScalar(Math.max(c.scale.x, 0.09)))   // la main se voit de loin
          renderer.setScissorTest(true); renderer.setViewport(ix, iy, iw, ih); renderer.setScissor(ix, iy, iw, ih); renderer.setClearColor(0x06080e, 0.84)
          renderer.render(scene, sideCam)
          renderer.setScissorTest(false); renderer.setViewport(0, 0, W, H); renderer.setClearColor(0x000000, 0)
          planeFill.visible = eyeLines.visible = false; cursors.forEach((c, n) => c.scale.setScalar(sizes[n]))
          inset = { x: ix, y: H - iy - ih, w: iw, h: ih }
        } }
      // télécommande : elle reçoit l'aperçu de la scène, seulement quand il a changé (vite pendant qu'elle agit, lentement sinon)
      { const live = remoteLive.current
        if (rem.video && now - rem.videoAt > 6000) { rem.video = false; live.shot = '' }   // la tablette ne confirme plus la vidéo (page rechargée, liaison retombée sur le serveur)
        if (live.on && !rem.video && now - rem.shotAt > (now - rem.seenAt < 2500 ? 400 : 2000)) {
          rem.shotAt = now
          const img = snapshot()
          if (img && img !== live.shot) { live.shot = img; remoteLink.current?.send({ t: 'view', img }) }
        } }

      // surimpression 2D : squelettes, curseurs, palette
      octx.clearRect(0, 0, overlay.width, overlay.height)
      if (inset) {
        octx.lineWidth = 1.5; octx.strokeStyle = 'rgba(255,210,0,0.75)'; octx.strokeRect(inset.x + 0.5, inset.y + 0.5, inset.w, inset.h)
        octx.font = '600 11px system-ui'; octx.textAlign = 'left'; octx.fillStyle = '#ffd200'
        octx.fillText(`PLAN : ${planeLabel().toUpperCase()} · ${coord().toFixed(2)}${p.flat ? '' : ' · libre 3D'}`, inset.x + 8, inset.y + 16)
      }
      const toolIcon = TOOLS.find((t) => t.id === p.tool)?.icon ?? ''
      for (let i = 0; i < 2; i++) {
        const s = slots[i]; if (!s.has) continue
        if (p.showHands && s.lm.length) {
          octx.lineWidth = 2.5; octx.strokeStyle = act?.slot === i ? 'rgba(255,170,60,0.85)' : 'rgba(255,255,255,0.55)'
          for (const ch of FINGER_CHAINS) { octx.beginPath(); ch.forEach((ci, n) => { const pt = s.lm[ci]; if (n === 0) octx.moveTo(pt.x, pt.y); else octx.lineTo(pt.x, pt.y) }); octx.stroke() }
        }
        const fisted = s.fist >= FIST_MS, at = fisted ? s.palmS : s.cur
        octx.beginPath(); octx.arc(at.x, at.y, s.pinch ? 9 : 14, 0, Math.PI * 2); octx.lineWidth = 3
        octx.strokeStyle = fisted ? '#ffffff' : p.color; octx.stroke()
        if (s.pinch) { octx.fillStyle = p.color; octx.fill() }
        octx.textAlign = 'center'
        if (fisted) { octx.font = '600 14px system-ui'; octx.lineWidth = 4; octx.strokeStyle = 'rgba(0,0,0,0.7)'; octx.strokeText(navMode || 'vue', at.x, at.y - 24); octx.fillStyle = '#fff'; octx.fillText(navMode || 'vue', at.x, at.y - 24) }
        else if (!menu) { octx.font = '17px system-ui'; octx.fillStyle = '#fff'; octx.fillText(toolIcon, at.x + 24, at.y - 16) }   // l'outil en main, toujours sous les yeux
      }
      if (menu) {
        const c = slots[menu.slot].palmS, tip = slots[1 - menu.slot].tip
        MENU.forEach((t, j) => {
          const q = menuItem(c, j), hot = j === menu!.hover, cur = t.id === p.tool
          octx.beginPath(); octx.arc(q.x, q.y, hot ? 36 : 30, 0, Math.PI * 2)
          octx.fillStyle = hot ? 'rgba(0,240,255,0.9)' : cur ? 'rgba(255,210,0,0.85)' : 'rgba(10,12,18,0.82)'; octx.fill()
          octx.lineWidth = 2; octx.strokeStyle = 'rgba(255,255,255,0.7)'; octx.stroke()
          octx.textAlign = 'center'; octx.font = '22px system-ui'; octx.fillStyle = '#fff'; octx.fillText(t.icon, q.x, q.y + 4)
          octx.font = '600 11px system-ui'; octx.fillStyle = hot || cur ? '#000' : '#fff'; octx.fillText(t.label, q.x, q.y + 21)
          if (hot && !menu!.fired) {   // anneau qui se remplit pendant le pointage
            octx.beginPath(); octx.arc(q.x, q.y, 42, -Math.PI / 2, -Math.PI / 2 + Math.min(1, (now - menu!.since) / DWELL_MS) * Math.PI * 2)
            octx.lineWidth = 5; octx.strokeStyle = '#ffd200'; octx.stroke()
          }
        })
        octx.beginPath(); octx.arc(tip.x, tip.y, 7, 0, Math.PI * 2); octx.fillStyle = '#ffd200'; octx.fill()   // le bout de l'index, qui vise
      }
      rafId = requestAnimationFrame(loop)
    }

    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement; if (t && /INPUT|SELECT|TEXTAREA/.test(t.tagName)) return
      const z = e.key.toLowerCase()
      if ((e.ctrlKey || e.metaKey) && z === 'z') { e.preventDefault(); send(e.shiftKey ? 'redo' : 'undo') }
      else if ((e.ctrlKey || e.metaKey) && z === 'y') { e.preventDefault(); send('redo') }
      else if (e.key === 'Delete' || e.key === 'Backspace') send('delete')
      else if (e.key === 'Escape') { if (act) { act = null; draft = null; showDraft(); setGhost(null); ghostKind = '' } setRail(null); select(null) }
      else if (/^[1-8]$/.test(e.key)) setTool(TOOLS[+e.key - 1].id)
      else if (z === 'f') send('plane', 'front'); else if (z === 'd') send('plane', 'top'); else if (z === 'c') send('plane', 'side')
      else if (e.key === '+' || e.key === '=') send('zoom', 1.25); else if (e.key === '-') send('zoom', 0.8); else if (e.key === '0') send('recenter')
      else if (z === 't') send('fit')
      else if (e.key === 'PageUp' || e.key === 'PageDown') { e.preventDefault(); send('depth', (e.key === 'PageUp' ? 1 : -1) * (e.shiftKey ? 1 / 3 : 1)) }   // avancer ou reculer le plan de dessin (Maj : pas fin)
      else if (z === 'p') send('plane:under')                  // le plan vient passer par le trait visé
      else if (z === 'w') send('wplane', 'next')               // plan de travail suivant (auto, sol, face, côté, écran)
      else if (z === 'e') send('raise')                        // élever le trait choisi
      else if (e.key.startsWith('Arrow')) { e.preventDefault(); const st = Math.PI / 12; send('orbit', e.key === 'ArrowLeft' ? [-st, 0] : e.key === 'ArrowRight' ? [st, 0] : e.key === 'ArrowUp' ? [0, -st] : [0, st]) }
      else if (e.key === ' ' && !(t && t.tagName === 'BUTTON')) { e.preventDefault(); setHandsOn((v) => !v) }
    }
    window.addEventListener('keydown', onKey)

    if (import.meta.env.DEV) (window as any).__spatial = { world, slots, devLog, get objs() { return objs }, get planeZ() { return coord() }, get plane() { return { wp, axis, anchor: anchor.toArray(), n: planeN.toArray() } }, get cuts() { return cutGeo.drawRange.count } }   // pour les essais automatisés
    syncAll(); loop()   // la scène tourne tout de suite : souris, stylet et Leap Motion n'attendent pas la caméra
    setStatus(paramsRef.current.handsOn ? 'Prêt à la souris. Caméra en cours de démarrage…' : 'Prêt : souris, stylet ou tablette reliée. Capture des mains coupée.')

    return () => {
      running = false; if (rafId) cancelAnimationFrame(rafId)
      window.removeEventListener('resize', resize); window.removeEventListener('keydown', onKey)
      el.removeEventListener('pointerdown', onDown); el.removeEventListener('pointermove', onMove); el.removeEventListener('pointerup', onUp); el.removeEventListener('pointercancel', onUp)
      window.removeEventListener('deviceorientation', onOrient)
      el.removeEventListener('wheel', onWheel); el.removeEventListener('contextmenu', noMenu)
      try { landmarker?.close() } catch { /* noop */ }
      if (stream) stream.getTracks().forEach((t) => t.stop()); video.srcObject = null
      nodes.forEach(disposeNode); if (draftNode) disposeNode(draftNode); if (railNode) disposeNode(railNode)
      drawPlane.geometry.dispose(); (drawPlane.material as THREE.Material).dispose()
      cursorGeo.dispose(); handleGeo.dispose(); handleMat.dispose(); railMat.dispose(); envTex.dispose(); pmrem.dispose()
      renderer.dispose(); if (el.parentElement === mount) mount.removeChild(el)
    }
  }, [])

  const exportPng = () => {
    const three = mountRef.current?.querySelector('canvas') as HTMLCanvasElement | null; if (!three) return
    const out = document.createElement('canvas'); out.width = three.width; out.height = three.height; const c = out.getContext('2d')!
    if (bg === 'webcam' && videoRef.current && videoRef.current.readyState >= 2) { c.save(); c.translate(out.width, 0); c.scale(-1, 1); c.drawImage(videoRef.current, 0, 0, out.width, out.height); c.restore() }
    else { c.fillStyle = bg === 'studio' ? '#cfd6dd' : '#07080d'; c.fillRect(0, 0, out.width, out.height) }
    c.drawImage(three, 0, 0, out.width, out.height)
    out.toBlob((b) => { if (!b) return; const url = URL.createObjectURL(b); const a = document.createElement('a'); a.href = url; a.download = `esquisse-${Date.now()}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1500) }, 'image/png')
  }
  const onProject = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; e.target.value = ''; if (!f) return
    f.text().then((t) => { const d = JSON.parse(t); if (!Array.isArray(d.objs)) throw new Error('pas de liste d\'objets'); send('load', d) }).catch((err) => setError(`Fichier de projet illisible : ${err?.message ?? err}`))
  }
  const onImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; e.target.value = ''; if (!f) return
    const img = new Image(), src = URL.createObjectURL(f)
    img.onload = () => {   // réduite à 1024 px : l'image voyage dans la sauvegarde du projet
      const s = Math.min(1, 1024 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s)
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(src)
      send('image', { url: c.toDataURL('image/jpeg', 0.85), ratio: c.height / c.width })
    }
    img.onerror = () => { URL.revokeObjectURL(src); setError('Image illisible.') }
    img.src = src
  }

  const hint = TOOLS.find((t) => t.id === tool)?.hint ?? ''
  const creating = tool === 'stroke' || tool === 'revolve' || tool === 'surface' || tool === 'prim'
  return (
    <div style={{ position: 'fixed', inset: 0, background: bg === 'studio' ? 'linear-gradient(#e6ebf0, #aab4bf)' : '#07080d', overflow: 'hidden', userSelect: 'none', fontFamily: 'system-ui' }}>
      <video ref={videoRef} autoPlay playsInline muted style={{ position: 'absolute', inset: 0, width: '100vw', height: '100vh', objectFit: 'cover', transform: 'scaleX(-1)', zIndex: 1, opacity: bg === 'webcam' ? 1 : 0 }} />
      <div ref={mountRef} style={{ position: 'absolute', inset: 0, zIndex: 3 }} />
      <canvas ref={overlayRef} style={{ position: 'absolute', inset: 0, width: '100vw', height: '100vh', zIndex: 4, pointerEvents: 'none' }} />

      {/* barre d'outils : toujours visible, atteignable au clavier (1 à 8) */}
      <div role="toolbar" aria-label="Outils" style={{ position: 'absolute', bottom: 14, left: 0, right: 0, margin: '0 auto', width: 'fit-content', boxSizing: 'border-box', zIndex: 10, display: 'flex', gap: 6, padding: 6, borderRadius: 14, background: 'rgba(10,12,18,0.82)', border: '1px solid rgba(255,255,255,0.15)', backdropFilter: 'blur(10px)', maxWidth: 'calc(100vw - 24px)', overflowX: 'auto' }}>
        {TOOLS.map((t, i) => (
          <button key={t.id} onClick={() => setTool(t.id)} aria-pressed={tool === t.id} title={`${t.label} (${i + 1}) — ${t.hint}`} style={{ minWidth: 58, flexShrink: 0, padding: '6px 4px', borderRadius: 10, cursor: 'pointer', border: `1px solid ${tool === t.id ? '#00f0ff' : 'transparent'}`, background: tool === t.id ? 'rgba(0,240,255,0.22)' : 'transparent', color: '#fff', fontSize: 11, fontWeight: 600 }}>
            <div style={{ fontSize: 20, lineHeight: 1.2 }}>{t.icon}</div>{t.label}
          </button>
        ))}
        <span style={{ width: 1, background: 'rgba(255,255,255,0.2)', margin: '4px 2px' }} />
        <button onClick={() => setHandsOn((v) => !v)} aria-pressed={handsOn} title="Capture des mains, caméra et Leap Motion (barre d'espace). Coupée : plus rien n'est suivi, et la caméra s'éteint si le fond n'est pas « Caméra ». Le choix est gardé." style={{ ...barBtn, fontSize: 11, fontWeight: 600, minWidth: 58, padding: '6px 4px', border: `1px solid ${handsOn ? 'transparent' : '#ffd200'}`, color: handsOn ? '#fff' : '#ffd200' }}><div style={{ fontSize: 20, lineHeight: 1.2 }}>{handsOn ? '✋' : '⏸'}</div>{handsOn ? 'Mains' : 'Coupées'}</button>
        <button onClick={() => send('undo')} title="Annuler (Ctrl+Z)" style={barBtn}>↶</button>
        <button onClick={() => send('redo')} title="Refaire (Ctrl+Y)" style={barBtn}>↷</button>
        <button onClick={() => send('clearAll')} disabled={!count} title="Effacer toute la scène, tous calques confondus (annulable)" style={{ ...barBtn, fontSize: 11, fontWeight: 600, minWidth: 58, padding: '6px 4px', opacity: count ? 1 : 0.4, color: '#ff8a8a' }}><div style={{ fontSize: 20, lineHeight: 1.2 }}>🗑</div>Tout effacer</button>
      </div>

      {/* vue et plan de dessin : toujours à portée */}
      <div role="group" aria-label="Vue et plan de dessin" style={{ position: 'absolute', top: 16, right: 16, zIndex: 10, display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end', maxWidth: panelOpen ? 'min(790px, max(220px, calc(100vw - 348px)))' : 'min(790px, calc(100vw - 96px))',   // ne jamais passer sous le panneau
          padding: 6, borderRadius: 12, background: 'rgba(10,12,18,0.82)', border: '1px solid rgba(255,255,255,0.15)', backdropFilter: 'blur(10px)', color: '#ddd', fontSize: 12 }}>
        <span style={{ color: '#00f0ff', fontSize: 10, textTransform: 'uppercase', letterSpacing: 1, padding: '0 2px' }}>Plan</span>
        {PLANES.map((pl) => <button key={pl.id} onClick={() => send('plane', pl.id)} title={pl.hint} style={hudBtn}>{pl.label}</button>)}
        <button onClick={() => setFlat((v) => !v)} aria-pressed={flat} title="À plat : le trait reste sur le plan de dessin (précis). Libre 3D : la profondeur suit la main." style={{ ...hudBtn, borderColor: flat ? '#ffd200' : 'rgba(255,255,255,0.2)', color: flat ? '#ffd200' : '#fff' }}>{flat ? 'À plat' : 'Libre 3D'}</button>
        <span style={{ width: 1, alignSelf: 'stretch', background: 'rgba(255,255,255,0.2)' }} />
        {/* plan de travail : lequel (auto, sol, face, côté, écran), puis sa position : boutons, curseur (au doigt aussi), Page préc. / Page suiv. */}
        <button onClick={() => send('wplane', 'next')} aria-label={`Plan de travail : ${WPLANES.find((w) => w.id === plan)!.label}${plan === 'auto' ? ` (${AXIS_NAME[planAxis]})` : ''}. Passer au suivant`} title={`Plan de travail, là où tombe le trait. ${WPLANES.find((w) => w.id === plan)!.hint}. Cliquer (ou W) : ${WPLANES.map((w) => w.label).join(' → ')}.`} style={{ ...hudBtn, borderColor: '#ffd200', color: '#ffd200', minWidth: 86 }}>▦ {WPLANES.find((w) => w.id === plan)!.label}{plan === 'auto' ? ` · ${AXIS_NAME[planAxis]}` : ''}</button>
        <button onClick={() => send('depth', -1)} aria-label="Reculer le plan de dessin" title="Reculer le plan de dessin (Page suiv. ; Maj : pas fin)" style={{ ...hudBtn, color: '#ffd200' }}>◂</button>
        <input type="range" min={-3} max={3} step={0.05} value={depth} onChange={(e) => send('depth:set', +e.target.value)} onPointerUp={(e) => e.currentTarget.blur()} aria-label="Profondeur du plan de dessin" title="Profondeur du plan de dessin : à gauche plus loin, à droite plus près. Toucher un trait y pose aussi le plan (au clavier : P)." style={{ width: touchUi ? 130 : 92, height: touchUi ? 28 : undefined, accentColor: '#ffd200', cursor: 'pointer', margin: 0 }} />
        <button onClick={() => send('depth', 1)} aria-label="Avancer le plan de dessin" title="Avancer le plan de dessin (Page préc. ; Maj : pas fin)" style={{ ...hudBtn, color: '#ffd200' }}>▸</button>
        <button onClick={() => send('depth:set', 0)} aria-live="polite" aria-label={`Plan de dessin à ${depth.toFixed(2)} : le remettre au centre`} title="Profondeur du plan de dessin. Cliquer : le remettre au centre." style={{ ...hudBtn, minWidth: 52, color: depth ? '#ffd200' : '#fff', fontVariantNumeric: 'tabular-nums' }}>{depth > 0 ? '+' : depth < 0 ? '−' : ''}{Math.abs(depth).toFixed(2)}</button>
        <button onClick={() => send('raise')} disabled={!selected} aria-label="Élever le trait choisi" title="Élever le trait choisi (E) : sa copie monte à la hauteur du plan horizontal, reliée par des montants aux bouts et aux coins. Un tracé au sol devient un volume en fil." style={{ ...hudBtn, opacity: selected ? 1 : 0.4 }}>⬆ Élever</button>
        <span style={{ width: 1, alignSelf: 'stretch', background: 'rgba(255,255,255,0.2)' }} />
        <button onClick={() => send('zoom', 0.8)} aria-label="Dézoomer" title="Dézoomer (−)" style={hudBtn}>−</button>
        <span aria-live="polite" style={{ minWidth: 46, textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>×{zoom.toFixed(2)}</span>
        <button onClick={() => send('zoom', 1.25)} aria-label="Zoomer" title="Zoomer (+)" style={hudBtn}>+</button>
        <button onClick={() => send('fit')} aria-label="Tout voir" title="Tout voir : cadre le dessin entier, sans changer l'orientation (T)" style={hudBtn}>⤢</button>
        <button onClick={() => send('recenter')} title="Recentrer : plan de face, zoom ×1 (0)" style={hudBtn}>⊙</button>
        {touchUi && <>
          <span style={{ width: 1, alignSelf: 'stretch', background: 'rgba(255,255,255,0.2)', margin: '0 2px' }} />
          <button onClick={() => void toggleGyro()} aria-pressed={gyro} title="Gyroscope : le plan de dessin suit l'inclinaison de la tablette (à plat = dessus, debout = face)" style={{ ...hudBtn, borderColor: gyro ? '#ffd200' : 'rgba(255,255,255,0.2)', color: gyro ? '#ffd200' : '#fff' }}>📱 Gyro</button>
          <button onClick={() => setFingerDraws((v) => !v)} aria-pressed={!fingerDraws} title="Ce que fait un doigt seul : dessiner, ou tourner la vue (le stylet dessine toujours)" style={hudBtn}>{fingerDraws ? '☝️ dessine' : '☝️ tourne'}</button>
          <Link to="/remote" title="Faire de cet appareil la tablette de dessin, la souris ou la commande de DigiArt ouvert sur un PC" style={{ ...hudBtn, textDecoration: 'none' }}>🎮 Piloter le PC</Link>
        </>}
        <button onClick={toggleRemote} aria-pressed={remote.state !== 'off'} title="Télécommande : une tablette ou un téléphone sert de tablette de dessin, de souris ou de commande pour cette page" style={{ ...hudBtn, borderColor: remote.state === 'on' ? '#00f0ff' : 'rgba(255,255,255,0.2)', color: remote.state === 'on' ? '#00f0ff' : '#fff' }}>📲 {remote.state === 'on' ? 'Tablette reliée' : remote.state === 'waiting' ? 'Annuler le code' : 'Télécommande'}</button>
        {(remote.state === 'waiting' || remote.note) && <div role="status" style={{ flexBasis: '100%', textAlign: 'right', fontSize: 12, lineHeight: 1.45, color: remote.state === 'waiting' ? '#ddd' : '#ffd200' }}>
          {remote.state !== 'waiting' ? remote.note : !remote.code ? 'Demande du code…' : <div style={{ display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'flex-end', textAlign: 'left' }}>
            <div><b>Scanne ce QR code</b> avec la tablette ou le téléphone : la liaison se fait toute seule.<br />Sinon, ouvre l'adresse <b>/remote</b> et tape le code <b style={{ color: '#00f0ff', fontSize: 20, letterSpacing: 3, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{remote.code.slice(0, 3)} {remote.code.slice(3)}</b><br />Valable 5 minutes.</div>
            <Qr text={pairUrl(location.origin, remote.code)} />
          </div>}
        </div>}
      </div>

      {!panelOpen && <button onClick={() => setPanelOpen(true)} aria-label="Ouvrir le panneau" style={{ position: 'absolute', top: 16, left: 16, zIndex: 11, ...sel, width: 'auto', padding: '8px 12px' }}>☰</button>}
      {panelOpen && (
        <div style={{ position: 'absolute', top: 16, left: 16, zIndex: 10, width: 300, maxWidth: 'calc(100vw - 32px)', boxSizing: 'border-box', background: 'rgba(10,10,15,0.86)', padding: 16, borderRadius: 16, backdropFilter: 'blur(10px)', border: '1px solid rgba(255,255,255,0.15)', boxShadow: '0 10px 30px rgba(0,0,0,0.5)', maxHeight: 'calc(100vh - 110px)', overflowY: 'auto', color: '#ccc' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
            <strong style={{ color: '#00f0ff', textTransform: 'uppercase', letterSpacing: 1, fontSize: 14 }}>Esquisse spatiale</strong>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><AtelierMenu /><button onClick={() => setPanelOpen(false)} aria-label="Replier le panneau" style={{ background: 'transparent', border: 'none', color: '#aaa', cursor: 'pointer', fontSize: 16 }}>«</button></div>
          </div>
          <div role="status" style={{ color: '#8d8d99', fontSize: 11, marginBottom: 8, lineHeight: 1.35 }}>{status}</div>
          {error && <div role="alert" style={{ color: '#ff6b6b', fontSize: 11, marginBottom: 8, lineHeight: 1.35 }}>{error}</div>}
          <div style={{ fontSize: 11, color: '#ffd200', marginBottom: 10, lineHeight: 1.4, background: 'rgba(255,210,0,0.08)', padding: 8, borderRadius: 6 }}>
            <b>{TOOLS.find((t) => t.id === tool)?.label}</b> — {hint}<br />
            ✊ <b>Un poing</b> : tourner la vue (changer de plan de dessin). ✊✊ <b>Deux poings</b> : les écarter pour zoomer, les bouger ensemble pour déplacer.<br />
            🖐 <b>Paume ouverte</b> de l'autre main : palette. Pointe un bouton avec l'index et attends que l'anneau se remplisse.<br />
            🖱️ Souris : glisser = pince · clic droit = tourner · molette = zoom · Maj + molette ou Page préc. / suiv. = avancer ou reculer le plan · P = poser le plan sur le trait visé.
            {touchUi && <><br />✍️ <b>Tablette</b> : le stylet dessine (appuyer épaissit le trait). Un doigt tourne la vue, deux doigts zooment, déplacent et pivotent, un toucher bref choisit un objet. <b>📱 Gyro</b> : la tablette devient le plan de dessin.</>}
          </div>

          <label style={chk} title="Décochée : ni la caméra ni le Leap Motion ne suivent les mains ; on dessine à la souris, au stylet, au doigt ou depuis une tablette reliée. Avec un fond autre que « Caméra », la caméra est éteinte. Le choix est gardé pour les prochaines visites."><input type="checkbox" checked={handsOn} onChange={(e) => setHandsOn(e.target.checked)} /> Capture des mains (caméra, Leap Motion)</label>
          {handsOn && <LeapToggle />}

          {creating && <>
            {tool === 'stroke' && <Field label="Section du trait"><select value={section} onChange={(e) => setSection(e.target.value as Section)} style={sel}><option value="round">Tube rond</option><option value="ribbon">Ruban plat (suit la paume ou le stylet)</option><option value="square">Barre carrée</option></select></Field>}
            {tool === 'stroke' && <Field label={`Épaisseur — ${size}`}><input type="range" min={1} max={40} value={size} onChange={(e) => setSize(+e.target.value)} style={rng} /></Field>}
            {tool === 'stroke' && <Field label={`Effilage des bouts — ${Math.round(taper * 100)} %`}><input type="range" min={0} max={1} step={0.05} value={taper} onChange={(e) => setTaper(+e.target.value)} style={rng} /></Field>}
            {tool === 'stroke' && <label style={chk}><input type="checkbox" checked={straight} onChange={(e) => setStraight(e.target.checked)} /> Trait droit (du départ à l'arrivée)</label>}
            {tool === 'prim' && <Field label="Volume"><select value={prim} onChange={(e) => setPrim(e.target.value as Prim)} style={sel}>{PRIMS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></Field>}
            {tool === 'revolve' && <>
              <Field label={`Côtés — ${sides}${sides <= 8 ? ' (facetté)' : ''}`}><input type="range" min={3} max={96} value={sides} onChange={(e) => setSides(+e.target.value)} style={rng} /></Field>
              <Field label={`Angle balayé — ${sweepDeg}°`}><input type="range" min={30} max={360} step={15} value={sweepDeg} onChange={(e) => setSweepDeg(+e.target.value)} style={rng} /></Field>
              <button onClick={() => send('axis')} style={{ ...sel, marginBottom: 12 }}>Remettre l'axe au centre</button>
            </>}
          </>}
          {tool === 'grab' && <label style={chk}><input type="checkbox" checked={duplicate} onChange={(e) => setDuplicate(e.target.checked)} /> Dupliquer en saisissant</label>}
          {tool === 'edit' && <div style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
            <button onClick={() => send('apply')} disabled={!selected} style={{ ...sel, flex: 2, opacity: selected ? 1 : 0.4 }}>Appliquer les réglages</button>
            <button onClick={() => send('delete')} disabled={!selected} style={{ ...sel, flex: 1, opacity: selected ? 1 : 0.4, background: 'rgba(255,40,100,0.2)' }}>Supprimer</button>
          </div>}

          <Title>Couleur</Title>
            <div style={{ display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
              {SWATCHES.map((c) => <button key={c} onClick={() => setColor(c)} aria-label={`Couleur ${c}`} aria-pressed={color === c} style={{ width: 24, height: 24, borderRadius: 12, background: c, cursor: 'pointer', border: color === c ? '2px solid #fff' : '1px solid rgba(255,255,255,0.3)' }} />)}
              <input type="color" value={color} onChange={(e) => setColor(e.target.value)} aria-label="Autre couleur" style={{ width: 30, height: 26, border: 'none', background: 'none', cursor: 'pointer', padding: 0 }} />
            </div>
          <Field label="Matière"><select value={mat} onChange={(e) => setMat(e.target.value as Mat)} style={sel}>{MATS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></Field>

          <Field label="Symétrie"><select value={sym} onChange={(e) => setSym(e.target.value as Sym)} style={sel}><option value="none">Aucune</option><option value="mirror">Miroir (plan rose)</option><option value="radial">Radiale autour de l'axe vertical</option></select></Field>
          {sym === 'radial' && <Field label={`Répétitions — ${symN}`}><input type="range" min={2} max={24} value={symN} onChange={(e) => setSymN(+e.target.value)} style={rng} /></Field>}
          <label style={chk}><input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} /> Aimanter à la grille</label>
          {snap && <Field label={`Pas de la grille — ${snapStep}`}><input type="range" min={0.05} max={0.5} step={0.05} value={snapStep} onChange={(e) => setSnapStep(+e.target.value)} style={rng} /></Field>}
          <Field label={`Lissage du tracé — ${Math.round(smooth * 100)} %`}><input type="range" min={0} max={1} step={0.05} value={smooth} onChange={(e) => setSmooth(+e.target.value)} style={rng} /></Field>
          <Field label="Assistant de tracé"><select aria-label="Assistant de tracé" value={assist} onChange={(e) => setAssist(+e.target.value as 0 | 1 | 2)} style={sel}><option value={0}>Éteint (trait brut)</option><option value={1}>Léger : droites, arcs, cercles, polygones nets</option><option value={2}>Fort : redresse davantage</option></select></Field>
          <label style={chk}><input type="checkbox" checked={flat} onChange={(e) => setFlat(e.target.checked)} /> Dessiner à plat sur le plan (plus précis)</label>
          <label style={chk} title="Commencer un trait sur un trait déjà posé, ou toucher brièvement un trait : le plan de dessin vient passer par ce point"><input type="checkbox" checked={planeSnap} onChange={(e) => setPlaneSnap(e.target.checked)} /> Le plan se pose sur le trait touché</label>
          {!flat && <Field label={`Profondeur de la main — ×${depthGain.toFixed(1)}`}><input type="range" min={0} max={2.5} step={0.1} value={depthGain} onChange={(e) => setDepthGain(+e.target.value)} style={rng} /></Field>}

          <Title>Calques</Title>
          {layers.map((l) => (
            <div key={l.id} onClick={() => setActiveLayer(l.id)} style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '3px 6px', marginBottom: 4, borderRadius: 6, cursor: 'pointer', border: `1px solid ${activeLayer === l.id ? '#00f0ff' : 'rgba(255,255,255,0.15)'}`, background: activeLayer === l.id ? 'rgba(0,240,255,0.12)' : 'transparent' }}>
              <button onClick={(e) => { e.stopPropagation(); setLayers((ls) => ls.map((x) => x.id === l.id ? { ...x, visible: !x.visible } : x)) }} aria-label={l.visible ? 'Masquer le calque' : 'Afficher le calque'} style={ico}>{l.visible ? '👁' : '🚫'}</button>
              <button onClick={(e) => { e.stopPropagation(); setLayers((ls) => ls.map((x) => x.id === l.id ? { ...x, locked: !x.locked } : x)) }} aria-label={l.locked ? 'Déverrouiller le calque' : 'Verrouiller le calque'} style={ico}>{l.locked ? '🔒' : '🔓'}</button>
              <input value={l.name} onChange={(e) => setLayers((ls) => ls.map((x) => x.id === l.id ? { ...x, name: e.target.value } : x))} aria-label="Nom du calque" style={{ flex: 1, minWidth: 0, background: 'transparent', border: 'none', color: '#ddd', fontSize: 12 }} />
              {layers.length > 1 && <button onClick={(e) => { e.stopPropagation(); if (!window.confirm(`Supprimer « ${l.name} » et tout ce qu'il contient ?`)) return; setLayers((ls) => { const nx = ls.filter((x) => x.id !== l.id); if (activeLayer === l.id) setActiveLayer(nx[0].id); return nx }) }} aria-label="Supprimer le calque" style={{ ...ico, color: '#ff6b6b' }}>🗑</button>}
            </div>
          ))}
          <div style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
            <button onClick={() => { const id = `L${Date.now()}`; setLayers((ls) => [...ls, { id, name: `Calque ${ls.length + 1}`, visible: true, locked: false }]); setActiveLayer(id) }} style={{ ...sel, flex: 1 }}>+ Calque</button>
            <button onClick={() => send('clear')} style={{ ...sel, flex: 1, background: 'rgba(255,40,100,0.2)' }} title="Efface les objets du calque actif (annulable)">Vider le calque</button>
          </div>

          <Title>Vues</Title>
          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginBottom: 12 }}>
            <button onClick={() => send('recenter')} style={{ ...sel, width: 'auto', padding: '5px 9px', fontSize: 12 }}>⊙ Centre</button>
            {views.map((v, i) => <span key={v.id} style={{ display: 'inline-flex' }}><button onClick={() => send('view:go', v.id)} style={{ ...sel, width: 'auto', padding: '5px 9px', fontSize: 12, borderRadius: '6px 0 0 6px' }}>Vue {i + 1}</button><button onClick={() => setViews((vs) => vs.filter((x) => x.id !== v.id))} aria-label={`Oublier la vue ${i + 1}`} style={{ ...sel, width: 'auto', padding: '5px 7px', fontSize: 12, borderRadius: '0 6px 6px 0', color: '#ff6b6b' }}>✕</button></span>)}
            <button onClick={() => send('view:add')} style={{ ...sel, width: 'auto', padding: '5px 9px', fontSize: 12 }}>＋ Mémoriser</button>
          </div>

          <Title>Affichage</Title>
          <Field label="Fond"><select value={bg} onChange={(e) => setBg(e.target.value as Bg)} style={sel}><option value="webcam">Caméra (réalité augmentée)</option><option value="dark">Noir</option><option value="studio">Studio clair</option></select></Field>
          <label style={chk}><input type="checkbox" checked={showGrid} onChange={(e) => setShowGrid(e.target.checked)} /> Sol quadrillé et fil d'aplomb</label>
          <label style={chk}><input type="checkbox" checked={planeView} onChange={(e) => setPlaneView(e.target.checked)} /> Aperçu du plan de dessin (coupes en jaune, vue de côté)</label>
          <label style={chk}><input type="checkbox" checked={showHands} onChange={(e) => setShowHands(e.target.checked)} /> Squelette des mains</label>
          <button onClick={() => imgRef.current?.click()} style={{ ...sel, margin: '6px 0 12px' }}>Poser une image de référence</button>
          <input ref={imgRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={onImage} />

          <Title>Projet ({count} objets)</Title>
          <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}><button onClick={() => send('save')} style={{ ...sel, flex: 1 }}>Enregistrer</button><button onClick={() => fileRef.current?.click()} style={{ ...sel, flex: 1 }}>Ouvrir</button></div>
          <input ref={fileRef} type="file" accept="application/json,.json" style={{ display: 'none' }} onChange={onProject} />
          <div style={{ display: 'flex', gap: 6 }}>
            <button onClick={exportPng} style={{ ...sel, flex: 1 }}>PNG</button>
            <button onClick={() => send('export', 'glb')} style={{ ...sel, flex: 1 }}>.glb</button>
            <button onClick={() => send('export', 'obj')} style={{ ...sel, flex: 1 }}>.obj</button>
            <button onClick={() => send('export', 'stl')} style={{ ...sel, flex: 1 }} title="Pour l'impression 3D">.stl</button>
          </div>
          <p style={{ color: '#777', fontSize: 10, margin: '10px 0 0', lineHeight: 1.4 }}>Le projet se sauvegarde tout seul dans ce navigateur. « Enregistrer » en fait un fichier à rouvrir ailleurs.</p>
        </div>
      )}
    </div>
  )
}

const sel: React.CSSProperties = { width: '100%', boxSizing: 'border-box', background: 'rgba(255,255,255,0.1)', border: '1px solid rgba(255,255,255,0.2)', color: 'white', padding: 8, borderRadius: 6, cursor: 'pointer', fontWeight: 600, fontSize: 13 }
const barBtn: React.CSSProperties = { minWidth: 40, flexShrink: 0, borderRadius: 10, cursor: 'pointer', border: '1px solid transparent', background: 'transparent', color: '#fff', fontSize: 20 }
const hudBtn: React.CSSProperties = { background: 'rgba(255,255,255,0.1)', border: '1px solid rgba(255,255,255,0.2)', color: '#fff', padding: '5px 9px', borderRadius: 7, cursor: 'pointer', fontWeight: 600, fontSize: 12 }
const ico: React.CSSProperties = { background: 'transparent', border: 'none', cursor: 'pointer', fontSize: 13, padding: 2 }
const rng: React.CSSProperties = { width: '100%', accentColor: '#00f0ff' }
const chk: React.CSSProperties = { display: 'flex', gap: 8, alignItems: 'center', fontSize: 12, color: '#ccc', margin: '6px 0 10px', cursor: 'pointer' }
function Title({ children }: { children: React.ReactNode }) { return <div style={{ fontSize: 10, color: '#00f0ff', textTransform: 'uppercase', letterSpacing: 1, margin: '6px 0 6px' }}>{children}</div> }
function Field({ label, children }: { label: string; children: React.ReactNode }) { return (<label style={{ display: 'block', marginBottom: 12 }}><div style={{ fontSize: 11, color: '#00f0ff', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 5 }}>{label}</div>{children}</label>) }
