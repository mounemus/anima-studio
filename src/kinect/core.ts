/**
 * Kinect v1 (Xbox 360) — calculs purs sur ce que le pont envoie (`bridge/kinect/KinectBridge.cs`).
 * Une image de profondeur est un tableau de u16 : millimètres << 3 | numéro de joueur (0 = personne).
 * Repère 3D = celui du squelette Microsoft : mètres, x vers la gauche du capteur, y vers le haut,
 * z devant le capteur. `focal` est signée (donnée par le pont) : positive quand l'image est en miroir.
 */
export interface DepthFrame { kind: 1 | 2; w: number; h: number; n: number; depth: Uint16Array; rgb: Uint8Array | null }

/** [x, y, z, état (0 perdu, 1 déduit, 2 suivi), u, v] — u, v de 0 à 1 dans l'image de profondeur. */
export type Joint = [number, number, number, number, number, number]
/** Main selon Kinect Interaction : [main (1 gauche, 2 droite), suivie, active (levée dans la zone), x, y (0..1 dans la zone
 *  confortable devant le corps, 0 = à gauche de la personne et en haut), poussée 0..1, fermée, pressée, principale]. */
export type HandPtr = [number, number, number, number, number, number, number, number, number]
export interface Person { i: number; id: number; k: number; p: [number, number, number]; j?: Joint[]; h?: HandPtr[] }

export const J = { hip: 0, spine: 1, neck: 2, head: 3, shoulderL: 4, elbowL: 5, wristL: 6, handL: 7, shoulderR: 8, elbowR: 9, wristR: 10, handR: 11, hipL: 12, kneeL: 13, ankleL: 14, footL: 15, hipR: 16, kneeR: 17, ankleR: 18, footR: 19 } as const
export const BONES: [number, number][] = [[0, 1], [1, 2], [2, 3], [2, 4], [4, 5], [5, 6], [6, 7], [2, 8], [8, 9], [9, 10], [10, 11], [0, 12], [12, 13], [13, 14], [14, 15], [0, 16], [16, 17], [17, 18], [18, 19]]

export const FOCAL = 571.26   // focale nominale pour 640 px de large

/** Message binaire du pont -> image. `null` si la taille ne colle pas (message tronqué ou étranger). */
export function parseFrame(buf: ArrayBuffer): DepthFrame | null {
  if (buf.byteLength < 16) return null
  const v = new DataView(buf), kind = v.getUint8(0), color = (v.getUint8(1) & 1) === 1
  const w = v.getUint16(2, true), h = v.getUint16(4, true), px = w * h
  if ((kind !== 1 && kind !== 2) || !px || px > 640 * 480 || buf.byteLength !== 16 + px * (color ? 5 : 2)) return null
  return { kind, w, h, n: v.getUint32(8, true), depth: new Uint16Array(buf, 16, px), rgb: color ? new Uint8Array(buf, 16 + px * 2, px * 3) : null }
}

/** Aperçu du scan autour d'un objet (genre 4) : une image RVB. */
export function parsePreview(buf: ArrayBuffer): { w: number; h: number; rgb: Uint8Array } | null {
  if (buf.byteLength < 16) return null
  const v = new DataView(buf), w = v.getUint16(2, true), h = v.getUint16(4, true)
  if (v.getUint8(0) !== 4 || !w || !h || w * h > 640 * 480 || buf.byteLength !== 16 + w * h * 3) return null
  return { w, h, rgb: new Uint8Array(buf, 16, w * h * 3) }
}

/** Maillage du scan autour d'un objet (genre 3) : sommets partagés, couleurs de 0 à 1. `null` si le message est incohérent. */
export function parseMesh(buf: ArrayBuffer): Mesh | null {
  if (buf.byteLength < 16) return null
  const v = new DataView(buf), nv = v.getUint32(4, true), nt = v.getUint32(8, true)
  if (v.getUint8(0) !== 3 || nv > 2 ** 26 || nt > 2 ** 26 || buf.byteLength !== 16 + nv * 15 + nt * 12) return null
  const indices = new Uint32Array(buf, 16 + nv * 12, nt * 3)
  for (let i = 0; i < indices.length; i++) if (indices[i] >= nv) return null
  const c = new Uint8Array(buf, 16 + nv * 12 + nt * 12, nv * 3), colors = new Float32Array(nv * 3)
  for (let i = 0; i < c.length; i++) colors[i] = c[i] / 255
  return { positions: new Float32Array(buf, 16, nv * 3), colors, indices }
}

