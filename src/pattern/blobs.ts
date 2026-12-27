/**
 * Blobs génératifs de l'atelier Motifs, calculés sur un tore (donc raccordables) :
 * `meandres` = formes sinueuses nées d'un filtre de Turing (bandes de largeur constante, trous, morceaux emboîtés),
 * `galets` = formes molles séparées, une par germe. Chaque forme est un vrai contour fermé, bon pour la découpe et le relief.
 */
import { FOND, TRAIT, disc, rng, type Cell, type P2, type Params, type Shape } from './motifs'

const TAU = Math.PI * 2, G = 10                                          // G : points de grille par longueur d'onde (une unité du motif)
const mod = (a: number, n: number) => ((a % n) + n) % n
const area2 = (l: P2[]) => l.reduce((s, q, i) => { const r = l[(i + 1) % l.length]; return s + q[0] * r[1] - q[1] * r[0] }, 0) / 2
const inside = (x: number, y: number, l: P2[]) => { let c = false; for (let i = 0, j = l.length - 1; i < l.length; j = i++) { const a = l[i], b = l[j]; if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) c = !c } return c }
const round = (l: P2[]): P2[] => l.flatMap((q, i) => { const r = l[(i + 1) % l.length]; return [[q[0] * 0.75 + r[0] * 0.25, q[1] * 0.75 + r[1] * 0.25], [q[0] * 0.25 + r[0] * 0.75, q[1] * 0.25 + r[1] * 0.75]] as P2[] })

/** Flou gaussien d'une grille N × N refermée sur elle-même. */
function blur(f: Float32Array, N: number, s: number): Float32Array {
  const r = Math.ceil(s * 2.6), k = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * s * s))), t = k.reduce((a, b) => a + b, 0)
  const pass = (src: Float32Array, dx: number) => {
    const o = new Float32Array(N * N)
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let v = 0; for (let i = -r; i <= r; i++) v += k[i + r] * src[dx ? y * N + mod(x + i, N) : mod(y + i, N) * N + x]; o[y * N + x] = v / t }
    return o
  }
  return pass(pass(f, 1), 0)
}
const unit = (f: Float32Array) => { let m = 0, v = 0; for (const q of f) m += q; m /= f.length; for (const q of f) v += (q - m) ** 2; const d = Math.sqrt(v / f.length) || 1; return f.map((q) => (q - m) / d) }

/**
 * Morceaux pleins (f > 0) du tore, avec leurs coordonnées déroulées. On les parcourt du plus épais au plus mince, comme
 * une eau qui monte : deux fronts se rejoignent donc sur un étranglement. `couture` : les points où un morceau se referme
 * après un tour, ou bien où se touchent les bassins de deux `germes`.
 */
function pieces(f: Float32Array, N: number, germes: number[] = []) {
  const id = new Int32Array(N * N).fill(-1), X = new Int32Array(N * N), Y = new Int32Array(N * N), couture: number[] = []; let n = 0
  const lv = (a: number) => Math.min(63, Math.floor(f[a] * 24)), D = [[1, 0], [-1, 0], [0, 1], [0, -1]], seaux: number[][] = Array.from({ length: 64 }, () => []); let top = -1
  const pose = (b: number, k: number, x: number, y: number) => { id[b] = k; X[b] = x; Y[b] = y; const l = lv(b); seaux[l].push(b); if (l > top) top = l }
  const verse = () => {
    while (top >= 0) {
      const a = seaux[top].pop(); if (a === undefined) { top--; continue }
      for (const [dx, dy] of D) {
        const x = X[a] + dx, y = Y[a] + dy, b = mod(y, N) * N + mod(x, N); if (f[b] <= 0) continue
        if (id[b] < 0) pose(b, id[a], x, y); else if (X[b] !== x || Y[b] !== y || id[b] !== id[a]) couture.push(b)
      }
    }
  }
  for (const g of germes) if (id[g] < 0) pose(g, n++, g % N, (g / N) | 0)
  verse()
  for (let s = 0; s < N * N; s++) if (f[s] > 0 && id[s] < 0) { pose(s, n++, s % N, (s / N) | 0); verse() }
  return { id, X, Y, n, couture }
}

