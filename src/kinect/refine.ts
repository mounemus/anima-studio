/**
 * Kinect — finition d'un scan : retirer le support et les débris, boucher les trous, lisser, alléger.
 * Calculs purs sur un maillage à sommets partagés (`Mesh` de `core.ts`), couleurs comprises.
 * Ce sont des opérations géométriques, pas un modèle d'IA : l'IA (`advice.ts`) ne fait que choisir la recette.
 */
import type { Mesh } from './core'

export type Holes = 'aucun' | 'petits' | 'tous'
export interface Recipe {
  support: boolean   // retirer le plan dominant (table, sol, mur) et ce qui est derrière lui
  debris: boolean    // ne garder que les grosses pièces
  smooth: number     // 0 à 3 passes de lissage qui ne font pas maigrir la forme
  holes: Holes       // petits : les manques du capteur · tous : aussi le grand bord (ferme le dos d'un relief)
  target: number     // nombre de triangles visé, 0 = ne pas alléger
}
export const RECIPE_DEFAULTS: Recipe = { support: false, debris: true, smooth: 1, holes: 'petits', target: 0 }
export const SMALL_HOLE = 80   // bords d'un « petit » trou

export interface MeshStats { vertices: number; triangles: number; pieces: number; holes: number; openEdges: number; size: [number, number, number] }

const KEY = 67108864   // 2^26 : assez pour tout maillage reçu, et une arête tient dans un nombre exact
const tris = (m: Mesh) => m.indices.length / 3

/** Garde les triangles marqués et les seuls sommets qu'ils utilisent. */
export function compact(m: Mesh, keep: Uint8Array): Mesh {
  const remap = new Int32Array(m.positions.length / 3).fill(-1)
  const pos: number[] = [], col: number[] = [], idx: number[] = []
  for (let t = 0; t < keep.length; t++) {
    if (!keep[t]) continue
    for (let j = 0; j < 3; j++) {
      const v = m.indices[t * 3 + j]
      if (remap[v] < 0) {
        remap[v] = pos.length / 3
        pos.push(m.positions[v * 3], m.positions[v * 3 + 1], m.positions[v * 3 + 2])
        if (m.colors) col.push(m.colors[v * 3], m.colors[v * 3 + 1], m.colors[v * 3 + 2])
      }
      idx.push(remap[v])
    }
  }
  return { positions: new Float32Array(pos), colors: m.colors ? new Float32Array(col) : null, indices: new Uint32Array(idx) }
}

/** Numéro de pièce de chaque triangle (pièces = ensembles reliés par des sommets communs) et taille de chaque pièce. */
function label(m: Mesh): { of: Int32Array; sizes: Map<number, number> } {
  const parent = new Int32Array(m.positions.length / 3)
  for (let i = 0; i < parent.length; i++) parent[i] = i
  const find = (x: number) => { let r = x; while (parent[r] !== r) r = parent[r]; while (parent[x] !== r) { const n = parent[x]; parent[x] = r; x = n } return r }
  const ix = m.indices
  for (let i = 0; i < ix.length; i += 3) { const a = find(ix[i]), b = find(ix[i + 1]), c = find(ix[i + 2]); if (b !== a) parent[b] = a; if (c !== a) parent[find(c)] = a }
  const of = new Int32Array(tris(m)), sizes = new Map<number, number>()
  for (let t = 0; t < of.length; t++) { const r = find(ix[t * 3]); of[t] = r; sizes.set(r, (sizes.get(r) ?? 0) + 1) }
  return { of, sizes }
}

/** Retire les débris : ne garde que les pièces d'au moins `minFrac` de la plus grosse. */
export function keepLargest(m: Mesh, minFrac = 0.05): Mesh {
  const { of, sizes } = label(m)
  if (sizes.size <= 1) return m
  let big = 0
  for (const n of sizes.values()) if (n > big) big = n
  const keep = new Uint8Array(of.length)
  for (let t = 0; t < of.length; t++) keep[t] = (sizes.get(of[t]) ?? 0) >= big * minFrac ? 1 : 0
  return compact(m, keep)
}

