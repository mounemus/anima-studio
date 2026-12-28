/**
 * Peau en quadrilatères. `netQuads` : un sommet par morceau de surface dans chaque case de la grille
 * (dual des marching cubes, donc fermé), puis détente le long de la surface d'origine. Les triangles
 * sortent par paires (a, b, c) (a, c, d) : c'est ce qui permet de retrouver les quadrilatères.
 */
import * as THREE from 'three'
import { MeshBVH } from 'three-mesh-bvh'

// Arête locale : axe * 4 + ou + 2 * ov ; les coins sont des bits x, y, z.
const ENDS = Array.from({ length: 12 }, (_, e) => { const a = e >> 2, u = (a + 1) % 3, v = (a + 2) % 3, c = ((e & 1) << u) | (((e >> 1) & 1) << v); return [c, c | (1 << a)] })
const edgeOf = (p: number, q: number) => ENDS.findIndex(([a, b]) => (a === p && b === q) || (a === q && b === p))
const FACES = Array.from({ length: 6 }, (_, i) => { const f = i >> 1, u = (f + 1) % 3, v = (f + 2) % 3, s = (i & 1) << f, c = [s, s | (1 << u), s | (1 << u) | (1 << v), s | (1 << v)]; return { c, e: c.map((k, j) => edgeOf(k, c[(j + 1) % 4])) } })

/** `d` : distances signées sur une grille de `n` nœuds, pas `h`, coin `lo`. */
export function netQuads(d: ArrayLike<number>, n: number, lo: number[], h: number): { pos: number[]; quads: number[] } {
  const st = [1, n, n * n], pos: number[] = [], quads: number[] = [], who = new Map<number, number>(), up = new Int8Array(12), sum = new Float64Array(36), cnt = new Int32Array(12)
  const root = (e: number) => { while (up[e] !== e) e = up[e]; return e }
  for (let z = 0; z < n - 1; z++) for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) {
    const o = x + n * (y + n * z); let bits = 0; for (let c = 0; c < 8; c++) if (d[o + (c & 1) + (c & 2 ? n : 0) + (c & 4 ? st[2] : 0)] < 0) bits |= 1 << c
    if (!bits || bits === 255) continue
    const on = (e: number) => ((bits >> ENDS[e][0]) ^ (bits >> ENDS[e][1])) & 1
    for (let e = 0; e < 12; e++) { up[e] = e; cnt[e] = 0 } sum.fill(0)
    for (const f of FACES) {
      const k = f.e.filter(on)
      if (k.length === 2) up[root(k[0])] = root(k[1])
      else if (k.length === 4) for (let j = 0; j < 4; j++) if ((bits >> f.c[j]) & 1) up[root(f.e[(j + 3) % 4])] = root(f.e[j])      // face ambiguë : chaque coin plein reste seul, vu pareil des deux côtés
    }
    for (let e = 0; e < 12; e++) if (on(e)) {
      const [a, b] = ENDS[e], at = (c: number) => o + (c & 1) + (c & 2 ? n : 0) + (c & 4 ? st[2] : 0), t = d[at(a)] / (d[at(a)] - d[at(b)]), r = root(e); cnt[r]++
      for (let q = 0; q < 3; q++) { const p = (a >> q) & 1; sum[r * 3 + q] += p + (((b >> q) & 1) - p) * t }
    }
    for (let e = 0; e < 12; e++) if (on(e) && root(e) === e) { cnt[e] = -cnt[e]; const k = -cnt[e]; pos.push(lo[0] + (x + sum[e * 3] / k) * h, lo[1] + (y + sum[e * 3 + 1] / k) * h, lo[2] + (z + sum[e * 3 + 2] / k) * h); sum[e * 3] = pos.length / 3 - 1 }
    for (let e = 0; e < 12; e++) if (on(e)) who.set(o * 12 + e, sum[root(e) * 3])
  }
  for (let z = 1; z < n - 1; z++) for (let y = 1; y < n - 1; y++) for (let x = 1; x < n - 1; x++) for (let a = 0; a < 3; a++) {
    const o = x + n * (y + n * z), p = d[o] < 0, q = d[o + st[a]] < 0; if (p === q) continue
    const u = st[(a + 1) % 3], v = st[(a + 2) % 3], c = [who.get(o * 12 + a * 4), who.get((o - u) * 12 + a * 4 + 1), who.get((o - u - v) * 12 + a * 4 + 3), who.get((o - v) * 12 + a * 4 + 2)] as number[]
    if (c.some((k) => k === undefined)) continue
    if (p) quads.push(c[0], c[1], c[2], c[3]); else quads.push(c[0], c[3], c[2], c[1])
  }
  return { pos, quads }
}
export const pairs = (q: ArrayLike<number>) => { const o = new Uint32Array((q.length / 4) * 6); for (let i = 0, k = 0; i < q.length; i += 4) { o[k++] = q[i]; o[k++] = q[i + 1]; o[k++] = q[i + 2]; o[k++] = q[i]; o[k++] = q[i + 2]; o[k++] = q[i + 3] } return o }
/** Les quatre sommets du quadrilatère `f`. */
export const quadAt = (idx: ArrayLike<number>, f: number) => [idx[f * 6], idx[f * 6 + 1], idx[f * 6 + 2], idx[f * 6 + 5]]

