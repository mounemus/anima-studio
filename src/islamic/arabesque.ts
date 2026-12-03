// Arabesques végétales islamiques (rinceaux, « islimi ») : générateur pur, déterministe, sans DOM.
// Une volute mère en spirale porte des feuilles en demi-palmette (rumi), se ramifie en volutes filles
// de sens inverse (même tangente au point de départ) et finit par un fleuron. Le motif, calculé à
// l'échelle 1 puis ajusté à son domaine, est répété par symétrie (miroir, tapis, rosace, frise).
// Sortie : polygones fermés à plat [x0, y0, x1, y1, ...], aire signée > 0 (remplissage « nonzero »).

export type Poly = number[]
export type ArabesqueSym = 'miroir' | 'tapis' | 'rosace' | 'frise'
export interface ArabesqueParams {
  seed: number; sym: ArabesqueSym; n: number; tours: number; depth: number
  branches: number; leaves: number; leafSize: number; stem: number; flower: number
}
type V = [number, number]
type Rect = [number, number, number, number]
type Fn = (x: number, y: number) => V
/** Volute : centre, rayon de départ, angle de départ, sens (±1), tours. */
export interface Vol { c: V; r0: number; a0: number; s: number; T: number }

export const ARABESQUE_LIMITS: Record<Exclude<keyof ArabesqueParams, 'sym' | 'seed'>, [number, number]> = {
  n: [1, 16], tours: [0.8, 2.5], depth: [1, 3], branches: [1, 3], leaves: [0, 8],
  leafSize: [0.2, 1], stem: [0.03, 0.14], flower: [0, 8],
}
export const ARABESQUE_DEFAULTS: ArabesqueParams = {
  seed: 1, sym: 'miroir', n: 3, tours: 1.5, depth: 2, branches: 2, leaves: 4, leafSize: 0.6, stem: 0.09, flower: 5,
}
const SYMS: ArabesqueSym[] = ['miroir', 'tapis', 'rosace', 'frise']
const INTS = new Set(['n', 'depth', 'branches', 'leaves', 'flower'])
const TAU = Math.PI * 2
const CAP = 18000 // plafond de polygones en sortie : on simplifie le motif au-delà

export function sanitiseArabesque(raw: unknown): ArabesqueParams {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const out = { ...ARABESQUE_DEFAULTS }
  const num = (k: string): number | undefined => {
    const v = Object.hasOwn(o, k) ? o[k] : undefined
    return typeof v === 'number' && Number.isFinite(v) ? v : undefined
  }
  const seed = num('seed')
  if (seed !== undefined) out.seed = Math.round(seed) | 0
  for (const [k, [lo, hi]] of Object.entries(ARABESQUE_LIMITS)) {
    const v = num(k)
    if (v === undefined) continue
    const x = Math.min(hi, Math.max(lo, v))
    ;(out as Record<string, unknown>)[k] = INTS.has(k) ? Math.round(x) : x
  }
  const sym = Object.hasOwn(o, 'sym') ? o.sym : undefined
  if (typeof sym === 'string' && (SYMS as string[]).includes(sym)) out.sym = sym as ArabesqueSym
  return out
}