/**
 * Arêtes de bord (utilisées par un seul triangle), dans le sens du triangle qui les porte : paires [a, b] à la suite.
 * Par tri des arêtes plutôt que par ensemble : dix fois plus rapide sur un scan de 300 000 triangles.
 */
function boundary(m: Mesh): Uint32Array {
  const ix = m.indices, keys = new Float64Array(ix.length)
  for (let i = 0; i < ix.length; i += 3) for (let j = 0; j < 3; j++) {
    const a = ix[i + j], b = ix[i + (j + 1) % 3]
    keys[i + j] = a < b ? (a * KEY + b) * 2 + 1 : (b * KEY + a) * 2   // le dernier bit dit si l'arête va du petit numéro au grand
  }
  keys.sort()
  const out: number[] = []
  for (let i = 0; i < keys.length;) {
    const e = Math.floor(keys[i] / 2)
    let j = i + 1
    while (j < keys.length && Math.floor(keys[j] / 2) === e) j++
    if (j - i === 1) { const lo = Math.floor(e / KEY), hi = e % KEY; if (keys[i] % 2) out.push(lo, hi); else out.push(hi, lo) }
    i = j
  }
  return Uint32Array.from(out)
}

/**
 * Les trous : chaque boucle de bord, comme suite de sommets. On suit les arêtes ; quand le chemin repasse par un
 * sommet déjà visité (deux trous qui se touchent par un coin), la boucle ainsi refermée est détachée.
 */
function loops(m: Mesh): number[][] {
  const edges = boundary(m), next = new Map<number, number[]>(), out: number[][] = []
  for (let i = 0; i < edges.length; i += 2) { const l = next.get(edges[i]); if (l) l.push(edges[i + 1]); else next.set(edges[i], [edges[i + 1]]) }
  for (const start of next.keys()) {
    const path = [start], at = new Map<number, number>([[start, 0]])
    for (;;) {
      const outs = next.get(path[path.length - 1])
      if (!outs || !outs.length) break   // plus d'arête : fini pour ce départ (un bout de chemin non refermé est laissé)
      const b = outs.pop()!, back = at.get(b)
      if (back === undefined) { at.set(b, path.length); path.push(b); continue }
      const loop = path.splice(back + 1)
      for (const v of loop) at.delete(v)
      loop.unshift(b)
      if (loop.length >= 3) out.push(loop)
    }
  }
  return out
}

/**
 * Bouche les trous d'au plus `maxEdges` arêtes par un éventail vers leur centre (un sommet ajouté par trou).
 * ponytail: éventail, donc un bouchon plat qui peut se recouper sur un bord très découpé ;
 * passer à une triangulation par oreilles puis un lissage du bouchon si l'impression le demande.
 */
export function fillHoles(m: Mesh, maxEdges = Infinity): Mesh {
  const todo = loops(m).filter((l) => l.length <= maxEdges)
  if (!todo.length) return m
  const nv = m.positions.length / 3, add = todo.length, extra = todo.reduce((s, l) => s + l.length, 0)
  const positions = new Float32Array((nv + add) * 3), colors = m.colors ? new Float32Array((nv + add) * 3) : null
  const indices = new Uint32Array(m.indices.length + extra * 3)
  positions.set(m.positions); colors?.set(m.colors!); indices.set(m.indices)
  let o = m.indices.length
  todo.forEach((loop, k) => {
    const c = nv + k
    for (const v of loop) for (let d = 0; d < 3; d++) { positions[c * 3 + d] += m.positions[v * 3 + d] / loop.length; if (colors) colors[c * 3 + d] += m.colors![v * 3 + d] / loop.length }
    for (let i = 0; i < loop.length; i++) { indices[o++] = loop[(i + 1) % loop.length]; indices[o++] = loop[i]; indices[o++] = c }   // l'arête est parcourue à rebours du triangle voisin
  })
  return { positions, colors, indices }
}