/** Ne garde que les morceaux qui comptent. */
export function mainQuads(m: { pos: number[]; quads: number[] }, part = 0.01) {
  const V = m.pos.length / 3, up = Int32Array.from({ length: V }, (_, i) => i), root = (i: number) => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i] } return i }
  for (let i = 0; i < m.quads.length; i += 4) for (let j = 1; j < 4; j++) up[root(m.quads[i])] = root(m.quads[i + j])
  const size = new Map<number, number>(); for (let i = 0; i < V; i++) size.set(root(i), (size.get(root(i)) ?? 0) + 1)
  const min = Math.max(...size.values()) * part, map = new Int32Array(V).fill(-1), pos: number[] = []; for (let i = 0; i < V; i++) if (size.get(root(i))! >= min) { map[i] = pos.length / 3; pos.push(m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2]) }
  return { pos, quads: m.quads.flatMap((_, i) => (i % 4 || map[m.quads[i]] < 0 ? [] : [0, 1, 2, 3].map((j) => map[m.quads[i + j]]))) }
}

/** Égalise les mailles en glissant sur la surface d'origine, sans s'en écarter. */
export function relax(m: { pos: number[]; quads: number[] }, src: { pos: Float32Array; idx: Uint32Array }, rounds = 12, report: (t: number) => void = () => {}): Float32Array {
  const V = m.pos.length / 3, P = Float32Array.from(m.pos), N = new Float32Array(V * 3), S = new Float32Array(V * 3), C = new Float32Array(V)
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(src.pos, 3)); g.setIndex(new THREE.BufferAttribute(src.idx.slice(), 1)); const bvh = new MeshBVH(g), p = new THREE.Vector3(), hit = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 }
  for (let r = 0; r < rounds; r++) {
    N.fill(0); S.fill(0); C.fill(0)
    for (let i = 0; i < m.quads.length; i += 4) {
      const q = [0, 1, 2, 3].map((j) => m.quads[i + j] * 3), e = [0, 1, 2].map((k) => P[q[2] + k] - P[q[0] + k]), f = [0, 1, 2].map((k) => P[q[3] + k] - P[q[1] + k]), c = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]]
      for (let j = 0; j < 4; j++) { const a = q[j], b = q[(j + 1) % 4]; for (let k = 0; k < 3; k++) { N[a + k] += c[k]; S[a + k] += P[b + k]; S[b + k] += P[a + k] } C[a / 3]++; C[b / 3]++ }
    }
    for (let v = 0; v < V; v++) {
      const j = v * 3, l = Math.hypot(N[j], N[j + 1], N[j + 2]) || 1, dx = S[j] / C[v] - P[j], dy = S[j + 1] / C[v] - P[j + 1], dz = S[j + 2] / C[v] - P[j + 2], t = (dx * N[j] + dy * N[j + 1] + dz * N[j + 2]) / (l * l)
      p.set(P[j] + (dx - t * N[j]) * 0.6, P[j + 1] + (dy - t * N[j + 1]) * 0.6, P[j + 2] + (dz - t * N[j + 2]) * 0.6); if (bvh.closestPointToPoint(p, hit)) p.copy(hit.point); S[j] = p.x; S[j + 1] = p.y; S[j + 2] = p.z
    }
    P.set(S); report((r + 1) / rounds)
  }
  return P
}

