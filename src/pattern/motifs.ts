/**
 * Atelier Motifs — le calcul, sans affichage. Un style rend une maille : ses formes et ses deux vecteurs de période
 * (A horizontal, B quelconque), en unités du motif, y vers le bas. `place` la répète dans le panneau (mm) et la déforme.
 * Rien n'est repris des gravures d'Escher : seulement ses procédés (pavage par déformation des bords, solides
 * impossibles, métamorphose, spirale conforme, limite du cercle).
 */
import { galets, meandres } from './blobs'

export type P2 = [number, number]
/** Couleur : ≥ 0 dans la palette, sinon une des trois couleurs fixes. */
export const FOND = -1, TRAIT = -2, BLANC = -3
/** `w` : tracé de cette largeur (sinon forme pleine). `bande` : ruban, dont le contour n'est pas dessiné (ses bouts se raccordent). */
export interface Shape { pts: number[]; c: number; w?: number; bande?: boolean }
export interface Cell { shapes: Shape[]; A: P2; B: P2 }

export const SYMS = ['glisse', 'quart', 'tiers', 'demi', 'reflet'] as const
export type Sym = (typeof SYMS)[number]
export interface Creature { sym: Sym; lisse: boolean; bords: P2[][]; yeux: [number, number, number][]; traits: P2[][] }
export const DEFORMS = ['plat', 'spirale', 'bulle', 'vague'] as const
export type Deform = (typeof DEFORMS)[number]
export const DECORS = ['aucun', 'lisere', 'pois', 'grille'] as const
export type Decor = (typeof DECORS)[number]

export interface Params {
  style: string; seed: number; module: number; rotation: number; contour: number; largeur: number; hauteur: number
  epais: number; brins: number; melange: number; croix: number; coupes: number; coeurs: boolean
  desordre: number; niveaux: number; jeu: number; creature: Creature; morphe: 'non' | 'x' | 'y' | 'centre'
  hp: number; hq: number; figure: 'poissons' | 'triangles'; decor: Decor
  deform: Deform; force: number; tours: number; bras: number
  fond: string; trait: string; couleurs: string[]
}

export function rng(seed: number) { let s = (seed >>> 0) || 1; return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
const S3 = Math.sqrt(3), H3 = S3 / 2, TAU = Math.PI * 2
const mod = (a: number, n: number) => ((a % n) + n) % n
const rot = (x: number, y: number, a: number): P2 => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]
const flat = (l: P2[]) => l.flatMap((p) => p)

/** Ruban de largeur `w` autour d'une ligne brisée, bouts prolongés de `ext` pour que deux tronçons voisins se recouvrent. */
function band(line: P2[], w: number, ext = 0.012): number[] {
  const n = line.length, l: P2[] = [], r: P2[] = [], gapAt = (i: number, j: number) => Math.hypot(line[i][0] - line[j][0], line[i][1] - line[j][1])
  for (let i = 0; i < n; i++) {
    // Aux bouts, tangente prise sur trois points : sinon les deux bouts d'un raccord ne sont pas parallèles et laissent un trait.
    const end = (p: P2, q: P2, z: P2): P2 => [4 * q[0] - 3 * p[0] - z[0], 4 * q[1] - 3 * p[1] - z[1]], e3 = n > 2 && Math.abs(i === 0 ? gapAt(0, 1) / gapAt(1, 2) - 1 : i === n - 1 ? gapAt(i, i - 1) / gapAt(i - 1, i - 2) - 1 : 0) < 0.05
    const a: P2 = i === 0 || (i === n - 1 && e3) ? [0, 0] : line[i - 1], b: P2 = i === 0 ? (e3 ? end(line[0], line[1], line[2]) : [line[1][0] - line[0][0], line[1][1] - line[0][1]]) : i === n - 1 ? (e3 ? mul(end(line[i], line[i - 1], line[i - 2]), -1) : line[i]) : line[i + 1], d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    const tx = (b[0] - a[0]) / d, ty = (b[1] - a[1]) / d, e = i === 0 ? -ext : i === n - 1 ? ext : 0
    const x = line[i][0] + tx * e, y = line[i][1] + ty * e
    l.push([x - ty * w / 2, y + tx * w / 2]); r.push([x + ty * w / 2, y - tx * w / 2])
  }
  return flat([...l, ...r.reverse()])
}

/* ───────────── Rubans ───────────── */

/**
 * Tuiles de Truchet sur un tore de N × N tuiles, hexagonales ou carrées. Chaque côté porte `brins` passages ; un brin
 * garde sa couleur d'un bout à l'autre (réunion des tronçons par le point où ils traversent un côté).
 */
