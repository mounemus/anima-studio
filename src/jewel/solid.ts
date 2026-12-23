/**
 * UbJewel — du plan de pièce au métal. Chaque volume du plan est une distance signée écrite dans une grille en
 * millimètres (seulement autour de lui), réunie aux autres par une union adoucie : les traits qui se touchent se
 * soudent avec un congé, comme une cire. Les logements de pierres sont ensuite creusés, les griffes posées, puis
 * la surface est tirée par marching cubes à sommets partagés (topologie exacte, pas de soudure par distance).
 * Mesures faites sur le résultat : volume, pièces séparées, épaisseur traversée en chaque point.
 */
import { EDGE_TABLE, TRI_TABLE, EDGE_CORNER, CORNER } from '../morpho/marching'
import { distanceMap } from './strokes'
import { place, ell, CULASSE, type Plan, type Op, type OpTrait, type OpSiege, type OpCharniere, type OpRelief, type Section, type Surf, type V3 } from './model'

export interface Stats { volume: number; parts: [number, number, number]; pieces: number; tris: number; box: [number, number, number]; voxel: number; ms: number; mince: number; sousSeuil: number; fermes: boolean }
export interface Built { pos: Float32Array; nrm: Float32Array; idx: Uint32Array; own: Uint8Array; ep: Float32Array; piece: Uint8Array; stats: Stats }

const FAR = 1e3
const ell2 = (u: number, v: number, a: number, b: number) => { const k0 = Math.hypot(u / a, v / b); if (k0 < 1e-9) return -Math.min(a, b); return (k0 * (k0 - 1)) / Math.hypot(u / (a * a), v / (b * b)) }
/** Distance signée à la section d'un trait : u en travers (demi-largeur w), v vers le dehors (demi-épaisseur h). */
/** `u0` : l'abscisse non arrondie, pour une gorge qui doit filer droit au-delà du bout d'un segment. */
export function section(s: Section, u: number, v: number, w: number, h: number, u0 = u): number {
  if (s === 'asym') { const c = 0.4 * w, us = u - c; return Math.max(ell2(Math.abs(us), v + h, us > 0 ? w - c : w + c, 2 * h), -(v + h)) }   // sommet déporté d'un côté
  u = Math.abs(u)
  if (s === 'concave') {                                                         // gorge creusée dans le dessus, lèvres adoucies (une lèvre vive sort striée)
    const g = 0.55 * h, R = (w * w + g * g) / (2 * g), a = section('plat', u, v, w, h), b = R - Math.hypot(u0, v - h - R + g), k = 0.6 * h, q = Math.max(k - Math.abs(a - b), 0) / k
    return Math.max(a, b) + q * q * k * 0.25
  }
  if (s === 'fil') return Math.hypot(u, v) - w
  if (s === 'ovale') return ell2(u, v, w, h)
  if (s === 'plat') { const c = Math.min(w, h) * 0.4, qx = u - w + c, qy = Math.abs(v) - h + c; return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - c }
  const y = v + h
  if (s === 'bombe') return Math.max(ell2(u, y, w, 2 * h), -y)
  return Math.max(-y, ((u / w + y / (2 * h) - 1) * (2 * w * h)) / Math.hypot(w, 2 * h))
}
/** Distance signée à un polygone [x, y, …] (négative dedans). */
function poly(c: number[], x: number, y: number): number {
  let d = Infinity, s = 1
  for (let i = 0, n = c.length, j = n - 2; i < n; j = i, i += 2) {
    const ex = c[j] - c[i], ey = c[j + 1] - c[i + 1], wx = x - c[i], wy = y - c[i + 1], t = Math.min(1, Math.max(0, (wx * ex + wy * ey) / (ex * ex + ey * ey || 1e-12)))
    d = Math.min(d, (wx - ex * t) ** 2 + (wy - ey * t) ** 2)
    const a = y >= c[i + 1], b = y < c[j + 1], e = ex * wy > ey * wx
    if ((a && b && e) || (!a && !b && !e)) s = -s
  }
  return s * Math.sqrt(d)
}

/** Repères d'un trait dans l'espace : 13 nombres par point (position, travers, dehors, demi-largeur, demi-épaisseur,
 *  puis la part du virage qui se fait dans le plan du ruban et celle qui se fait hors de ce plan). */
