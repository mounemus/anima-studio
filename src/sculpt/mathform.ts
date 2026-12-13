/**
 * FORMES MATHÉMATIQUES — bodies that come from geometry rather than from a silhouette :
 *
 *   selles    Scherk-Collins : a tower of saddles bent into a ring, with a twist (C. Séquin's
 *             « Sculpture Generator ») — holes alternate direction from one storey to the next
 *   mobius    a band (or a prism of 3 to 6 sides) closed on itself after a number of twists
 *   noeud     torus knot (p, q) — a round tube, or a flat ribbon laid on the torus
 *   gyroide · schwarz · diamant   triply periodic minimal surfaces, as a sheet inside a sphere
 *   polyedre  the five Platonic solids, full or reduced to a cage of edges
 *
 * All but the full polyhedron are WALLS already : organicParts neither shells nor pierces
 * them (see `wall`). Every thickness has a floor tied to the resolution, like the rest of
 * the generator : nothing thinner than a cell and a half reaches the marching cubes.
 *
 * `part` tells the faces apart for the glaze (shade.ts) : 0 = first face, −0.2 = the other
 * face (when the surface has two), +0.2 = the cut edge. A one-sided surface (Möbius) gets
 * one colour, which is the point of it.
 */
import type { Field } from '../morpho/marching'

const TAU = Math.PI * 2
const clamp = (a: number, b: number, v: number) => Math.max(a, Math.min(b, v))
const int = (a: number, b: number, v: number) => Math.round(clamp(a, b, Number.isFinite(v) ? v : a))
const smax = (a: number, b: number, k: number) => { const h = clamp(0, 1, 0.5 + (0.5 * (a - b)) / k); return b + (a - b) * h + k * h * (1 - h) }

export type MathForm = 'selles' | 'mobius' | 'noeud' | 'gyroide' | 'schwarz' | 'diamant' | 'polyedre'
export interface MathParams { mathN: number; mathM: number; mathTwist: number; mathWidth: number; mathThick: number; res: number }
export interface MathBuild { field: Field; part: Field | null; wall: boolean }

interface Slider { label: string; min: number; max: number; names?: string[] }
export interface MathSpec { n?: Slider; m?: Slider; twist?: Slider; width?: string; thick?: string; hint: string; init: Omit<MathParams, 'res'> }

