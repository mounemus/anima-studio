/**
 * Acquisition 3D — détourage des photos et scan « silhouettes » de bout en bout, sur l'appareil.
 *
 * Le détourage est fait par MediaPipe (modèle MagicTouch, Apache 2.0, 6 Mo, déjà une dépendance de DigiArt pour
 * les mains) : on lui désigne le centre de la photo, il rend la silhouette de l'objet qui s'y trouve. C'est la
 * seule étape faite par un réseau de neurones ; la reconstruction qui suit (`hull.ts`) est un calcul.
 * Rien ne quitte l'appareil : ni photo envoyée, ni clé, ni serveur.
 */
import { FilesetResolver, InteractiveSegmenter } from '@mediapipe/tasks-vision'
import { cameraBasis, makeView, maskStats, reconstruct, ringBasis, HULL_DEFAULTS, type HullResult, type View } from './hull'

// Doit être la version installée de @mediapipe/tasks-vision (0.10.35) : avec les fichiers de la 0.10.18 qu'utilisent
// les ateliers à mains, le détourage échoue (« InteractiveSegmenterGraphV2 » inconnu).
const WASM_BASE = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm'
const MODEL = 'https://storage.googleapis.com/mediapipe-models/interactive_segmenter/magic_touch/float32/1/magic_touch.tflite'
/** Côté long de la silhouette et de l'image qui donne la couleur. La silhouette fixe la finesse du volume. */
export const MASK_SIDE = 192, COLOR_SIDE = 384

let loading: Promise<InteractiveSegmenter> | null = null
const segmenter = () => (loading ??= (async () => {
  const files = await FilesetResolver.forVisionTasks(WASM_BASE)
  const make = (delegate: 'GPU' | 'CPU') => InteractiveSegmenter.createFromOptions(files, { baseOptions: { modelAssetPath: MODEL, delegate }, outputCategoryMask: false, outputConfidenceMasks: true })
  try { return await make('GPU') } catch { return make('CPU') }
})().catch((e) => { loading = null; throw e }))

export type CutFlag = '' | 'rien au centre' | 'objet coupé par le bord' | 'détourage raté' | 'ne s’accorde pas avec les autres'
export interface Cut { w: number; h: number; bin: Uint8Array; cw: number; ch: number; rgb: Uint8ClampedArray; flag: CutFlag; area: number }

/** Ne garde que la tache qui contient le centre de l'image (ou la plus proche de lui) : le reste est du décor. */
export function centralBlob(bin: Uint8Array, w: number, h: number): Uint8Array {
  let start = -1, best = Infinity
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (bin[y * w + x]) { const d = (x - w / 2) ** 2 + (y - h / 2) ** 2; if (d < best) { best = d; start = y * w + x } }
  const out = new Uint8Array(w * h)
  if (start < 0) return out
  const stack = [start]; out[start] = 1
  while (stack.length) {
    const q = stack.pop()!, x = q % w, y = (q - x) / w
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + dx, Y = y + dy, p = Y * w + X; if (X >= 0 && Y >= 0 && X < w && Y < h && bin[p] && !out[p]) { out[p] = 1; stack.push(p) } }
  }
  return out
}
/** Juge une silhouette : vide, envahissante (le modèle a pris le décor), ou coupée par le cadre. */
export function judge(bin: Uint8Array, w: number, h: number): { flag: CutFlag; area: number } {
  const st = maskStats(bin, w, h)
  return { area: st.area, flag: st.area < 0.004 ? 'rien au centre' : st.area > 0.7 ? 'détourage raté' : st.cut ? 'objet coupé par le bord' : '' }
}

const done = new WeakMap<Blob, Promise<Cut>>()
/** Une photo → sa silhouette (objet au centre) et sa version réduite pour la couleur. Gardé en mémoire tant que la
 *  photo existe : régler puis relancer ne détoure pas deux fois. */
