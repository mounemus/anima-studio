/**
 * Acquisition 3D — détourage des photos et scan « silhouettes » de bout en bout, sur l'appareil.
 *
 * Le détourage est fait par MediaPipe (modèle MagicTouch, Apache 2.0, 6 Mo, déjà une dépendance de DigiArt pour
 * les mains) : on lui désigne le centre de la photo, il rend la silhouette de l'objet qui s'y trouve. C'est la
 * seule étape faite par un réseau de neurones ; la reconstruction qui suit (`hull.ts`) est un calcul.
 * Rien ne quitte l'appareil : ni photo envoyée, ni clé, ni serveur.
 */
import { FilesetResolver, ImageSegmenter, InteractiveSegmenter } from '@mediapipe/tasks-vision'
import { cameraBasis, elevationOf, makeView, maskStats, mirror, reconstruct, revolve, ringBasis, shapeOf, yawFlip, HULL_DEFAULTS, type HullResult, type Shape, type Subject, type View } from './hull'

// Doit être la version installée de @mediapipe/tasks-vision (0.10.35) : avec les fichiers de la 0.10.18 qu'utilisent
// les ateliers à mains, le détourage échoue (« InteractiveSegmenterGraphV2 » inconnu).
const WASM_BASE = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm'
const MODEL = 'https://storage.googleapis.com/mediapipe-models/interactive_segmenter/magic_touch/float32/1/magic_touch.tflite'
/** Sujet « personne » : modèle qui sépare une personne (cheveux, peau, vêtements) du fond, 16 Mo, Apache 2.0. */
const PERSON = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite'
/** Côté long de la silhouette et de l'image qui donne la couleur. La silhouette fixe la finesse du volume. */
export const MASK_SIDE = 192, COLOR_SIDE = 384

const once = <T>(make: () => Promise<T>) => { let p: Promise<T> | null = null; return () => (p ??= make().catch((e) => { p = null; throw e })) }
const gpuOrCpu = async <T>(make: (delegate: 'GPU' | 'CPU') => Promise<T>) => { try { return await make('GPU') } catch { return make('CPU') } }
const files = once(() => FilesetResolver.forVisionTasks(WASM_BASE))
const pointer = once(async () => { const f = await files(); return gpuOrCpu((delegate) => InteractiveSegmenter.createFromOptions(f, { baseOptions: { modelAssetPath: MODEL, delegate }, outputCategoryMask: false, outputConfidenceMasks: true })) })
const people = once(async () => { const f = await files(); return gpuOrCpu((delegate) => ImageSegmenter.createFromOptions(f, { baseOptions: { modelAssetPath: PERSON, delegate }, runningMode: 'IMAGE', outputCategoryMask: false, outputConfidenceMasks: true })) })

export type CutFlag = '' | 'rien au centre' | 'objet coupé par le bord' | 'détourage raté' | 'ne s’accorde pas avec les autres' | 'écartée à la main'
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

const done = new WeakMap<Blob, Partial<Record<Subject, Promise<Cut>>>>()
/** Une photo → sa silhouette (ce qui est au centre) et sa version réduite pour la couleur. Gardé en mémoire tant que
 *  la photo existe : régler puis relancer ne détoure pas deux fois. */
