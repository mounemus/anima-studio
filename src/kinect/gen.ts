/**
 * Acquisition 3D — IA générative : ce que le calcul fait d'un objet rendu par un modèle « plusieurs images → 3D »
 * (route `api/scan3d.ts`). Le modèle rend une forme plausible, dans son propre repère, à sa propre échelle, avec
 * une texture en image. Ici, sans réseau de neurones :
 *  - choisir les photos à lui envoyer (réparties sur le tour) ;
 *  - retrouver où poser son objet dans le repère du scan : rotation, échelle, position qui font le mieux coïncider
 *    son contour avec la silhouette de chaque photo (`fitPose`) ;
 *  - noter cet accord sur toutes les photos (`silhouetteScore`) : c'est la mesure de fidélité montrée à l'utilisateur ;
 *  - passer la texture aux sommets (`refineUv`, `sampleColors`) et refermer les coutures (`weld`), pour que l'objet
 *    suive le même chemin que les autres scans (finition, exports, Sculpture).
 * Calcul pur, sans DOM (testé par `gen.test.ts`). Le réseau et la lecture du .glb sont dans `genscan.ts`.
 */
import type { Mesh } from './core'
import { FOCAL, type View } from './hull'

export type GenModel = 'trellis' | 'meshy'
/** `views` : photos envoyées ; `prix` : coût d'un essai, lu sur fal.ai le 2026-12-05 (peut changer). */
export const GEN_MODELS: { id: GenModel; label: string; views: number; prix: string }[] = [
  { id: 'trellis', label: 'Trellis', views: 4, prix: '≈ 0,02 $' },
  { id: 'meshy', label: 'Meshy 6', views: 4, prix: '≈ 1,20 $' },
]
export const genModelOf = (id: unknown) => GEN_MODELS.find((x) => x.id === id) ?? GEN_MODELS[0]

/** D'où chaque photo regarde, autour de la verticale (radians). */
export const azimuth = (v: View) => Math.atan2(-v.f[2], -v.f[0])
/** `k` photos réparties sur le tour, à partir de la première ; seulement de vraies photos (`owner` : la photo de
 *  chaque vue ; les vues jumelles d'un sujet symétrique ou de révolution n'en sont pas). Rend des numéros de vues. */
export function pickViews(views: View[], owner: number[], k: number): number[] {
  const real = views.map((_, i) => i).filter((i) => owner.indexOf(owner[i]) === i), out: number[] = []
  if (!real.length) return out
  const a0 = azimuth(views[real[0]]), gap = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)))
  for (let j = 0; j < k; j++) {
    const want = a0 + 2 * Math.PI * j / k
    let best = -1
    for (const i of real) if (!out.includes(i) && (best < 0 || gap(azimuth(views[i]), want) < gap(azimuth(views[best]), want))) best = i
    // une photo trop loin de l'angle voulu (tour incomplet) n'apporte qu'un doublon
    if (best >= 0 && gap(azimuth(views[best]), want) < Math.PI / k) out.push(best)
  }
  return out
}

// ───────── poser l'objet de l'IA dans le repère du scan ─────────

/** X = s · R · (p − c) + t. `R` : 9 nombres, ligne par ligne ; `c` : centre de l'objet dans son repère d'origine. */
export interface Pose { R: number[]; s: number; c: number[]; t: number[] }
const mul = (A: number[], B: number[]) => [0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => A[i * 3] * B[j] + A[i * 3 + 1] * B[3 + j] + A[i * 3 + 2] * B[6 + j]))
const rot = (axis: number, a: number): number[] => { const c = Math.cos(a), s = Math.sin(a); return axis === 0 ? [1, 0, 0, 0, c, -s, 0, s, c] : axis === 1 ? [c, 0, s, 0, 1, 0, -s, 0, c] : [c, -s, 0, s, c, 0, 0, 0, 1] }
export function applyPose(p: ArrayLike<number>, q: Pose, out: Float32Array = new Float32Array(p.length)): Float32Array {
  const { R, s, c, t } = q
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i] - c[0], y = p[i + 1] - c[1], z = p[i + 2] - c[2]
    out[i] = s * (R[0] * x + R[1] * y + R[2] * z) + t[0]; out[i + 1] = s * (R[3] * x + R[4] * y + R[5] * z) + t[1]; out[i + 2] = s * (R[6] * x + R[7] * y + R[8] * z) + t[2]
  }
  return out
}
export function bounds(p: ArrayLike<number>): { lo: number[]; hi: number[]; c: number[]; size: number[] } {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < p.length; i++) { const d = i % 3; if (p[i] < lo[d]) lo[d] = p[i]; if (p[i] > hi[d]) hi[d] = p[i] }
  return { lo, hi, c: lo.map((v, d) => (v + hi[d]) / 2), size: lo.map((v, d) => hi[d] - v) }
}