function decorer(p: Params, W: number, shapes: Shape[], corps: P2[][], bords: P2[][], R: () => number): Cell {
  const out: Shape[] = []
  if (p.decor === 'grille') for (let k = 0; k < W; k++) {
    // Lignes tracées à la main : une onde qui se referme sur la maille.
    const a = R() * TAU, b = R() * TAU, l = Array.from({ length: 49 }, (_, i): P2 => { const t = (i / 48) * W; return [t, k + 0.5 + 0.05 * Math.sin((TAU * t) / W + a) + 0.03 * Math.sin((TAU * 3 * t) / W + b)] })
    out.push({ pts: l.flat(), c: TRAIT, w: -0.02 }, { pts: l.flatMap(([x, y]) => [y, x]), c: TRAIT, w: -0.02 })
  }
  out.push(...shapes)
  if (p.decor === 'lisere') for (const l of corps) out.push({ pts: l.flatMap(([x, y]) => [x + 0.07, y + 0.055]), c: TRAIT, w: 0.022 })
  if (p.decor === 'pois') {
    const box = bords.map((l) => [Math.min(...l.map((q) => q[0])), Math.max(...l.map((q) => q[0])), Math.min(...l.map((q) => q[1])), Math.max(...l.map((q) => q[1]))]), done: [number, number, number][] = []
    const far = (d: number) => d - Math.round(d / W) * W
    for (let t = 0; t < W * W * 14; t++) {
      const x = R() * W, y = R() * W, r = 0.018 + 0.05 * R() ** 2, m = r + 0.05; let plein = false, libre = done.every((d) => Math.hypot(far(d[0] - x), far(d[1] - y)) > d[2] + m)
      for (let k = 0; libre && k < bords.length; k++) for (let i = -2; libre && i <= 2; i++) for (let j = -2; libre && j <= 2; j++) {
        const u = x + i * W, v = y + j * W, b = box[k]; if (u < b[0] - m || u > b[1] + m || v < b[2] - m || v > b[3] + m) continue
        if (inside(u, v, bords[k])) plein = !plein
        libre = bords[k].every((q) => Math.hypot(q[0] - u, q[1] - v) > m)
      }
      if (libre && !plein) { done.push([x, y, r]); out.push({ pts: disc(x, y, r, 14), c: Math.floor(R() * 1000), bande: true }) }
    }
  }
  return { shapes: out, A: [W, 0], B: [0, W] }
}

