/**
 * Acquisition 3D — détourage des photos et scan « silhouettes » de bout en bout, sur l'appareil.
 *
 * Le détourage est fait par MediaPipe (modèle MagicTouch, Apache 2.0, 6 Mo, déjà une dépendance de DigiArt pour
 * les mains) : on lui désigne le centre de la photo, il rend la silhouette de l'objet qui s'y trouve. C'est la
 * seule étape faite par un réseau de neurones ; la reconstruction qui suit (`hull.ts`) est un calcul.
 * Rien ne quitte l'appareil : ni photo envoyée, ni clé, ni serveur.
 */
import { FilesetResolver, ImageSegmenter, InteractiveSegmenter } from '@mediapipe/tasks-vision'
import { depthEngine, depthOf, type DepthEngine } from './depth'
import { alignDepth, cropBox, dig, gridDepth, inPhoto, type Box } from './relief'
import { cameraBasis, elevationOf, makeView, maskStats, mirror, reconstruct, revolve, ringBasis, shapeOf, turnBasis, yawFlip, HULL_DEFAULTS, type HullResult, type Relief, type Shape, type Subject, type View } from './hull'

// Doit être la version installée de @mediapipe/tasks-vision (0.10.35) : avec les fichiers de la 0.10.18 qu'utilisent
// les ateliers à mains, le détourage échoue (« InteractiveSegmenterGraphV2 » inconnu).
const WASM_BASE = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm'
const MODEL = 'https://storage.googleapis.com/mediapipe-models/interactive_segmenter/magic_touch/float32/1/magic_touch.tflite'
/** Sujet « personne » : modèle qui sépare une personne (cheveux, peau, vêtements) du fond, 16 Mo, Apache 2.0. */
const PERSON = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite'
/** Côté long de la silhouette et de l'image qui donne la couleur. La silhouette fixe la finesse du volume. */
export const MASK_SIDE = 256, COLOR_SIDE = 512
/** Relief par IA : nombre de photos dont la profondeur est estimée (réparties sur le tour). Plus = plus lent. */
export const RELIEF_VIEWS = 24

const once = <T>(make: () => Promise<T>) => { let p: Promise<T> | null = null; return () => (p ??= make().catch((e) => { p = null; throw e })) }
const gpuOrCpu = async <T>(make: (delegate: 'GPU' | 'CPU') => Promise<T>) => { try { return await make('GPU') } catch { return make('CPU') } }
const files = once(() => FilesetResolver.forVisionTasks(WASM_BASE))
const pointer = once(async () => { const f = await files(); return gpuOrCpu((delegate) => InteractiveSegmenter.createFromOptions(f, { baseOptions: { modelAssetPath: MODEL, delegate }, outputCategoryMask: false, outputConfidenceMasks: true })) })
const people = once(async () => { const f = await files(); return gpuOrCpu((delegate) => ImageSegmenter.createFromOptions(f, { baseOptions: { modelAssetPath: PERSON, delegate }, runningMode: 'IMAGE', outputCategoryMask: false, outputConfidenceMasks: true })) })

export type CutFlag = '' | 'rien au centre' | 'objet coupé par le bord' | 'détourage raté' | 'ne s’accorde pas avec les autres' | 'écartée à la main'
/** `crop` : la part de la photo que ce détourage couvre (absent : la photo entière) ; `zoom` : de combien ce recadrage grossit. */
export interface Cut { w: number; h: number; bin: Uint8Array; cw: number; ch: number; rgb: Uint8ClampedArray; flag: CutFlag; area: number; crop?: Box; zoom?: number }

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
/** Bouche les trous d'une silhouette : tout ce que le dehors ne rejoint pas par le bord de l'image est dedans. */
export function fillHoles(bin: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h).fill(1), stack: number[] = []
  const open = (p: number) => { if (!bin[p] && out[p]) { out[p] = 0; stack.push(p) } }
  for (let x = 0; x < w; x++) { open(x); open((h - 1) * w + x) }
  for (let y = 0; y < h; y++) { open(y * w); open(y * w + w - 1) }
  while (stack.length) { const q = stack.pop()!, x = q % w, y = (q - x) / w; if (x > 0) open(q - 1); if (x < w - 1) open(q + 1); if (y > 0) open(q - w); if (y < h - 1) open(q + w) }
  return out
}
/**
 * Table tournante : l'appareil ne bouge pas, donc un même point de l'image montre tantôt le sujet, tantôt le décor,
 * et le décor y garde sa couleur. Là où le détourage hésite d'une image à l'autre (le plateau de la table pris avec
 * le sujet dans quelques images), la couleur du décor est apprise sur les images où le point est dehors, puis le
 * point est retiré des silhouettes où il a encore cette couleur. Ne fait que retirer ; le cœur du sujet (dedans dans
 * presque toutes les images) n'est pas touché.
 * ponytail: seuil de couleur fixe (`tau`, sur 255) ; un sujet de la couleur exacte du décor qu'il cache y perd son
 * bord. Apprendre le seuil sur le bruit du décor si cela arrive.
 */
