/**
 * Remaillage par voxels : des maillages quelconques → une peau neuve, fermée et régulière.
 * Sert au remaillage simple, aux opérations booléennes, à la coupe au lasso et à la symétrie.
 *
 * Distance : chaque triangle écrit sa distance dans les nœuds voisins (bande étroite).
 * Signe : traversées comptées avec leur sens le long des trois axes, vote à deux sur trois ;
 * deux volumes qui se recouvrent sont donc réunis, et un petit trou ne vide pas la pièce.
 */
import { marchingCubes } from '../morpho/marching'
import { keepMainComponents } from './finish'
import { outward } from './mold'
import { mainQuads, netQuads, pairs, relax } from './quad'
import type { MeshIn } from './clay'

export type VoxelOp = 'remailler' | 'unir' | 'soustraire' | 'croiser' | 'couper' | 'symetriser' | 'quads'
/** Coupe : contour en pixels, matrice vue × projection (colonnes), taille de l'écran. */
export interface Cut { inv?: boolean; poly: number[]; m: number[]; w: number; h: number }
export interface VoxelJob { op: VoxelOp; res: number; meshes: MeshIn[]; cut?: Cut; count?: number }

/** Distance signée d'un point à un polygone, négative dedans. */
export function polyDist(p: number[], x: number, y: number): number {
  let d = Infinity, s = 1
  for (let i = 0, n = p.length / 2, j = n - 1; i < n; j = i++) {
    const ax = p[i * 2], ay = p[i * 2 + 1], ex = p[j * 2] - ax, ey = p[j * 2 + 1] - ay, wx = x - ax, wy = y - ay
    const t = Math.max(0, Math.min(1, (wx * ex + wy * ey) / (ex * ex + ey * ey || 1))), bx = wx - ex * t, by = wy - ey * t
    d = Math.min(d, bx * bx + by * by)
    if ((ay > y) !== (ay + ey > y) && x < (ex * (y - ay)) / ey + ax) s = -s
  }
  return s * Math.sqrt(d)
}

interface Grid { n: number; lo: number[]; h: number }
interface Baked { d: Float32Array; t: Int32Array }
const tmp = new Float64Array(3)
/** Point du triangle le plus proche (Ericson), rendu en barycentriques dans `tmp`. */
function closest(p: ArrayLike<number>, a: number, b: number, c: number, x: number, y: number, z: number): number {
  const ax = p[a], ay = p[a + 1], az = p[a + 2], ux = p[b] - ax, uy = p[b + 1] - ay, uz = p[b + 2] - az, vx = p[c] - ax, vy = p[c + 1] - ay, vz = p[c + 2] - az
  const px = x - ax, py = y - ay, pz = z - az, d1 = ux * px + uy * py + uz * pz, d2 = vx * px + vy * py + vz * pz
  const uu = ux * ux + uy * uy + uz * uz, uv = ux * vx + uy * vy + uz * vz, vv = vx * vx + vy * vy + vz * vz
  const d3 = d1 - uu, d4 = d2 - uv, d5 = d1 - uv, d6 = d2 - vv
  let v: number, w: number
  const vc = d1 * d4 - d3 * d2, vb = d5 * d2 - d1 * d6, va = d3 * d6 - d5 * d4
  if (d1 <= 0 && d2 <= 0) { v = 0; w = 0 } else if (d3 >= 0 && d4 <= d3) { v = 1; w = 0 } else if (vc <= 0 && d1 >= 0 && d3 <= 0) { v = d1 / (d1 - d3 || 1); w = 0 }
  else if (d6 >= 0 && d5 <= d6) { v = 0; w = 1 } else if (vb <= 0 && d2 >= 0 && d6 <= 0) { v = 0; w = d2 / (d2 - d6 || 1) }
  else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { w = (d4 - d3) / (d4 - d3 + (d5 - d6) || 1); v = 1 - w }
  else { const k = 1 / (va + vb + vc); v = vb * k; w = vc * k }
  tmp[0] = 1 - v - w; tmp[1] = v; tmp[2] = w
  const qx = px - ux * v - vx * w, qy = py - uy * v - vy * w, qz = pz - uz * v - vz * w
  return Math.sqrt(qx * qx + qy * qy + qz * qz)
}