/** epais : part de plein ; desordre : largeurs inégales ; coupes : combien de morceaux. */
function calcMeandres(p: Params): Cell {
  const n = p.deform === 'spirale' ? 4 : 12, N = n * G, R = rng(p.seed), plein = 0.12 + 0.76 * ((p.epais - 0.2) / 0.75)
  const noise = () => Float32Array.from({ length: N * N }, () => R() - 0.5), biais = unit(blur(noise(), N, G * 0.42)).map((v) => v * p.desordre * 1.1)
  /** Autour de chaque point, `h(distance)` borne une grille par le haut : c'est ainsi qu'on ouvre un vide. */
  const creuse = (g: Float32Array, l: number[], h: (d: number) => number) => { for (const a of l) { const cx = a % N, cy = (a / N) | 0; for (let j = -4; j <= 4; j++) for (let i = -4; i <= 4; i++) { const k = mod(cy + j, N) * N + mod(cx + i, N); g[k] = Math.min(g[k], h(Math.hypot(i, j))) } } }
  const vide = (d: number) => (d > 3.4 ? Infinity : -5 * Math.exp(-(d * d) / 3.4))
  let u: Float32Array = noise(), f: Float32Array = u
  // Différence de deux flous : elle ne laisse passer qu'une largeur de bande ; répétée, elle donne les motifs de Turing.
  const step = () => {
    const a = blur(u, N, G * 0.175), b = blur(u, N, G * 0.28); f = unit(a.map((v, i) => v - b[i])).map((v, i) => v + biais[i])
    const z = Float32Array.from(f).sort()[Math.floor((1 - plein) * (N * N - 1))]; f = f.map((v) => v - z); u = f.map((v) => Math.tanh(2 * v))
  }
  for (let i = 0; i < 16; i++) step()
  if (p.coupes > 0) {
    // Des germes bien espacés se partagent les nappes ; le vide s'ouvre là où leurs bassins se touchent.
    const g: number[] = [], loin = (a: number, b: number) => { const x = Math.abs((a % N) - (b % N)), y = Math.abs(((a / N) | 0) - ((b / N) | 0)); return Math.hypot(Math.min(x, N - x), Math.min(y, N - y)) }
    for (let i = Math.ceil(p.coupes * n * n * plein * 1.5); i > 0; i--) { let best = -1, bd = -1; for (let t = 0; t < 12; t++) { const a = Math.floor(R() * N * N), d = f[a] > 0 ? Math.min(1e9, ...g.map((b) => loin(a, b))) : -1; if (d > bd) { bd = d; best = a } } if (best >= 0) g.push(best) }
    // Le partage couvre aussi les creux : sinon les morceaux se rejoignent en contournant le bout d'un vide.
    const bas = f.reduce((m, v) => Math.min(m, v), 0), haut = f.reduce((m, v) => Math.max(m, v), 0)
    creuse(biais, pieces(f.map((v) => 0.001 + (2.6 * (v - bas)) / (haut - bas)), N, g).couture, vide); for (let i = 0; i < 4; i++) step()
    for (let i = 0; i < 3; i++) f = blur(f.map((v) => Math.tanh(3 * v)), N, G * 0.17)   // angles arrondis
  }
  // Un morceau qui fait le tour de la maille n'aurait pas de contour fermé : on l'ouvre à son étranglement.
  let q = pieces(f, N)
  for (let t = 0; t < 40 && q.couture.length; t++) {
    // Les premières coupes laissent les bouts s'arrondir ; ensuite on tranche net, ce qui finit toujours.
    if (t < 5) { creuse(biais, q.couture, vide); step(); step() } else creuse(f, q.couture, (d) => (d > 3 ? Infinity : (d - 2.5) * 0.3))
    q = pieces(f, N)
  }
  // Contours : sur chaque case, l'arête par où l'on sort du plein mène à celle par où l'on y est entré.
  const nx = new Map<number, number>(), pt = new Map<number, P2>(), own = new Map<number, number>()
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const at = (x: number, y: number) => mod(y, N) * N + mod(x, N), c = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)], e = [2 * c[0], 2 * c[1] + 1, 2 * c[3], 2 * c[0] + 1], dir = [[1, 0], [0, 1], [-1, 0], [0, -1]]
    for (let k = 0; k < 4; k++) {
      const a = c[k], b = c[(k + 1) % 4]; if (!(f[a] > 0 && f[b] <= 0)) continue
      let m = k; while (f[c[mod(m - 1, 4)]] > 0) m = mod(m - 1, 4)
      const t = f[a] / (f[a] - f[b]); pt.set(e[k], [(q.X[a] + dir[k][0] * t) / G, (q.Y[a] + dir[k][1] * t) / G]); own.set(e[k], q.id[a]); nx.set(e[k], e[mod(m - 1, 4)])
    }
  }
  const comps = Array.from({ length: q.n }, () => ({ out: [] as P2[], holes: [] as P2[][], size: 0 }))
  while (nx.size) {
    const s = nx.keys().next().value!, l: P2[] = []; let e = s
    while (nx.has(e)) { l.push(pt.get(e)!); const t = nx.get(e)!; nx.delete(e); e = t }
    const a = area2(l), k = comps[own.get(s)!]; if (a > 0) { k.out = round(l); k.size = a } else if (a < -0.02) k.holes.push(round(l))
  }
  const list = comps.map((c, id) => ({ ...c, id })).filter((c) => c.size > 0.04).sort((a, b) => b.size - a.size)
  // Une île dessinée dans un trou doit être peinte après lui : on la ramène dans la même copie de la maille.
  const trous: { l: P2[]; a: number }[] = []
  for (const c of list) {
    let best: P2 | null = null, ba = Infinity
    for (const h of trous) if (h.a < ba && h.a > c.size) for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) if (inside(c.out[0][0] + i * n, c.out[0][1] + j * n, h.l)) { best = [i * n, j * n]; ba = h.a }
    if (best) { const mv = (l: P2[]) => l.map(([x, y]): P2 => [x + best![0], y + best![1]]); c.out = mv(c.out); c.holes = c.holes.map(mv) }
    for (const l of c.holes) trous.push({ l, a: -area2(l) })
  }
  // Couleurs : la moins présente parmi les voisins.
  const nb = Array.from({ length: q.n }, () => new Map<number, number>()), nc = p.couleurs.length, col = new Map<number, number>()
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const a = q.id[j * N + i]; if (a >= 0) for (const [x, y] of [[5, 0], [0, 5], [4, 4], [4, -4]]) { const b = q.id[mod(j + y, N) * N + mod(i + x, N)]; if (b >= 0 && b !== a) { nb[a].set(b, (nb[a].get(b) ?? 0) + 1); nb[b].set(a, (nb[b].get(a) ?? 0) + 1) } } }
  const shapes: Shape[] = []
  for (const c of list) {
    const w = Array.from({ length: nc }, () => R() * 0.9); for (const [b, k] of nb[c.id]) if (col.has(b)) w[col.get(b)!] += k
    const k = w.indexOf(Math.min(...w)); col.set(c.id, k); shapes.push({ pts: c.out.flat(), c: k }, ...c.holes.map((l) => ({ pts: l.flat(), c: FOND })))
  }
  return decorer(p, n, shapes, list.map((c) => c.out), list.flatMap((c) => [c.out, ...c.holes]), R)
}