/** Lissage de Taubin (un pas qui lisse, un pas qui regonfle) : la forme ne maigrit pas. Les sommets de bord ne bougent pas. */
export function smooth(m: Mesh, passes: number): Mesh {
  const n = m.positions.length / 3, ix = m.indices
  if (passes <= 0 || !n) return m
  const fixed = new Uint8Array(n)
  for (const v of boundary(m)) fixed[v] = 1
  const p = new Float32Array(m.positions), acc = new Float32Array(n * 3), cnt = new Uint16Array(n)
  const step = (f: number) => {
    acc.fill(0); cnt.fill(0)
    for (let i = 0; i < ix.length; i += 3) for (let j = 0; j < 3; j++) {
      const a = ix[i + j], b = ix[i + (j + 1) % 3]
      for (let d = 0; d < 3; d++) { acc[a * 3 + d] += p[b * 3 + d]; acc[b * 3 + d] += p[a * 3 + d] }
      cnt[a]++; cnt[b]++
    }
    for (let v = 0; v < n; v++) if (!fixed[v] && cnt[v]) for (let d = 0; d < 3; d++) p[v * 3 + d] += f * (acc[v * 3 + d] / cnt[v] - p[v * 3 + d])
  }
  for (let k = 0; k < passes * 2; k++) { step(0.5); step(-0.53) }   // une « passe » de l'atelier = deux allers-retours
  return { positions: p, colors: m.colors, indices: m.indices }
}

function area(m: Mesh): number {
  const p = m.positions, ix = m.indices
  let s = 0
  for (let i = 0; i < ix.length; i += 3) {
    const a = ix[i] * 3, b = ix[i + 1] * 3, c = ix[i + 2] * 3
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2]
    s += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2
  }
  return s
}

function bounds(m: Mesh): { lo: number[]; hi: number[] } {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], p = m.positions
  for (let i = 0; i < p.length; i++) { const d = i % 3; if (p[i] < lo[d]) lo[d] = p[i]; if (p[i] > hi[d]) hi[d] = p[i] }
  return { lo, hi }
}

/**
 * Allège vers `target` triangles : les sommets d'une même case d'une grille n'en font plus qu'un (leur moyenne).
 * ponytail: regroupement par cases, rapide mais qui arrondit les arêtes vives et peut pincer deux parois proches ;
 * passer à l'effondrement d'arêtes par quadriques si la qualité compte plus que la vitesse.
 */
export function decimate(m: Mesh, target: number): Mesh {
  if (target <= 0 || tris(m) <= target) return m
  const cell = Math.sqrt(2 * area(m) / target), { lo, hi } = bounds(m)
  const nx = Math.floor((hi[0] - lo[0]) / cell) + 1, ny = Math.floor((hi[1] - lo[1]) / cell) + 1
  const nv = m.positions.length / 3, of = new Int32Array(nv), cells = new Map<number, number>()
  const pos: number[] = [], col: number[] = [], cnt: number[] = []
  for (let v = 0; v < nv; v++) {
    const p = v * 3
    const k = Math.floor((m.positions[p] - lo[0]) / cell) + nx * (Math.floor((m.positions[p + 1] - lo[1]) / cell) + ny * Math.floor((m.positions[p + 2] - lo[2]) / cell))
    let id = cells.get(k)
    if (id === undefined) { id = cnt.length; cells.set(k, id); cnt.push(0); pos.push(0, 0, 0); if (m.colors) col.push(0, 0, 0) }
    of[v] = id; cnt[id]++
    for (let d = 0; d < 3; d++) { pos[id * 3 + d] += m.positions[p + d]; if (m.colors) col[id * 3 + d] += m.colors[p + d] }
  }
  for (let i = 0; i < cnt.length; i++) for (let d = 0; d < 3; d++) { pos[i * 3 + d] /= cnt[i]; if (m.colors) col[i * 3 + d] /= cnt[i] }
  const idx: number[] = [], seen = new Set<string>()
  for (let i = 0; i < m.indices.length; i += 3) {
    const a = of[m.indices[i]], b = of[m.indices[i + 1]], c = of[m.indices[i + 2]]
    if (a === b || b === c || a === c) continue
    const key = [a, b, c].sort((x, y) => x - y).join(',')   // deux triangles écrasés sur les mêmes trois cases n'en font qu'un
    if (seen.has(key)) continue
    seen.add(key); idx.push(a, b, c)
  }
  return { positions: new Float32Array(pos), colors: m.colors ? new Float32Array(col) : null, indices: new Uint32Array(idx) }
}