export function cutOut(photo: Blob): Promise<Cut> {
  let p = done.get(photo)
  if (!p) { p = cut(photo); done.set(photo, p); p.catch(() => done.delete(photo)) }
  return p
}
async function cut(photo: Blob): Promise<Cut> {
  const seg = await segmenter(), bmp = await createImageBitmap(photo), k = COLOR_SIDE / Math.max(bmp.width, bmp.height)
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k))
  const ctx = c.getContext('2d', { willReadFrequently: true })!; ctx.drawImage(bmp, 0, 0, c.width, c.height); bmp.close()
  const rgb = ctx.getImageData(0, 0, c.width, c.height).data
  const res = seg.segment(c, { keypoint: { x: 0.5, y: 0.5 } }), masks = res.confidenceMasks ?? []
  const m = masks[masks.length - 1]
  if (!m) throw new Error('le détourage n’a rien rendu')
  const conf = m.getAsFloat32Array(), mw = m.width, mh = m.height
  // le modèle rend parfois « le fond » plutôt que « l'objet » : on prend le sens qui met le centre dedans
  const centre = conf[Math.floor(mh / 2) * mw + Math.floor(mw / 2)], flip = centre < 0.5
  const s = MASK_SIDE / Math.max(mw, mh), w = Math.max(1, Math.round(mw * s)), h = Math.max(1, Math.round(mh * s)), raw = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = conf[Math.min(mh - 1, Math.floor((y + 0.5) / s)) * mw + Math.min(mw - 1, Math.floor((x + 0.5) / s))]; raw[y * w + x] = (flip ? 1 - v : v) > 0.5 ? 1 : 0 }
  masks.forEach((x) => x.close())
  const bin = centralBlob(raw, w, h)
  return { w, h, bin, cw: c.width, ch: c.height, rgb, ...judge(bin, w, h) }
}

export interface ScanOptions { res: number; elev: number; cut?: number; onStep?: (label: string, t: number) => void }
export const SCAN_OPTIONS: ScanOptions = { res: HULL_DEFAULTS.res, elev: 25 }
/** `flags` : ce qui a écarté ou marqué chaque photo ; `dropped` : celles écartées parce qu'elles contredisaient les autres. */
export interface ScanResult extends HullResult { flags: CutFlag[]; posed: boolean; dropped: number }

/**
 * Photos → objet 3D, sur l'appareil. `bases[i]` : l'orientation de l'appareil à la photo i (`cameraBasis`), ou
 * `null` ; s'il en manque une seule, on suppose un tour régulier à hauteur `elev` et on essaie les deux sens.
 * Les photos dont le détourage a échoué sont écartées (`flags` dit pourquoi, photo par photo).
 */
export async function silhouetteScan(photos: Blob[], bases: (number[] | null)[], o: ScanOptions = SCAN_OPTIONS): Promise<ScanResult> {
  const cuts: (Cut | null)[] = [], flags: CutFlag[] = []
  for (let i = 0; i < photos.length; i++) {
    o.onStep?.(`Détourage ${i + 1} / ${photos.length}`, 0.6 * i / photos.length)
    let cut: Cut | null = null
    try { cut = await cutOut(photos[i]) } catch (e) { if (i === 0) throw e }   // modèle injoignable : inutile de continuer
    const bad = !cut || cut.flag === 'rien au centre' || cut.flag === 'détourage raté'
    cuts.push(bad ? null : cut); flags.push(cut ? cut.flag : 'détourage raté')
    await new Promise((ok) => setTimeout(ok, 0))
  }
  const posed = bases.length === photos.length && bases.every((b) => Array.isArray(b) && b.length === 9 && b.every(Number.isFinite))
  const kept = cuts.flatMap((c, i) => (c ? [i] : []))
  const build = (ids: number[], sens: number): View[] => ids.map((i) => { const c = cuts[i]!; return makeView(c.bin, c.w, c.h, posed ? bases[i]! : ringBasis(i, photos.length, o.elev, sens), c.rgb, c.cw, c.ch) })
  const step = (label: string, t: number) => o.onStep?.(label, 0.6 + 0.4 * t)
  let sens = 1
  if (!posed) {
    // sens du tour inconnu : celui dont les silhouettes s'accordent le mieux
    const low = { res: Math.min(48, o.res), tol: 0.05 }, a = await reconstruct(build(kept, 1), low), b = await reconstruct(build(kept, -1), low)
    sens = a.coherence >= b.coherence ? 1 : -1
  }
  const opts = { res: o.res, tol: 0.05, cut: o.cut, onStep: step }
  let r = await reconstruct(build(kept, sens), opts), ids = kept, dropped = 0
  // contrôle : les photos qui contredisent toutes les autres (doigt devant l'objectif, objet bougé, mauvaise visée)
  // sont écartées et le volume est refait sans elles, tant qu'il en reste assez. Trois passes au plus : une mauvaise
  // photo peut en cacher une autre (vu à l'essai : un aplat uni détouré en « objet » n'apparaît qu'à la deuxième).
  for (let pass = 0; pass < 3 && r.worst.length && ids.length - r.worst.length >= 8; pass++) {
    const bad = new Set(r.worst.map((k) => ids[k]))
    bad.forEach((i) => { flags[i] = 'ne s’accorde pas avec les autres' })
    ids = ids.filter((i) => !bad.has(i)); dropped += bad.size
    r = await reconstruct(build(ids, sens), opts)
  }
  return { ...r, flags, posed, dropped }
}
export { cameraBasis }