export function bake(m: MeshIn, g: Grid): Baked {
  const { n, lo, h } = g, N = n * n * n, band = 1.8 * h, d = new Float32Array(N).fill(band), near = new Int32Array(N).fill(-1), { pos: p, idx } = m
  const cell = (v: number, a: number) => (v - lo[a]) / h
  const hits: number[][][] = [0, 1, 2].map(() => Array.from({ length: n * n }))
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3, from = [0, 0, 0], to = [0, 0, 0]
    for (let q = 0; q < 3; q++) { from[q] = Math.max(0, Math.ceil(cell(Math.min(p[a + q], p[b + q], p[c + q]) - band, q))); to[q] = Math.min(n - 1, Math.floor(cell(Math.max(p[a + q], p[b + q], p[c + q]) + band, q))) }
    for (let z = from[2]; z <= to[2]; z++) for (let y = from[1]; y <= to[1]; y++) for (let x = from[0]; x <= to[0]; x++) {
      const k = x + n * (y + n * z), e = closest(p, a, b, c, lo[0] + x * h, lo[1] + y * h, lo[2] + z * h)
      if (e < d[k]) { d[k] = e; near[k] = i }
    }
    // traversées : le triangle projeté le long de chaque axe
    for (let q = 0; q < 3; q++) {
      const u = (q + 1) % 3, v = (q + 2) % 3, ju = 3.7e-4 * h, jv = 5.3e-4 * h
      const au = p[a + u], av = p[a + v], bu = p[b + u], bv = p[b + v], cu = p[c + u], cv = p[c + v], area = (bu - au) * (cv - av) - (bv - av) * (cu - au)
      if (area === 0) continue
      const u0 = Math.max(0, Math.ceil(cell(Math.min(au, bu, cu) - ju, u))), u1 = Math.min(n - 1, Math.floor(cell(Math.max(au, bu, cu) - ju, u)))
      const v0 = Math.max(0, Math.ceil(cell(Math.min(av, bv, cv) - jv, v))), v1 = Math.min(n - 1, Math.floor(cell(Math.max(av, bv, cv) - jv, v)))
      for (let s = v0; s <= v1; s++) for (let r = u0; r <= u1; r++) {
        const pu = lo[u] + r * h + ju, pv = lo[v] + s * h + jv
        const w0 = ((bu - pu) * (cv - pv) - (bv - pv) * (cu - pu)) / area, w1 = ((cu - pu) * (av - pv) - (cv - pv) * (au - pu)) / area, w2 = 1 - w0 - w1
        if (w0 < 0 || w1 < 0 || w2 < 0) continue
        const row = (hits[q][r + n * s] ??= []); row.push(w0 * p[a + q] + w1 * p[b + q] + w2 * p[c + q], area > 0 ? 1 : -1)
      }
    }
  }
  const vote = new Uint8Array(N), st = [1, n, n * n]
  for (let q = 0; q < 3; q++) for (let s = 0; s < n; s++) for (let r = 0; r < n; r++) {
    const row = hits[q][r + n * s]; if (!row) continue
    const o = Array.from({ length: row.length / 2 }, (_, i) => i).sort((i, j) => row[i * 2] - row[j * 2]); let w = 0, k = 0
    for (let x = 0; x < n; x++) { const at = lo[q] + x * h; while (k < o.length && row[o[k] * 2] < at) w += row[o[k++] * 2 + 1]; if (w !== 0) vote[x * st[q] + r * st[(q + 1) % 3] + s * st[(q + 2) % 3]]++ }
  }
  for (let i = 0; i < N; i++) if (vote[i] >= 2) d[i] = -d[i]
  return { d, t: near }
}