/** What each form reads in the five shared settings, and the values it opens with. */
export const MATH_FORMS: Record<MathForm, MathSpec> = {
  selles: {
    n: { label: 'Trous (étages de selles)', min: 2, max: 12 }, m: { label: 'Branches de chaque selle', min: 2, max: 4 },
    twist: { label: 'Torsion le long de l\'anneau', min: -8, max: 8 }, width: 'Largeur des ailes', thick: 'Épaisseur des voiles',
    hint: 'Tour de selles de Scherk refermée en anneau. La torsion avance par crans (un demi-tour de selle) et garde la parité du nombre de trous, sinon l\'anneau ne se referme pas. Couleurs : une face = corps, l\'autre = creux, la tranche = relief.',
    init: { mathN: 4, mathM: 2, mathTwist: 2, mathWidth: 0.6, mathThick: 0.3 },
  },
  mobius: {
    m: { label: 'Section', min: 2, max: 6, names: ['ruban', 'triangle', 'carré', 'pentagone', 'hexagone'] }, twist: { label: 'Torsions', min: 0, max: 8 },
    width: 'Largeur', thick: 'Épaisseur du ruban',
    hint: 'Une torsion du ruban = un demi-tour : nombre impair, une seule face (Möbius) ; nombre pair, deux faces de deux couleurs. Avec une section à 3 côtés ou plus, c\'est un anneau prismatique torsadé.',
    init: { mathN: 1, mathM: 2, mathTwist: 1, mathWidth: 0.7, mathThick: 0.25 },
  },
  noeud: {
    n: { label: 'Tours autour de l\'axe (p)', min: 1, max: 5 }, m: { label: 'Enroulements (q)', min: 1, max: 9 }, twist: { label: 'Vrilles du ruban', min: 0, max: 8 },
    width: 'Largeur', thick: 'Section : ruban plat ↔ tube rond',
    hint: 'Nœud torique (p, q) : 2 et 3 donnent le trèfle. Avec un seul tour, une boucle ondulée (2 enroulements : la couture d\'une balle de tennis). La largeur est bornée par l\'écart entre deux passages, les brins ne se soudent pas.',
    init: { mathN: 2, mathM: 3, mathTwist: 0, mathWidth: 0.8, mathThick: 1 },
  },
  gyroide: { n: { label: 'Mailles dans la sphère', min: 1, max: 4 }, thick: 'Épaisseur de la nappe', hint: 'Surface minimale triplement périodique, taillée dans une sphère. Ses deux faces prennent deux couleurs (corps et creux).', init: { mathN: 2, mathM: 2, mathTwist: 0, mathWidth: 0.6, mathThick: 0.3 } },
  schwarz: { n: { label: 'Mailles dans la sphère', min: 1, max: 4 }, thick: 'Épaisseur de la nappe', hint: 'Surface P de Schwarz : des chambres reliées par six cols. Avec une seule maille, une coque à six ouvertures.', init: { mathN: 1, mathM: 2, mathTwist: 0, mathWidth: 0.6, mathThick: 0.35 } },
  diamant: { n: { label: 'Mailles dans la sphère', min: 1, max: 4 }, thick: 'Épaisseur de la nappe', hint: 'Surface D de Schwarz : deux réseaux de canaux en diamant, séparés par une seule nappe.', init: { mathN: 2, mathM: 2, mathTwist: 0, mathWidth: 0.6, mathThick: 0.3 } },
  polyedre: {
    n: { label: 'Solide', min: 1, max: 5, names: ['tétraèdre', 'cube', 'octaèdre', 'dodécaèdre', 'icosaèdre'] }, width: 'Ouverture des faces (0 = plein)',
    hint: 'Solide de Platon aux arêtes adoucies. Plein, il reçoit coque, ajours et reliefs comme les autres corps ; dès que les faces s\'ouvrent, il ne reste que la cage de ses arêtes.',
    init: { mathN: 4, mathM: 2, mathTwist: 0, mathWidth: 0, mathThick: 0.3 },
  },
}
export const isMathForm = (f: string): f is MathForm => Object.hasOwn(MATH_FORMS, f)

/** True when the body is already a wall : no shell, no perforation. */
export const mathIsWall = (form: string, p: Pick<MathParams, 'mathWidth'>): boolean => isMathForm(form) && !(form === 'polyedre' && p.mathWidth <= 0.02)

/** The twist really applied to the ring of saddles : it keeps the parity of the number of
 *  holes. One notch turns a saddle onto itself upside down, one storey does the same —
 *  an odd count of one and an even count of the other and the ring would not close. */
export function saddleTwist(p: Pick<MathParams, 'mathN' | 'mathTwist'>): number {
  const N = int(2, 12, p.mathN)
  let tw = int(-8, 8, p.mathTwist)
  if (Math.abs(tw - N) % 2) tw += tw < 0 ? -1 : 1
  return tw
}
/** The twist setting read back in words, for the panel. */
export function twistLabel(form: MathForm, p: MathParams): string {
  if (form === 'selles') { const M = int(2, 4, p.mathM), tw = saddleTwist(p); return `${Math.round((tw * 180) / M)}°${tw % 2 ? ' (une seule face)' : ''}` }
  if (form === 'mobius') { const M = int(2, 6, p.mathM), tw = int(0, 8, p.mathTwist); return `${Math.round((tw * 360) / M)}°${M === 2 && tw % 2 ? ' (une seule face)' : ''}` }
  return `${int(0, 8, p.mathTwist)} demi-tours`
}

