/**
 * Kinect — liaison avec le pont local (`bridge/kinect/lancer.cmd`, ws://127.0.0.1:8187).
 * Une seule connexion pour toute l'application : elle survit au passage d'un atelier à l'autre.
 * Les images vivent hors de React (`kinect`), lues par les boucles d'affichage ; `useKinect()` ne
 * rend que l'état (relié ou non, capteur, réglages).
 * Vers le studio principal, si demandé : posture (SenseBus), main, et masque de présence
 * (lu par `getSilhouetteMask`), donc tout ce qui réagit au corps marche caméra éteinte, dans le noir.
 */
import { useSyncExternalStore } from 'react'
import { senseBus } from '../senses/SenseBus'
import { createMask, type SilhouetteMask } from '../engine/Obstacles'
import { handFrame } from './hands'
import type { HandFrame } from '../senses/Leap'
import { parseFrame, parsePreview, parseMesh, parsePeople, fillMask, toPose, toScreen, MASK_DEFAULTS, FOCAL, J, type DepthFrame, type Person, type MaskOpts, type Mesh } from './core'

export interface KinectSettings {
  url: string
  auto: boolean         // se relier tout seul à l'ouverture
  color: boolean        // demander la couleur de chaque point
  feedPose: boolean; feedMask: boolean; feedHand: boolean   // ce qui part vers le studio principal
  hands: boolean        // les mains du Kinect remplacent la caméra dans les ateliers (main fermée = pince)
  mask: MaskOpts
}
export const KINECT_DEFAULTS: KinectSettings = { url: 'ws://127.0.0.1:8187', auto: false, color: false, feedPose: true, feedMask: true, feedHand: false, hands: true, mask: MASK_DEFAULTS }
const KEY = 'digiart:kinect'

function load(): KinectSettings {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || '{}')
    return { ...KINECT_DEFAULTS, ...s, mask: { ...MASK_DEFAULTS, ...(s.mask || {}) } }
  } catch { return KINECT_DEFAULTS }
}

export type KinectStatus = 'off' | 'connecting' | 'on' | 'error'
/** Scan autour d'un objet (Kinect Fusion dans le pont) : `ok` = le capteur sait où il est, `frames` = images versées dans le cube, `mm` = taille d'un voxel. */
export interface FusionState { on: boolean; ok: boolean; frames: number; lost: number; mm: number; gpu: string; error: string }
const NO_FUSION: FusionState = { on: false, ok: false, frames: 0, lost: 0, mm: 0, gpu: '', error: '' }
export interface KinectView { status: KinectStatus; message: string; sensor: string; sim: boolean; live: boolean; tilt: number; seated: boolean; focal: number; settings: KinectSettings; hasBg: boolean; fusion: FusionState
  who: number; inZone: number; grip: boolean }   // personnes suivies, mains levées dans la zone, le pont sait-il reconnaître la main fermée

let view: KinectView = { status: 'off', message: '', sensor: '', sim: false, live: false, tilt: 0, seated: false, focal: FOCAL, settings: load(), hasBg: false, fusion: NO_FUSION, who: 0, inZone: 0, grip: false }
const subs = new Set<() => void>()
const publish = (patch: Partial<KinectView>) => { view = { ...view, ...patch }; subs.forEach((f) => f()) }
export const useKinect = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => view)
export const kinectView = () => view

/** Dernières données reçues. `seq` change à chaque image : une boucle d'affichage s'en sert pour ne redessiner que du neuf. */
export const kinect = { frame: null as DepthFrame | null, seq: 0, people: [] as Person[], floor: [0, 1, 0, 0], at: 0, bodySeq: 0, bg: null as Uint16Array | null, preview: null as { w: number; h: number; rgb: Uint8Array } | null, previewSeq: 0 }

const S = { ws: null as WebSocket | null, watch: 0 as any, snaps: [] as ((f: DepthFrame | null) => void)[], meshes: [] as ((m: Mesh | null) => void)[], fedPose: false, fedHand: false }
const mask = createMask(192, 192)

export function setKinectSettings(patch: Partial<KinectSettings>) {
  const settings = { ...view.settings, ...patch }
  try { localStorage.setItem(KEY, JSON.stringify(settings)) } catch { /* stockage indisponible */ }
  publish({ settings })
  if ('color' in patch) sendKinect({ cmd: 'opts', color: settings.color })
}
export const setMaskOpts = (patch: Partial<MaskOpts>) => setKinectSettings({ mask: { ...view.settings.mask, ...patch } })

export function sendKinect(cmd: Record<string, unknown>) {
  if (S.ws?.readyState === WebSocket.OPEN) S.ws.send(JSON.stringify(cmd))
}