export function parsePeople(m: any): Person[] {
  if (!m || !Array.isArray(m.people)) return []
  const num = (a: any, n: number) => Array.isArray(a) && a.length >= n && a.every((x) => Number.isFinite(x))
  return m.people.filter((p: any) => p && num(p.p, 3) && (!p.j || (Array.isArray(p.j) && p.j.length === 20 && p.j.every((j: any) => num(j, 6))))).slice(0, 6)
    .map((p: any) => (p.h === undefined || (Array.isArray(p.h) && p.h.length <= 2 && p.h.every((h: any) => num(h, 9))) ? p : { ...p, h: undefined }))   // des mains mal formées : on garde la personne, sans mains
}

/** Pixel (u, v) + profondeur en mm -> point 3D en mètres, écrit dans `out` à partir de `o`. */
export function pointAt(u: number, v: number, mm: number, w: number, h: number, focal: number, out: Float32Array | number[], o = 0) {
  const z = mm / 1000, k = z / (Math.abs(focal) * w / 640)
  out[o] = (u + 0.5 - w / 2) * (focal < 0 ? -k : k); out[o + 1] = -(v + 0.5 - h / 2) * k; out[o + 2] = z
}

// ---------- masque : ce que le Kinect « voit » comme présence ----------

/** people : les personnes reconnues · slice : tout ce qui est entre deux distances · change : tout ce qui a bougé devant le décor mémorisé. */
export type MaskMode = 'people' | 'slice' | 'change'
export interface MaskOpts {
  mode: MaskMode
  near: number; far: number      // mm
  tol: number                    // mm devant le décor pour compter comme présence (mode change)
  mirror: boolean                // retourner gauche-droite
  zoom: number; dx: number; dy: number   // cadrage du masque dans l'image projetée (1, 0, 0 = plein cadre)
}
export const MASK_DEFAULTS: MaskOpts = { mode: 'people', near: 800, far: 3500, tol: 60, mirror: false, zoom: 1, dx: 0, dy: 0 }

/** Position de l'écran (0..1) -> position dans l'image du Kinect (0..1), selon le cadrage. Hors image : valeurs hors de 0..1. */
export function toSensor(nx: number, ny: number, o: MaskOpts): [number, number] {
  const u = (nx - 0.5 - o.dx) / o.zoom + 0.5
  return [o.mirror ? 1 - u : u, (ny - 0.5 - o.dy) / o.zoom + 0.5]
}
/** L'inverse : un point de l'image du Kinect -> sa place à l'écran. */
export function toScreen(u: number, v: number, o: MaskOpts): [number, number] {
  return [((o.mirror ? 1 - u : u) - 0.5) * o.zoom + 0.5 + o.dx, (v - 0.5) * o.zoom + 0.5 + o.dy]
}

export function present(s: number, bg: number, o: MaskOpts): boolean {
  const mm = s >> 3
  if (o.mode === 'people') return (s & 7) !== 0
  if (!mm || mm < o.near || mm > o.far) return false
  if (o.mode === 'slice') return true
  const b = bg >> 3
  return b === 0 || b - mm > o.tol
}

/** Remplit un masque `mw` x `mh` (255 = présence). `bg` = décor mémorisé, de la taille de l'image. */
export function fillMask(dst: Uint8Array, mw: number, mh: number, f: DepthFrame, o: MaskOpts, bg: Uint16Array | null) {
  const useBg = o.mode === 'change' && bg && bg.length === f.depth.length
  if (o.mode === 'change' && !useBg) { dst.fill(0); return }
  for (let y = 0; y < mh; y++) {
    for (let x = 0; x < mw; x++) {
      const [u, v] = toSensor((x + 0.5) / mw, (y + 0.5) / mh, o)
      let on = false
      if (u >= 0 && u < 1 && v >= 0 && v < 1) {
        const i = Math.floor(v * f.h) * f.w + Math.floor(u * f.w)
        on = present(f.depth[i], useBg ? bg![i] : 0, o)
      }
      dst[y * mw + x] = on ? 255 : 0
    }
  }
}

// ---------- squelette -> posture MediaPipe (33 jalons) pour le SenseBus ----------