/** jeu : vide entre deux galets ; desordre : formes molles et tailles inégales ; brins : anneaux emboîtés. */
function calcGalets(p: Params): Cell {
  const n = p.deform === 'spirale' ? 3 : 6, R = rng(p.seed), far = (d: number) => d - Math.round(d / n) * n, germes: { x: number; y: number; w: number }[] = [], K = 72
  for (let i = 0; i < n * n; i++) {
    let best: P2 = [0, 0], bd = -1
    for (let t = 0; t < 24; t++) { const x = R() * n, y = R() * n, d = Math.min(9, ...germes.map((g) => Math.hypot(far(g.x - x), far(g.y - y)))); if (d > bd) { bd = d; best = [x, y] } }
    germes.push({ x: best[0], y: best[1], w: 1 + p.desordre * 0.9 * (R() - 0.5) })
  }
  const shapes: Shape[] = [], corps: P2[][] = [], cols: number[] = [], nc = p.couleurs.length
  germes.forEach((g, gi) => {
    // Chaque galet reste de son côté de la médiatrice pondérée : deux voisins ne se touchent jamais.
    const murs: [number, number, number][] = [], w = Array.from({ length: nc }, () => R() * 0.9)
    germes.forEach((h, hi) => { for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const dx = h.x - g.x + i * n, dy = h.y - g.y + j * n, d = Math.hypot(dx, dy); if (d < 1e-9 || d > 4) continue; murs.push([(d * g.w) / (g.w + h.w) - p.jeu / 2, dx / d, dy / d]); if (d < 1.6 && hi < gi) w[cols[hi]] += 2 - d } })
    const lim = Array.from({ length: K }, (_, k) => { const c = Math.cos((k * TAU) / K), s = Math.sin((k * TAU) / K); let r = 1.1; for (const [d, x, y] of murs) { const v = c * x + s * y; if (v > 1e-6) r = Math.min(r, Math.max(0.05, d) / v) } return r })
    const a = R() * TAU, b = R() * TAU, m = p.desordre
    let r = lim.map((v, k) => { const t = (k * TAU) / K; return v * (1 - m * 0.75 * (0.5 + 0.2 * Math.cos(2 * t + a) + 0.2 * Math.cos(3 * t + b) + 0.1 * Math.cos(4 * t + a + b))) })
    // Adoucir puis ramener dans sa place, de moins en moins fort : les angles s'arrondissent sans que le galet rétrécisse.
    for (const e of [4, 3, 2.5, 2, 1.5]) r = r.map((_, k) => { let s = 0, z = 0; for (let i = -9; i <= 9; i++) { const g = Math.exp(-(i * i) / (2 * e * e)); s += g * r[mod(k + i, K)]; z += g } return s / z }).map((v, k) => Math.min(v, lim[k]))
    const c = w.indexOf(Math.min(...w)); cols.push(c)
    for (let q = 0; q < p.brins; q++) { const z = 1 - q / p.brins, l = r.map((v, k): P2 => [g.x + v * z * Math.cos((k * TAU) / K), g.y + v * z * Math.sin((k * TAU) / K)]); shapes.push({ pts: l.flat(), c: c + q }); if (!q) corps.push(l) }
  })
  return decorer(p, n, shapes, corps, corps, R)
}

/** Le calcul prend jusqu'à quelques dixièmes de seconde : on garde les derniers, qu'un changement de couleur ou de format ne refait pas. */
const memo = new Map<string, Cell>()
const garde = (nom: string, calc: (p: Params) => Cell) => (p: Params): Cell => {
  const k = JSON.stringify([nom, p.seed, p.epais, p.desordre, p.coupes, p.jeu, p.brins, p.decor, p.deform === 'spirale', p.couleurs.length]), v = memo.get(k) ?? calc(p)
  memo.delete(k); memo.set(k, v); if (memo.size > 24) memo.delete(memo.keys().next().value!)
  return v
}
export const meandres = garde('meandres', calcMeandres), galets = garde('galets', calcGalets)