// ── Selles de Scherk-Collins ─────────────────────────────────────────────────────────────
/**
 * In the cross-section of the ring (polar r, φ) and along it (angle θ) :
 *     F = sinh(κ r)^M · sin(M φ') − sin(N θ / 2),   φ' = φ − twist · θ
 * For M = 2 and no twist it is Scherk's saddle tower, sinh·sinh = sin, up to a scale.
 * Far from the axis the surface is 2M flat wings ; on the axis it only exists at the
 * saddle points, one per storey, and the hole between two of them opens one way then the
 * other. The sheet is |F| / |∇F| < t, cut by a tube of radius W around the ring.
 */
function saddleRing(p: MathParams, floor: number): MathBuild {
  const N = int(2, 12, p.mathN), M = int(2, 4, p.mathM), tw = saddleTwist(p)
  // Autour de l'axe, 2M ailes se partagent le tour : au bord des trous (55 % de la largeur)
  // elles sont écartées de 0,55·W·π/M. Trop épaisses pour cet écart, elles se soudent et
  // enferment un vide par étage (mesuré : N + 1 composantes avec des selles à 3 ou 4
  // branches). La largeur a donc un minimum qui croît avec M, et l'épaisseur un maximum
  // lié à cet écart et à la longueur d'un étage du côté intérieur de l'anneau.
  const R = 0.62, W = clamp(Math.min(0.3, 2.6 * floor * M), 0.3, 0.16 + 0.14 * clamp(0, 1, p.mathWidth))
  const tMax = Math.min(0.225 * ((0.55 * W * Math.PI) / M), 0.2 * (((R - W) * TAU) / N))
  const t = Math.max(floor, Math.min(floor + (0.05 - floor) * clamp(0, 1, p.mathThick), tMax))
  // Les trous s'arrêtent à 55 % de la largeur : il reste toujours une aile pour tenir l'anneau.
  const kap = Math.asinh(1) / (0.55 * W), tau = tw / (2 * M), two = tw % 2 === 0
  let F = 0, r = 0
  const field: Field = (x, y, z) => {
    const rho = Math.hypot(x, y), u = rho - R
    r = Math.hypot(u, z)
    if (r > W + 0.25) { F = 0; return r - W }
    const th = Math.atan2(y, x), phi = M * (Math.atan2(z, u) - tau * th), w = 0.5 * N * th
    const sh = Math.sinh(kap * r), A = sh ** M, sM = Math.sin(phi), cM = Math.cos(phi)
    F = A * sM - Math.sin(w)
    const Fr = M * kap * sh ** (M - 1) * Math.cosh(kap * r) * sM, Fp = (A * M * cM) / Math.max(r, 1e-4)
    const Fs = (tau * A * M * cM + 0.5 * N * Math.cos(w)) / Math.max(rho, 0.05)
    return smax(Math.min(1, Math.abs(F) / (Math.hypot(Fr, Fp, Fs) + 1e-6)) - t, r - W, 0.02)
  }
  const part: Field = (x, y, z) => { field(x, y, z); return r > W - 0.012 ? 0.2 : two && F < 0 ? -0.2 : 0 }
  return { field, part, wall: true }
}

// ── Balayage d'une section le long d'une courbe fermée ───────────────────────────────────
/**
 * A cross-section `sec(a, b)` (a 2D distance, inside a disc of radius `secR`) carried along
 * a closed curve of K segments. The frame follows `normal` and rolls by `roll` radians over
 * the loop : the section must map onto itself under that rotation, or the seam shows.
 * Segments are filed in a grid, so a query only meets the ones within reach ; further out
 * the answer is a coarse distance, which is all the mesher and the occlusion need there.
 * `last` holds the (a, b) of the latest query — what `part` reads the face from.
 */