export function steady(cuts: Cut[], tau = 30): Cut[] {
  const n = cuts.length, c0 = cuts[0]
  if (n < 6 || cuts.some((c) => c.w !== c0.w || c.h !== c0.h || c.cw !== c0.cw || c.ch !== c0.ch)) return cuts
  const { w, h, cw, ch } = c0, bins = cuts.map((c) => Uint8Array.from(c.bin)), col = [new Uint8Array(n), new Uint8Array(n), new Uint8Array(n)]
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = y * w + x
    let inside = 0
    for (const c of cuts) inside += c.bin[p]
    if (!inside || inside >= 0.9 * n || n - inside < 3) continue
    const o = (Math.min(ch - 1, Math.floor((y + 0.5) * ch / h)) * cw + Math.min(cw - 1, Math.floor((x + 0.5) * cw / w))) * 4
    let k = 0
    for (const c of cuts) if (!c.bin[p]) { col[0][k] = c.rgb[o]; col[1][k] = c.rgb[o + 1]; col[2][k] = c.rgb[o + 2]; k++ }
    const bg = col.map((a) => a.slice(0, k).sort()[k >> 1])   // médiane : quelques images mal détourées ne la déplacent pas
    cuts.forEach((c, i) => { if (c.bin[p] && Math.max(Math.abs(c.rgb[o] - bg[0]), Math.abs(c.rgb[o + 1] - bg[1]), Math.abs(c.rgb[o + 2] - bg[2])) < tau) bins[i][p] = 0 })
  }
  return cuts.map((c, i) => { const bin = fillHoles(centralBlob(bins[i], w, h), w, h); return { ...c, bin, ...judge(bin, w, h) } })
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
async function cut(photo: Blob, subject: Subject, crop?: Box): Promise<Cut> {
  const seg = subject === 'personne' ? await people() : await pointer(), bmp = await createImageBitmap(photo), bx = crop ?? { x0: 0, y0: 0, x1: 1, y1: 1 }
  const sw = (bx.x1 - bx.x0) * bmp.width, sh = (bx.y1 - bx.y0) * bmp.height, k = COLOR_SIDE / Math.max(sw, sh), zoom = Math.max(bmp.width, bmp.height) / Math.max(sw, sh)
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(sw * k)); c.height = Math.max(1, Math.round(sh * k))
  const ctx = c.getContext('2d', { willReadFrequently: true })!; ctx.drawImage(bmp, bx.x0 * bmp.width, bx.y0 * bmp.height, sw, sh, 0, 0, c.width, c.height); bmp.close()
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
  return { w, h, bin, cw: c.width, ch: c.height, rgb, ...verdict, flag: subject === 'personne' && verdict.flag === 'objet coupé par le bord' ? '' : verdict.flag, crop, zoom }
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
export interface ScanOptions { res: number; elev: number; cut?: number; subject?: Subject; shape?: Shape; skip?: ReadonlySet<number>; onStep?: (label: string, t: number) => void
  /** Table tournante : l'appareil est resté fixe et le sujet a fait un tour. `turns[i]` : part de tour de la photo i (sinon i / n). */
  table?: boolean; turns?: number[]
  /** Relief par IA : creuser l'enveloppe d'après la profondeur estimée de chaque photo (`relief.ts`, `depth.ts`).
   *  `prudent` : seulement ce qui dépasse nettement l'erreur du modèle (mesuré : peu de relief, rien d'abîmé).
   *  `marque` : tout ce que le modèle voit (plus de relief, mais les parties minces et les bords peuvent être rognés). */
  relief?: Relief }
export const SCAN_OPTIONS: ScanOptions = { res: HULL_DEFAULTS.res, elev: 25 }
export type Pose = 'gyroscope' | 'gyroscope, sens inversé' | 'tour régulier' | 'table tournante'
/** `flags` : ce qui a écarté ou marqué chaque photo ; `previews` : la vignette de contrôle de chacune ; `pose` : d'où
 *  vient l'orientation retenue ; `views` : photos réellement utilisées ; `dropped` : écartées pour désaccord. */
