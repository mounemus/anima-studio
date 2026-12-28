/** Formes et déformations d'atelier : tube, tour, treillis, courber, bouchage. Calcul pur, testé par `forge.test.ts`. */
import * as THREE from 'three'
import type { MeshIn } from './clay'

export type Warp = (x: number, y: number, z: number, out: number[]) => void
const vol = (p: ArrayLike<number>, idx: ArrayLike<number>) => { let v = 0; for (let i = 0; i < idx.length; i += 3) { const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3; v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]) } return v / 6 }
/** Faces vers le dehors. */
function facing(pos: number[], idx: number[]): MeshIn { if (vol(pos, idx) < 0) for (let i = 0; i < idx.length; i += 3) { const u = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = u } return { pos: Float32Array.from(pos), idx: Uint32Array.from(idx) } }
/** Peau tendue d'un anneau au suivant ; le premier et le dernier se ferment sur un pôle. */
function skin(rings: number[][], a: number[], b: number[]): MeshIn {
  const n = rings[0].length / 3, pos = [...a], idx: number[] = []; for (const r of rings) for (const v of r) pos.push(v); pos.push(...b)
  const at = (k: number, j: number) => 1 + k * n + (j % n), end = 1 + rings.length * n
  for (let j = 0; j < n; j++) { idx.push(0, at(0, j + 1), at(0, j)); idx.push(end, at(rings.length - 1, j), at(rings.length - 1, j + 1)) }
  for (let k = 0; k + 1 < rings.length; k++) for (let j = 0; j < n; j++) idx.push(at(k, j), at(k, j + 1), at(k + 1, j), at(k, j + 1), at(k + 1, j + 1), at(k + 1, j))
  return facing(pos, idx)
}
/** Quelques points de contrôle, à égale distance, le long d'un tracé. */
export function controls(p: THREE.Vector3[], n: number): THREE.Vector3[] { const q = p.filter((v, i) => !i || v.distanceTo(p[i - 1]) > 1e-5); return q.length < 2 ? q : new THREE.CatmullRomCurve3(q).getSpacedPoints(n - 1) }

/** Tube à bouts ronds le long d'une courbe. `taper` : part du rayon perdue au bout. */
export function tube(p: THREE.Vector3[], r: number, taper = 0, seg = 28): MeshIn {
  const curve = new THREE.CatmullRomCurve3(p), L = curve.getLength(), n = Math.max(8, Math.min(700, Math.ceil(L / (r * 6.283 / seg)))), c = curve.getSpacedPoints(n), f = curve.computeFrenetFrames(n, false)
  const rings: number[][] = [], ring = (o: THREE.Vector3, N: THREE.Vector3, B: THREE.Vector3, q: number) => { const a: number[] = []; for (let j = 0; j < seg; j++) { const t = (j / seg) * Math.PI * 2, u = Math.cos(t) * q, v = Math.sin(t) * q; a.push(o.x + N.x * u + B.x * v, o.y + N.y * u + B.y * v, o.z + N.z * u + B.z * v) } rings.push(a) }
  const rad = (i: number) => r * Math.max(0.06, 1 - taper * (i / n)), K = 6, cap = (i: number, s: number, k: number) => { const a = (k / K) * Math.PI / 2, q = rad(i); ring(c[i].clone().addScaledVector(f.tangents[i], s * q * Math.sin(a)), f.normals[i], f.binormals[i], q * Math.cos(a)) }
  for (let k = K - 1; k > 0; k--) cap(0, -1, k)
  for (let i = 0; i <= n; i++) ring(c[i], f.normals[i], f.binormals[i], rad(i))
  for (let k = 1; k < K; k++) cap(n, 1, k)
  return skin(rings, c[0].clone().addScaledVector(f.tangents[0], -rad(0)).toArray(), c[n].clone().addScaledVector(f.tangents[n], rad(n)).toArray())
}

/** Profil tourné autour de l'axe vertical. Points `[rayon, hauteur]` ; `wall` > 0 : pièce creuse, ouverte en haut. */
export function lathe(p: [number, number][], wall = 0, seg = 96): MeshIn {
  const q = p[0][1] <= p[p.length - 1][1] ? p : [...p].reverse(), out = new THREE.CatmullRomCurve3(q.map(([r, y]) => new THREE.Vector3(Math.max(0, r), y, 0))).getSpacedPoints(90).map((v) => [Math.max(0, v.x), v.y])
  const line = [[0, out[0][1]], ...out]
  if (wall > 0) { const y0 = out[0][1] + wall, inner = out.map(([r, y]) => [r - wall, y]).reverse(); for (const v of inner) { if (v[1] < y0 || v[0] < 0.01) { if (v[1] < y0) break; continue } line.push(v) } line.push([0, Math.max(y0, line[line.length - 1][1])]) } else line.push([0, out[out.length - 1][1]])
  // Couronnes serrées comme les secteurs, pour que la pièce se sculpte partout.
  const R = Math.max(1e-3, ...out.map((v) => v[0])), ds = (R * 6.283) / seg, fine: number[][] = []
  for (let i = 0; i + 1 < line.length; i++) { const [a, b] = [line[i], line[i + 1]], l = Math.hypot(b[0] - a[0], b[1] - a[1]), k = Math.max(1, Math.ceil(l / ds)); if (l < 1e-6) continue; for (let j = 0; j < k; j++) fine.push([a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k]) }
  const rings = fine.filter((v) => v[0] > ds * 0.2).map(([r, y]) => { const a: number[] = []; for (let j = 0; j < seg; j++) { const t = (j / seg) * Math.PI * 2; a.push(Math.cos(t) * r, y, Math.sin(t) * r) } return a })
  if (rings.length < 2) throw new Error('profil trop court')
  return skin(rings, [0, line[0][1], 0], [0, line[line.length - 1][1], 0])
}