/** Ce que dit l'état du capteur, en clair, avec quoi faire. */
export function advice(sensor: string): string {
  if (sensor === 'Connected' || sensor === 'Simulation') return ''
  if (sensor === 'DeviceNotSupported') return "Le runtime Microsoft refuse le Kinect de Xbox 360 tant que le SDK « Kinect for Windows 1.8 » n'est pas installé sur ce PC. L'installer, puis relancer le pont."
  if (sensor === 'NotPowered') return "Le Kinect n'est pas alimenté : brancher son bloc secteur (le câble USB seul ne suffit pas)."
  if (sensor === 'InsufficientBandwidth') return 'Le port USB est saturé : brancher le Kinect sur un autre port, sans concentrateur.'
  if (sensor === 'Initializing') return 'Le capteur démarre…'
  if (sensor === 'Aucun' || sensor === 'Disconnected') return 'Aucun Kinect détecté : vérifier le câble USB et le bloc secteur.'
  return `Capteur : ${sensor}`
}

const live = () => view.status === 'on' && performance.now() - kinect.at < 500

/** Masque de présence pour le studio principal, ou `null` si le Kinect n'en fournit pas en ce moment. */
export function kinectMask(): SilhouetteMask | null {
  return view.settings.feedMask && kinect.frame && live() ? mask : null
}

/** Mémorise le décor vide : en mode « change », tout ce qui vient devant devient présence. */
export function captureBackground() {
  if (!kinect.frame) return
  kinect.bg = kinect.frame.depth.slice()
  publish({ hasBg: true })
}

/** Demande au pont une capture pleine définition, moyennée sur `frames` images. */
export function requestSnap(frames = 15): Promise<DepthFrame | null> {
  return new Promise((resolve) => {
    if (S.ws?.readyState !== WebSocket.OPEN) { resolve(null); return }
    S.snaps.push(resolve)
    sendKinect({ cmd: 'snap', frames })
    setTimeout(() => { const i = S.snaps.indexOf(resolve); if (i >= 0) { S.snaps.splice(i, 1); resolve(null) } }, 6000)
  })
}

/** Scan autour d'un objet : `size` = côté du cube en mètres, `vox` = voxels par côté, `dist` = distance de l'objet au départ. Rappeler pour recommencer. */
export const startFusion = (size: number, vox: number, dist: number) => sendKinect({ cmd: 'fusion', on: true, size, vox, dist })
export const stopFusion = () => sendKinect({ cmd: 'fusion', on: false })

/** Demande le maillage de ce que le cube contient. `step` = 1 complet, 2 = un voxel sur deux… */
export function requestFusionMesh(step = 1): Promise<Mesh | null> {
  return new Promise((resolve) => {
    if (S.ws?.readyState !== WebSocket.OPEN) { resolve(null); return }
    S.meshes.push(resolve)
    sendKinect({ cmd: 'mesh', step })
    setTimeout(() => { const i = S.meshes.indexOf(resolve); if (i >= 0) { S.meshes.splice(i, 1); resolve(null) } }, 60000)
  })
}

/**
 * Mains pour les ateliers (appelée par `pollHands`). `undefined` : le Kinect ne fournit pas de mains en ce moment,
 * l'atelier garde sa caméra. `null` : rien de neuf depuis le dernier appel. Sinon la trame, vide si personne ne lève la main.
 */
export function kinectHands(clock: { seq: number }, aspect: number): HandFrame | null | undefined {
  if (!view.settings.hands || !live() || !view.grip) return undefined
  if (clock.seq === kinect.bodySeq) return null
  clock.seq = kinect.bodySeq
  return handFrame(kinect.people, aspect)
}

function feed() {
  const s = view.settings, f = kinect.frame
  if (s.feedMask && f) fillMask(mask.data, mask.w, mask.h, f, s.mask, kinect.bg)
  const p = kinect.people.find((q) => q.j)
  // Le Kinect n'éteint que ce qu'il a lui-même allumé : la caméra peut alimenter le studio à sa place.
  if (s.feedPose || S.fedPose) {
    const ok = s.feedPose && !!p && toPose(p, s.mask, senseBus.pose.landmarks)
    if (ok || S.fedPose) senseBus.pose.detected = ok
    S.fedPose = ok
  }
  if (s.feedHand || S.fedHand) {
    // La main la plus avancée vers le capteur mène. Le Kinect v1 ne voit pas les doigts : pas de pince.
    const a = p?.j?.[J.handR], b = p?.j?.[J.handL], h = a && a[3] && (!b || !b[3] || a[2] <= b[2]) ? a : b
    const ok = s.feedHand && !!h && h[3] > 0, hd = senseBus.hands
    if (ok) {
      const [x, y] = toScreen(h![4], h![5], s.mask), z = h![2] - p!.j![J.neck][2]
      hd.pinch = 0; hd.openness = 1
      hd.palm.x = hd.indexTip.x = x; hd.palm.y = hd.indexTip.y = y; hd.palm.z = hd.indexTip.z = z
      for (const lm of hd.landmarks) { lm.x = x; lm.y = y; lm.z = z }
    }
    if (ok || S.fedHand) hd.detected = ok
    S.fedHand = ok
  }
}