interface Cam { w: number; h: number; m: Uint8Array; hit: Uint8Array; F: number; cx: number; cy: number; r: number[]; u: number[]; f: number[] }
/** Les silhouettes réduites `div` fois : à cette taille, un nuage de quelques milliers de points remplit son contour. */
const camsOf = (views: View[], div: number): Cam[] => views.map((v) => {
  const L = Math.max(v.w, v.h), w = Math.ceil(v.w / div), h = Math.ceil(v.h / div), m = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) m[y * w + x] = v.mask[Math.min(v.h - 1, Math.floor((y + 0.5) * div)) * v.w + Math.min(v.w - 1, Math.floor((x + 0.5) * div))] > 0.5 ? 1 : 0
  return { w, h, m, hit: new Uint8Array(w * h), F: FOCAL * v.s * L / div, cx: (v.w / 2 + v.ox * L) / div, cy: (v.h / 2 - v.oy * L) / div, r: v.r, u: v.u, f: v.f }
})
/** Recouvrement moyen (0 à 1) entre le nuage de points posé par `q` et les silhouettes. */
function overlap(pts: Float32Array, q: Pose, cams: Cam[], tmp: Float32Array): number {
  applyPose(pts, q, tmp)
  let sum = 0
  for (const c of cams) {
    c.hit.fill(0)
    for (let i = 0; i < tmp.length; i += 3) {
      const x = tmp[i], y = tmp[i + 1], z = tmp[i + 2], zc = x * c.f[0] + y * c.f[1] + z * c.f[2] + 1
      if (zc < 0.05) continue
      const px = Math.floor(c.cx + c.F * (x * c.r[0] + y * c.r[1] + z * c.r[2]) / zc), py = Math.floor(c.cy - c.F * (x * c.u[0] + y * c.u[1] + z * c.u[2]) / zc)
      if (px >= 0 && py >= 0 && px < c.w && py < c.h) c.hit[py * c.w + px] = 1
    }
    let both = 0, either = 0
    for (let p = 0; p < c.m.length; p++) { both += c.hit[p] & c.m[p]; either += c.hit[p] | c.m[p] }
    sum += either ? both / either : 0
  }
  return sum / cams.length
}
const thin = <T,>(a: T[], n: number) => (a.length <= n ? a : Array.from({ length: n }, (_, i) => a[Math.floor(i * a.length / n)]))
const thinPts = (p: ArrayLike<number>, n: number) => { const nv = p.length / 3, k = Math.max(1, Math.ceil(nv / n)), out = new Float32Array(Math.ceil(nv / k) * 3); for (let i = 0, o = 0; i < nv; i += k, o += 3) { out[o] = p[i * 3]; out[o + 1] = p[i * 3 + 1]; out[o + 2] = p[i * 3 + 2] } return out }

/**
 * Où poser l'objet de l'IA (`points` : ses sommets) pour qu'il coïncide avec les silhouettes. `target` : la boîte
 * de l'enveloppe déjà sculptée (centre et hauteur), qui donne le départ de l'échelle et de la position.
 * D'abord toutes les orientations grossières (six « hauts » possibles × un tour par pas de 15°), puis les meilleures
 * sont affinées en tâtonnant sur les sept réglages (trois rotations, échelle, trois déplacements), le pas réduit de
 * moitié quand plus rien n'améliore.
 * ponytail: tâtonnement sur le recouvrement, pas une vraie minimisation ; un objet presque de révolution garde un
 * cap indéterminé (sans conséquence sur sa forme). Pas de miroir : si le sens du tour a été mal deviné, l'accord
 * reste bas et le dit.
 */