function sweep(K: number, point: (s: number) => number[], normal: (s: number) => number[], roll: number, sec: (a: number, b: number, om: number) => number, radius: (om: number) => number, B: number): { field: Field; last: Float64Array } {
  const P = new Float64Array(3 * (K + 1)), Wd = new Float64Array(3 * (K + 1)), T = new Float64Array(3 * K), L = new Float64Array(K)
  for (let i = 0; i <= K; i++) { const q = point((i % K) / K); P[3 * i] = q[0]; P[3 * i + 1] = q[1]; P[3 * i + 2] = q[2] }
  for (let i = 0; i < K; i++) {
    const o = 3 * i, dx = P[o + 3] - P[o], dy = P[o + 4] - P[o + 1], dz = P[o + 5] - P[o + 2], l = Math.hypot(dx, dy, dz) || 1e-9
    T[o] = dx / l; T[o + 1] = dy / l; T[o + 2] = dz / l; L[i] = l
  }
  for (let i = 0; i <= K; i++) {
    const j = i % K, a = 3 * j, b = 3 * ((j + K - 1) % K)
    let tx = T[a] + T[b], ty = T[a + 1] + T[b + 1], tz = T[a + 2] + T[b + 2]
    const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl
    const n = normal(j / K), d = n[0] * tx + n[1] * ty + n[2] * tz
    let bx = n[0] - d * tx, by = n[1] - d * ty, bz = n[2] - d * tz
    const bl = Math.hypot(bx, by, bz) || 1; bx /= bl; by /= bl; bz /= bl
    const ax = ty * bz - tz * by, ay = tz * bx - tx * bz, az = tx * by - ty * bx
    const ang = (roll * i) / K, c = Math.cos(ang), s = Math.sin(ang)
    Wd[3 * i] = ax * c + bx * s; Wd[3 * i + 1] = ay * c + by * s; Wd[3 * i + 2] = az * c + bz * s
  }
  // Vrille réelle de la section le long de chaque tronçon (radians par unité de longueur) :
  // le roulis demandé, plus celle que la courbe donne d'elle-même à son repère.
  const Om = new Float64Array(K)
  let omMax = 0
  for (let i = 0; i < K; i++) {
    const o = 3 * i, nx = T[o + 1] * Wd[o + 2] - T[o + 2] * Wd[o + 1], ny = T[o + 2] * Wd[o] - T[o] * Wd[o + 2], nz = T[o] * Wd[o + 1] - T[o + 1] * Wd[o]
    Om[i] = Math.abs(((Wd[o + 3] - Wd[o]) * nx + (Wd[o + 4] - Wd[o + 1]) * ny + (Wd[o + 5] - Wd[o + 2]) * nz) / L[i])
    if (Om[i] > omMax) omMax = Om[i]
  }
  const secR = radius(omMax)
  const reach = 0.21, g = 0.115, half = B + 0.12, n = Math.ceil((2 * half) / g), pad = secR + reach
  const cells: (number[] | undefined)[] = new Array(n * n * n)
  const ci = (v: number) => clamp(0, n - 1, Math.floor((v + half) / g))
  for (let i = 0; i < K; i++) {
    const o = 3 * i
    const x0 = ci(Math.min(P[o], P[o + 3]) - pad), x1 = ci(Math.max(P[o], P[o + 3]) + pad)
    const y0 = ci(Math.min(P[o + 1], P[o + 4]) - pad), y1 = ci(Math.max(P[o + 1], P[o + 4]) + pad)
    const z0 = ci(Math.min(P[o + 2], P[o + 5]) - pad), z1 = ci(Math.max(P[o + 2], P[o + 5]) + pad)
    for (let a = x0; a <= x1; a++) for (let b = y0; b <= y1; b++) for (let c = z0; c <= z1; c++) (cells[a + n * (b + n * c)] ??= []).push(i)
  }
  // Loin de la courbe : une grille grossière de distances à son axe, lue en interpolant.
  const m1 = n + 1, coarse = new Float32Array(m1 * m1 * m1)
  for (let c = 0; c < m1; c++) for (let b = 0; b < m1; b++) for (let a = 0; a < m1; a++) {
    const x = a * g - half, y = b * g - half, z = c * g - half
    let m = 1e18
    for (let i = 0; i < K; i++) { const o = 3 * i, dx = x - P[o], dy = y - P[o + 1], dz = z - P[o + 2], d2 = dx * dx + dy * dy + dz * dz; if (d2 < m) m = d2 }
    coarse[a + m1 * (b + m1 * c)] = Math.sqrt(m)
  }
  const last = new Float64Array(2)
  let lx = 0, ly = 0, lz = 0, lb = 1e9
  const field: Field = (x, y, z) => {
    // Une distance ne croît pas plus vite que le déplacement : la réponse précédente borne
    // celle-ci (le mailleur avance pas à pas). Et au-delà de `reach`, rien n'a à être exact.
    let bound = Math.min(reach, lb + Math.sqrt((x - lx) * (x - lx) + (y - ly) * (y - ly) + (z - lz) * (z - lz)) + 1e-9)
    let best = 1e9
    lx = x; ly = y; lz = z
    const list = Math.abs(x) < half && Math.abs(y) < half && Math.abs(z) < half ? cells[ci(x) + n * (ci(y) + n * ci(z))] : undefined
    if (list) for (let q = 0; q < list.length; q++) {
      const i = list[q], o = 3 * i
      const vx = x - P[o], vy = y - P[o + 1], vz = z - P[o + 2], tx = T[o], ty = T[o + 1], tz = T[o + 2]
      const along = vx * tx + vy * ty + vz * tz, len = L[i]
      // Un point compte pour le tronçon dont la tranche le contient. Au-delà du bout, il
      // ne compte que s'il est aussi en deçà du tronçon suivant : c'est le coin laissé
      // vide entre deux prismes coupés droit, à l'extérieur d'un virage.
      if (along < 0) continue
      let px = vx, py = vy, pz = vz, u = along / len, r2 = vx * vx + vy * vy + vz * vz - along * along
      const joint = along > len
      if (joint) {
        const o2 = 3 * ((i + 1) % K)
        px = x - P[o + 3]; py = y - P[o + 4]; pz = z - P[o + 5]
        if (px * T[o2] + py * T[o2 + 1] + pz * T[o2 + 2] >= 0) continue
        u = 1; r2 = px * px + py * py + pz * pz
      }
      // La section tient dans un disque : plus loin que cela, ce tronçon ne peut pas gagner.
      const lim = bound + secR
      if (lim < 0 || r2 > lim * lim) continue
      let wx = Wd[o] + (Wd[o + 3] - Wd[o]) * u, wy = Wd[o + 1] + (Wd[o + 4] - Wd[o + 1]) * u, wz = Wd[o + 2] + (Wd[o + 5] - Wd[o + 2]) * u
      const k = wx * tx + wy * ty + wz * tz; wx -= k * tx; wy -= k * ty; wz -= k * tz
      const wl = Math.sqrt(wx * wx + wy * wy + wz * wz) || 1; wx /= wl; wy /= wl; wz /= wl
      let a = px * wx + py * wy + pz * wz, b = px * (ty * wz - tz * wy) + py * (tz * wx - tx * wz) + pz * (tx * wy - ty * wx)
      // RACCORD EN ROTULE : dans ce coin, la section tourne autour du nœud au lieu de
      // s'arrêter net — sinon la bande est fendue à chaque raccord (mesuré : 60 à 3 700 fragments).
      if (joint) { const pl2 = a * a + b * b; if (pl2 > 1e-12) { const g = Math.sqrt(r2 / pl2); a *= g; b *= g } else { a = Math.sqrt(r2); b = 0 } }
      const d = sec(a, b, Om[i])
      if (d < best) { best = d; last[0] = a; last[1] = b; if (d < bound) bound = d }
    }
    if (best < reach) { lb = best; return best }
    lb = 1e9
    const fx = clamp(0, n - 1e-6, (x + half) / g), fy = clamp(0, n - 1e-6, (y + half) / g), fz = clamp(0, n - 1e-6, (z + half) / g)
    const ia = Math.floor(fx), ib = Math.floor(fy), ic = Math.floor(fz), ua = fx - ia, ub = fy - ib, uc = fz - ic, o = ia + m1 * (ib + m1 * ic), sy = m1, sz = m1 * m1
    const c00 = coarse[o] + (coarse[o + 1] - coarse[o]) * ua, c10 = coarse[o + sy] + (coarse[o + sy + 1] - coarse[o + sy]) * ua
    const c01 = coarse[o + sz] + (coarse[o + sz + 1] - coarse[o + sz]) * ua, c11 = coarse[o + sz + sy] + (coarse[o + sz + sy + 1] - coarse[o + sz + sy]) * ua
    const c0 = c00 + (c10 - c00) * ub, c1 = c01 + (c11 - c01) * ub
    return Math.max(reach, c0 + (c1 - c0) * uc - secR)
  }
  return { field, last }
}
/** A band of half-width W and half-thickness t with round edges ; t = W makes it a disc. */
/** `om` = how fast the section turns along the curve. A band that turns is a helicoid :
 *  measured across it, it is thinner than in the cross-section by the slope a·om — a wide
 *  ribbon twisted eight times fell below the cell and crumbled (76 fragments). The section
 *  thickens to make up for it. */