function mulberry32(a: number): () => number {
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Aire signée (formule du lacet). */
export function polyArea(p: Poly): number {
  let a = 0
  for (let i = 0, n = p.length; i < n; i += 2) {
    const j = (i + 2) % n
    a += p[i] * p[j + 1] - p[j] * p[i + 1]
  }
  return a / 2
}

/** Point, tangente unitaire (sens de parcours) et rayon d'une volute à t ∈ [0, 1]. */
export function volutePoint(v: Vol, t: number) {
  const r = v.r0 * (1 - 0.86 * t), th = v.a0 + v.s * TAU * v.T * t
  const co = Math.cos(th), si = Math.sin(th), dr = -0.86 * v.r0, dth = v.s * TAU * v.T
  const tx = dr * co - r * dth * si, ty = dr * si + r * dth * co, l = Math.hypot(tx, ty) || 1
  return { x: v.c[0] + r * co, y: v.c[1] + r * si, tx: tx / l, ty: ty / l, r }
}

/** Volute fille au point t de la mère : rayon f·r(t), sens opposé, même tangente au départ. */
export function childOf(m: Vol, t: number, f: number): Vol {
  const P = volutePoint(m, t), rf = P.r * f, s = -m.s
  // la tangente d'une spirale fait l'angle beta avec son rayon : on en tire l'angle de départ exact
  const beta = Math.atan2(s * TAU * m.T, -0.86)
  const a0 = Math.atan2(P.ty, P.tx) - beta
  return { c: [P.x - rf * Math.cos(a0), P.y - rf * Math.sin(a0)], r0: rf, a0, s, T: m.T }
}

/** Tige : un seul polygone, bord gauche à l'aller, bord droit au retour. */
function stem(v: Vol, k: number): Poly {
  const N = Math.max(24, Math.ceil(32 * v.T)), A: number[] = [], B: number[] = []
  for (let i = 0; i <= N; i++) {
    const t = i / N, P = volutePoint(v, t), hw = (k * v.r0 * (1 - 0.7 * t)) / 2
    A.push(P.x - P.ty * hw, P.y + P.tx * hw)
    B.push(P.x + P.ty * hw, P.y - P.tx * hw)
  }
  return A.concat(rev(B))
}

/** Goutte à axe courbé (cap a0 → a1), longueur L, largeur relative wk. */
function leaf(x: number, y: number, a0: number, a1: number, L: number, wk: number): Poly {
  const N = 16, A: number[] = [], B: number[] = []
  let px = x, py = y
  for (let i = 0; i <= N; i++) {
    const u = i / N, th = a0 + (a1 - a0) * u
    if (i > 0) { const tm = a0 + (a1 - a0) * (u - 0.5 / N); px += (Math.cos(tm) * L) / N; py += (Math.sin(tm) * L) / N }
    const hw = 0.21 * L * wk * Math.sin(Math.PI * u) ** 0.8 * (1 - 0.35 * u)
    A.push(px - Math.sin(th) * hw, py + Math.cos(th) * hw)
    B.push(px + Math.sin(th) * hw, py - Math.cos(th) * hw)
  }
  const o = A.slice()
  for (let i = N - 1; i >= 1; i--) o.push(B[2 * i], B[2 * i + 1])
  return o
}

function rev(q: number[]): number[] {
  const o: number[] = []
  for (let i = q.length - 2; i >= 0; i -= 2) o.push(q[i], q[i + 1])
  return o
}

function grow(p: ArabesqueParams, rnd: () => number, v: Vol, level: number, out: Poly[]): void {
  out.push(stem(v, p.stem))
  for (let i = 0; i < p.leaves; i++) {
    const P = volutePoint(v, 0.12 + (0.73 * (i + 0.5)) / p.leaves)
    // côté extérieur : celui de la normale qui s'éloigne du centre
    const sg = -P.ty * (P.x - v.c[0]) + P.tx * (P.y - v.c[1]) >= 0 ? 1 : -1
    const a = Math.atan2(P.ty, P.tx), d = ((35 + 20 * rnd()) * Math.PI * sg) / 180
    out.push(leaf(P.x, P.y, a + d, a - 0.35 * d, p.leafSize * 0.95 * P.r * (0.8 + 0.2 * (i % 2) + 0.15 * rnd()), 1.35))
  }
  if (level < p.depth) {
    for (let j = 0; j < p.branches; j++) {
      const t = 0.15 + (0.45 * (j + 0.5)) / p.branches
      grow(p, rnd, childOf(v, t, 0.5 + 0.12 * rnd()), level + 1, out)
    }
  }
  if (p.flower >= 3) {
    const E = volutePoint(v, 1), a0 = rnd() * TAU
    for (let k = 0; k < p.flower; k++) {
      const a = a0 + (TAU * k) / p.flower
      out.push(leaf(E.x, E.y, a, a, 0.16 * v.r0, 1.5))
    }
    const d: number[] = []
    for (let k = 0; k < 12; k++) d.push(E.x + 0.04 * v.r0 * Math.cos((TAU * k) / 12), E.y + 0.04 * v.r0 * Math.sin((TAU * k) / 12))
    out.push(d)
  }
}

/**
 * Motif à l'échelle 1 : un rinceau de `m` volutes en chaîne. Chaque volute lance la suivante tôt (après 70° d'arc),
 * de sens opposé et de même taille : la tige ondule et une volute s'enroule dans chaque creux. Axe ramené sur +x.
 */
function motif(p: ArabesqueParams, k: number, m: number): Poly[] {
  const rnd = mulberry32((p.seed | 0) + Math.imul(k + 1, 0x9e3779b1))
  const out: Poly[] = [], tc = 70 / (360 * p.tours)
  let v: Vol = { c: [0, 0], r0: 1, a0: rnd() * TAU, s: rnd() < 0.5 ? -1 : 1, T: p.tours }
  const first = volutePoint(v, 0)
  let last = first
  for (let i = 0; i < m; i++) {
    last = volutePoint(v, 0)
    grow(p, rnd, v, 0, out)
    if (i < m - 1) v = childOf(v, tc, 1 / (1 - 0.86 * tc))
  }
  if (m < 2) return out
  const a = -Math.atan2(last.y - first.y, last.x - first.x), co = Math.cos(a), si = Math.sin(a)
  return out.map((q) => q.map((_, i) => (i % 2 ? q[i - 1] * si + q[i] * co : q[i] * co - q[i + 1] * si)))
}

/** Nombre de volutes d'une chaîne pour un domaine `long` × `short` (une volute seule est à peu près carrée). */
const chain = (long: number, short: number) => Math.max(1, Math.min(8, Math.round(((long / short) * 3.4 - 3) / 1.15 + 1)))

/** Met le motif en place sans le déformer : même échelle dans les deux sens, centré, couché ou debout selon le rectangle. */
function place(ps: Poly[], [x0, y0, x1, y1]: Rect): Poly[] {
  const box = (qs: Poly[]) => {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity
    for (const q of qs) for (let i = 0; i < q.length; i += 2) { a = Math.min(a, q[i]); c = Math.max(c, q[i]); b = Math.min(b, q[i + 1]); d = Math.max(d, q[i + 1]) }
    return [a, b, c, d]
  }
  let [a, b, c, d] = box(ps)
  if ((c - a > d - b) !== (x1 - x0 > y1 - y0)) { ps = ps.map((q) => q.map((_, i) => (i % 2 ? q[i - 1] : -q[i + 1]))); [a, b, c, d] = box(ps) }   // quart de tour
  const k = Math.min((x1 - x0) / (c - a || 1), (y1 - y0) / (d - b || 1)), ox = (x0 + x1) / 2 - ((a + c) / 2) * k, oy = (y0 + y1) / 2 - ((b + d) / 2) * k
  return ps.map((q) => q.map((v, i) => (i % 2 ? oy : ox) + v * k))
}

/** Motif ajusté ; si les copies dépasseraient CAP polygones, on retire d'abord le détail le plus fin. */
function fit(p: ArabesqueParams, k: number, copies: number, r: Rect): Poly[] {
  const q = { ...p }, w = r[2] - r[0], h = r[3] - r[1], m = chain(Math.max(w, h), Math.min(w, h))
  for (;;) {
    const mo = motif(q, k, m)
    if (mo.length * copies <= CAP) return place(mo, r)
    if (q.leaves > 2) q.leaves = Math.ceil(q.leaves / 2)
    else if (q.flower) q.flower = 0
    else if (q.depth > 1) q.depth--
    else if (q.branches > 1) q.branches--
    else if (q.leaves > 0) q.leaves = 0
    else return place(mo, r)
  }
}

/** Polygones dans la boîte [0, w] × [0, h] (y vers le bas, mêmes unités que w et h). */
export function arabesque(raw: ArabesqueParams, w: number, h: number): Poly[] {
  const p = sanitiseArabesque(raw)
  if (!(w > 0 && h > 0)) return []
  const out: Poly[] = []
  const add = (ps: Poly[], f: Fn) => {
    for (const q of ps) {
      const o = new Array<number>(q.length)
      for (let i = 0; i < q.length; i += 2) { const [x, y] = f(q[i], q[i + 1]); o[i] = x; o[i + 1] = y }
      out.push(o)
    }
  }
  if (p.sym === 'miroir') {
    const rs: Rect[] = h / w > 1.4 ? [[0, 0, w / 2, h / 2], [0, h / 2, w / 2, h]] : [[0, 0, w / 2, h]]
    rs.forEach((r, k) => {
      const m = fit(p, k, rs.length * 2, r)
      add(m, (x, y) => [x, y])
      add(m, (x, y) => [w - x, y])
    })
  } else if (p.sym === 'tapis') {
    const s = w / Math.min(6, p.n), nx = Math.ceil(w / s - 1e-9), ny = Math.ceil(h / s - 1e-9)
    const m = fit(p, 0, nx * ny * 4, [0, 0, s / 2, s / 2])
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < ny; j++) {
        for (const fx of [0, 1]) for (const fy of [0, 1]) add(m, (x, y) => [i * s + (fx ? s - x : x), j * s + (fy ? s - y : y)])
      }
    }
  } else if (p.sym === 'frise') {
    const n = Math.min(6, p.n), m = w / n, hb = Math.min(h, 0.9 * m), y0 = (h - hb) / 2
    const mot = fit(p, 0, n, [0, 0, m, hb])
    for (let i = 0; i < n; i++) add(mot, (x, y) => [i * m + x, y0 + (i % 2 ? hb - y : y)])
  } else {
    const n = Math.max(4, p.n), a = Math.PI / n, R = 0.48 * Math.min(w, h)
    const mot = fit(p, 0, 2 * n, [0.14 * R, 0.02 * R, R, Math.max(0.4 * R, 0.7 * R * Math.tan(a))])
    // Cœur : une rosette de n pétales, pour que le centre ne reste pas vide.
    for (let k = 0; k < n; k++) out.push(leaf(w / 2, h / 2, 2 * a * k + a, 2 * a * k + a, 0.15 * R, 1.6))
    for (let k = 0; k < n; k++) {
      const co = Math.cos(2 * a * k), si = Math.sin(2 * a * k)
      for (const fy of [1, -1]) add(mot, (x, y) => [w / 2 + x * co - fy * y * si, h / 2 + x * si + fy * y * co])
    }
  }
  return out.map((q) => (polyArea(q) < 0 ? rev(q) : q))
}