function truchet(p: Params, hex: boolean): Cell {
  const R = rng(p.seed), N = 10, sides = hex ? 6 : 4, n = p.brins, w = p.epais / n, gap = 1 / n - w
  const W = hex ? N * 1.5 : N, H = hex ? N * S3 : N
  const off = Array.from({ length: n }, (_, k) => (k - (n - 1) / 2) / n)
  const key = (x: number, y: number) => `${Math.round(mod(x + 1e-6, W) * 1000)},${Math.round(mod(y + 1e-6, H) * 1000)}`
  const parent = new Map<string, string>()
  const find = (k: string): string => { let r = k; while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!; parent.set(k, r); return r }
  type Arc = { line: P2[]; a: string; b: string; ctr: string; c: P2; rad: number }
  type Piece = { arcs: Arc[]; under?: number[] }
  const tiles: { mid: P2; ctr?: number[]; pieces: Piece[] }[] = [], cut = new Set<string>()
  const vert = (cx: number, cy: number, k: number): P2 => { const a = hex ? (k * Math.PI) / 3 : Math.PI / 4 + (k * Math.PI) / 2, r = hex ? 1 : Math.SQRT1_2; return [cx + r * Math.cos(a), cy + r * Math.sin(a)] }
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const cx = hex ? 1.5 * i : i + 0.5, cy = hex ? S3 * (j + (i & 1) / 2) : j + 0.5
    let links: [number, number][], crossed = false
    if (R() < p.croix) { crossed = true; const s = Math.floor(R() * 3); links = !hex ? (R() < 0.5 ? [[0, 2], [1, 3]] : [[1, 3], [0, 2]]) : R() < 0.5 ? [[s, s + 3], [s + 1, s + 4], [s + 2, s + 5]] : [[s, s + 2], [s + 1, s + 4], [s + 3, s + 5]] }
    else if (!hex) { const s = R() < 0.5 ? 0 : 1; links = [[s, s + 1], [s + 2, s + 3]]; if (R() < 0.5) links.reverse() }
    else if (R() < p.melange) { const s = Math.floor(R() * 3); links = [[s, s + 3], [s + 1, s + 2], [s + 4, s + 5]] }
    else { const s = R() < 0.5 ? 0 : 1; links = [[s, s + 1], [s + 2, s + 3], [s + 4, s + 5]] }
    const pieces: Piece[] = []
    links.forEach(([s0, t0], li) => {
      const s = s0 % sides, t = t0 % sides, d = mod(t - s, sides)
      const A = vert(cx, cy, s), B = vert(cx, cy, s + 1), C = vert(cx, cy, t), D = vert(cx, cy, t + 1)
      let trace: (o: number) => { line: P2[]; rad: number }, c: P2 = [cx, cy]
      if (d * 2 === sides) trace = (o) => ({ rad: 0, line: [[A[0] + (B[0] - A[0]) * (0.5 + o), A[1] + (B[1] - A[1]) * (0.5 + o)], [D[0] + (C[0] - D[0]) * (0.5 + o), D[1] + (C[1] - D[1]) * (0.5 + o)]] })
      else {
        // Le centre de l'arc est là où se coupent les droites des deux côtés : le sommet commun, ou le point au-delà du côté sauté.
        const k = d === 1 ? 0 : 1
        c = [B[0] + (B[0] - A[0]) * k, B[1] + (B[1] - A[1]) * k]
        const a0 = Math.atan2(A[1] - c[1], A[0] - c[0]); let da = Math.atan2(D[1] - c[1], D[0] - c[0]) - a0
        while (da > Math.PI) da -= TAU; while (da < -Math.PI) da += TAU
        trace = (o) => { const rad = 0.5 + k + o; return { rad, line: Array.from({ length: 15 }, (_, q) => { const a = a0 + (da * q) / 14; return [c[0] + rad * Math.cos(a), c[1] + rad * Math.sin(a)] as P2 }) } }
      }
      const arcs = off.map((o) => {
        const { line, rad } = trace(o), a = key(...line[0]), b = key(...line[line.length - 1])
        for (const k of [a, b]) if (!parent.has(k)) parent.set(k, k)
        return { line, a, b, rad, c, ctr: `${key(...c)}/${rad.toFixed(3)}` }
      })
      // Un tronçon posé sur un autre est cerné de fond : c'est ce qui fait lire dessus et dessous.
      const under = li > 0 && (crossed || (!hex && n > 1)) ? band(trace(0).line, 2 * (off[n - 1] + w / 2 + gap * 0.4), 0) : undefined
      pieces.push({ arcs, under })
    })
    // Le blanc au milieu d'une tuile à trois arcs : un petit triangle courbe.
    let ctr: number[] | undefined
    if (hex && p.coeurs && !crossed && links[0][1] - links[0][0] === 1) {
      const lim = 0.5 + off[n - 1] + w / 2 + gap * 0.8, vs = [0, 2, 4].map((q) => vert(0, 0, links[0][0] + 1 + q)); ctr = []
      for (let q = 0; q < 48; q++) {
        const a = (q * TAU) / 48; let t = 0.62
        for (const v of vs) { const b = v[0] * Math.cos(a) + v[1] * Math.sin(a), disc = b * b - (1 - lim * lim); if (b > 0 && disc > 0) t = Math.min(t, b - Math.sqrt(disc)) }
        ctr.push(cx + t * Math.cos(a), cy + t * Math.sin(a))
      }
      if (lim > 0.93) ctr = undefined
    }
    tiles.push({ mid: [cx, cy], ctr, pieces })
  }
  for (const k of parent.keys()) if (R() < p.coupes) cut.add(k)
  // Aux coupures, les deux tronçons ne se rejoignent pas : on les nomme différemment.
  let uid = 0
  for (const t of tiles) for (const pc of t.pieces) for (const a of pc.arcs) {
    const ka = cut.has(a.a) ? `x${uid++}` : a.a, kb = cut.has(a.b) ? `x${uid++}` : a.b
    if (!parent.has(ka)) parent.set(ka, ka); if (!parent.has(kb)) parent.set(kb, kb)
    a.a = ka; a.b = kb; parent.set(find(ka), find(kb))
  }
  const comps = new Map<string, { col: number; ctr: Set<string>; n: number; arc: Arc }>()
  for (const t of tiles) for (const pc of t.pieces) for (const a of pc.arcs) {
    const r = find(a.a), c = comps.get(r) ?? { col: Math.floor(R() * 1000), ctr: new Set<string>(), n: 0, arc: a }
    c.ctr.add(a.ctr); c.n++; comps.set(r, c)
  }
  const shapes: Shape[] = []
  for (const t of tiles) {
    if (t.ctr) shapes.push({ pts: t.ctr, c: Math.floor(R() * 1000), bande: true })
    for (const pc of t.pieces) {
      if (pc.under) shapes.push({ pts: pc.under, c: FOND, bande: true })
      for (const a of pc.arcs) {
        let line = a.line; const trim = Math.min(0.2, gap / 2)
        if (a.a[0] === 'x' || a.b[0] === 'x') {                         // bout coupé : raccourci d'un demi-écart
          line = line.map((q) => [...q] as P2)
          const pull = (i: number, j: number) => { const d = Math.hypot(line[j][0] - line[i][0], line[j][1] - line[i][1]) || 1, k = Math.min(0.9, trim / d); line[i] = [line[i][0] + (line[j][0] - line[i][0]) * k, line[i][1] + (line[j][1] - line[i][1]) * k] }
          if (a.a[0] === 'x') pull(0, 1); if (a.b[0] === 'x') pull(line.length - 1, line.length - 2)
        }
        shapes.push({ pts: band(line, w), c: comps.get(find(a.a))!.col, bande: true })
      }
    }
  }
  // Un anneau fermé sur lui-même reçoit une pastille en son centre.
  if (p.coeurs) for (const c of comps.values()) if (c.n === (hex ? 3 : 4) && c.ctr.size === 1 && c.arc.rad < 0.51) {
    const r = c.arc.rad - w / 2 - gap * 0.6
    if (r > 0.03) shapes.push({ pts: disc(c.arc.c[0], c.arc.c[1], r), c: c.col + 1, bande: true })
  }
  return { shapes, A: [W, 0], B: [0, H] }
}
export const disc = (x: number, y: number, r: number, n = 28) => Array.from({ length: n }, (_, i) => [x + r * Math.cos((i * TAU) / n), y + r * Math.sin((i * TAU) / n)]).flat()

/** Labyrinthe de diagonales : chaque case tire un trait d'un coin à l'autre ; les traits qui se touchent ont la même couleur. */
function labyrinthe(p: Params): Cell {
  const R = rng(p.seed), N = 16, par = Array.from({ length: N * N }, (_, i) => i), id = (i: number, j: number) => mod(i, N) + mod(j, N) * N
  const find = (a: number): number => { while (par[a] !== a) a = par[a]; return a }
  const seg: [number, number, number, number][] = []
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const s: [number, number, number, number] = R() < 0.5 ? [i, j, i + 1, j + 1] : [i + 1, j, i, j + 1]; seg.push(s); par[find(id(s[0], s[1]))] = find(id(s[2], s[3])) }
  const col = par.map(() => Math.floor(R() * 1000)), w = p.epais * 0.62, shapes: Shape[] = []
  for (const s of seg) {
    const c = col[find(id(s[0], s[1]))]
    shapes.push({ pts: band([[s[0], s[1]], [s[2], s[3]]], w, 0), c, bande: true }, { pts: disc(s[0], s[1], w / 2, 16), c, bande: true }, { pts: disc(s[2], s[3], w / 2, 16), c, bande: true })
  }
  return { shapes, A: [N, 0], B: [0, N] }
}

/** Vannerie : `niveaux` = combien de brins on saute avant de repasser dessous (1 : toile, 2 et plus : sergé). */
function vannerie(p: Params): Cell {
  const k = Math.max(1, Math.min(4, p.niveaux - 1)), N = 2 * k, w = p.epais * 0.95 + 0.04, m = (1 - w) / 2, shapes: Shape[] = []
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const hz: Shape = { pts: [i - (k > 1 ? 0 : m), j + m, i + 1 + (k > 1 ? 0 : m), j + m, i + 1 + (k > 1 ? 0 : m), j + 1 - m, i - (k > 1 ? 0 : m), j + 1 - m], c: 0 }
    const vt: Shape = { pts: [i + m, j - (k > 1 ? 0 : m), i + 1 - m, j - (k > 1 ? 0 : m), i + 1 - m, j + 1 + (k > 1 ? 0 : m), i + m, j + 1 + (k > 1 ? 0 : m)], c: 1 }
    const over = mod(i + j, N) < k
    // Le brin du dessus d'abord compté : une bande continue tant qu'il reste dessus, coupée là où l'autre passe.
    const top = over ? hz : vt
    if (k > 1) { if (over ? mod(i + j, N) !== 0 : mod(i + j, N) !== k) continue
      const e = m; shapes.push(over ? { pts: [i - e, j + m, i + k + e, j + m, i + k + e, j + 1 - m, i - e, j + 1 - m], c: 0 } : { pts: [i + m, j - e, i + 1 - m, j - e, i + 1 - m, j + k + e, i + m, j + k + e], c: 1 }) } else shapes.push(top)
  }
  return { shapes, A: [N, 0], B: [0, N] }
}