const stadium = (W: number, t: number) => (a: number, b: number, om: number) => { const q = Math.max(Math.abs(a) - (W - t), 0); return Math.sqrt(q * q + (b * b) / (1 + a * a * om * om)) - t }
/** A regular polygon of M sides and circumradius Rc, corners slightly rounded. */
function polygon(M: number, Rc: number, round: number) {
  const sect = TAU / M, r0 = clamp(0.012, 0.45 * Rc * Math.cos(Math.PI / M), round), ri = Rc * Math.cos(Math.PI / M) - r0, he = ri * Math.tan(Math.PI / M)
  return (a: number, b: number) => {
    const rr = Math.hypot(a, b)
    let an = Math.atan2(b, a); an -= sect * Math.round(an / sect)
    const px = rr * Math.cos(an) - ri, py = Math.abs(rr * Math.sin(an)) - he
    return Math.hypot(Math.max(px, 0), Math.max(py, 0)) + Math.min(px, 0) - r0
  }
}
/** Faces of a swept band : the edge, then one face or the other when it has two. */
const bandPart = (sw: { field: Field; last: Float64Array }, W: number, t: number, two: boolean): Field => (x, y, z) => {
  sw.field(x, y, z)
  return Math.abs(sw.last[0]) > W - 0.9 * t ? 0.2 : two && sw.last[1] < 0 ? -0.2 : 0
}