/** Rend `null` quand il ne reste rien. */
export function voxelize(job: VoxelJob, report: (t: number) => void = () => {}): Required<MeshIn> | null {
  const { meshes: ms, op } = job
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  for (const m of ms) for (let i = 0; i < m.pos.length; i++) { const q = i % 3; if (m.pos[i] < lo[q]) lo[q] = m.pos[i]; if (m.pos[i] > hi[q]) hi[q] = m.pos[i] }
  if (op === 'symetriser') { const e = Math.max(Math.abs(lo[0]), Math.abs(hi[0])); lo[0] = -e; hi[0] = e }
  const size = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]); if (!(size > 0)) return null
  // Quadrilatères : la maille se déduit du nombre demandé et de l'aire.
  if (op === 'quads') { let area = 0; for (const m of ms) for (let i = 0; i < m.idx.length; i += 3) { const [a, b, c] = [m.idx[i] * 3, m.idx[i + 1] * 3, m.idx[i + 2] * 3], u = [0, 1, 2].map((q) => m.pos[b + q] - m.pos[a + q]), v = [0, 1, 2].map((q) => m.pos[c + q] - m.pos[a + q]); area += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2 } job = { ...job, res: size / Math.sqrt((area * 1.35) / (job.count ?? 6000)) } }
  const res = Math.max(op === 'quads' ? 8 : 16, Math.min(150, Math.round(job.res))), h = size / res, N = res + 6, half = (N * h) / 2, c = [0, 1, 2].map((q) => (lo[q] + hi[q]) / 2)
  const g: Grid = { n: N + 1, lo: c.map((v) => v - half), h }, n = g.n
  const baked = ms.map((m, i) => { const b = bake(m, g); report(((i + 1) / ms.length) * 0.5); return b })
  const at = (x: number, y: number, z: number) => Math.round((x + half) / h) + n * (Math.round((y + half) / h) + n * Math.round((z + half) / h))
  const cut = job.cut
  const field = (x: number, y: number, z: number): number => {
    const k = at(x, y, z)
    if (op === 'symetriser') return baked[0].d[at(Math.abs(x), y, z)]
    if (op === 'couper' && cut) {
      const d = baked[0].d[k]; if (d >= h * 1.7) return d
      const X = x + c[0], Y = y + c[1], Z = z + c[2], m = cut.m, w = m[3] * X + m[7] * Y + m[11] * Z + m[15]; if (w <= 0) return cut.inv ? 1 : d
      const sx = ((m[0] * X + m[4] * Y + m[8] * Z + m[12]) / w * 0.5 + 0.5) * cut.w, sy = (0.5 - (m[1] * X + m[5] * Y + m[9] * Z + m[13]) / w * 0.5) * cut.h
      const px = (2 * w) / (Math.hypot(m[1], m[5], m[9]) * cut.h)        // un pixel, à cette distance, dans l'unité de la scène
      return Math.max(d, polyDist(cut.poly, sx, sy) * (cut.inv ? px : -px))
    }
    let d = baked[0].d[k]
    for (let i = 1; i < baked.length; i++) { const e = baked[i].d[k]; d = op === 'soustraire' ? Math.max(d, -e) : op === 'croiser' ? Math.max(d, e) : Math.min(d, e) }
    return d
  }
  let P: Float32Array, idx: Uint32Array
  if (op === 'quads') {
    const net = mainQuads(netQuads(baked[0].d, n, [-half, -half, -half], h)); if (net.quads.length < 24) return null
    const src = ms[0].pos.slice(); for (let i = 0; i < src.length; i++) src[i] -= c[i % 3]
    P = relax(net, { pos: src, idx: ms[0].idx }, 14, (t) => report(0.5 + t * 0.45)); idx = pairs(net.quads)
  } else {
    let geo = marchingCubes(field, N, half, 0, (t) => report(0.5 + t * 0.45), true)
    if (geo.getAttribute('position').count < 4) return null
    geo = outward(keepMainComponents(geo, 0.01).geo); P = geo.getAttribute('position').array as Float32Array; idx = Uint32Array.from(geo.getIndex()!.array as ArrayLike<number>)
  }
  const V = P.length / 3, pos = new Float32Array(P.length), mask = new Float32Array(V), paint = new Float32Array(V * 4), grp = new Uint8Array(V)
  // Masque, peinture et groupes : lus sur le triangle d'origine le plus proche.
  for (let v = 0; v < V; v++) {
    const x = op === 'symetriser' ? Math.abs(P[v * 3]) : P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2], k = at(x, y, z)
    pos[v * 3] = P[v * 3] + c[0]; pos[v * 3 + 1] = y + c[1]; pos[v * 3 + 2] = z + c[2]
    let who = 0, best = Infinity; baked.forEach((b, i) => { const e = Math.abs(b.d[k]); if (b.t[k] >= 0 && e < best) { best = e; who = i } })
    const m = ms[who], t = baked[who].t[k]; if (t < 0) continue
    const i = [m.idx[t], m.idx[t + 1], m.idx[t + 2]]
    closest(m.pos, i[0] * 3, i[1] * 3, i[2] * 3, x + c[0], y + c[1], z + c[2])
    const top = tmp[0] >= tmp[1] && tmp[0] >= tmp[2] ? 0 : tmp[1] >= tmp[2] ? 1 : 2; grp[v] = m.grp?.[i[top]] ?? 0
    for (let j = 0; j < 3; j++) { mask[v] += tmp[j] * (m.mask?.[i[j]] ?? 0); if (m.paint) for (let q = 0; q < 4; q++) paint[v * 4 + q] += tmp[j] * m.paint[i[j] * 4 + q] }
  }
  report(1)
  return { pos, idx, mask, paint, grp, quads: op === 'quads' }
}