function unfeed() {
  if (S.fedPose) senseBus.pose.detected = false
  if (S.fedHand) senseBus.hands.detected = false
  S.fedPose = S.fedHand = false
}

function onMessage(e: MessageEvent) {
  if (typeof e.data === 'string') {
    let m: any
    try { m = JSON.parse(e.data) } catch { return }
    if (m?.t === 'fusion') {
      publish({ fusion: { on: !!m.on, ok: !!m.ok, frames: Number(m.frames) || 0, lost: Number(m.lost) || 0, mm: Number(m.mm) || 0, gpu: String(m.gpu ?? ''), error: String(m.error ?? '') } })
    } else if (m?.t === 'state') {
      const sensor = String(m.sensor ?? ''), focal = Number.isFinite(m.f) && Math.abs(m.f) > 100 ? m.f : FOCAL
      if (sensor !== view.sensor || !!m.sim !== view.sim || !!m.live !== view.live || m.tilt !== view.tilt || !!m.seated !== view.seated || focal !== view.focal)
        publish({ sensor, sim: !!m.sim, live: !!m.live, tilt: Number(m.tilt) || 0, seated: !!m.seated, focal, message: advice(sensor) })
    } else if (m?.t === 'body') {
      kinect.people = parsePeople(m); kinect.bodySeq++
      let who = 0, inZone = 0, grip = view.grip
      for (const p of kinect.people) { if (p.j) who++; if (p.h) { grip = true; for (const h of p.h) if (h[1] && h[2]) inZone++ } }
      if (who !== view.who || inZone !== view.inZone || grip !== view.grip) publish({ who, inZone, grip })
      if (Array.isArray(m.floor) && m.floor.length === 4) kinect.floor = m.floor
    }
    return
  }
  const kind = e.data.byteLength ? new Uint8Array(e.data, 0, 1)[0] : 0
  if (kind === 4) { const p = parsePreview(e.data); if (p) { kinect.preview = p; kinect.previewSeq++ } return }
  if (kind === 3) { S.meshes.shift()?.(parseMesh(e.data)); return }
  const f = parseFrame(e.data)
  if (!f) return
  if (f.kind === 2) { S.snaps.shift()?.(f); return }
  kinect.frame = f; kinect.seq++; kinect.at = performance.now()
  feed()
}

export function disconnectKinect(message = '', status: KinectStatus = 'off') {
  clearInterval(S.watch)
  const ws = S.ws; S.ws = null
  if (ws) { ws.onclose = ws.onerror = ws.onmessage = null; try { ws.close() } catch { /* déjà fermé */ } }
  S.snaps.splice(0).forEach((r) => r(null)); S.meshes.splice(0).forEach((r) => r(null))
  unfeed()
  kinect.frame = null; kinect.people = []
  kinect.preview = null
  publish({ status, message, live: false, sensor: '', fusion: NO_FUSION, who: 0, inZone: 0, grip: false })
}

export function connectKinect() {
  if (S.ws) return
  setKinectSettings({ auto: true })
  publish({ status: 'connecting', message: 'Recherche du pont Kinect…' })
  const lost = "Pont Kinect introuvable. Le lancer sur ce PC : double-clic sur bridge\\kinect\\lancer.cmd dans le dossier de DigiArt, puis réessayer."
  let ws: WebSocket
  try { ws = new WebSocket(view.settings.url) } catch (e: any) { publish({ status: 'error', message: `Adresse du pont refusée : ${e?.message ?? e}` }); return }
  ws.binaryType = 'arraybuffer'
  S.ws = ws
  ws.onopen = () => { publish({ status: 'on', message: '' }); sendKinect({ cmd: 'opts', color: view.settings.color }) }
  ws.onmessage = onMessage
  ws.onerror = () => { if (S.ws === ws) disconnectKinect(lost, 'error') }
  ws.onclose = () => { if (S.ws === ws) disconnectKinect(view.status === 'on' ? 'Le pont Kinect s\'est arrêté.' : lost, 'error') }
  // Plus d'images : le studio ne doit pas rester sur une posture figée.
  S.watch = setInterval(() => { if (!live()) unfeed() }, 500)
}

export function turnKinectOff() { setKinectSettings({ auto: false }); disconnectKinect() }
export function autoConnectKinect() { if (view.settings.auto && view.status === 'off') connectKinect() }