// ── Ruban de Möbius, anneau prismatique ──────────────────────────────────────────────────
function twistedRing(p: MathParams, floor: number, B: number): MathBuild {
  const M = int(2, 6, p.mathM), tw = int(0, 8, p.mathTwist), R = 0.6, w = clamp(0, 1, p.mathWidth)
  const point = (s: number) => [R * Math.cos(TAU * s), R * Math.sin(TAU * s), 0], normal = () => [0, 0, 1]
  // Une arête qui vrille s'affine comme un ruban : son arrondi grandit avec la pente.
  if (M > 2) { const Rc = 0.12 + 0.2 * w, om = tw / (M * R); return { field: sweep(120, point, normal, (tw * TAU) / M, polygon(M, Rc, 1.2 * floor * Math.hypot(1, Rc * om)), () => Rc, B).field, part: null, wall: true } }
  const W = 0.1 + 0.24 * w, t = clamp(floor, W, floor + (0.09 - floor) * clamp(0, 1, p.mathThick))
  const sw = sweep(120, point, normal, tw * Math.PI, stadium(W, t), (om) => Math.hypot(W, t * Math.hypot(1, W * om)), B)
  return { field: sw.field, part: bandPart(sw, W, t, tw % 2 === 0), wall: true }
}

// ── Nœud torique ─────────────────────────────────────────────────────────────────────────
function torusKnot(p: MathParams, floor: number, B: number): MathBuild {
  let P = int(1, 5, p.mathN), Q = int(1, 9, p.mathM)
  for (let d = Math.min(P, Q); d > 1; d--) if (P % d === 0 && Q % d === 0) { P /= d; Q /= d; break }   // (2, 4) repasse deux fois sur (1, 2)
  const R = 0.5, r2 = 0.22
  const point = (s: number) => { const f = TAU * P * s, q = TAU * Q * s, rho = R + r2 * Math.cos(q); return [rho * Math.cos(f), rho * Math.sin(f), r2 * Math.sin(q)] }
  const normal = (s: number) => { const f = TAU * P * s, q = TAU * Q * s; return [Math.cos(q) * Math.cos(f), Math.cos(q) * Math.sin(f), Math.sin(q)] }
  const len = TAU * Math.hypot(P * R, Q * r2), K = int(96, 420, len / 0.04)
  // Plus petit écart entre deux passages du brin (deux points séparés par plus de 0,6 le
  // long de la courbe) : la largeur s'y arrête, les brins ne se soudent pas.
  const pts: number[][] = []; for (let i = 0; i < K; i++) pts.push(point(i / K))
  const gap = Math.ceil((K * 0.6) / len)
  let sep = 1e9
  for (let i = 0; i < K; i++) for (let j = i + gap; j < K; j++) { if (K - (j - i) < gap) break; const d = Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1], pts[i][2] - pts[j][2]); if (d < sep) sep = d }
  const wMin = Math.max(1.25 * floor, 0.03), wMax = Math.max(wMin, Math.min(0.26, 0.42 * sep))
  const W = wMin + (wMax - wMin) * clamp(0, 1, p.mathWidth), t = clamp(floor, W, floor + (W - floor) * clamp(0, 1, p.mathThick))
  const flat = t < 0.7 * W, tw = int(0, 8, p.mathTwist)
  const sw = sweep(K, point, normal, flat ? tw * Math.PI : 0, stadium(W, t), (om) => Math.hypot(W, t * Math.hypot(1, W * om)), B)
  return { field: sw.field, part: flat ? bandPart(sw, W, t, tw % 2 === 0) : null, wall: true }
}