const ST = 13
function frames(S: Surf, o: OpTrait): Float64Array {
  const n = o.p.length / 6, F = new Float64Array(n * ST), P: ReturnType<typeof place>[] = []
  for (let i = 0; i < n; i++) P.push(place(S, o.p[i * 6], o.p[i * 6 + 1], o.p[i * 6 + 2]))
  for (let i = 0; i < n; i++) {
    const a = P[o.closed ? (i + n - 1) % n : Math.max(0, i - 1)].o, b = P[o.closed ? (i + 1) % n : Math.min(n - 1, i + 1)].o, N0 = P[i].az
    let tx = b[0] - a[0], ty = b[1] - a[1], tz = b[2] - a[2]
    const tl = Math.hypot(tx, ty, tz)
    if (tl < 1e-9) { tx = P[i].ax[0]; ty = P[i].ax[1]; tz = P[i].ax[2] } else { tx /= tl; ty /= tl; tz /= tl }
    let bx = N0[1] * tz - N0[2] * ty, by = N0[2] * tx - N0[0] * tz, bz = N0[0] * ty - N0[1] * tx
    const bl = Math.hypot(bx, by, bz) || 1; bx /= bl; by /= bl; bz /= bl
    const nx = ty * bz - tz * by, ny = tz * bx - tx * bz, nz = tx * by - ty * bx, tw = o.p[i * 6 + 5], c = Math.cos(tw), s = Math.sin(tw), k = i * ST
    F[k] = P[i].o[0]; F[k + 1] = P[i].o[1]; F[k + 2] = P[i].o[2]
    F[k + 3] = bx * c + nx * s; F[k + 4] = by * c + ny * s; F[k + 5] = bz * c + nz * s
    F[k + 6] = nx * c - bx * s; F[k + 7] = ny * c - by * s; F[k + 8] = nz * c - bz * s
    F[k + 9] = o.p[i * 6 + 3]; F[k + 10] = o.p[i * 6 + 4]; F[k + 11] = 1
    if (n > 2 && (o.closed || (i > 0 && i < n - 1))) {
      const q = P[i].o, d0 = [q[0] - a[0], q[1] - a[1], q[2] - a[2]], d1 = [b[0] - q[0], b[1] - q[1], b[2] - q[2]], l0 = Math.hypot(...d0) || 1, l1 = Math.hypot(...d1) || 1
      const cx = d1[0] / l1 - d0[0] / l0, cy = d1[1] / l1 - d0[1] / l0, cz = d1[2] / l1 - d0[2] / l0, cb = Math.abs(cx * F[k + 3] + cy * F[k + 4] + cz * F[k + 5]), cn = Math.abs(cx * F[k + 6] + cy * F[k + 7] + cz * F[k + 8]), cl = Math.hypot(cb, cn)
      if (cl > 1e-6) { F[k + 11] = cb / cl; F[k + 12] = cn / cl }
    }
  }
  return F
}

/** Le bandeau d'une bague ou d'un bracelet : un trait plat qui fait le tour. */
const bande = (S: Surf, H: number, E: number, demi: number): OpTrait => {
  const tour = demi === Infinity || demi * 2 >= S.C - 0.01, L = tour ? S.C : 2 * demi, n = Math.max(24, Math.ceil(L / 0.5)), p: number[] = []
  for (let i = 0; i < (tour ? n : n + 1); i++) p.push(-L / 2 + (L * i) / n, 0, E / 2, H / 2, E / 2, 0)
  return { k: 'trait', g: 0, own: 1, p, closed: tour, sec: 'plat' }
}

/** Taille de maille pour un nombre de cases visé, sans jamais dépasser la moitié de la plus fine section. */
export function maille(plan: Plan, cases: number): number {
  const b = boite(plan, 0), v = (b[3] - b[0]) * (b[4] - b[1]) * (b[5] - b[2])
  return Math.max(0.06, Math.cbrt(v / cases))
}
function boite(plan: Plan, pad: number): number[] {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], S = plan.surf
  const add = (o: V3, r: number, plat = false) => { for (let i = 0; i < (plat ? 2 : 3); i++) { b[i] = Math.min(b[i], o[i] - r - pad); b[i + 3] = Math.max(b[i + 3], o[i] + r + pad) } }
  for (const o of plan.ops) {
    if (o.k === 'trait') for (let i = 0; i < o.p.length; i += 6) {
      const q = place(S, o.p[i], o.p[i + 1], o.p[i + 2]).o, r = Math.max(o.p[i + 3], o.p[i + 4] * 1.05)
      const plat = !S.rond && !o.p[i + 5]
      add(q, r, plat)
      if (plat) { b[2] = Math.min(b[2], q[2] - o.p[i + 4] * 1.05 - pad - S.galbe * 0.2); b[5] = Math.max(b[5], q[2] + o.p[i + 4] * 1.05 + pad) }   // à plat, sans torsion : la profondeur est l'épaisseur, pas la largeur
    }
    else if (o.k === 'fil') for (let i = 0; i < o.p.length; i += 4) add(o.monde ? [o.p[i], o.p[i + 1], o.p[i + 2]] : place(S, o.p[i], o.p[i + 1], o.p[i + 2]).o, o.p[i + 3])
    else if (o.k === 'bande') { const t = bande(S, o.H, o.E, o.demi); for (let i = 0; i < t.p.length; i += 6) add(place(S, t.p[i], t.p[i + 1], t.p[i + 2]).o, Math.max(o.H / 2, o.E)) }
    else if (o.k === 'plaque') { add([-o.a, -o.b, o.z - S.galbe], o.h); add([o.a, o.b, o.z], o.h) }
    else if (o.k === 'charniere') add(o.o, o.H / 2 + o.rc + 1)
    else if (o.k === 'relief') { add([-(o.w * o.px) / 2, -(o.h * o.px) / 2, -o.base / 2], 0); add([(o.w * o.px) / 2, (o.h * o.px) / 2, o.base / 2 + o.haut], 0) }
    else add(o.o, o.d * 0.9 + o.paroi + o.bas * 0.5)
  }
  if (b[0] === Infinity) return [-1, -1, -1, 1, 1, 1]
  return b
}