export interface Bend { bend: number; twist: number; taper: number; stretch: number; axis: 0 | 1 | 2; turn: boolean }
export const NO_BEND: Bend = { bend: 0, twist: 0, taper: 0, stretch: 0, axis: 1, turn: false }
/** Courber, vriller (degrés), effiler et étirer autour du centre d'une boîte, le long d'un axe. */
export function bender(b: { min: number[]; max: number[] }, q: Bend): Warp {
  const a = q.axis, u = (a + (q.turn ? 2 : 1)) % 3, v = (a + (q.turn ? 1 : 2)) % 3, c = b.min.map((x, i) => (x + b.max[i]) / 2), L = Math.max(1e-6, b.max[a] - b.min[a]), th = (q.bend * Math.PI) / 180, tw = (q.twist * Math.PI) / 180, st = 1 + q.stretch, sq = 1 / Math.sqrt(st)
  return (x, y, z, o) => {
    const p = [x - c[0], y - c[1], z - c[2]], t = p[a] / L, k = Math.max(0.02, 1 + q.taper * t * 2) * sq, w = tw * t, co = Math.cos(w), si = Math.sin(w)
    let U = (p[u] * co - p[v] * si) * k, A = p[a] * st; const V = (p[u] * si + p[v] * co) * k
    if (Math.abs(th) > 1e-4) { const R = (L * st) / th, g = A / R, e = R - U; U = R - e * Math.cos(g); A = e * Math.sin(g) }
    o[a] = A + c[a]; o[u] = U + c[u]; o[v] = V + c[v]
  }
}
/** Treillis (Sederberg et Parry 1986) : les points d'une cage `n`³ tirent la matière avec eux. */
export function ffd(b: { min: number[]; max: number[] }, n: number, pts: number[][]): Warp {
  const m = n - 1, C = Array.from({ length: n }, (_, i) => { let c = 1; for (let k = 0; k < i; k++) c = (c * (m - k)) / (k + 1); return c }), S = b.max.map((v, i) => Math.max(1e-6, v - b.min[i])), rest = cage(b, n)
  const D = pts.flatMap((p, i) => { const d = p.map((v, k) => v - rest[i][k]); return Math.abs(d[0]) + Math.abs(d[1]) + Math.abs(d[2]) > 1e-9 ? [{ i: i % n, j: Math.floor(i / n) % n, k: Math.floor(i / n / n), d }] : [] }), W = [0, 1, 2].map(() => new Float64Array(n))
  return (x, y, z, o) => {
    [x, y, z].forEach((q, a) => { const t = (q - b.min[a]) / S[a]; for (let i = 0; i < n; i++) W[a][i] = C[i] * t ** i * (1 - t) ** (m - i) })
    o[0] = x; o[1] = y; o[2] = z; for (const e of D) { const w = W[0][e.i] * W[1][e.j] * W[2][e.k]; o[0] += e.d[0] * w; o[1] += e.d[1] * w; o[2] += e.d[2] * w }
  }
}
export const cage = (b: { min: number[]; max: number[] }, n: number): number[][] => Array.from({ length: n * n * n }, (_, q) => [q % n, Math.floor(q / n) % n, Math.floor(q / n / n)].map((i, a) => b.min[a] + ((b.max[a] - b.min[a]) * i) / (n - 1)))

/** Rebouche les bords ouverts, chacun par un éventail autour de son centre. Rend les sommets et triangles à ajouter. */
export function caps(pos: ArrayLike<number>, idx: ArrayLike<number>): { pos: number[]; idx: number[]; near: number[] } {
  const V = pos.length / 3, e = new Set<number>(), next = new Map<number, number[]>(), out = { pos: [] as number[], idx: [] as number[], near: [] as number[] }
  for (let i = 0; i < idx.length; i += 3) for (let j = 0; j < 3; j++) e.add(idx[i + j] * 4194304 + idx[i + (j + 1) % 3])
  for (const k of e) { const a = Math.floor(k / 4194304), b = k % 4194304; if (!e.has(b * 4194304 + a)) { const l = next.get(b); if (l) l.push(a); else next.set(b, [a]) } }    // le bouchon tourne à l'envers du bord
  for (const [s] of next) while (next.get(s)?.length) {
    const loop = [s]; let v = s; for (;;) { const n = next.get(v)?.pop(); if (n === undefined || n === s) break; loop.push(n); v = n }
    if (loop.length < 3) continue
    const c = [0, 0, 0]; for (const i of loop) for (let k = 0; k < 3; k++) c[k] += pos[i * 3 + k] / loop.length
    const o = V + out.near.length; out.pos.push(...c); out.near.push(s); for (let i = 0; i < loop.length; i++) out.idx.push(loop[i], loop[(i + 1) % loop.length], o)
  }
  return out
}
/** Matrice qui tourne (degrés) et redimensionne autour d'un point. */
export const around = (c: number[], rot: number[], s: number[] = [1, 1, 1]) => new THREE.Matrix4().makeTranslation(c[0], c[1], c[2]).multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...(rot.map((v) => (v * Math.PI) / 180) as [number, number, number])))).multiply(new THREE.Matrix4().makeScale(s[0], s[1], s[2])).multiply(new THREE.Matrix4().makeTranslation(-c[0], -c[1], -c[2])).elements