/* ───────────── Isométrie ───────────── */

const U = (deg: number): P2 => [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)]
const sum = (...l: P2[]): P2 => [l.reduce((s, q) => s + q[0], 0), l.reduce((s, q) => s + q[1], 0)]
const mul = (a: P2, k: number): P2 => [a[0] * k, a[1] * k]
const turn = (l: P2[], a: number, o: P2 = [0, 0]) => l.map((q) => { const r = rot(q[0] - o[0], q[1] - o[1], a); return [r[0] + o[0], r[1] + o[1]] as P2 })
const iso = (k: number): Pick<Cell, 'A' | 'B'> => ({ A: [k * S3, 0], B: [k * H3, k * 1.5] })

/** Triades en Y emboîtées : trois chevrons autour d'un centre. */
function triades(p: Params): Cell {
  const a1 = U(210), a2 = U(330), b = U(270), piece: P2[] = [[0, 0], mul(a2, 2), sum(a2, b), b, sum(a1, b), mul(a1, 2)]
  const shapes: Shape[] = [0, 1, 2].map((k) => ({ pts: flat(turn(piece, (k * TAU) / 3)), c: k }))
  if (p.jeu > 0) shapes.push({ pts: flat([0, 1, 2].flatMap((k) => turn([mul(a1, 2), sum(a1, b), b, sum(a2, b)], (k * TAU) / 3))), c: TRAIT, w: p.jeu })
  return { shapes, A: [3 * H3, 1.5], B: [0, 3] }
}
/** Barres isométriques : trois boîtes de 1 × 1 × 2 partent du même coin ; il reste deux petits triangles par maille. */
function briques(p: Params): Cell {
  const a = U(270), r = U(330), l = U(210), shapes: Shape[] = []
  for (let k = 0; k < 3; k++) {
    const f = (pts: P2[], c: number) => shapes.push({ pts: flat(turn(pts, (k * TAU) / 3)), c })
    f([[0, 0], r, sum(r, mul(a, 2)), mul(a, 2)], k); f([[0, 0], l, sum(l, mul(a, 2)), mul(a, 2)], k + 1); f([mul(a, 2), sum(r, mul(a, 2)), mul(a, 3), sum(l, mul(a, 2))], k + 2)
    if (p.jeu > 0) shapes.push({ pts: flat(turn([[0, 0], r, sum(r, mul(a, 2)), mul(a, 3), sum(l, mul(a, 2)), l], (k * TAU) / 3)), c: TRAIT, w: p.jeu })
  }
  return { shapes, A: [4 * H3, 2], B: [0, 4] }
}
/** Une face de cube, découpée en `n` lames. */
function lames(o: P2, u: P2, v: P2, n: number, c: number, out: Shape[]) {
  for (let i = 0; i < n; i++) { const a = sum(o, mul(u, i / n)), b = sum(o, mul(u, (i + 1) / n)); out.push({ pts: flat([a, b, sum(b, v), sum(a, v)]), c: c + (i % 2) * 3 }) }
}
function cubes(p: Params): Cell {
  const shapes: Shape[] = [], n = p.niveaux - 1
  for (let k = 0; k < 3; k++) lames([0, 0], U(30 + 120 * k), U(150 + 120 * k), n, k, shapes)
  return { shapes, ...iso(1) }
}
/**
 * Empilement : un pavage de losanges tiré au hasard, qui se lit comme un tas de cubes. Départ régulier, puis des
 * « retournements » (ajouter ou ôter un cube) ; sur un tore, donc raccordé. `dir` : le voisin avec qui chaque triangle fait un losange.
 */
function empilement(p: Params): Cell {
  const N = 12, R = rng(p.seed), dir = new Uint8Array(N * N), id = (i: number, j: number) => mod(i, N) + mod(j, N) * N
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) if (mod(i - j, 3) === 0) { dir[id(i, j)] = 1; dir[id(i - 1, j)] = 2; dir[id(i, j - 1)] = 0 }
  for (let t = Math.round(p.desordre * N * N * 60); t > 0; t--) {
    const i = Math.floor(R() * N), j = Math.floor(R() * N), a = id(i, j), b = id(i - 1, j), c = id(i, j - 1)
    if (dir[a] === 1 && dir[b] === 2 && dir[c] === 0) { dir[a] = 2; dir[b] = 0; dir[c] = 1 } else if (dir[a] === 2 && dir[b] === 0 && dir[c] === 1) { dir[a] = 1; dir[b] = 2; dir[c] = 0 }
  }
  const at = (i: number, j: number): P2 => [j * H3, i + j / 2], shapes: Shape[] = []   // axes à 60° : les losanges sont les trois faces d'un cube
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const d = dir[id(i, j)], q = d === 0 ? [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)] : d === 1 ? [at(i, j), at(i + 1, j), at(i, j + 1), at(i - 1, j + 1)] : [at(i, j), at(i + 1, j - 1), at(i + 1, j), at(i, j + 1)]
    shapes.push({ pts: flat(q), c: d })
  }
  return { shapes, A: [2 * N * H3, 0], B: [N * H3, N / 2] }
}
/** Triangles impossibles : trois équerres qui se recouvrent en rond, tête en haut puis tête en bas. */
function tribar(p: Params): Cell {
  const s = p.niveaux - 1, L = s + 6, xy = (a: number, b: number): P2 => [a + b / 2, b * H3], shapes: Shape[] = []
  const piece = [xy(0, 0), xy(s + 1, 0), xy(-1, s + 2), xy(-1, s + 3), xy(s + 3, -1), xy(0, -1)], c = xy(s / 3, s / 3), m = xy((L - 4) / 2, (L - 4) / 2)
  for (let k = 0; k < 3; k++) { const q = turn(piece, (k * TAU) / 3, c); shapes.push({ pts: flat(q), c: k }, { pts: flat(turn(q, Math.PI, m)), c: k }) }
  return { shapes, A: [L, 0], B: [L / 2, L * H3] }
}

/* ───────────── Géométrie ───────────── */

const damier = (): Cell => ({ shapes: [0, 1, 2, 3].map((k) => { const x = k & 1, y = k >> 1; return { pts: [x, y, x + 1, y, x + 1, y + 1, x, y + 1], c: x ^ y } }), A: [2, 0], B: [0, 2] })
function chevrons(p: Params): Cell {
  const n = p.niveaux, shapes: Shape[] = []
  for (let k = 0; k < n; k++) shapes.push({ pts: [0, k * 0.6 + 0.8, 1, k * 0.6, 1, k * 0.6 + 0.6, 0, k * 0.6 + 1.4], c: k }, { pts: [1, k * 0.6, 2, k * 0.6 + 0.8, 2, k * 0.6 + 1.4, 1, k * 0.6 + 0.6], c: k })
  return { shapes, A: [2, 0], B: [0, n * 0.6] }
}
const poule = (): Cell => ({ shapes: [{ pts: [0, 0, 4, 0, 4, 4, 0, 4], c: 1, bande: true }, ...[[0, 0, 2, 0, 2, 2, 0, 2], [2, 0, 3, 0, 2, 1], [4, 0, 4, 1, 3, 2, 2, 2], [0, 2, 1, 2, 0, 3], [2, 2, 2, 3, 1, 4, 0, 4]].map((pts) => ({ pts, c: 0 }))], A: [4, 0], B: [0, 4] })
function ecailles(p: Params): Cell {
  const arc = (cx: number, cy: number, a0: number, a1: number) => Array.from({ length: 13 }, (_, i) => { const a = ((a0 + ((a1 - a0) * i) / 12) * Math.PI) / 180; return [cx + Math.cos(a), cy + Math.sin(a)] as P2 })
  const e = [...arc(0, 0, 180, 360), ...arc(1, 1, 270, 180).slice(1), ...arc(-1, 1, 360, 270).slice(1, -1)], shapes: Shape[] = []
  for (const [x, y] of [[0, 0], [1, 1]]) for (let k = 0; k < p.niveaux; k++) { const s = 1 - k / p.niveaux; shapes.push({ pts: flat(e.map((q) => [x + q[0] * s, y + 1 + (q[1] - 1) * s])), c: k + (p.niveaux === 1 ? y : 0) }) }
  return { shapes, A: [2, 0], B: [0, 2] }
}
function asanoha(): Cell {
  const up: P2[] = [[0, 0], [1, 0], [0.5, H3]], g: P2 = [0.5, H3 / 3], shapes: Shape[] = []
  for (let k = 0; k < 3; k++) { const q = [g, up[k], up[(k + 1) % 3]]; shapes.push({ pts: flat(q), c: k }, { pts: flat(turn(q, Math.PI, [0.75, H3 / 2])), c: k }) }
  return { shapes, A: [1, 0], B: [0.5, H3] }
}
function gigognes(p: Params): Cell {
  const shapes: Shape[] = []
  for (let k = 0; k < p.niveaux; k++) for (let f = 0; f < 3; f++) { const s = 1 - k / p.niveaux, a = -90 + 120 * f; shapes.push({ pts: flat([[0, 0], mul(U(a), s), mul(U(a + 60), s), mul(U(a + 120), s)]), c: k + f }) }
  return { shapes, ...iso(1) }
}