export function build(plan: Plan, voxel: number, seuil = 0.8, progress?: (t: number) => void): Built {
  const t0 = performance.now(), S = plan.surf, k = Math.max(0.02, plan.adouci * 0.7), pad = 2.5 * voxel + k
  const bb = boite(plan, pad), nx = Math.ceil((bb[3] - bb[0]) / voxel) + 1, ny = Math.ceil((bb[4] - bb[1]) / voxel) + 1, nz = Math.ceil((bb[5] - bb[2]) / voxel) + 1, nxy = nx * ny, N = nxy * nz
  if (N > 26e6) throw new Error('Pièce trop grande pour cette finesse : choisir une qualité plus basse.')
  const main = new Float32Array(N).fill(FAR), cur = new Float32Array(N).fill(FAR), owner = new Uint8Array(N), x0 = bb[0], y0 = bb[1], z0 = bb[2]
  let g0 = [nx, ny, nz, -1, -1, -1]
  const range = (lo: number[], hi: number[]) => {
    const r = [Math.max(0, Math.floor((lo[0] - x0) / voxel)), Math.max(0, Math.floor((lo[1] - y0) / voxel)), Math.max(0, Math.floor((lo[2] - z0) / voxel)), Math.min(nx - 1, Math.ceil((hi[0] - x0) / voxel)), Math.min(ny - 1, Math.ceil((hi[1] - y0) / voxel)), Math.min(nz - 1, Math.ceil((hi[2] - z0) / voxel))]
    for (let i = 0; i < 3; i++) { g0[i] = Math.min(g0[i], r[i]); g0[i + 3] = Math.max(g0[i + 3], r[i + 3]) }
    return r
  }
  const trait = (o: OpTrait) => {
    const F = frames(S, o), n = F.length / ST, sec = o.sec
    const last = n === 1 ? 1 : o.closed ? n : n - 1
    for (let a = 0, b = 1; a < last; a = b) {
      // Un trait large et presque droit n'a pas besoin de tous ses points : on saute tant que le pas reste petit devant la largeur.
      b = a + 1
      if (n > 2) { const ux = F[(b % n) * ST] - F[a * ST], uy = F[(b % n) * ST + 1] - F[a * ST + 1], uz = F[(b % n) * ST + 2] - F[a * ST + 2], ul = Math.hypot(ux, uy, uz) || 1
        while (b < last) { const c = ((b + 1) % n) * ST, q = (b % n) * ST, vx = F[c] - F[q], vy = F[c + 1] - F[q + 1], vz = F[c + 2] - F[q + 2], vl = Math.hypot(vx, vy, vz) || 1; if (Math.hypot(F[c] - F[a * ST], F[c + 1] - F[a * ST + 1], F[c + 2] - F[a * ST + 2]) > 0.4 * Math.min(F[a * ST + 9], F[c + 9]) || (ux * vx + uy * vy + uz * vz) / (ul * vl) < 0.99985) break; b++ } }
      const A = a * ST, B = (b % n) * ST, ax = F[A], ay = F[A + 1], az = F[A + 2], dx = F[B] - ax, dy = F[B + 1] - ay, dz = F[B + 2] - az, L2 = dx * dx + dy * dy + dz * dz, inv = L2 > 1e-12 ? 1 / L2 : 0, L = Math.sqrt(L2)
      // Sens du trait : celui du segment, ou pour un point seul la perpendiculaire à son repère.
      let tx = dx / (L || 1), ty = dy / (L || 1), tz = dz / (L || 1)
      if (!inv) { tx = F[A + 4] * F[A + 8] - F[A + 5] * F[A + 7]; ty = F[A + 5] * F[A + 6] - F[A + 3] * F[A + 8]; tz = F[A + 3] * F[A + 7] - F[A + 4] * F[A + 6] }
      // Le segment est courbé comme l'arc qu'il remplace (flèche tirée des tangentes à ses deux bouts) : sans cela,
      // un bandeau poli garde une cassure de quelques degrés à chaque point et se lit comme moleté.
      const tg = (K: number, i: number) => F[K + 3 + ((i + 1) % 3)] * F[K + 6 + ((i + 2) % 3)] - F[K + 3 + ((i + 2) % 3)] * F[K + 6 + ((i + 1) % 3)]
      const bwx = inv ? (L / 2) * (tg(A, 0) - tg(B, 0)) : 0, bwy = inv ? (L / 2) * (tg(A, 1) - tg(B, 1)) : 0, bwz = inv ? (L / 2) * (tg(A, 2) - tg(B, 2)) : 0
      const m = Math.max(F[A + 9], F[B + 9], F[A + 10] * 1.05, F[B + 10] * 1.05) + pad
      const r = range([Math.min(ax, ax + dx) - m, Math.min(ay, ay + dy) - m, Math.min(az, az + dz) - m], [Math.max(ax, ax + dx) + m, Math.max(ay, ay + dy) + m, Math.max(az, az + dz) + m])
      for (let kz = r[2]; kz <= r[5]; kz++) { const z = z0 + kz * voxel - az; for (let j = r[1]; j <= r[4]; j++) { const y = y0 + j * voxel - ay; let q = kz * nxy + j * nx + r[0]; for (let i = r[0]; i <= r[3]; i++, q++) {
        const x = x0 + i * voxel - ax, t = Math.min(1, Math.max(0, (x * dx + y * dy + z * dz) * inv)), s = 1 - t, bow = t * s, rx = x - t * dx - bow * bwx, ry = y - t * dy - bow * bwy, rz = z - t * dz - bow * bwz
        const u = rx * (F[A + 3] * s + F[B + 3] * t) + ry * (F[A + 4] * s + F[B + 4] * t) + rz * (F[A + 5] * s + F[B + 5] * t), v = rx * (F[A + 6] * s + F[B + 6] * t) + ry * (F[A + 7] * s + F[B + 7] * t) + rz * (F[A + 8] * s + F[B + 8] * t), al = rx * tx + ry * ty + rz * tz
        // Au-delà d'un bout de segment, la section tourne autour de l'axe du virage : dans le plan du ruban (arrondi d'un
        // coude ou d'un bout libre) ou hors du plan (ruban enroulé sur une bague). Sans cette distinction, un bandeau large
        // déborde en disque sur ses voisins et sort bombé.
        const E = t < 0.5 ? A : B, ab = al * F[E + 11], an = al * F[E + 12]
        const d = section(sec, an ? Math.hypot(u, ab) : Math.hypot(u, al), an ? (v < 0 ? -Math.hypot(v, an) : Math.hypot(v, an)) : v, F[A + 9] * s + F[B + 9] * t, F[A + 10] * s + F[B + 10] * t, u)
        if (d < cur[q]) cur[q] = d
      } } }
    }
  }
  const fil = (p: number[], monde: boolean) => {
    const P: number[] = []
    for (let i = 0; i < p.length; i += 4) { const o = monde ? [p[i], p[i + 1], p[i + 2]] : place(S, p[i], p[i + 1], p[i + 2]).o; P.push(o[0], o[1], o[2], p[i + 3]) }
    for (let a = 0; a + 4 < P.length; a += 4) {
      const ax = P[a], ay = P[a + 1], az = P[a + 2], dx = P[a + 4] - ax, dy = P[a + 5] - ay, dz = P[a + 6] - az, inv = 1 / (dx * dx + dy * dy + dz * dz || 1e-12), ra = P[a + 3], rb = P[a + 7], m = Math.max(ra, rb) + pad
      const r = range([Math.min(ax, ax + dx) - m, Math.min(ay, ay + dy) - m, Math.min(az, az + dz) - m], [Math.max(ax, ax + dx) + m, Math.max(ay, ay + dy) + m, Math.max(az, az + dz) + m])
      for (let kz = r[2]; kz <= r[5]; kz++) { const z = z0 + kz * voxel - az; for (let j = r[1]; j <= r[4]; j++) { const y = y0 + j * voxel - ay; let q = kz * nxy + j * nx + r[0]; for (let i = r[0]; i <= r[3]; i++, q++) {
        const x = x0 + i * voxel - ax, t = Math.min(1, Math.max(0, (x * dx + y * dy + z * dz) * inv)), d = Math.hypot(x - t * dx, y - t * dy, z - t * dz) - (ra + (rb - ra) * t)
        if (d < cur[q]) cur[q] = d
      } } }
    }
  }
  /** Sur chaque case autour d'un siège : (u, v, w) dans le repère de la pierre. */
  const autour = (o: OpSiege, f: (q: number, u: number, v: number, w: number) => void) => {
    let R = 0; for (let i = 0; i < o.c.length; i += 2) R = Math.max(R, Math.hypot(o.c[i], o.c[i + 1]))
    const m = R + o.jeu + o.paroi + pad + Math.max(o.bas, o.d) * 0.6, r = range([o.o[0] - m, o.o[1] - m, o.o[2] - m], [o.o[0] + m, o.o[1] + m, o.o[2] + m])
    for (let kz = r[2]; kz <= r[5]; kz++) for (let j = r[1]; j <= r[4]; j++) { let q = kz * nxy + j * nx + r[0]; for (let i = r[0]; i <= r[3]; i++, q++) {
      const x = x0 + i * voxel - o.o[0], y = y0 + j * voxel - o.o[1], z = z0 + kz * voxel - o.o[2]
      f(q, x * o.ax[0] + y * o.ax[1] + z * o.ax[2], x * o.ay[0] + y * o.ay[1] + z * o.ay[2], x * o.az[0] + y * o.az[1] + z * o.az[2])
    } }
  }
  const HAUT = { clos: 0.07, demi: 0.07, griffes: -0.1, grain: -0.02, siege: -0.02, rail: 0.07 }
  const collier = (o: OpSiege) => { autour(o, (q, u, v, w) => {
    if (o.serti === 'rail') return                                              // le métal du rail est celui du ruban ou du bandeau
    let d = Math.max(poly(o.c, u, v) - o.jeu - o.paroi, w - HAUT[o.serti] * o.d, -o.bas - w)
    if (o.serti === 'demi') d = Math.max(d, Math.min(0.2 * o.d - Math.abs(u), w + 0.06 * o.d))     // ouvert devant et derrière, au-dessus de la portée
    if (d < cur[q]) cur[q] = d
  }) }
  const loge = (o: OpSiege) => { autour(o, (q, u, v, w) => {
    if (w > 0.75 * o.d) return
    if (o.serti === 'rail' && w > 0.04 * o.d) return                            // au-dessus du rondiste, seule la gorge (plus étroite que la pierre) est ouverte
    const pd = poly(o.c, u, v), cav = w > 0 ? pd - o.jeu : Math.min(pd - o.jeu - (w / (2 * CULASSE)) * 0.92, pd + 0.25 * o.d)   // portée conique sous le rondiste, puis perçage à jour
    if (-cav > main[q]) main[q] = -cav
  }) }
  /** Encoche de la griffe ou du grain : la pierre y pose son rondiste (un quart à un tiers de l'épaisseur de la griffe). */
  const encoche = (o: OpSiege) => autour(o, (q, u, v, w) => {
    if (w > 0.3 * o.d || w < -0.2 * o.d) return
    const cav = poly(o.c, u, v) - o.jeu * 0.5 + (w > 0 ? w * 1.4 : (-w / (2 * CULASSE)) * 0.92)
    if (-cav > main[q]) main[q] = -cav
  })
  const repere = (o: { o: V3; ax: V3; ay: V3; az: V3 }, m: number, f: (q: number, u: number, v: number, w: number) => void) => {
    const r = range([o.o[0] - m, o.o[1] - m, o.o[2] - m], [o.o[0] + m, o.o[1] + m, o.o[2] + m])
    for (let kz = r[2]; kz <= r[5]; kz++) for (let j = r[1]; j <= r[4]; j++) { let q = kz * nxy + j * nx + r[0]; for (let i = r[0]; i <= r[3]; i++, q++) {
      const x = x0 + i * voxel - o.o[0], y = y0 + j * voxel - o.o[1], z = z0 + kz * voxel - o.o[2]
      f(q, x * o.ax[0] + y * o.ax[1] + z * o.ax[2], x * o.ay[0] + y * o.ay[1] + z * o.ay[2], x * o.az[0] + y * o.az[1] + z * o.az[2])
    } }
  }
  const charnon = (o: OpCharniere) => repere(o, o.H / 2 + o.rc + pad, (q, u, v, w) => { const d = Math.max(Math.hypot(u, w) - o.rc, Math.abs(v) - o.H / 2); if (d < cur[q]) cur[q] = d })
  /** La fente qui sépare les deux moitiés : un plan, qui contourne chaque charnon du côté de la moitié d'en face.
   *  Jeu et goupille ne descendent pas sous une maille et demie, sinon la grille les referme. */
  const fente = (o: OpCharniere) => { const gp = Math.max(o.gap, 1.7 * voxel), pn = Math.max(o.pin, 1.5 * voxel); repere(o, o.H / 2 + 3 * o.rc + 2, (q, u, v, w) => {
    const rho = Math.hypot(u, w), t = (v / o.H + 0.5) * o.n, j = Math.min(o.n - 1, Math.max(0, Math.floor(t))), s = j % 2 ? -1 : 1, b = Math.round(t)
    let cav = Math.min(rho - pn, rho > o.rc + gp ? Math.abs(u) - gp / 2 : Math.max(o.rc - rho, -s * u))
    if (b >= 1 && b <= o.n - 1) cav = Math.min(cav, Math.max(Math.abs(t - b) * (o.H / o.n) - gp / 2, rho - o.rc - gp))
    if (-cav > main[q]) main[q] = -cav
  }) }
  /** Bas-relief : la silhouette (distance signée dans le plan), un dos plat, un dessus qui suit la carte de hauteurs. */
  const relief = (o: OpRelief) => {
    const W = o.w + 4, H = o.h + 4, on = new Uint8Array(W * H), off = new Uint8Array(W * H), z = new Float32Array(W * H)
    for (let y = 0; y < o.h; y++) for (let x = 0; x < o.w; x++) { const v = o.d[y * o.w + x], i = (y + 2) * W + x + 2; if (v) { on[i] = 1; z[i] = (v - 1) / 254 } }
    // Ouverture : ce qui est plus fin que deux mailles et demie s'émietterait ; on le retire, et l'on ne garde qu'un bloc.
    {
      const r = Math.max(1, (1.25 * voxel) / o.px), d0 = distanceMap(on, W, H), coeur = new Uint8Array(W * H), id = new Int32Array(W * H).fill(-1), pile: number[] = []
      for (let i = 0; i < coeur.length; i++) coeur[i] = d0[i] > r ? 1 : 0
      let best = -1, bestA = 0, n = 0
      for (let s0 = 0; s0 < coeur.length; s0++) { if (!coeur[s0] || id[s0] >= 0) continue; let a = 0; id[s0] = n; pile.push(s0); while (pile.length) { const q = pile.pop()!; a++; for (const t of [q - 1, q + 1, q - W, q + W]) if (coeur[t] && id[t] < 0) { id[t] = n; pile.push(t) } } if (a > bestA) { bestA = a; best = n } n++ }
      if (best >= 0) { const loin = new Uint8Array(W * H); for (let i = 0; i < loin.length; i++) loin[i] = id[i] === best ? 0 : 1; const dc = distanceMap(loin, W, H); for (let i = 0; i < on.length; i++) if (on[i] && dc[i] > r + 0.75) { on[i] = 0; z[i] = 0 } }
    }
    for (let i = 0; i < on.length; i++) off[i] = on[i] ? 0 : 1
    const din = distanceMap(on, W, H), dout = distanceMap(off, W, H), sd = new Float32Array(W * H)
    for (let i = 0; i < sd.length; i++) sd[i] = (on[i] ? 0.5 - din[i] : dout[i] - 0.5) * o.px
    // Deux passes de flou sur la distance : le contour d'une grille de cases cesse d'être en marches d'escalier.
    for (let tour = 0; tour < 2; tour++) { const c = sd.slice(); for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const i = y * W + x; sd[i] = (c[i] * 4 + (c[i - 1] + c[i + 1] + c[i - W] + c[i + W]) * 2 + c[i - W - 1] + c[i - W + 1] + c[i + W - 1] + c[i + W + 1]) / 16 } }
    const bil = (a: Float32Array, u: number, v: number) => { const x = Math.min(W - 2, Math.max(0, Math.floor(u))), y = Math.min(H - 2, Math.max(0, Math.floor(v))), tx = Math.min(1, Math.max(0, u - x)), ty = Math.min(1, Math.max(0, v - y)), i = y * W + x; return (a[i] * (1 - tx) + a[i + 1] * tx) * (1 - ty) + (a[i + W] * (1 - tx) + a[i + W + 1] * tx) * ty }
    const r = range([-(o.w * o.px) / 2 - pad, -(o.h * o.px) / 2 - pad, -o.base / 2 - pad], [(o.w * o.px) / 2 + pad, (o.h * o.px) / 2 + pad, o.base / 2 + o.haut + pad])
    for (let j = r[1]; j <= r[4]; j++) for (let i = r[0]; i <= r[3]; i++) {
      const u = (x0 + i * voxel) / o.px + o.w / 2 + 1.5, v = o.h / 2 - (y0 + j * voxel) / o.px + 1.5, s = bil(sd, u, v)
      if (s > pad) continue
      const e = Math.max(0, -s), t = o.bord > 0 ? Math.min(1, e / o.bord) : 1, rond = Math.sqrt(1 - (1 - t) * (1 - t)), top = -o.base / 2 + o.base * rond + o.haut * bil(z, u, v) * t
      for (let kz = r[2]; kz <= r[5]; kz++) { const q = kz * nxy + j * nx + i, zz = z0 + kz * voxel, d = Math.max(s, zz - top, -o.base / 2 - zz); if (d < cur[q]) cur[q] = d }
    }
  }
  const merge = (own: number, creuse: boolean) => {
    if (g0[3] < 0) return
    for (let kz = g0[2]; kz <= g0[5]; kz++) for (let j = g0[1]; j <= g0[4]; j++) { let q = kz * nxy + j * nx + g0[0]; for (let i = g0[0]; i <= g0[3]; i++, q++) {
      const c = cur[q]
      if (c >= FAR) continue
      cur[q] = FAR
      const m = main[q]
      if (creuse) { if (-c > m) main[q] = -c; continue }
      if (c < m) owner[q] = own
      const h = Math.max(k - Math.abs(c - m), 0) / k
      main[q] = Math.min(c, m) - h * h * k * 0.25
    } }
    g0 = [nx, ny, nz, -1, -1, -1]
  }
  const pose = (ops: Op[], t1: number, t2: number) => {
    for (let i = 0; i < ops.length; i++) {
      const o = ops[i]
      if (o.k === 'trait') trait(o); else if (o.k === 'fil') fil(o.p, !!o.monde); else if (o.k === 'bande') trait(bande(S, o.H, o.E, o.demi)); else if (o.k === 'siege') collier(o); else if (o.k === 'charniere') charnon(o); else if (o.k === 'relief') relief(o)
      else {
        const kg = S.galbe / (S.R * S.R), r = range([-o.a - pad, -o.b - pad, o.z - o.h - S.galbe - pad], [o.a + pad, o.b + pad, o.z + o.h + pad]), mn = Math.min(o.a, o.b)
        for (let kz = r[2]; kz <= r[5]; kz++) for (let j = r[1]; j <= r[4]; j++) { let q = kz * nxy + j * nx + r[0]; for (let ii = r[0]; ii <= r[3]; ii++, q++) {
          const x = x0 + ii * voxel, y = y0 + j * voxel, z = z0 + kz * voxel + kg * (x * x + y * y)
          cur[q] = Math.min(cur[q], Math.max(((Math.abs(x / o.a) ** o.e + Math.abs(y / o.b) ** o.e) ** (1 / o.e) - 1) * mn, Math.abs(z - o.z) - o.h))
        } }
      }
      if (i + 1 === ops.length || ops[i + 1].g !== o.g) merge(o.own, o.k === 'trait' && !!o.creux)
      progress?.(t1 + ((t2 - t1) * (i + 1)) / ops.length)
    }
  }
  const creux = (o: Op) => o.k === 'trait' && !!o.creux, fin = (o: Op) => o.k === 'fil' && !!o.fin
  pose(plan.ops.filter((o) => !creux(o) && !fin(o)), 0, 0.55)
  pose(plan.ops.filter(creux), 0.55, 0.58)
  for (const o of plan.ops) if (o.k === 'siege') loge(o)
  pose(plan.ops.filter(fin), 0.58, 0.62)
  for (const o of plan.ops) { if (o.k === 'siege' && (o.serti === 'griffes' || o.serti === 'grain')) encoche(o); else if (o.k === 'charniere') fente(o) }

  // ── surface ──
  const pos: number[] = [], idx: number[] = [], own: number[] = [], seen = new Map<number, number>(), c8 = new Float32Array(8), eid = new Int32Array(12)
  const off = CORNER.map((c) => c[0] + c[1] * nx + c[2] * nxy)
  let inside = 0; const part = [0, 0, 0]
  for (let q = 0; q < N; q++) if (main[q] < 0) { inside++; part[owner[q]]++ }
  for (let kz = 0; kz < nz - 1; kz++) { if (kz % 16 === 0) progress?.(0.62 + (0.2 * kz) / nz); for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const q = kz * nxy + j * nx + i
    let ci = 0
    for (let c = 0; c < 8; c++) { const v = main[q + off[c]]; c8[c] = v; if (v < 0) ci |= 1 << c }
    const edges = EDGE_TABLE[ci]
    if (!edges) continue
    for (let e = 0; e < 12; e++) if (edges & (1 << e)) {
      const [a, b] = EDGE_CORNER[e], ca = CORNER[a], cb = CORNER[b], lo = q + Math.min(off[a], off[b]), key = lo * 3 + (ca[0] !== cb[0] ? 0 : ca[1] !== cb[1] ? 1 : 2)
      let id = seen.get(key)
      if (id === undefined) {
        const va = c8[a], vb = c8[b], t = Math.abs(vb - va) < 1e-12 ? 0.5 : -va / (vb - va)
        id = pos.length / 3; seen.set(key, id)
        pos.push(x0 + (i + ca[0] + (cb[0] - ca[0]) * t) * voxel, y0 + (j + ca[1] + (cb[1] - ca[1]) * t) * voxel, z0 + (kz + ca[2] + (cb[2] - ca[2]) * t) * voxel)
        own.push(owner[q + (va < 0 ? off[a] : off[b])])
      }
      eid[e] = id
    }
    const tri = TRI_TABLE[ci]
    for (let t = 0; t < tri.length; t += 3) idx.push(eid[tri[t]], eid[tri[t + 2]], eid[tri[t + 1]])     // retourné : faces vers le dehors
  } }
  const P = new Float32Array(pos), I = new Uint32Array(idx), nv = P.length / 3
  // ── mesures ──
  let vol = 0
  for (let t = 0; t < I.length; t += 3) { const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3; vol += P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) + P[a + 1] * (P[b + 2] * P[c] - P[b] * P[c + 2]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]) }
  vol = Math.abs(vol) / 6
  const par = new Int32Array(nv).map((_, i) => i), find = (x: number) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x] } return x }
  for (let t = 0; t < I.length; t += 3) { const a = find(I[t]), b = find(I[t + 1]), c = find(I[t + 2]); par[b] = a; par[find(c)] = a }
  const size = new Map<number, number>(); for (let i = 0; i < nv; i++) { const r = find(i); size.set(r, (size.get(r) ?? 0) + 1) }
  // Les poches closes (peau tournée vers le dedans) ne sont pas des pièces : on compte les peaux de volume positif.
  const sv = new Map<number, number>()
  for (let t = 0; t < I.length; t += 3) { const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3, r = find(I[t]); sv.set(r, (sv.get(r) ?? 0) + P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) + P[a + 1] * (P[b + 2] * P[c] - P[b] * P[c + 2]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c])) }
  const sign = Math.sign([...sv.values()].reduce((a, b) => a + b, 0)) || 1, skins = [...sv.entries()].filter(([, v]) => v * sign > 0).sort((a, b) => b[1] * sign - a[1] * sign), mainSkin = skins[0]?.[0]
  const piece = new Uint8Array(nv); for (let i = 0; i < nv; i++) { const r = find(i); piece[i] = r === mainSkin || (sv.get(r) ?? 0) * sign <= 0 ? 0 : 1 }
  let fermes = true
  { const m = new Map<number, number>(); for (let t = 0; t < I.length; t += 3) for (let e = 0; e < 3; e++) { const a = I[t + e], b = I[t + ((e + 1) % 3)], kk = a < b ? a * nv + b : b * nv + a; m.set(kk, (m.get(kk) ?? 0) + 1) } for (const c of m.values()) if (c !== 2) { fermes = false; break } }
  // Épaisseur traversée : depuis chaque sommet, droit vers le dedans, jusqu'à ressortir.
  progress?.(0.85)
  const val = (x: number, y: number, z: number) => {
    const fx = (x - x0) / voxel, fy = (y - y0) / voxel, fz = (z - z0) / voxel, i = Math.floor(fx), j = Math.floor(fy), kk = Math.floor(fz)
    if (i < 0 || j < 0 || kk < 0 || i >= nx - 1 || j >= ny - 1 || kk >= nz - 1) return FAR
    const u = fx - i, v = fy - j, w = fz - kk, q = kk * nxy + j * nx + i
    return ((main[q] * (1 - u) + main[q + 1] * u) * (1 - v) + (main[q + nx] * (1 - u) + main[q + nx + 1] * u) * v) * (1 - w) + ((main[q + nxy] * (1 - u) + main[q + nxy + 1] * u) * (1 - v) + (main[q + nxy + nx] * (1 - u) + main[q + nxy + nx + 1] * u) * v) * w
  }
  // Les normales viennent du champ de distance, pas des facettes : le poli d'une grande surface reste lisse.
  const diff = (q: number, step: number, i: number, n: number) => { const lo = i > 0 ? main[q - step] : FAR, hi = i < n - 1 ? main[q + step] : FAR, c = main[q]; return lo < FAR / 2 && hi < FAR / 2 ? (hi - lo) / 2 : hi < FAR / 2 ? hi - c : lo < FAR / 2 ? c - lo : 0 }
  const ep = new Float32Array(nv), nrm = new Float32Array(nv * 3), st = voxel * 0.7, MAXE = 4, hist: number[] = []
  for (let i = 0; i < nv; i++) {
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2]
    // Pente aux huit nœuds voisins (différences centrées d'une maille), puis mélange : continue d'une case à l'autre.
    const fx = (x - x0) / voxel, fy = (y - y0) / voxel, fz = (z - z0) / voxel, ci = Math.min(nx - 2, Math.max(0, Math.floor(fx))), cj = Math.min(ny - 2, Math.max(0, Math.floor(fy))), ck = Math.min(nz - 2, Math.max(0, Math.floor(fz))), tu = fx - ci, tv = fy - cj, tw = fz - ck
    let gx = 0, gy = 0, gz = 0
    for (let c = 0; c < 8; c++) {
      const a = c & 1, bq = (c >> 1) & 1, cq = c >> 2, w = (a ? tu : 1 - tu) * (bq ? tv : 1 - tv) * (cq ? tw : 1 - tw), q = (ck + cq) * nxy + (cj + bq) * nx + ci + a
      gx += w * diff(q, 1, ci + a, nx); gy += w * diff(q, nx, cj + bq, ny); gz += w * diff(q, nxy, ck + cq, nz)
    }
    // Sur une paroi plus mince que deux mailles (serti, griffe), les différences centrées s'annulent : pente locale à la place.
    if (Math.hypot(gx, gy, gz) < 0.55) { const e = voxel * 0.6; gx = val(x + e, y, z) - val(x - e, y, z); gy = val(x, y + e, z) - val(x, y - e, z); gz = val(x, y, z + e) - val(x, y, z - e) }
    const gl = Math.hypot(gx, gy, gz) || 1; gx /= -gl; gy /= -gl; gz /= -gl       // vers le dedans
    nrm[i * 3] = -gx; nrm[i * 3 + 1] = -gy; nrm[i * 3 + 2] = -gz
    let d = st * 2, prev = -1
    for (; d < MAXE; d += st) { const v = val(x + gx * d, y + gy * d, z + gz * d); if (v >= 0) { d -= st * (v / (v - prev || 1)); break } prev = v }
    ep[i] = Math.min(MAXE, d)
    if ((i & 3) === 0) hist.push(ep[i])
  }
  hist.sort((a, b) => a - b)
  let sous = 0; for (let i = 0; i < nv; i++) if (ep[i] < seuil) sous++
  progress?.(1)
  const scale = inside ? vol / inside : 0
  return { pos: P, nrm, idx: I, own: Uint8Array.from(own), ep, piece, stats: { volume: vol, parts: [part[0] * scale, part[1] * scale, part[2] * scale], pieces: skins.length, tris: I.length / 3, box: [bb[3] - bb[0] - 2 * pad, bb[4] - bb[1] - 2 * pad, bb[5] - bb[2] - 2 * pad], voxel, ms: performance.now() - t0, mince: hist.length ? hist[Math.floor(hist.length * 0.02)] : 0, sousSeuil: nv ? sous / nv : 0, fermes } }
}
void ell
