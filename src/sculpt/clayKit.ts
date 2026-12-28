/** Accessoires du modelage : formes de base, motifs de brosse, rendus « matcap », sauvegarde. */
import * as THREE from 'three'
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { marchingCubes, type Field } from '../morpho/marching'
import { sdBox, sdCapsuleY, sdCylinder, sdTorus, cellular3, noise3 } from '../morpho/fields'
import { outward } from './mold'
import type { MeshIn, Piece } from './clay'

export type Shape = 'boule' | 'cube' | 'cylindre' | 'cone' | 'tore' | 'capsule' | 'plaque'
export const SHAPES: { kind: Shape; label: string }[] = [
  { kind: 'boule', label: '⚪ Boule' }, { kind: 'cube', label: '🧊 Cube' }, { kind: 'cylindre', label: '🥫 Cylindre' }, { kind: 'cone', label: '🔺 Cône' },
  { kind: 'tore', label: '🍩 Tore' }, { kind: 'capsule', label: '💊 Capsule' }, { kind: 'plaque', label: '⬜ Plaque' },
]
const FIELDS: Record<Exclude<Shape, 'boule'>, Field> = {
  cube: sdBox(0.7, 0.7, 0.7), cylindre: sdCylinder(0.6, 0.9), tore: sdTorus(0.72, 0.26), capsule: sdCapsuleY(0.5, 0.45), plaque: sdBox(0.95, 0.1, 0.95),
  cone: (x, y, z) => Math.max((Math.hypot(x, z) - 0.7 * (0.9 - y) / 1.8) * 0.93, -0.9 - y),
}
/** Soude les sommets identiques d'une soupe de triangles (STL, GLB déplié). Exact et rapide : un million de triangles en moins d'une seconde. */
export function weld(pos: Float32Array): { of: Uint32Array; first: Uint32Array } {
  const n = pos.length / 3, size = 1 << Math.ceil(Math.log2(Math.max(16, n * 2))), slot = new Int32Array(size).fill(-1), of = new Uint32Array(n), first = new Uint32Array(n)
  const q = new Int32Array(n * 3); for (let i = 0; i < q.length; i++) q[i] = Math.round(pos[i] * 2e6)     // 1 / 2 000 000 de l'unité : l'arrondi des fichiers, rien de plus
  let m = 0
  for (let i = 0; i < n; i++) {
    const a = q[i * 3], b = q[i * 3 + 1], c = q[i * 3 + 2]; let h = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) >>> 0; h = (h ^ (h >>> 15)) & (size - 1)
    for (;;) { const k = slot[h]; if (k < 0) { slot[h] = m; first[m] = i; of[i] = m++; break } const j = first[k] * 3; if (q[j] === a && q[j + 1] === b && q[j + 2] === c) { of[i] = k; break } h = (h + 1) & (size - 1) }
  }
  return { of, first: first.slice(0, m) }
}
/** Tout maillage → sommets partagés, faces vers le dehors ; les couleurs par sommet deviennent de la peinture. */
export function toMesh(src: THREE.BufferGeometry): MeshIn {
  const g = new THREE.BufferGeometry(), col = src.getAttribute('color')
  let pos = Float32Array.from(src.getAttribute('position').array), rgb = col?.itemSize === 3 ? Float32Array.from(col.array) : null, idx = src.getIndex() ? Uint32Array.from(src.getIndex()!.array) : null
  if (!idx) {
    const { of, first } = weld(pos), pick = (a: Float32Array) => { const o = new Float32Array(first.length * 3); for (let i = 0; i < first.length; i++) for (let j = 0; j < 3; j++) o[i * 3 + j] = a[first[i] * 3 + j]; return o }
    pos = pick(pos); if (rgb) rgb = pick(rgb)
    let w = 0; for (let i = 0; i < of.length; i += 3) if (of[i] !== of[i + 1] && of[i + 1] !== of[i + 2] && of[i] !== of[i + 2]) { of[w] = of[i]; of[w + 1] = of[i + 1]; of[w + 2] = of[i + 2]; w += 3 }
    idx = of.slice(0, w)
  }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1))
  outward(g)
  const c = rgb, paint = new Float32Array((pos.length / 3) * 4)
  if (c) for (let i = 0; i < pos.length / 3; i++) { for (let j = 0; j < 3; j++) paint[i * 4 + j] = c[i * 3 + j]; paint[i * 4 + 3] = 1 }
  return { pos, idx, paint }
}
export function shape(kind: Shape): MeshIn {
  if (kind !== 'boule') return toMesh(marchingCubes(FIELDS[kind], 72, 1.12, 0, undefined, true))
  const g = new THREE.IcosahedronGeometry(1, 62); g.deleteAttribute('uv'); g.deleteAttribute('normal')
  return toMesh(mergeVertices(g))
}