// ── Surfaces minimales triplement périodiques ────────────────────────────────────────────
/** Where the sphere cuts the lattice, in half-periods added to the radius, per number of cells. */
export const TPMS_CUT: Record<'gyroide' | 'schwarz' | 'diamant', number[]> = { gyroide: [0, -0.2, 0.1, 0], schwarz: [0, 0, 0, 0.1], diamant: [0, 0.1, 0.3, -0.2] }
function minimal(kind: 'gyroide' | 'schwarz' | 'diamant', p: MathParams, floor: number): MathBuild {
  const N = int(1, 4, p.mathN), Rs = 0.86, f = ((N + TPMS_CUT[kind][N - 1]) * Math.PI) / Rs
  // Une nappe ne dépasse pas le douzième de la période : il reste un canal entre deux passages.
  const t = Math.max(floor, Math.min(floor + (0.07 - floor) * clamp(0, 1, p.mathThick), (2 * Rs) / N / 12))
  let g = 0, rr = 0
  const field: Field = (x, y, z) => {
    rr = Math.hypot(x, y, z)
    if (rr > Rs + 0.25) { g = 0; return rr - Rs }
    const sx = Math.sin(f * x), sy = Math.sin(f * y), sz = Math.sin(f * z), cx = Math.cos(f * x), cy = Math.cos(f * y), cz = Math.cos(f * z)
    let gx: number, gy: number, gz: number
    if (kind === 'gyroide') { g = sx * cy + sy * cz + sz * cx; gx = cx * cy - sz * sx; gy = cy * cz - sx * sy; gz = cz * cx - sy * sz }
    else if (kind === 'schwarz') { g = cx + cy + cz; gx = sx; gy = sy; gz = sz }
    else { g = sx * sy * sz + sx * cy * cz + cx * sy * cz + cx * cy * sz; gx = cx * sy * sz + cx * cy * cz - sx * sy * cz - sx * cy * sz; gy = sx * cy * sz - sx * sy * cz + cx * cy * cz - cx * sy * sz; gz = sx * sy * cz - sx * cy * sz - cx * sy * sz + cx * cy * cz }
    return smax(Math.min(1, Math.abs(g) / (f * Math.hypot(gx, gy, gz) + 1e-6)) - t, rr - Rs, 0.02)
  }
  const part: Field = (x, y, z) => { field(x, y, z); return rr > Rs - 0.012 ? 0.2 : g < 0 ? -0.2 : 0 }
  return { field, part, wall: true }
}