/* ───────────── Pavages à la Escher ───────────── */

export const SYM_INFO: Record<Sym, { nom: string; bords: number; aide: string }> = {
  glisse: { nom: 'Glissement', bords: 2, aide: 'Le haut se recopie en bas, la droite à gauche.' },
  quart: { nom: 'Quart de tour', bords: 2, aide: 'Quatre figures tournent autour de deux coins opposés.' },
  tiers: { nom: 'Tiers de tour', bords: 3, aide: 'Trois figures tournent autour d’un coin sur deux d’un hexagone.' },
  demi: { nom: 'Demi-tour', bords: 3, aide: 'Chaque moitié de côté d’un triangle se retourne sur l’autre moitié.' },
  reflet: { nom: 'Reflet glissé', bords: 2, aide: 'Une rangée va à droite, la suivante à gauche.' },
}
const SQ: P2[] = [[0, 0], [1, 0], [1, 1], [0, 1]]
const hexV = (k: number): P2 => U(60 * mod(k, 6))
const TRI: P2[] = [[0, 0], [1, 0], [0.5, H3]]
/** Le segment de base que suit chaque bord libre : c'est le repère de ses points (u le long, v vers l'intérieur de la tuile). */
export function baseEdges(s: Sym): [P2, P2][] {
  if (s === 'tiers') return [[hexV(0), hexV(1)], [hexV(2), hexV(3)], [hexV(4), hexV(5)]]
  if (s === 'demi') return [0, 1, 2].map((k) => [TRI[k], mul(sum(TRI[k], TRI[(k + 1) % 3]), 0.5)] as [P2, P2])
  return [[SQ[0], SQ[1]], [SQ[1], SQ[2]]]
}
export const toWorld = ([P, Q]: [P2, P2], [u, v]: P2): P2 => [P[0] + (Q[0] - P[0]) * u - (Q[1] - P[1]) * v, P[1] + (Q[1] - P[1]) * u + (Q[0] - P[0]) * v]
export const toEdge = ([P, Q]: [P2, P2], [x, y]: P2): P2 => { const dx = Q[0] - P[0], dy = Q[1] - P[1], d = dx * dx + dy * dy, a = x - P[0], b = y - P[1]; return [(a * dx + b * dy) / d, (b * dx - a * dy) / d] }