export interface Alpha { w: number; h: number; d: Float32Array }
export type AlphaKind = 'aucun' | 'image' | 'carre' | 'grain' | 'cellules' | 'fissures' | 'ecailles' | 'fibres' | 'anneau' | 'etoile'
export const ALPHAS: { kind: AlphaKind; label: string }[] = [
  { kind: 'aucun', label: 'Aucun (rond)' }, { kind: 'carre', label: '⬛ Carré' }, { kind: 'grain', label: '⋮⋮ Grain' }, { kind: 'cellules', label: '🪨 Cellules' }, { kind: 'fissures', label: '⚡ Fissures' },
  { kind: 'ecailles', label: '🐟 Écailles' }, { kind: 'fibres', label: '〰 Fibres' }, { kind: 'anneau', label: '⭕ Anneau' }, { kind: 'etoile', label: '⭐ Étoile' }, { kind: 'image', label: '🖼 Mon image' },
]
const cache = new Map<AlphaKind, Alpha>()
export function alphaOf(kind: AlphaKind): Alpha | null {
  if (kind === 'aucun' || kind === 'image') return null
  const old = cache.get(kind); if (old) return old
  const n = 192, d = new Float32Array(n * n), f = (u: number, v: number): number => {
    const x = u * 2 - 1, y = 1 - v * 2, r = Math.hypot(x, y)
    if (kind === 'carre') return Math.min(1, (0.86 - Math.max(Math.abs(x), Math.abs(y))) * 9)
    if (kind === 'grain') return Math.max(0, noise3(u * 26, v * 26, 3)) * 1.6
    if (kind === 'cellules') return 1 - cellular3(u * 6, v * 6, 1) * 1.2
    if (kind === 'fissures') return 1 - Math.min(1, (cellular3(u * 5, v * 5, 1, true) - cellular3(u * 5, v * 5, 1)) * 7)
    if (kind === 'fibres') return 0.5 + 0.5 * Math.sin(u * 60 + noise3(u * 4, v * 3, 5) * 9)
    if (kind === 'anneau') return Math.max(0, 1 - ((r - 0.62) / 0.16) ** 2)
    if (kind === 'etoile') { const q = (Math.PI * 2) / 5, t = Math.abs(((Math.atan2(x, y) + q * 5.5) % q) - q / 2), ix = 0.36 * Math.cos(q / 2), iy = 0.36 * Math.sin(q / 2), ex = ix - 0.92, l = Math.hypot(ex, iy); return Math.max(0, Math.min(1, ((r * Math.cos(t) - 0.92) * iy - r * Math.sin(t) * ex) / -l * 9)) }
    const row = Math.floor(v * 9), cx = ((u * 7 + (row % 2) * 0.5) % 1) - 0.5, cy = v * 9 - row; return Math.max(0, 1 - Math.hypot(cx * 1.7, cy)) // écailles
  }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) d[i + j * n] = Math.max(0, Math.min(1, f(i / (n - 1), j / (n - 1))))
  const a = { w: n, h: n, d }; cache.set(kind, a); return a
}
/** Vignette d'un motif, pour le choisir à l'œil. */
export function thumb(a: Alpha, side = 44): string { const c = document.createElement('canvas'); c.width = c.height = side; const x = c.getContext('2d')!, im = x.createImageData(side, side); for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) { const v = a.d[Math.floor((i / side) * a.w) + a.w * Math.floor((j / side) * a.h)] * 255, q = (i + j * side) * 4; im.data[q] = im.data[q + 1] = im.data[q + 2] = v; im.data[q + 3] = 255 } x.putImageData(im, 0, 0); return c.toDataURL() }
/** Image → motif : le clair ressort, le transparent ne fait rien. */
export async function alphaFromImage(f: Blob): Promise<Alpha> {
  const b = await createImageBitmap(f), k = Math.min(1, 512 / Math.max(b.width, b.height)), s = Math.max(2, Math.round(Math.max(b.width, b.height) * k))
  const c = document.createElement('canvas'); c.width = c.height = s
  const x = c.getContext('2d', { willReadFrequently: true })!; x.drawImage(b, (s - b.width * k) / 2, (s - b.height * k) / 2, b.width * k, b.height * k)
  const p = x.getImageData(0, 0, s, s).data, d = new Float32Array(s * s)
  for (let i = 0; i < d.length; i++) d[i] = ((p[i * 4] * 0.299 + p[i * 4 + 1] * 0.587 + p[i * 4 + 2] * 0.114) / 255) * (p[i * 4 + 3] / 255)
  return { w: s, h: s, d }
}