/** Subdivision de Catmull et Clark : chaque quadrilatère en quatre. `apply` porte une donnée par sommet sur le nouveau maillage. */
export function catmull(idx: Uint32Array, V: number): { idx: Uint32Array; N: number; apply: (a: Float32Array, n: number, smooth: boolean) => Float32Array; near: Uint32Array } {
  const F = idx.length / 6, edge = new Map<number, number>(), ea: number[] = [], eb: number[] = [], f1: number[] = [], f2: number[] = [], quads: number[] = [], fe: number[] = []
  for (let f = 0; f < F; f++) { const q = quadAt(idx, f); for (let j = 0; j < 4; j++) { const a = q[j], b = q[(j + 1) % 4], k = a < b ? a * 4194304 + b : b * 4194304 + a; let e = edge.get(k); if (e === undefined) { e = ea.length; edge.set(k, e); ea.push(a); eb.push(b); f1.push(f); f2.push(-1) } else f2[e] = f; fe.push(e) } }
  const E = ea.length, N = V + E + F; for (let f = 0; f < F; f++) { const q = quadAt(idx, f), c = V + E + f; for (let j = 0; j < 4; j++) quads.push(q[j], V + fe[f * 4 + j], c, V + fe[f * 4 + (j + 3) % 4]) }
  const near = new Uint32Array(N); for (let i = 0; i < V; i++) near[i] = i; for (let e = 0; e < E; e++) near[V + e] = ea[e]; for (let f = 0; f < F; f++) near[V + E + f] = idx[f * 6]
  return { idx: pairs(quads), N, near, apply: (a, n, smooth) => {
    const o = new Float32Array(N * n); o.set(a)
    for (let f = 0; f < F; f++) for (const v of quadAt(idx, f)) for (let k = 0; k < n; k++) o[(V + E + f) * n + k] += a[v * n + k] / 4
    for (let e = 0; e < E; e++) for (let k = 0; k < n; k++) { const m = (a[ea[e] * n + k] + a[eb[e] * n + k]) / 2; o[(V + e) * n + k] = smooth && f2[e] >= 0 ? m / 2 + (o[(V + E + f1[e]) * n + k] + o[(V + E + f2[e]) * n + k]) / 4 : m }
    if (!smooth) return o
    const val = new Float32Array(V), sum = new Float32Array(V * n), rim = new Uint8Array(V)
    for (let e = 0; e < E; e++) { const w = f2[e] < 0; for (const v of [ea[e], eb[e]]) { if (w) rim[v] = 1; val[v]++ } for (let k = 0; k < n; k++) { const m = (a[ea[e] * n + k] + a[eb[e] * n + k]) / 2; sum[ea[e] * n + k] += 2 * m; sum[eb[e] * n + k] += 2 * m } }
    for (let f = 0; f < F; f++) for (const v of quadAt(idx, f)) for (let k = 0; k < n; k++) sum[v * n + k] += o[(V + E + f) * n + k]
    for (let v = 0; v < V; v++) if (!rim[v] && val[v] > 2) for (let k = 0; k < n; k++) o[v * n + k] = sum[v * n + k] / (val[v] * val[v]) + (a[v * n + k] * (val[v] - 3)) / val[v]
    return o
  } }
}