type Pair = { b: P2; f: P2 }                                             // un point du bord : droit, et déformé
function sample(e: [P2, P2], pts: P2[], lisse: boolean): Pair[] {
  const c: P2[] = [[0, 0], ...pts, [1, 0]], per = 8, n = (c.length - 1) * per, out: Pair[] = []
  for (let i = 0; i <= n; i++) {
    const s = Math.min(c.length - 2, Math.floor(i / per)), t = i / per - s, p1 = c[s], p2 = c[s + 1]
    let q: P2
    if (!lisse) q = [p1[0] + (p2[0] - p1[0]) * t, p1[1] + (p2[1] - p1[1]) * t]
    else { const p0 = c[s - 1] ?? p1, p3 = c[s + 2] ?? p2, h = (k: 0 | 1) => 0.5 * (2 * p1[k] + (p2[k] - p0[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t * t + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t * t * t); q = [h(0), h(1)] }
    out.push({ b: toWorld(e, [i / n, 0]), f: toWorld(e, q) })
  }
  return out
}
/** Contour de la tuile : les bords libres et leurs copies imposées par la symétrie. */
export function outlineOf(cr: Creature): Pair[] {
  const e = baseEdges(cr.sym), C = e.map((x, k) => sample(x, cr.bords[k] ?? [], cr.lisse))
  const map = (l: Pair[], f: (q: P2) => P2) => l.map((q) => ({ b: f(q.b), f: f(q.f) })), rev = (l: Pair[]) => [...l].reverse()
  const about = (o: P2, a: number) => (q: P2): P2 => { const r = rot(q[0] - o[0], q[1] - o[1], a); return [r[0] + o[0], r[1] + o[1]] }
  let parts: Pair[][]
  if (cr.sym === 'glisse') parts = [C[0], C[1], rev(map(C[0], (q) => [q[0], q[1] + 1])), rev(map(C[1], (q) => [q[0] - 1, q[1]]))]
  else if (cr.sym === 'reflet') parts = [C[0], C[1], map(C[0], (q) => [1 - q[0], q[1] + 1]), rev(map(C[1], (q) => [q[0] - 1, q[1]]))]
  else if (cr.sym === 'quart') parts = [C[0], C[1], map(rev(C[1]), about([1, 1], -Math.PI / 2)), rev(map(C[0], about([0, 0], Math.PI / 2)))]
  else if (cr.sym === 'tiers') parts = [C[0], rev(map(C[1], about(hexV(2), TAU / 3))), C[1], rev(map(C[2], about(hexV(4), TAU / 3))), C[2], rev(map(C[0], about(hexV(0), TAU / 3)))]
  else parts = C.flatMap((c, k) => [c, rev(map(c, about(e[k][1], Math.PI)))])
  return parts.flatMap((l) => l.slice(0, -1))
}
/** Le contour de la figure se recoupe-t-il ? (Alors deux voisines se chevauchent.) */
export function crosses(cr: Creature): boolean {
  const o = outlineOf(cr).map((q) => q.f), n = o.length, side = (a: P2, b: P2, c: P2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue
    const a = o[i], b = o[i + 1], c = o[j], d = o[(j + 1) % n]
    if (side(a, b, c) * side(a, b, d) < -1e-12 && side(c, d, a) * side(c, d, b) < -1e-12) return true
  }
  return false
}
/** Où poser les tuiles d'une maille : rotation, reflet, position, couleur. */
function tilesOf(s: Sym): { put: { a: number; flip: boolean; o: P2; c: number }[]; A: P2; B: P2 } {
  const put: { a: number; flip: boolean; o: P2; c: number }[] = []
  if (s === 'tiers') { for (let q = 0; q < 2; q++) for (let j = 0; j < 3; j++) { const c = mod(2 * q + j, 3); put.push({ a: (c * TAU) / 3, flip: false, o: [1.5 * q, S3 * (j + q / 2)], c }) } return { put, A: [3, 0], B: [0, 3 * S3] } }
  if (s === 'demi') return { put: [{ a: 0, flip: false, o: [0, 0], c: 0 }, { a: Math.PI, flip: false, o: [1.5, H3], c: 1 }], A: [1, 0], B: [0.5, H3] }
  if (s === 'quart') for (let r = 0; r < 4; r++) put.push({ a: (r * Math.PI) / 2, flip: false, o: [0, 0], c: r % 2 })
  else for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) put.push({ a: 0, flip: s === 'reflet' && j === 1, o: [i + (s === 'reflet' ? j : 0), j], c: (i + j) % 2 })
  return { put, A: [2, 0], B: [0, 2] }
}
/** `amount` : part de la déformation en chaque point (0 : polygone, 1 : figure). Deux voisines lisent la même valeur sur leur bord commun. */
function creature(p: Params, copies: P2[], amount: (q: P2) => number): Cell {
  const cr = p.creature, out = outlineOf(cr), { put, A, B } = tilesOf(cr.sym), shapes: Shape[] = [], deco: Shape[] = [], lw = 0.022
  for (const o of copies) for (const t of put) {
    const f = (q: P2): P2 => { const r = rot(t.flip ? -q[0] : q[0], q[1], t.a); return [r[0] + t.o[0] + o[0], r[1] + t.o[1] + o[1]] }
    const mid = f(cr.sym === 'tiers' ? [0, 0] : cr.sym === 'demi' ? [0.5, H3 / 3] : [0.5, 0.5]), am = amount(mid)
    shapes.push({ pts: flat(out.map((q) => { const b = f(q.b), e = f(q.f), k = amount(b); return [b[0] + (e[0] - b[0]) * k, b[1] + (e[1] - b[1]) * k] })), c: t.c })
    if (am < 0.6) continue
    for (const l of cr.traits) if (l.length > 1) deco.push({ pts: flat(l.map(f)), c: TRAIT, w: -lw })
    for (const [x, y, r] of cr.yeux) { const [ex, ey] = f([x, y]); deco.push({ pts: disc(ex, ey, r * am, 20), c: BLANC, bande: true }, { pts: disc(ex, ey, r * am * 0.5, 16), c: TRAIT, bande: true }) }
  }
  return { shapes: [...shapes, ...deco], A, B }
}

/* ───────────── Limite du cercle ───────────── */

type Cx = P2
const cm = (a: Cx, b: Cx): Cx => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]], cj = (a: Cx): Cx => [a[0], -a[1]], cd = (a: Cx, b: Cx): Cx => { const d = b[0] * b[0] + b[1] * b[1], q = cm(a, cj(b)); return [q[0] / d, q[1] / d] }
/** Déplacement du disque : z → (a z + b) / (b̄ z + ā). */
interface Mob { a: Cx; b: Cx }
const ap = (m: Mob, z: Cx): Cx => cd(sum(cm(m.a, z), m.b), sum(cm(cj(m.b), z), cj(m.a)))
const comp = (m: Mob, n: Mob): Mob => { const a = sum(cm(m.a, n.a), cm(m.b, cj(n.b))), b = sum(cm(m.a, n.b), cm(m.b, cj(n.a))), k = Math.sqrt(Math.abs(a[0] * a[0] + a[1] * a[1] - b[0] * b[0] - b[1] * b[1])) || 1; return { a: mul(a, 1 / k), b: mul(b, 1 / k) } }
export const hyperbolic = (p: number, q: number) => (p - 2) * (q - 2) > 4
/** Pavage {p, q} du disque de Poincaré, rayon 1 : p figures par polygone, qui rapetissent sans fin vers le bord. */
function limite(p: Params): Shape[] {
  const n = p.hp, q = hyperbolic(n, p.hq) ? p.hq : [3, 4, 5, 6, 7].find((k) => hyperbolic(n, k))!
  const r = Math.sqrt(Math.cos(Math.PI / n + Math.PI / q) / Math.cos(Math.PI / n - Math.PI / q))
  const V = Array.from({ length: n }, (_, k): Cx => mul(U((360 * k) / n - 90), r)), go = (z: Cx): Mob => { const k = 1 / Math.sqrt(1 - z[0] * z[0] - z[1] * z[1]); return { a: [k, 0], b: mul(z, k) } }
  // Milieu hyperbolique d'un côté : sur le rayon du milieu, à la distance où passe la géodésique.
  const cs = Math.cos(Math.PI / n), D = (1 + r * r) / (2 * r * cs), mr = D - Math.sqrt(D * D - 1)
  const M = V.map((_, k): Cx => mul(U((360 * (k + 0.5)) / n - 90), mr)), am = p.figure === 'poissons' ? 0.08 + p.force * 0.3 : 0
  const edges = V.map((v, k) => { const t = go(M[k]), e = ap(go(mul(M[k], -1)), v); return Array.from({ length: 21 }, (_, i): Cx => { const s = 1 - i / 10, w = am * Math.sin(Math.PI * s); return ap(t, [e[0] * s - e[1] * w, e[1] * s + e[0] * w]) }) })
  const arms = V.map((v) => Array.from({ length: 11 }, (_, i): Cx => { const s = i / 10, w = am * 1.1 * Math.sin(Math.PI * s); return [v[0] * s - v[1] * w, v[1] * s + v[0] * w] }))
  const half = M.map((m): Mob => { const t = go(m); return comp(comp(t, { a: [0, 1], b: [0, 0] }), go(mul(m, -1))) })   // demi-tour autour du milieu d'un côté
  const shapes: Shape[] = [], seen = new Set<string>(), deco: Shape[] = []
  let ring: { m: Mob; g: number }[] = [{ m: { a: [1, 0], b: [0, 0] }, g: 0 }]
  const tag = (m: Mob) => { const c = ap(m, [0, 0]); return `${Math.round(c[0] * 4000)},${Math.round(c[1] * 4000)}` }
  const fresh = (m: Mob) => { const c = ap(m, [0, 0]), x = Math.round(c[0] * 4000), y = Math.round(c[1] * 4000); for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) if (seen.has(`${x + i},${y + j}`)) return false; return true }
  seen.add(tag(ring[0].m)); let polys = 0
  while (ring.length && polys < 1400) {
    const next: typeof ring = []
    for (const { m, g } of ring) {
      polys++
      const size = Math.hypot(...sum(ap(m, V[0]), mul(ap(m, V[Math.floor(n / 2)]), -1)))
      for (let k = 0; k < n; k++) {
        const k1 = (k + 1) % n, put = (l: Cx[], c: number) => shapes.push({ pts: flat(l.map((z) => ap(m, z))), c })
        if (p.figure === 'triangles') { put([[0, 0], ...edges[k].slice(0, 11)], 0); put([[0, 0], ...edges[k].slice(10)], 1) }
        else {
          put([...arms[k], ...edges[k].slice(1, -1), ...[...arms[k1]].reverse().slice(0, -1)], k + g)
          if (size > 0.09) { const c = ap(m, sum(mul(V[k], 0.6), mul(M[k], 0.24))), e = size * 0.022; deco.push({ pts: disc(c[0], c[1], e, 18), c: BLANC, bande: true }, { pts: disc(c[0], c[1], e * 0.5, 14), c: TRAIT, bande: true }) }
        }
        const h = comp(m, half[k])
        if (size > 0.022 && fresh(h)) { seen.add(tag(h)); next.push({ m: h, g: g + 1 }) }
      }
    }
    ring = next
  }
  return [...shapes, ...deco]
}

/* ───────────── Catalogue ───────────── */