export function fitPose(points: ArrayLike<number>, views: View[], target: { c: number[]; height: number }): { pose: Pose; score: number } {
  const b = bounds(points), coarse = camsOf(thin(views, 8), 4), fine = camsOf(thin(views, 12), 2), few = thinPts(points, 4000), many = thinPts(points, 16000), tmpFew = new Float32Array(few.length), tmpMany = new Float32Array(many.length)
  const ups = [rot(0, 0), rot(0, Math.PI), rot(0, Math.PI / 2), rot(0, -Math.PI / 2), rot(2, Math.PI / 2), rot(2, -Math.PI / 2)]
  const start: { pose: Pose; score: number }[] = []
  for (const up of ups) {
    const h = bounds(applyPose(few, { R: up, s: 1, c: b.c, t: [0, 0, 0] })).size[1] || 1
    for (let k = 0; k < 24; k++) { const pose = { R: mul(rot(1, k * Math.PI / 12), up), s: target.height / h, c: b.c, t: target.c.slice() }; start.push({ pose, score: overlap(few, pose, coarse, tmpFew) }) }
  }
  start.sort((x, y) => y.score - x.score)
  let best = { pose: start[0].pose, score: -1 }
  for (const cand of start.slice(0, 4)) {
    let pose = cand.pose, score = overlap(many, pose, fine, tmpMany), step = 1
    while (step > 0.04) {
      let moved = false
      for (let k = 0; k < 7; k++) for (const dir of [1, -1]) {
        const d = dir * step
        const next: Pose = k < 3 ? { ...pose, R: mul(rot(k, d * 8 * Math.PI / 180), pose.R) } : k === 3 ? { ...pose, s: pose.s * (1 + 0.06 * d) } : { ...pose, t: pose.t.map((v, i) => (i === k - 4 ? v + 0.05 * target.height * d : v)) }
        const sc = overlap(many, next, fine, tmpMany)
        if (sc > score + 1e-4) { pose = next; score = sc; moved = true; break }
      }
      if (!moved) step /= 2
    }
    if (score > best.score) best = { pose, score }
  }
  return best
}

/** Accord entre un maillage déjà posé et les silhouettes, photo par photo (0 à 1) : ses triangles sont dessinés
 *  dans chaque vue, puis comparés point par point. C'est la note montrée à l'utilisateur. */
export function silhouetteScore(positions: ArrayLike<number>, indices: ArrayLike<number>, views: View[]): number[] {
  const nv = positions.length / 3, sx = new Float32Array(nv), sy = new Float32Array(nv), ok = new Uint8Array(nv)
  return camsOf(views, 1).map((c) => {
    c.hit.fill(0)
    for (let i = 0; i < nv; i++) {
      const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2], zc = x * c.f[0] + y * c.f[1] + z * c.f[2] + 1
      ok[i] = zc > 0.05 ? 1 : 0
      sx[i] = c.cx + c.F * (x * c.r[0] + y * c.r[1] + z * c.r[2]) / zc; sy[i] = c.cy - c.F * (x * c.u[0] + y * c.u[1] + z * c.u[2]) / zc
      const px = Math.floor(sx[i]), py = Math.floor(sy[i])
      if (ok[i] && px >= 0 && py >= 0 && px < c.w && py < c.h) c.hit[py * c.w + px] = 1     // un triangle plus petit qu'un point d'image compte quand même
    }
    for (let t = 0; t < indices.length; t += 3) {
      const a = indices[t], b = indices[t + 1], d = indices[t + 2]
      if (!(ok[a] & ok[b] & ok[d])) continue
      const x0 = Math.max(0, Math.floor(Math.min(sx[a], sx[b], sx[d]))), x1 = Math.min(c.w - 1, Math.ceil(Math.max(sx[a], sx[b], sx[d]))), y0 = Math.max(0, Math.floor(Math.min(sy[a], sy[b], sy[d]))), y1 = Math.min(c.h - 1, Math.ceil(Math.max(sy[a], sy[b], sy[d])))
      if (x1 - x0 < 1 && y1 - y0 < 1) continue
      const area = (sx[b] - sx[a]) * (sy[d] - sy[a]) - (sx[d] - sx[a]) * (sy[b] - sy[a])
      if (!area) continue
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const px = x + 0.5, py = y + 0.5
        const w0 = ((sx[b] - px) * (sy[d] - py) - (sx[d] - px) * (sy[b] - py)) / area, w1 = ((sx[d] - px) * (sy[a] - py) - (sx[a] - px) * (sy[d] - py)) / area
        if (w0 >= 0 && w1 >= 0 && w0 + w1 <= 1) c.hit[y * c.w + x] = 1
      }
    }
    let both = 0, either = 0
    for (let p = 0; p < c.m.length; p++) { both += c.hit[p] & c.m[p]; either += c.hit[p] | c.m[p] }
    return either ? both / either : 0
  })
}