/** Pour chaque jalon MediaPipe, l'articulation Kinect la plus proche. */
export const POSE33: number[] = [3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 4, 8, 5, 9, 6, 10, 7, 11, 7, 11, 7, 11, 12, 16, 13, 17, 14, 18, 14, 18, 15, 19]

export function toPose(p: Person, o: MaskOpts, dst: { x: number; y: number; z: number; vis: number }[]): boolean {
  if (!p.j) return false
  const hipZ = p.j[J.hip][2]
  for (let i = 0; i < 33; i++) {
    const j = p.j[POSE33[i]], [x, y] = toScreen(j[4], j[5], o)
    dst[i].x = x; dst[i].y = y; dst[i].z = j[2] - hipZ; dst[i].vis = j[3] / 2
  }
  return true
}

// ---------- scan : image de profondeur -> maillage ----------

export interface ScanOpts {
  near: number; far: number   // mm : on ne garde que ce qui est entre les deux
  step: number                // 1 = tous les points, 2 = un sur deux…
  edge: number                // saut de profondeur toléré entre voisins, en fraction de la distance (0,03 = 3 %)
  people: boolean             // ne garder que les personnes reconnues
}
export const SCAN_DEFAULTS: ScanOpts = { near: 500, far: 2000, step: 1, edge: 0.03, people: false }
export interface Mesh { positions: Float32Array; colors: Float32Array | null; indices: Uint32Array }

/**
 * Une vue = un relief : chaque point gardé devient un sommet, relié à ses voisins de grille sauf
 * là où la profondeur saute (bord d'objet), pour ne pas tendre de voile entre l'objet et le fond.
 * Faces tournées vers le capteur. Coordonnées en mètres, non retournées (fidèles à l'objet).
 */
export function meshFromDepth(f: DepthFrame, o: ScanOpts, focal = FOCAL): Mesh {
  const step = Math.max(1, Math.floor(o.step)), gw = Math.floor(f.w / step), gh = Math.floor(f.h / step)
  const id = new Int32Array(gw * gh).fill(-1), zs = new Float32Array(gw * gh)
  const pos: number[] = [], col: number[] = []
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    const i = gy * step * f.w + gx * step, s = f.depth[i], mm = s >> 3
    if (!mm || mm < o.near || mm > o.far || (o.people && !(s & 7))) continue
    const g = gy * gw + gx
    id[g] = pos.length / 3; zs[g] = mm
    pos.push(0, 0, 0); pointAt(gx * step, gy * step, mm, f.w, f.h, focal, pos, pos.length - 3)
    if (f.rgb) col.push(f.rgb[i * 3] / 255, f.rgb[i * 3 + 1] / 255, f.rgb[i * 3 + 2] / 255)
  }
  const idx: number[] = [], flip = focal < 0
  const tri = (a: number, b: number, c: number) => {
    if (id[a] < 0 || id[b] < 0 || id[c] < 0) return
    const lo = Math.min(zs[a], zs[b], zs[c]), hi = Math.max(zs[a], zs[b], zs[c])
    if (hi - lo > Math.max(15, lo * o.edge) * step) return
    if (flip) idx.push(id[a], id[c], id[b]); else idx.push(id[a], id[b], id[c])
  }
  for (let gy = 0; gy < gh - 1; gy++) for (let gx = 0; gx < gw - 1; gx++) {
    const a = gy * gw + gx, b = a + 1, c = a + gw, d = c + 1
    tri(a, b, c); tri(b, d, c)
  }
  return { positions: new Float32Array(pos), colors: f.rgb ? new Float32Array(col) : null, indices: new Uint32Array(idx) }
}

/** Mesures utiles à l'écran : nombre de points valides, distance la plus proche et médiane (mm). */
export function depthStats(f: DepthFrame): { valid: number; near: number; median: number } {
  const hist = new Uint32Array(8192)
  let valid = 0, near = 0
  for (let i = 0; i < f.depth.length; i++) { const mm = f.depth[i] >> 3; if (mm) { hist[mm]++; valid++ } }
  let acc = 0, median = 0
  for (let mm = 1; mm < 8192; mm++) { if (hist[mm] && !near) near = mm; acc += hist[mm]; if (!median && acc * 2 >= valid && valid) median = mm }
  return { valid, near, median }
}