export function cutOut(photo: Blob, subject: Subject = 'objet'): Promise<Cut> {
  const mine = done.get(photo) ?? {}; done.set(photo, mine)
  return (mine[subject] ??= cut(photo, subject).catch((e) => { delete mine[subject]; throw e }))
}
async function cut(photo: Blob, subject: Subject): Promise<Cut> {
  const seg = subject === 'personne' ? await people() : await pointer(), bmp = await createImageBitmap(photo), k = COLOR_SIDE / Math.max(bmp.width, bmp.height)
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k))
  const ctx = c.getContext('2d', { willReadFrequently: true })!; ctx.drawImage(bmp, 0, 0, c.width, c.height); bmp.close()
  const rgb = ctx.getImageData(0, 0, c.width, c.height).data
  const masks = (seg instanceof ImageSegmenter ? seg.segment(c) : seg.segment(c, { keypoint: { x: 0.5, y: 0.5 } })).confidenceMasks ?? []
  // personne : le premier masque est « le fond » ; objet désigné : le dernier est « ce qui est sous le point »
  const m = subject === 'personne' ? masks[0] : masks[masks.length - 1]
  if (!m) throw new Error('le détourage n’a rien rendu')
  const conf = m.getAsFloat32Array(), mw = m.width, mh = m.height
  // le modèle rend parfois « le fond » plutôt que « l'objet » : on prend le sens qui met le centre dedans
  const centre = conf[Math.floor(mh / 2) * mw + Math.floor(mw / 2)], flip = subject === 'personne' || centre < 0.5
  const s = MASK_SIDE / Math.max(mw, mh), w = Math.max(1, Math.round(mw * s)), h = Math.max(1, Math.round(mh * s)), raw = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = conf[Math.min(mh - 1, Math.floor((y + 0.5) / s)) * mw + Math.min(mw - 1, Math.floor((x + 0.5) / s))]; raw[y * w + x] = (flip ? 1 - v : v) > 0.5 ? 1 : 0 }
  masks.forEach((x) => x.close())
  const bin = centralBlob(raw, w, h), verdict = judge(bin, w, h)
  // un buste sort toujours du cadre par le bas : ce n'est pas un défaut
  return { w, h, bin, cw: c.width, ch: c.height, rgb, ...verdict, flag: subject === 'personne' && verdict.flag === 'objet coupé par le bord' ? '' : verdict.flag }
}
/** Vignette de contrôle : la photo, assombrie hors de ce que le moteur a pris pour l'objet. */
export function cutPreview(c: Cut, side = 96): string {
  const k = side / Math.max(c.cw, c.ch), cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(c.cw * k)); cv.height = Math.max(1, Math.round(c.ch * k))
  const g = cv.getContext('2d')!, img = g.createImageData(cv.width, cv.height)
  for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) {
    const sx = Math.min(c.cw - 1, Math.floor(x / k)), sy = Math.min(c.ch - 1, Math.floor(y / k)), o = (sy * c.cw + sx) * 4, q = (y * cv.width + x) * 4
    const inside = c.bin[Math.min(c.h - 1, Math.floor(sy * c.h / c.ch)) * c.w + Math.min(c.w - 1, Math.floor(sx * c.w / c.cw))], d = inside ? 1 : 0.25
    img.data[q] = c.rgb[o] * d; img.data[q + 1] = c.rgb[o + 1] * d; img.data[q + 2] = c.rgb[o + 2] * d + (inside ? 0 : 45); img.data[q + 3] = 255
  }
  g.putImageData(img, 0, 0)
  return cv.toDataURL('image/jpeg', 0.7)
}

/** `subject` : ce que l'on scanne (choisit le détourage) ; `shape` : ce que l'on sait de sa forme (remplace des photos) ;
 *  `skip` : photos écartées à la main. */
export interface ScanOptions { res: number; elev: number; cut?: number; subject?: Subject; shape?: Shape; skip?: ReadonlySet<number>; onStep?: (label: string, t: number) => void }
export const SCAN_OPTIONS: ScanOptions = { res: HULL_DEFAULTS.res, elev: 25 }
export type Pose = 'gyroscope' | 'gyroscope, sens inversé' | 'tour régulier'
/** `flags` : ce qui a écarté ou marqué chaque photo ; `previews` : la vignette de contrôle de chacune ; `pose` : d'où
 *  vient l'orientation retenue ; `views` : photos réellement utilisées ; `dropped` : écartées pour désaccord. */
export interface ScanResult extends HullResult { flags: CutFlag[]; previews: string[]; pose: Pose; posed: boolean; dropped: number }

/**
 * Photos → objet 3D, sur l'appareil. `bases[i]` : l'orientation de l'appareil à la photo i (`cameraBasis`), ou `null`.
 * Rien n'est tenu pour sûr : le moteur essaie plusieurs hypothèses d'orientation (gyroscope tel quel, gyroscope lu
 * dans l'autre sens, tour régulier dans un sens puis dans l'autre) et garde celle qui accorde le mieux les
 * silhouettes ; puis il écarte les photos qui contredisent les autres.
 */