/**
 * Retire le support : cherche le plan qui porte le plus de sommets (table, sol, mur), puis enlève ce plan
 * et tout ce qui est de l'autre côté que l'objet. Sans plan net (moins de 12 % des sommets), ne touche à rien.
 * `tolerance` : épaisseur prise pour le plan, dans l'unité du maillage ; par défaut celle d'un scan au Kinect
 * (4 mm, ou 0,8 % de la diagonale), trop large pour une photogrammétrie, bien plus fine.
 */
export function removeSupport(m: Mesh, seed = 1, tolerance?: number): Mesh {
  const p = m.positions, nv = p.length / 3
  if (nv < 50) return m
  const { lo, hi } = bounds(m), tol = tolerance ?? Math.max(0.004, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) * 0.008)
  let s = seed >>> 0
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 }
  const stride = Math.max(1, Math.floor(nv / 8000))
  let best = 0, plane = [0, 0, 0, 0]
  for (let k = 0; k < 250; k++) {
    const a = Math.floor(rnd() * nv) * 3, b = Math.floor(rnd() * nv) * 3, c = Math.floor(rnd() * nv) * 3
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2]
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz)
    if (len < 1e-9) continue
    nx /= len; ny /= len; nz /= len
    const d = -(nx * p[a] + ny * p[a + 1] + nz * p[a + 2])
    let inl = 0
    for (let v = 0; v < nv; v += stride) if (Math.abs(nx * p[v * 3] + ny * p[v * 3 + 1] + nz * p[v * 3 + 2] + d) < tol) inl++
    if (inl > best) { best = inl; plane = [nx, ny, nz, d] }
  }
  if (best * stride < nv * 0.12) return m
  const dist = (v: number) => plane[0] * p[v * 3] + plane[1] * p[v * 3 + 1] + plane[2] * p[v * 3 + 2] + plane[3]
  let above = 0, below = 0
  for (let v = 0; v < nv; v += stride) { const d = dist(v); if (d > tol * 2) above++; else if (d < -tol * 2) below++ }
  const side = above >= below ? 1 : -1, keep = new Uint8Array(tris(m))
  for (let t = 0; t < keep.length; t++) keep[t] = dist(m.indices[t * 3]) * side > tol * 1.5 && dist(m.indices[t * 3 + 1]) * side > tol * 1.5 && dist(m.indices[t * 3 + 2]) * side > tol * 1.5 ? 1 : 0
  const out = compact(m, keep)
  return out.indices.length ? out : m
}

export function meshStats(m: Mesh): MeshStats {
  const { lo, hi } = bounds(m), ls = loops(m), n = tris(m)
  return {
    vertices: m.positions.length / 3, triangles: n, pieces: n ? label(m).sizes.size : 0, holes: ls.length, openEdges: boundary(m).length / 2,
    size: n ? [Math.round((hi[0] - lo[0]) * 1000), Math.round((hi[1] - lo[1]) * 1000), Math.round((hi[2] - lo[2]) * 1000)] : [0, 0, 0],
  }
}

/**
 * Applique une recette. L'ordre compte : support, débris, allègement, lissage (les bords ne bougent pas), puis trous.
 * Boucher avant de lisser faisait gonfler la forme de 7 % sur un vrai scan : les bouchons en éventail tirent sur le bord.
 */
export function refine(m: Mesh, r: Recipe): Mesh {
  let out = m
  if (r.support) out = removeSupport(out)
  if (r.debris) out = keepLargest(out)
  if (r.target > 0) { out = decimate(out, r.target); if (r.debris) out = keepLargest(out) }
  out = smooth(out, r.smooth)
  return r.holes === 'aucun' ? out : fillHoles(out, r.holes === 'tous' ? Infinity : SMALL_HOLE)
}