export type Render = 'matiere' | 'gris' | 'cire' | 'perle'
export const RENDERS: { kind: Render; label: string }[] = [{ kind: 'matiere', label: 'Matière et lumières' }, { kind: 'gris', label: 'Argile grise' }, { kind: 'cire', label: 'Cire' }, { kind: 'perle', label: 'Nacre' }]
/** Sphère éclairée peinte sur un canvas : l'éclairage « collé » à l'œil des logiciels de sculpture. */
export function matcap(kind: Render): THREE.Texture {
  const n = 256, c = document.createElement('canvas'); c.width = c.height = n
  const x = c.getContext('2d')!, im = x.createImageData(n, n)
  const [base, key, rim] = kind === 'cire' ? [[150, 70, 52], [255, 190, 150], [255, 120, 90]] : kind === 'perle' ? [[176, 170, 190], [255, 250, 240], [150, 200, 255]] : [[146, 146, 148], [235, 235, 232], [150, 165, 190]]
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const X = (i / (n - 1)) * 2 - 1, Y = 1 - (j / (n - 1)) * 2, r2 = Math.min(0.999, X * X + Y * Y), Z = Math.sqrt(1 - r2)
    const l = Math.max(0, X * -0.42 + Y * 0.62 + Z * 0.66), s = Math.pow(Math.max(0, X * -0.24 + Y * 0.36 + Z * 0.9), 60), e = Math.pow(1 - Z, 2.2) * Math.max(0, 0.4 + X * 0.6 - Y * 0.2)
    for (let q = 0; q < 3; q++) im.data[(i + j * n) * 4 + q] = Math.min(255, base[q] * (0.34 + 0.85 * l) + key[q] * (0.12 * l * l + 0.45 * s) + rim[q] * e * 0.7)
    im.data[(i + j * n) * 4 + 3] = 255
  }
  x.putImageData(im, 0, 0)
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t
}

// ── Sauvegarde dans le navigateur (IndexedDB) : la sculpture en cours, et celles qu'on nomme ──
export interface Saved { pieces: Piece[]; cur: number; color?: string; at: number }
const open = () => new Promise<IDBDatabase>((ok, ko) => { const r = indexedDB.open('digiart-sculpture', 1); r.onupgradeneeded = () => r.result.createObjectStore('scenes'); r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error) })
async function run<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  try { return await new Promise<T>((ok, ko) => { const t = db.transaction('scenes', mode), r = f(t.objectStore('scenes')); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => ko(t.error ?? r.error) }) } finally { db.close() }
}
export const AUTO = '\u0000auto'
export const saveScene = (name: string, s: Saved) => run('readwrite', (o) => o.put(s, name))
export const loadScene = (name: string) => run<Saved | undefined>('readonly', (o) => o.get(name))
export const dropScene = (name: string) => run('readwrite', (o) => o.delete(name))
export const listScenes = async () => ((await run('readonly', (o) => o.getAllKeys())) as string[]).filter((k) => k !== AUTO)