export async function silhouetteScan(photos: Blob[], bases: (number[] | null)[], o: ScanOptions = SCAN_OPTIONS): Promise<ScanResult> {
  const shape = shapeOf(o.shape), subject = o.subject ?? 'objet', n = photos.length
  const all: (Cut | null)[] = [], flags: CutFlag[] = []
  for (let i = 0; i < n; i++) {
    o.onStep?.(`Détourage ${i + 1} / ${n}`, 0.6 * i / n)
    let c: Cut | null = null
    try { c = await cutOut(photos[i], subject) } catch (e) { if (i === 0) throw e }   // modèle injoignable : inutile de continuer
    all.push(c); flags.push(!c ? 'détourage raté' : o.skip?.has(i) ? 'écartée à la main' : c.flag)
    await new Promise((ok) => setTimeout(ok, 0))
  }
  const kept = all.flatMap((c, i) => (c && (flags[i] === '' || flags[i] === 'objet coupé par le bord') ? [i] : []))
  if (kept.length < shape.min) throw new Error(`${kept.length} photo${kept.length > 1 ? 's' : ''} exploitable${kept.length > 1 ? 's' : ''} sur ${n} ; il en faut ${shape.min} pour « ${shape.label} ». Regarder les vignettes : l'objet doit être seul au centre.`)

  const posed = bases.length === n && bases.every((b) => Array.isArray(b) && b.length === 9 && b.every(Number.isFinite))
  interface Hyp { pose: Pose; basis: (i: number) => number[] }
  // la hauteur de chaque prise de vue vient de la gravité : on la garde même quand on doute du cap
  const ring = (sens: number): Hyp => ({ pose: 'tour régulier', basis: (i) => ringBasis(i, n, posed ? elevationOf(bases[i]!) : o.elev, sens, shape.id === 'symetrique') })
  const gyro: Hyp[] = posed ? [{ pose: 'gyroscope', basis: (i) => bases[i]! }, { pose: 'gyroscope, sens inversé', basis: (i) => yawFlip(bases[i]!) }] : []
  // objet de révolution : d'où l'on tourne autour n'a aucune importance, une seule hypothèse suffit
  const hyps = shape.id === 'revolution' ? [gyro[0] ?? ring(1)] : [...gyro, ring(1), ring(-1)]
  const build = (ids: number[], h: Hyp): { views: View[]; owner: number[] } => {
    const real = ids.map((i) => { const c = all[i]!; return makeView(c.bin, c.w, c.h, h.basis(i), c.rgb, c.cw, c.ch) })
    const x = shape.id === 'revolution' ? revolve(real, Math.max(8, Math.ceil(36 / real.length))) : shape.id === 'symetrique' ? mirror(real, h.basis(0)) : { views: real, owner: real.map((_, k) => k) }
    return { views: x.views, owner: x.owner.map((k) => ids[k]) }
  }
  let hyp = hyps[0], best = -1
  if (hyps.length > 1) for (const [k, h] of hyps.entries()) {
    o.onStep?.('Orientation des photos', 0.6 + 0.1 * k / hyps.length)
    const c = await reconstruct(build(kept, h).views, { res: Math.min(48, o.res), tol: 0.05, color: false }).then((r) => r.coherence, () => 0)
    if (c > best + (k ? 0.03 : 0)) { best = c; hyp = h }      // à accord presque égal, la première hypothèse (le gyroscope) l'emporte
  }
  const opts = { res: o.res, tol: 0.05, cut: o.cut, onStep: (label: string, t: number) => o.onStep?.(label, 0.7 + 0.3 * t) }
  let ids = kept, b = build(ids, hyp), r = await reconstruct(b.views, opts), dropped = 0
  // contrôle : les photos qui contredisent toutes les autres (doigt devant l'objectif, objet bougé, mauvaise visée)
  // sont écartées et le volume est refait sans elles, tant qu'il en reste assez. Trois passes au plus : une mauvaise
  // photo peut en cacher une autre (vu à l'essai : un aplat uni détouré en « objet » n'apparaît qu'à la deuxième).
  for (let pass = 0; pass < 3 && r.worst.length; pass++) {
    const bad = new Set(r.worst.map((k) => b.owner[k]))
    if (ids.length - bad.size < Math.max(shape.min, shape.id === 'libre' ? 8 : 2)) break
    bad.forEach((i) => { flags[i] = 'ne s’accorde pas avec les autres' })
    ids = ids.filter((i) => !bad.has(i)); dropped += bad.size
    b = build(ids, hyp); r = await reconstruct(b.views, opts)
  }
  return { ...r, views: ids.length, flags, previews: all.map((c) => (c ? cutPreview(c) : '')), pose: hyp.pose, posed: hyp.pose !== 'tour régulier', dropped }
}
export { cameraBasis }