export const STYLES: Record<string, { nom: string; famille: 'Rubans' | 'Blobs' | 'Isométrie' | 'Escher' | 'Géométrie'; make?: (p: Params) => Cell; regles: (keyof Params)[] }> = {
  hexagones: { nom: 'Rubans hexagonaux', famille: 'Rubans', make: (p) => truchet(p, true), regles: ['seed', 'epais', 'brins', 'melange', 'croix', 'coupes', 'coeurs'] },
  carres: { nom: 'Rubans carrés', famille: 'Rubans', make: (p) => truchet(p, false), regles: ['seed', 'epais', 'brins', 'croix', 'coupes', 'coeurs'] },
  labyrinthe: { nom: 'Labyrinthe', famille: 'Rubans', make: labyrinthe, regles: ['seed', 'epais'] },
  vannerie: { nom: 'Vannerie', famille: 'Rubans', make: vannerie, regles: ['epais', 'niveaux'] },
  meandres: { nom: 'Méandres', famille: 'Blobs', make: (p) => meandres(p), regles: ['seed', 'epais', 'desordre', 'coupes', 'decor'] },
  galets: { nom: 'Galets', famille: 'Blobs', make: (p) => galets(p), regles: ['seed', 'jeu', 'desordre', 'brins', 'decor'] },
  triades: { nom: 'Triades en Y', famille: 'Isométrie', make: triades, regles: ['jeu'] },
  briques: { nom: 'Barres tournantes', famille: 'Isométrie', make: briques, regles: ['jeu'] },
  cubes: { nom: 'Cubes', famille: 'Isométrie', make: cubes, regles: ['niveaux'] },
  empilement: { nom: 'Empilement', famille: 'Isométrie', make: empilement, regles: ['seed', 'desordre'] },
  tribar: { nom: 'Triangles impossibles', famille: 'Isométrie', make: tribar, regles: ['niveaux'] },
  creature: { nom: 'Figures emboîtées', famille: 'Escher', regles: ['creature', 'morphe'] },
  limite: { nom: 'Limite du cercle', famille: 'Escher', regles: ['hp', 'hq', 'figure'] },
  damier: { nom: 'Damier', famille: 'Géométrie', make: damier, regles: [] },
  chevrons: { nom: 'Chevrons', famille: 'Géométrie', make: chevrons, regles: ['niveaux'] },
  poule: { nom: 'Pied-de-poule', famille: 'Géométrie', make: poule, regles: [] },
  ecailles: { nom: 'Écailles', famille: 'Géométrie', make: ecailles, regles: ['niveaux'] },
  asanoha: { nom: 'Feuille de chanvre', famille: 'Géométrie', make: asanoha, regles: [] },
  gigognes: { nom: 'Hexagones gigognes', famille: 'Géométrie', make: gigognes, regles: ['niveaux'] },
}

export const cellOf = (p: Params): Cell => STYLES[p.style].make?.(p) ?? creature(p, [[0, 0]], () => 1)
/** Le motif se répète-t-il à l'identique (condition pour une tuile raccordable) ? */
export const periodic = (p: Params) => p.style !== 'limite' && !(p.style === 'creature' && p.morphe !== 'non')

/** La plus petite tuile rectangulaire raccordable, en unités du motif ; null si la maille n'en a pas de raisonnable. */
export function rectCell(c: Cell): P2 | null {
  // Un vecteur horizontal et un vertical dans le réseau engendré par A et B.
  let W = Infinity, H = Infinity
  for (let i = -6; i <= 6; i++) for (let j = -6; j <= 6; j++) { const x = i * c.A[0] + j * c.B[0], y = i * c.A[1] + j * c.B[1]; if (Math.abs(y) < 1e-6 && x > 1e-6) W = Math.min(W, x); if (Math.abs(x) < 1e-6 && y > 1e-6) H = Math.min(H, y) }
  return isFinite(W) && isFinite(H) ? [W, H] : null
}

export const MAX_SHAPES = 40000
/** Une forme posée dans le panneau, en mm ; `lw` : largeur du tracé, ou grossissement local du contour. */
export interface Placed { pts: number[]; c: number; line: boolean; bande: boolean; lw: number }

const subdivide = (pts: number[], closed: boolean, step: number) => {
  const o: number[] = [], n = pts.length
  for (let i = 0; i < n; i += 2) { o.push(pts[i], pts[i + 1]); if (!closed && i === n - 2) break; const j = (i + 2) % n, dx = pts[j] - pts[i], dy = pts[j + 1] - pts[i + 1], k = Math.ceil(Math.hypot(dx, dy) / step); for (let q = 1; q < k; q++) o.push(pts[i] + (dx * q) / k, pts[i + 1] + (dy * q) / k) }
  return o
}