export interface ScanResult extends HullResult { flags: CutFlag[]; previews: string[]; pose: Pose; posed: boolean; dropped: number
  /** Relief par IA : photos dont la profondeur a servi, part du volume retirée, moteur ; `null` s'il n'a pas été fait (`reliefNote` dit pourquoi). */
  relief: { views: number; carved: number; engine: DepthEngine } | null; reliefNote: string
  /** Les vues retenues, recalées, et la photo de chacune : ce qu'il faut pour confronter un autre objet aux mêmes silhouettes (`gen.ts`). */
  cams: View[]; owner: number[]
  /** La part de sa photo que couvre chaque vue (absent : la photo entière). */
  crops: (Box | undefined)[] }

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
    o.onStep?.(`Détourage ${i + 1} / ${n}`, 0.4 * i / n)
    let c: Cut | null = null
    try { c = await cutOut(photos[i], subject) } catch (e) { if (i === 0) throw e }   // modèle injoignable : inutile de continuer
    all.push(c); flags.push(!c ? 'détourage raté' : o.skip?.has(i) ? 'écartée à la main' : c.flag)
    await new Promise((ok) => setTimeout(ok, 0))
  }
  const usable = () => all.flatMap((c, i) => (c && (flags[i] === '' || flags[i] === 'objet coupé par le bord') ? [i] : []))
  let kept = usable()
  if (o.table) {   // appareil fixe : le décor ne bouge pas d'une image à l'autre, on s'en sert pour nettoyer les silhouettes
    steady(kept.map((i) => all[i]!)).forEach((c, k) => { all[kept[k]] = c; flags[kept[k]] = c.flag })
    kept = usable()
  }
  // Sujet petit dans l'image (appareil loin, sujet posé sur une table) : second détourage, recadré sur lui. La
  // silhouette, la couleur et les images envoyées à l'IA y gagnent autant que le recadrage grossit (vu sur un essai
  // réel : le sujet tenait dans un quart de l'image, donc 64 points de silhouette au lieu de 256).
  // Table tournante : un seul cadre pour toutes les images, le décor devant rester à la même place de l'une à l'autre.
  if (kept.length) {
    const pad = (c: Cut): Box => { const b = cropBox(c.bin, c.w, c.h, 0.25); return { x0: Math.max(0, b.x0), y0: Math.max(0, b.y0), x1: Math.min(1, b.x1), y1: Math.min(1, b.y1) } }
    const boxes = kept.map((i) => pad(all[i]!)), union = boxes.reduce((a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) })), fine: number[] = []
    for (const [k, i] of kept.entries()) {
      const box = o.table ? union : boxes[k], c0 = all[i]!
      if (Math.max((box.x1 - box.x0) * c0.cw, (box.y1 - box.y0) * c0.ch) > 0.7 * Math.max(c0.cw, c0.ch)) continue   // le sujet remplit déjà l'image
      o.onStep?.(`Détourage fin ${k + 1} / ${kept.length}`, 0.4 + 0.2 * k / kept.length)
      const c = await cut(photos[i], subject, box).catch(() => null)
      if (c && !c.flag) { all[i] = c; fine.push(i) }           // détourage fin raté : le premier, moins fin, est gardé
      await new Promise((ok) => setTimeout(ok, 0))
    }
    if (o.table && fine.length >= 6) { steady(fine.map((i) => all[i]!)).forEach((c, k) => { all[fine[k]] = c; flags[fine[k]] = c.flag }); kept = usable() }
  }
  if (kept.length < shape.min) throw new Error(`${kept.length} photo${kept.length > 1 ? 's' : ''} exploitable${kept.length > 1 ? 's' : ''} sur ${n} ; il en faut ${shape.min} pour « ${shape.label} ». Regarder les vignettes : l'objet doit être seul au centre.`)

  const posed = bases.length === n && bases.every((b) => Array.isArray(b) && b.length === 9 && b.every(Number.isFinite))
  interface Hyp { pose: Pose; basis: (i: number) => number[] }
  // la hauteur de chaque prise de vue vient de la gravité : on la garde même quand on doute du cap
  const ring = (sens: number): Hyp => ({ pose: 'tour régulier', basis: (i) => ringBasis(i, n, posed ? elevationOf(bases[i]!) : o.elev, sens, shape.id === 'symetrique') })
  const gyro: Hyp[] = posed ? [{ pose: 'gyroscope', basis: (i) => bases[i]! }, { pose: 'gyroscope, sens inversé', basis: (i) => yawFlip(bases[i]!) }] : []
  // table tournante : les angles sont connus (le temps), seul le sens de rotation de la table ne l'est pas. Le recalage
  // vue par vue est gardé : mesuré, il tient mieux un sujet décentré sur le plateau qu'un axe commun à toutes les vues
  // (dimensions à 5 % contre un cône de 15 % sous le pied).
  const fixed = bases.find((b) => Array.isArray(b) && b.length === 9 && b.every(Number.isFinite)) ?? null
  const turn = (sens: number): Hyp => ({ pose: 'table tournante', basis: (i) => { const a = sens * 2 * Math.PI * (o.turns?.[i] ?? i / n); return turnBasis(fixed ?? ringBasis(0, 1, o.elev), a) } })   // sans gyroscope : hauteur donnée à la main
  // objet de révolution : d'où l'on tourne autour n'a aucune importance, une seule hypothèse suffit
  const hyps = o.table ? (shape.id === 'revolution' ? [turn(1)] : [turn(1), turn(-1)]) : shape.id === 'revolution' ? [gyro[0] ?? ring(1)] : [...gyro, ring(1), ring(-1)]
  const build = (ids: number[], h: Hyp): { views: View[]; owner: number[] } => {
    const real = ids.map((i) => { const c = all[i]!, v = makeView(c.bin, c.w, c.h, h.basis(i), c.rgb, c.cw, c.ch); v.s = c.zoom ?? 1; return v })   // image recadrée : focale d'autant plus longue
    const x = shape.id === 'revolution' ? revolve(real, Math.max(8, Math.ceil(36 / real.length))) : shape.id === 'symetrique' ? mirror(real, h.basis(0)) : { views: real, owner: real.map((_, k) => k) }
    return { views: x.views, owner: x.owner.map((k) => ids[k]) }
  }
  let hyp = hyps[0], best = -1
  if (hyps.length > 1) for (const [k, h] of hyps.entries()) {
    o.onStep?.('Orientation des photos', 0.6 + 0.1 * k / hyps.length)
    const c = await reconstruct(build(kept, h).views, { res: Math.min(48, o.res), tol: 0.05, color: false }).then((r) => r.coherence, () => 0)
    if (c > best + (k ? 0.03 : 0)) { best = c; hyp = h }      // à accord presque égal, la première hypothèse (le gyroscope) l'emporte
  }
  let ids = kept, relief: ScanResult['relief'] = null, reliefNote = ''
  // Relief par IA : la profondeur que le modèle voit dans chaque photo creuse l'enveloppe. Jamais bloquant : modèle
  // injoignable, profondeur qui contredit les silhouettes ou creusement démesuré, et l'enveloppe seule est rendue.
  const digRelief = async (views: View[], grid: Float32Array, gn: number, bound: number): Promise<Float32Array | null> => {
    relief = null; reliefNote = ''
    try {
      o.onStep?.('Relief par IA : chargement du modèle (40 à 80 Mo la première fois)', 0.86)
      const engine = await depthEngine()                     // sans carte graphique, une image prend plusieurs secondes sur un téléphone : moitié moins de photos
      const real = Math.min(ids.length, views.length), m = Math.min(real, engine === 'processeur' ? RELIEF_VIEWS / 2 : RELIEF_VIEWS), zs: (Float32Array | null)[] = views.map(() => null), zh = zs.slice()   // les vues réelles viennent d'abord (les jumelles d'un sujet symétrique n'ont pas de photo)
      for (let k = 0; k < m; k++) {
        o.onStep?.(`Relief par IA ${k + 1} / ${m}`, 0.86 + 0.06 * k / m)
        const vi = Math.floor(k * real / m), c = all[ids[vi]]!
        zh[vi] = gridDepth(views[vi], grid, gn, bound)
        const bx = cropBox(c.bin, c.w, c.h)                    // le cadre du sujet dans la vue ; le modèle, lui, lit la photo entière
        zs[vi] = alignDepth(views[vi], { ...await depthOf(photos[ids[vi]], inPhoto(c.crop, bx)), ...bx }, zh[vi]!, bound, { calm: o.relief === 'marque' ? 0 : 1 })
      }
      const used = zs.filter(Boolean).length
      if (used < 3) { reliefNote = 'la profondeur estimée ne s’accorde pas avec les silhouettes'; return null }
      const f = dig(views, zh, zs, grid, gn, bound, o.relief === 'marque' ? 0.05 : 0.01)
      if (!f || f.carved > 0.6) { reliefNote = 'le relief entamait les silhouettes : écarté'; return null }
      relief = { views: used, carved: f.carved, engine }
      return f.grid
    } catch (e) { reliefNote = `modèle de profondeur indisponible (${e instanceof Error ? e.message : e})`; return null }
  }
  const opts = { res: o.res, tol: 0.05, cut: o.cut, fine: true, relief: o.relief && shape.id !== 'revolution' ? digRelief : undefined, onStep: (label: string, t: number) => o.onStep?.(label, 0.7 + 0.3 * t) }
  let b = build(ids, hyp), r = await reconstruct(b.views, opts), dropped = 0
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
  return { ...r, views: ids.length, flags, previews: all.map((c) => (c ? cutPreview(c) : '')), pose: hyp.pose, posed: hyp.pose !== 'tour régulier', dropped, relief, reliefNote, cams: b.views, owner: b.owner, crops: b.owner.map((i) => all[i]!.crop) }
}
export { cameraBasis }