// ── Solides de Platon ────────────────────────────────────────────────────────────────────
const PHI = (1 + Math.sqrt(5)) / 2
function faceNormals(k: number): number[][] {
  const signs = (v: number[]) => { let out = [v]; for (let a = 0; a < 3; a++) if (v[a] !== 0) out = out.flatMap((q) => [q, q.map((c, i) => (i === a ? -c : c))]); return out }
  const cyc = (v: number[]) => [v, [v[2], v[0], v[1]], [v[1], v[2], v[0]]].flatMap(signs)
  const raw = k === 1 ? [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]] : k === 2 ? cyc([1, 0, 0]) : k === 3 ? signs([1, 1, 1]) : k === 4 ? cyc([0, 1, PHI]) : [...signs([1, 1, 1]), ...cyc([0, 1 / PHI, PHI])]
  return raw.map((v) => { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l] })
}
function polyhedron(p: MathParams, floor: number): MathBuild {
  const k = int(1, 5, p.mathN), nr = faceNormals(k), F = nr.length
  // rayon de la sphère inscrite, pour des sommets à 0,85 du centre (0,95 pour le tétraèdre, plus menu)
  const h = k === 1 ? 0.95 / 3 : 0.85 / (k < 4 ? Math.sqrt(3) : 1.2584)
  const open = clamp(0, 1, p.mathWidth)
  if (open <= 0.02) {
    // Maximum adouci des plans des faces : les arêtes sont arrondies, la grille les rend nettes.
    const beta = 40
    const d = new Float64Array(F)
    return { field: (x, y, z) => { let m = -1e9; for (let i = 0; i < F; i++) { const v = nr[i][0] * x + nr[i][1] * y + nr[i][2] * z - h; d[i] = v; if (v > m) m = v } let s = 0; for (let i = 0; i < F; i++) s += Math.exp(beta * (d[i] - m)); return m + Math.log(s) / beta }, part: null, wall: false }
  }
  // CAGE : chaque arête est la droite où les deux faces les plus proches se coupent.
  // Au-delà d'un sommet les tubes continuent en s'écartant, et leur partie commune finit
  // en aiguille (un grain par sommet du tétraèdre, mesuré) : une sphère les arase.
  let c = -1
  for (let i = 0; i < F; i++) for (let j = i + 1; j < F; j++) { const q = nr[i][0] * nr[j][0] + nr[i][1] * nr[j][1] + nr[i][2] * nr[j][2]; if (q < 0.999 && q > c) c = q }
  const rs = Math.max(1.3 * floor, 0.14 - 0.11 * open), k2 = 1 / (1 - c * c), cut = (k === 1 ? 0.95 : 0.85) + 0.6 * rs
  return { field: (x, y, z) => { let d1 = -1e9, d2 = -1e9; for (let i = 0; i < F; i++) { const d = nr[i][0] * x + nr[i][1] * y + nr[i][2] * z - h; if (d > d1) { d2 = d1; d1 = d } else if (d > d2) d2 = d } return Math.max(Math.sqrt(Math.max(0, (d1 * d1 + d2 * d2 - 2 * c * d1 * d2) * k2)) - rs, Math.sqrt(x * x + y * y + z * z) - cut) }, part: null, wall: true }
}

/** The body of a mathematical form. `bound` is the half-size of the meshing cube. */
export function mathParts(form: MathForm, p: MathParams, bound: number): MathBuild {
  // Rien de plus fin qu'une maille et demie : la demi-épaisseur suit la résolution.
  const floor = Math.max(0.016, 0.8 * ((2 * bound) / Math.max(24, p.res)))
  switch (form) {
    case 'selles': return saddleRing(p, floor)
    case 'mobius': return twistedRing(p, floor, bound)
    case 'noeud': return torusKnot(p, floor, bound)
    case 'polyedre': return polyhedron(p, floor)
    default: return minimal(form, p, floor)
  }
}