export function place(p: Params): { shapes: Placed[]; plein: boolean } {
  const { largeur: W, hauteur: H } = p, out: Placed[] = []; let plein = false
  /** Blobs : le quadrillage passe sous toutes les formes, le liseré par-dessus toutes. */
  const ranger = () => { if (STYLES[p.style].famille === 'Blobs' && (p.decor === 'grille' || p.decor === 'lisere')) { const s = p.decor === 'grille' ? -1 : 1; out.sort((x, y) => s * (+x.line - +y.line)) } }
  /** Ajoute une forme si elle touche le panneau. `w` négatif : ligne ouverte. */
  const add = (s: Shape, f: (x: number, y: number) => P2, k: number, step: number) => {
    const line = s.w !== undefined, src = step ? subdivide(s.pts, !line || s.w! > 0, step) : s.pts, pts = new Array<number>(src.length)
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (let i = 0; i < src.length; i += 2) { const [x, y] = f(src[i], src[i + 1]); pts[i] = x; pts[i + 1] = y; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
    const m = (line ? Math.abs(s.w!) * k : p.contour) + 1
    if (x1 < -m || y1 < -m || x0 > W + m || y0 > H + m) return
    if (out.length >= MAX_SHAPES) { plein = true; return }
    if (line && s.w! > 0) pts.push(pts[0], pts[1])
    out.push({ pts, c: s.c, line, bande: !!s.bande, lw: line ? Math.abs(s.w!) * k : k })
  }
  const a = (p.rotation * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a), M = p.module
  if (p.style === 'limite') {
    const R = Math.min(W, H) * 0.48
    for (const s of limite(p)) { const q = Math.hypot(s.pts[0], s.pts[1]); add(s, (x, y) => [W / 2 + R * (x * ca - y * sa), H / 2 + R * (x * sa + y * ca)], Math.max(0.06, 1 - q * q), 0) }
    return { shapes: out, plein }
  }
  const warp = p.deform, rad = Math.hypot(W, H) / 2
  if (warp === 'spirale' && periodic(p)) {
    // z → exp(c z), avec c tel qu'un vecteur L du réseau fasse exactement un tour : le motif se referme sur lui-même.
    const c = cellOf(p), L: P2 = sum(mul(c.A, p.tours), mul(c.B, p.bras)), k = cd([0, TAU], L), det = c.A[0] * c.B[1] - c.A[1] * c.B[0]
    const L2 = L[0] * L[0] + L[1] * L[1], span = Math.ceil(Math.sqrt(L2) * 2 / Math.min(Math.hypot(...c.A), Math.abs(det) / Math.hypot(...c.A))) + 3
    const f = (x: number, y: number): P2 => { const e = cm(k, [x, y]), r = rad * Math.exp(e[0]), t = e[1] + a; return [W / 2 + r * Math.cos(t), H / 2 + r * Math.sin(t)] }
    const step = Math.sqrt(L2) / 40, ks = Math.hypot(...k), list: [number, P2][] = []
    for (let j = -span; j <= span; j++) for (let i = -span; i <= span; i++) {
      const o = sum(mul(c.A, i), mul(c.B, j)), s = (o[0] * L[0] + o[1] * L[1]) / L2, lr = cm(k, o)[0]
      if (s < -1e-7 || s >= 1 - 1e-7 || lr < -4.2 - ks * 2 || lr > ks * 14) continue
      list.push([lr, o])
    }
    list.sort((x, y) => y[0] - x[0])                                       // du bord vers le centre : si la limite tombe, elle tombe au cœur
    for (const [, o] of list) for (const s of c.shapes) { const g = (x: number, y: number) => f(x + o[0], y + o[1]), q = g(s.pts[0], s.pts[1]), r = Math.hypot(q[0] - W / 2, q[1] - H / 2); if (r > rad * 0.012) add(s, g, s.w !== undefined ? r * ks : Math.min(1, (r * ks) / M + 0.05), step) }
    ranger()
    return { shapes: out, plein }
  }
  const post = (x: number, y: number): P2 => {
    if (warp === 'bulle') { const R = Math.min(W, H) * 0.47, dx = x - W / 2, dy = y - H / 2, u = Math.hypot(dx, dy) / R; if (u >= 1 || u === 0) return [x, y]; const v = (1 - p.force) * u + p.force * Math.sin((u * Math.PI) / 2) ** 0.9; return [W / 2 + (dx * v) / u, H / 2 + (dy * v) / u] }
    if (warp === 'vague') { const l = Math.max(W, H) / 2.2, A = (p.force * l) / 7; return [x + A * Math.sin((TAU * y) / l), y + A * Math.sin((TAU * x) / l)] }
    return [x, y]
  }
  const f = (x: number, y: number): P2 => { const X = x * M, Y = y * M; return post(W / 2 + X * ca - Y * sa, H / 2 + X * sa + Y * ca) }
  const step = warp === 'bulle' || warp === 'vague' ? Math.max(0.12, 6 / M) : 0
  const morph = p.style === 'creature' && p.morphe !== 'non', tiles = tilesOf(p.creature.sym), base: Cell = morph ? { shapes: [], A: tiles.A, B: tiles.B } : cellOf(p)
  const { A, B } = base, det = A[0] * B[1] - A[1] * B[0], reach = (rad + (warp === 'vague' ? 60 : 0)) / M
  let ext = 0; for (const s of base.shapes) for (let i = 0; i < s.pts.length; i += 2) ext = Math.max(ext, Math.hypot(s.pts[i], s.pts[i + 1]))
  const far = reach + (ext || 5), nj = Math.ceil((far * Math.hypot(...A)) / Math.abs(det)), ni = Math.ceil((far * Math.hypot(...B)) / Math.abs(det)), copies: P2[] = []
  for (let j = -nj; j <= nj; j++) for (let i = -ni; i <= ni; i++) { const o = sum(mul(A, i), mul(B, j)); if (Math.hypot(...o) <= far) copies.push(o) }
  if (morph) {
    const ramp = (t: number) => { const s = Math.min(1, Math.max(0, (t - 0.18) / 0.6)); return s * s * (3 - 2 * s) }
    const cut = copies.length * tiles.put.length > MAX_SHAPES / 4; plein = cut
    const am = (q: P2) => { const x = q[0] * M * ca - q[1] * M * sa, y = q[0] * M * sa + q[1] * M * ca; return ramp(p.morphe === 'x' ? x / W + 0.5 : p.morphe === 'y' ? y / H + 0.5 : 1 - Math.hypot(x / W, y / H) * 1.9) }
    for (const s of creature(p, cut ? copies.slice(0, Math.floor(MAX_SHAPES / 4 / tiles.put.length)) : copies, am).shapes) add(s, f, s.w !== undefined ? M : 1, step)
  } else for (const o of copies) for (const s of base.shapes) add(s, (x, y) => f(x + o[0], y + o[1]), s.w !== undefined ? M : 1, step)
  // Les tracés et les yeux passent après les formes : une figure posée plus tard ne doit pas couvrir le contour de sa voisine.
  if (p.style === 'creature') { const d = (s: Placed) => (s.line || s.bande ? 1 : 0); out.sort((x, y) => d(x) - d(y)) }
  ranger()
  return { shapes: out, plein }
}

/* ───────────── Rendu ───────────── */

export const colorOf = (p: Params, c: number) => (c === FOND ? p.fond : c === TRAIT ? p.trait : c === BLANC ? '#fff' : p.couleurs[c % p.couleurs.length])

/** Peint le panneau dans tout le canvas (`s` : pixels par mm). `hauteurs` : niveaux de gris du relief au lieu des couleurs. */
export function paint(g: CanvasRenderingContext2D, p: Params, shapes: Placed[], s: number, hauteurs = false) {
  const grey = (c: number) => { if (c === FOND || c === TRAIT) return '#000'; const n = p.couleurs.length, v = Math.round(c === BLANC ? 255 : 255 * (1 - 0.6 * ((c % n) / Math.max(1, n - 1 || 1)))); return `rgb(${v},${v},${v})` }
  const col = (c: number) => (hauteurs ? grey(c) : colorOf(p, c))
  g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = col(FOND); g.fillRect(0, 0, g.canvas.width, g.canvas.height); g.setTransform(s, 0, 0, s, 0, 0); g.lineJoin = 'round'; g.lineCap = 'round'
  for (const q of shapes) {
    g.beginPath(); for (let i = 0; i < q.pts.length; i += 2) g.lineTo(q.pts[i], q.pts[i + 1])
    if (q.line) { g.strokeStyle = col(q.c); g.lineWidth = q.lw; g.stroke(); continue }
    g.closePath(); g.fillStyle = col(q.c); g.fill()
    if (q.bande) continue
    // Sans contour, un filet de la même couleur referme le jour d'un cheveu entre deux formes voisines.
    g.strokeStyle = p.contour > 0 ? col(TRAIT) : col(q.c); g.lineWidth = p.contour > 0 ? p.contour * q.lw : 0.5 / s; g.stroke()
  }
}
const n2 = (v: number) => String(Math.round(v * 100) / 100)
const dOf = (l: number[], close: boolean) => { let s = ''; for (let i = 0; i < l.length; i += 2) s += `${i ? 'L' : 'M'}${n2(l[i])} ${n2(l[i + 1])}`; return close ? `${s}Z` : s }
export function svg(p: Params, shapes: Placed[]): string {
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${n2(p.largeur)}mm" height="${n2(p.hauteur)}mm" viewBox="0 0 ${n2(p.largeur)} ${n2(p.hauteur)}" stroke-linejoin="round" stroke-linecap="round">\n<rect width="100%" height="100%" fill="${p.fond}"/>\n`
  for (const q of shapes) s += q.line ? `<path fill="none" stroke="${colorOf(p, q.c)}" stroke-width="${n2(q.lw)}" d="${dOf(q.pts, false)}"/>\n` : `<path fill="${colorOf(p, q.c)}"${q.bande ? '' : p.contour > 0 ? ` stroke="${p.trait}" stroke-width="${n2(p.contour * q.lw)}"` : ` stroke="${colorOf(p, q.c)}" stroke-width="0.05"`} d="${dOf(q.pts, true)}"/>\n`
  return `${s}</svg>\n`
}
/** Réglages d'une tuile raccordable : le panneau devient une période du motif, à l'échelle en place. */
export function tileParams(p: Params): Params | null {
  if (!periodic(p)) return null
  const r = rectCell(cellOf(p))
  return r && { ...p, deform: 'plat', rotation: 0, largeur: r[0] * p.module, hauteur: r[1] * p.module }
}

/* ───────────── Réglages : valeurs de départ et bornes ───────────── */

export const PALETTES: Record<string, { fond: string; trait: string; couleurs: string[] }> = {
  'Encre': { fond: '#0b0b0d', trait: '#0b0b0d', couleurs: ['#ffffff'] },
  'Fête': { fond: '#050505', trait: '#050505', couleurs: ['#fa8060', '#8fe0e6', '#e9dc3f', '#6fbf8b', '#0f8a86', '#eba23c', '#ffffff', '#5a3410'] },
  'Gravure': { fond: '#f2ead8', trait: '#1d1a17', couleurs: ['#f2ead8', '#2b2724', '#a79b88'] },
  'Lézards': { fond: '#efe6d2', trait: '#1f1b18', couleurs: ['#c8553d', '#e8dcc0', '#5b7f5a'] },
  'Nuit et jour': { fond: '#10131f', trait: '#0a0c14', couleurs: ['#f4f1e6', '#26304f', '#8fa3c7'] },
  'Cuivre': { fond: '#17110d', trait: '#17110d', couleurs: ['#e9a15b', '#7b3f22', '#f6d9ae'] },
  'Riso': { fond: '#fbf6ea', trait: '#1d3557', couleurs: ['#ff5a5f', '#2a6fdb', '#ffd23f'] },
  'Sauge': { fond: '#fafaf5', trait: '#5d6b4c', couleurs: ['#c6cfb6'] },
  'Atelier': { fond: '#fdebd0', trait: '#23304a', couleurs: ['#1c78d0', '#43a5f5', '#92cbf9'] },
  'Terrazzo': { fond: '#fffdf8', trait: '#2f4a3f', couleurs: ['#3f9f7b', '#fb7553', '#fdc23f', '#3aa7bf', '#c8dca4', '#b97400', '#fb7d8b'] },
  'Menthe': { fond: '#0c2b2a', trait: '#0c2b2a', couleurs: ['#bff0d4', '#3fa796', '#f5c26b'] },
}

export const CREATURES: Record<string, Creature> = {
  Oiseau: {
    sym: 'glisse', lisse: true,
    bords: [[[0.16, 0.1], [0.34, -0.04], [0.33, -0.24], [0.24, -0.48], [0.5, -0.36], [0.65, -0.1], [0.82, 0.03]], [[0.08, -0.06], [0.18, -0.2], [0.29, -0.42], [0.34, -0.2], [0.5, -0.06], [0.75, 0.08]]],
    yeux: [[1.12, 0.19, 0.035]], traits: [[[0.42, 0.02], [0.41, -0.16], [0.35, -0.34]], [[0.5, 0.05], [0.5, -0.12], [0.45, -0.28]], [[0.58, 0.08], [0.58, -0.05], [0.54, -0.18]]],
  },
  Poisson: {
    sym: 'reflet', lisse: true,
    bords: [[[0.12, 0.2], [0.3, 0.02], [0.45, -0.2], [0.62, -0.22], [0.85, -0.12]], [[0.22, -0.1], [0.5, -0.3], [0.78, -0.08]]],
    yeux: [[1.02, 0.36, 0.045]], traits: [[[0.8, 0.12], [0.73, 0.28], [0.71, 0.45], [0.74, 0.62], [0.82, 0.8]], [[0.56, 0.3], [0.5, 0.42], [0.56, 0.54]], [[0.42, 0.5], [0.36, 0.62], [0.42, 0.74]], [[0.4, 0.2], [0.34, 0.32], [0.4, 0.44]]],
  },
  Chat: { sym: 'glisse', lisse: false, bords: [[[0.45, 0.02], [0.55, -0.3], [0.68, -0.12], [0.82, -0.12], [0.92, -0.3]], [[0.3, -0.12], [0.45, -0.1]]], yeux: [[0.67, 0.05, 0.04], [0.84, 0.05, 0.04]], traits: [[[0.72, 0.17], [0.755, 0.2], [0.79, 0.17]], [[0.6, 0.15], [0.45, 0.12]], [[0.6, 0.19], [0.46, 0.21]], [[0.91, 0.15], [1.0, 0.13]], [[0.91, 0.19], [1.0, 0.21]]] },
  Tortue: {
    sym: 'tiers', lisse: true,
    bords: [[[0.3, 0.02], [0.25, 0.3], [0.45, 0.5], [0.55, 0.3], [0.6, 0]], [[0.3, 0], [0.35, -0.35], [0.6, -0.5], [0.65, -0.2], [0.65, 0.02]], [[0.3, 0.05], [0.25, -0.3], [0.5, -0.6], [0.75, -0.3], [0.7, 0.05]]],
    yeux: [[-0.12, -1.12, 0.05], [0.12, -1.12, 0.05]],
    traits: [[[0.08, -0.39], [0.37, -0.22], [0.37, 0.1], [0.08, 0.27], [-0.21, 0.1], [-0.21, -0.23], [0.08, -0.39]], [[0.08, -0.39], [0.04, -0.66]], [[0.37, -0.22], [0.5, -0.36]], [[0.37, 0.1], [0.5, 0.24]], [[0.08, 0.27], [0.2, 0.42]], [[-0.21, 0.1], [-0.4, 0.28]]],
  },
  Cocotte: { sym: 'demi', lisse: true, bords: [[[0.5, -0.32]], [[0.5, -0.32]], [[0.5, -0.32]]], yeux: [[0.5, 0.29, 0.05]], traits: [] },
  Danseur: {
    sym: 'quart', lisse: true,
    bords: [[[0.2, 0.15], [0.35, -0.3], [0.5, -0.35], [0.7, 0.1]], [[0.25, -0.2], [0.5, -0.1], [0.7, 0.25]]],
    yeux: [[0.4, -0.2, 0.035], [0.5, -0.2, 0.035]], traits: [],
  },
}

export const DEFAUTS: Params = {
  style: 'hexagones', seed: 7, module: 34, rotation: 0, contour: 1.5, largeur: 600, hauteur: 600, epais: 0.52, brins: 1, melange: 0.3, croix: 0, coupes: 0.18, coeurs: true,
  desordre: 0.5, niveaux: 2, jeu: 0.12, creature: CREATURES.Oiseau, morphe: 'non', hp: 6, hq: 4, figure: 'poissons', decor: 'aucun', deform: 'plat', force: 0.6, tours: 6, bras: 2, ...PALETTES['Fête'],
}
const BORNES: Partial<Record<keyof Params, [number, number, boolean?]>> = {
  seed: [0, 999999, true], module: [6, 300], rotation: [-180, 180], contour: [0, 12], largeur: [50, 3000], hauteur: [50, 3000], epais: [0.2, 0.95], brins: [1, 5, true], melange: [0, 1], croix: [0, 1], coupes: [0, 0.8],
  desordre: [0, 1], niveaux: [2, 7, true], jeu: [0, 0.4], hp: [3, 8, true], hq: [3, 8, true], force: [0, 0.95], tours: [1, 24, true], bras: [-8, 8, true],
}
/** Borne des réglages venus d'un fichier ou du stockage ; ce qui manque est pris dans `b`. */
export function sanitise(x: unknown, b: Params = DEFAUTS): Params {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>, r = { ...b } as Params & Record<string, unknown>
  for (const [k, [lo, hi, int]] of Object.entries(BORNES) as [string, [number, number, boolean?]][]) { const v = o[k]; if (typeof v === 'number' && isFinite(v)) (r as Record<string, unknown>)[k] = Math.min(hi, Math.max(lo, int ? Math.round(v) : v)) }
  const one = <T extends string>(k: string, l: readonly T[], d: T): T => (l.includes(o[k] as T) ? (o[k] as T) : d)
  r.style = typeof o.style === 'string' && Object.hasOwn(STYLES, o.style) ? o.style : b.style
  r.deform = one('deform', DEFORMS, b.deform); r.morphe = one('morphe', ['non', 'x', 'y', 'centre'], b.morphe); r.figure = one('figure', ['poissons', 'triangles'], b.figure); r.decor = one('decor', DECORS, b.decor)
  if (typeof o.coeurs === 'boolean') r.coeurs = o.coeurs
  const hexc = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)
  if (hexc(o.fond)) r.fond = o.fond; if (hexc(o.trait)) r.trait = o.trait
  if (Array.isArray(o.couleurs)) { const l = o.couleurs.filter(hexc).slice(0, 12); if (l.length) r.couleurs = l }
  const c = o.creature as Creature | undefined
  if (c && typeof c === 'object' && SYMS.includes(c.sym)) {
    const num = (v: unknown) => (typeof v === 'number' && isFinite(v) ? Math.max(-3, Math.min(3, v)) : 0), arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []), pt = (v: unknown): P2 => [num(arr(v)[0]), num(arr(v)[1])]
    r.creature = { sym: c.sym, lisse: !!c.lisse, bords: Array.from({ length: SYM_INFO[c.sym].bords }, (_, k) => arr(arr(c.bords)[k]).slice(0, 24).map(pt)), yeux: arr(c.yeux).slice(0, 12).map((e) => [...pt(e), Math.min(0.3, Math.max(0.01, num(arr(e)[2])))] as [number, number, number]), traits: arr(c.traits).slice(0, 40).map((l) => arr(l).slice(0, 200).map(pt)) }
  }
  return r
}