// ───────── de la texture en image à la couleur par sommet ─────────

/** Chaque triangle coupé en quatre, `passes` fois, coordonnées de texture comprises : la couleur, que l'atelier
 *  porte par sommet, a besoin de beaucoup plus de sommets que la forme. */
export function refineUv(positions: Float32Array, uvs: Float32Array, indices: Uint32Array, passes: number): { positions: Float32Array; uvs: Float32Array; indices: Uint32Array } {
  for (let pass = 0; pass < passes; pass++) {
    const nv = positions.length / 3, P = new Float32Array((nv + indices.length) * 3), U = new Float32Array((nv + indices.length) * 2), I = new Uint32Array(indices.length * 4), mid = new Map<number, number>()
    P.set(positions); U.set(uvs)
    let n = nv
    const half = (a: number, b: number) => {
      const key = a < b ? a * nv + b : b * nv + a
      let i = mid.get(key)
      if (i === undefined) { i = n++; for (let c = 0; c < 3; c++) P[i * 3 + c] = (P[a * 3 + c] + P[b * 3 + c]) / 2; for (let c = 0; c < 2; c++) U[i * 2 + c] = (U[a * 2 + c] + U[b * 2 + c]) / 2; mid.set(key, i) }
      return i
    }
    for (let t = 0; t < indices.length; t += 3) { const a = indices[t], b = indices[t + 1], c = indices[t + 2], ab = half(a, b), bc = half(b, c), ca = half(c, a); I.set([a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca], t * 4) }
    positions = P.slice(0, n * 3); uvs = U.slice(0, n * 2); indices = I
  }
  return { positions, uvs, indices }
}
/** Couleur de chaque sommet lue dans la texture (RGBA, origine en haut à gauche comme dans un .glb), de 0 à 1. */
export function sampleColors(uvs: ArrayLike<number>, tex: { w: number; h: number; data: ArrayLike<number> }): Float32Array {
  const n = uvs.length / 2, out = new Float32Array(n * 3), wrap = (v: number) => v - Math.floor(v)
  for (let i = 0; i < n; i++) {
    const o = (Math.min(tex.h - 1, Math.floor(wrap(uvs[i * 2 + 1]) * tex.h)) * tex.w + Math.min(tex.w - 1, Math.floor(wrap(uvs[i * 2]) * tex.w))) * 4
    out[i * 3] = tex.data[o] / 255; out[i * 3 + 1] = tex.data[o + 1] / 255; out[i * 3 + 2] = tex.data[o + 2] / 255
  }
  return out
}
/** Réunit les sommets posés exactement au même endroit (un .glb les dédouble le long des coutures de sa texture) :
 *  sans cela l'objet serait en morceaux pour la finition. Leur couleur est moyennée ; les triangles aplatis partent. */
export function weld(m: Mesh): Mesh {
  const nv = m.positions.length / 3, map = new Uint32Array(nv), seen = new Map<string, number>(), cnt: number[] = [], P: number[] = [], C: number[] = []
  for (let i = 0; i < nv; i++) {
    const key = `${m.positions[i * 3]},${m.positions[i * 3 + 1]},${m.positions[i * 3 + 2]}`
    let j = seen.get(key)
    if (j === undefined) { j = cnt.length; seen.set(key, j); cnt.push(0); P.push(m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]); if (m.colors) C.push(0, 0, 0) }
    map[i] = j; cnt[j]++
    if (m.colors) for (let c = 0; c < 3; c++) C[j * 3 + c] += m.colors[i * 3 + c]
  }
  if (m.colors) for (let j = 0; j < cnt.length; j++) for (let c = 0; c < 3; c++) C[j * 3 + c] /= cnt[j]
  const I: number[] = []
  for (let t = 0; t < m.indices.length; t += 3) { const a = map[m.indices[t]], b = map[m.indices[t + 1]], c = map[m.indices[t + 2]]; if (a !== b && b !== c && a !== c) I.push(a, b, c) }
  return { positions: Float32Array.from(P), colors: m.colors ? Float32Array.from(C) : null, indices: Uint32Array.from(I) }
}
