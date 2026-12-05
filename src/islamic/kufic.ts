/**
 * Art islamique — coufique carré (kufi murabbaʿ) : l'écriture dessinée sur une trame de cases, où le plein et le
 * vide ont la même épaisseur, une case. Deux usages :
 *  - à la main : une trame de cases pleines ou vides, des symétries, et le contrôle de la règle « plein = vide » ;
 *  - automatiquement : un texte arabe est posé sur la trame avec un alphabet réduit au squelette des lettres
 *    (sans points, comme le coufique ancien), en ligne, en bloc justifié ou tournant sur les quatre côtés.
 * La composition automatique est un point de départ lisible : le serrage final d'un coufique carré reste du dessin.
 * Fonctions pures.
 */
export interface Grid { cols: number; rows: number; on: Uint8Array }   // rangées de haut en bas
export const KUFIC_MAX = 160
export const blank = (cols: number, rows: number): Grid => ({ cols, rows, on: new Uint8Array(cols * rows) })
export const encode = (g: Grid) => Array.from(g.on, (v) => (v ? '1' : '0')).join('')
export function decode(cols: number, rows: number, cells: string): Grid | null {
  if (!(cols >= 1 && rows >= 1) || cells.length !== cols * rows) return null
  const g = blank(cols, rows)
  for (let i = 0; i < cells.length; i++) g.on[i] = cells.charCodeAt(i) === 49 ? 1 : 0
  return g
}

// ---------- alphabet ----------
/**
 * Une forme : ses rangées de haut en bas (« # » plein). `base` : rangées sous la ligne d'écriture ;
 * `asc` : colonnes qui montent jusqu'en haut de la ligne (hampes) ; `teeth` : colonnes de dents, de hauteur réglable.
 * La rangée de la ligne d'écriture est pleine à droite : c'est par là qu'arrive la liaison.
 */
interface Shape { rows: string[]; base?: number; asc?: number[]; teeth?: number[] }
const ALEF: Shape = { rows: ['#'], asc: [0] }
const TOOTH: Shape = { rows: ['#'], teeth: [0] }
const BAR: Shape = { rows: ['##'] }
const BOX: Shape = { rows: ['###', '#.#', '###'] }
const FA: Shape = { rows: ['###', '#.#', '###', '..#', '###'] }                    // boucle portée par un col
const JIM: Shape = { rows: ['###', '..#', '###'] }                                // angle à droite, ouvert vers la suite du mot
const AYN: Shape = { rows: ['###', '#..', '###'] }
const DAL: Shape = { rows: ['..#', '..#', '###'] }
const RA: Shape = { rows: ['..#', '..#', '###'], base: 2 }
const WAW: Shape = { rows: ['###', '#.#', '###', '..#', '###'], base: 2 }
const SIN: Shape = { rows: ['#####'], teeth: [0, 2, 4] }
const SAD: Shape = { rows: ['..####', '..#..#', '######'], teeth: [0] }
const TAH: Shape = { rows: ['####', '#..#', '####'], asc: [0] }
const KAF: Shape = { rows: ['###', '..#', '###'], asc: [0] }
const HA2: Shape = { rows: ['#####', '#.#.#', '#####'] }
const HAF: Shape = { rows: ['..#', '###', '#.#', '###'] }
const LAMALEF: Shape = { rows: ['###'], asc: [0, 2] }
const HAMZA: Shape = { rows: ['##', '#.', '##'] }
const BOWL: Shape = { rows: ['#.#', '#.#', '###'], base: 2 }                       // cuvette sous la ligne (noun, queue de sin, sad, qaf)
const YAF: Shape = { rows: ['###', '#..', '###'], base: 2 }                        // ya final, qui revient sous la ligne
const FLAT: Shape = { rows: ['#..', '###'] }                                       // queue couchée (fa final)
const BAF: Shape = { rows: ['#...#', '#####'], teeth: [4] }
const KAFF: Shape = { rows: ['#...#', '#####'], asc: [4] }
const LAMF: Shape = { rows: ['#.#', '#.#', '###'], base: 2, asc: [2] }
const MIMF: Shape = { rows: ['###', '#.#', '###', '#..', '#..'], base: 2 }
const JIMF: Shape = { rows: ['###', '..#', '###', '#..', '###'], base: 2 }
const AYNF: Shape = { rows: ['###', '#..', '###', '#..', '###'], base: 2 }

/** `m` : forme liée à la lettre suivante ; `f` : finale ou isolée (formes de gauche à droite) ; `j` : se lie à la suivante ; `solo` : ni à la précédente. */
interface Letter { m?: Shape[]; f: Shape[]; j: boolean; solo?: boolean }
const ABC = new Map<string, Letter>()
const def = (chars: string, l: Letter) => { for (const c of chars) ABC.set(c, l) }
const ALEFS = 'اأإآٱ'
def(ALEFS, { f: [ALEF], j: false })
def('بتثپ', { m: [TOOTH], f: [BAF], j: true })
def('ن', { m: [TOOTH], f: [BOWL], j: true })
def('يئیى', { m: [TOOTH], f: [YAF], j: true })
def('جحخچ', { m: [JIM], f: [JIMF], j: true })
def('دذ', { f: [DAL], j: false })
def('رزژ', { f: [RA], j: false })
def('سش', { m: [SIN], f: [BOWL, SIN], j: true })
def('صض', { m: [SAD], f: [BOWL, SAD], j: true })
def('طظ', { m: [TAH], f: [TAH], j: true })
def('عغ', { m: [AYN], f: [AYNF], j: true })
def('فڤ', { m: [FA], f: [FLAT, FA], j: true })
def('ق', { m: [FA], f: [BOWL, FA], j: true })
def('كکگ', { m: [KAF], f: [KAFF], j: true })
def('ل', { m: [ALEF], f: [LAMF], j: true })
def('م', { m: [BOX], f: [MIMF], j: true })
def('ه', { m: [HA2], f: [HAF], j: true })
def('ة', { f: [HAF], j: false })
def('وؤ', { f: [WAW], j: false })
def('ء', { f: [HAMZA], j: false, solo: true })
def('ـ', { m: [BAR], f: [BAR], j: true })
const LA: Letter = { f: [LAMALEF], j: false }

/** Les lettres d'un mot, dans l'ordre de lecture. Voyelles et signes retirés, lam + alef réunis, le reste ignoré. */
function letters(word: string): Letter[] {
  const cs = [...word.replace(/[ً-ٰٟۖ-ۭ‌-‏]/g, '')], out: Letter[] = []
  for (let i = 0; i < cs.length; i++) {
    if (cs[i] === 'ل' && i + 1 < cs.length && ALEFS.includes(cs[i + 1])) { out.push(LA); i++; continue }
    const l = ABC.get(cs[i])
    if (l) out.push(l)
  }
  return out
}
/** Lettres arabes que l'alphabet sait poser (pour prévenir quand un texte n'en contient aucune). */
export const readable = (text: string) => text.split(/\s+/).reduce((n, w) => n + letters(w).length, 0)

type Cell = [number, number]                                             // x vers la droite, y vers le haut, ligne d'écriture à y = 0
interface Item { w: number; cells: Cell[]; flex?: 1 | 2 }                // flex 1 : liaison étirable (kashida) ; 2 : blanc entre deux mots

function stamp(s: Shape, H: number, t: number): Item {
  const top = s.rows.length - 1 - (s.base ?? 0), cells: Cell[] = []
  s.rows.forEach((row, r) => { for (let x = 0; x < row.length; x++) if (row[x] === '#') cells.push([x, top - r]) })
  for (const x of s.asc ?? []) for (let y = top + 1; y <= H; y++) cells.push([x, y])
  for (const x of s.teeth ?? []) for (let y = 1; y <= t; y++) cells.push([x, y])
  return { w: s.rows[0].length, cells }
}

/** Un mot, dans l'ordre de lecture (donc de droite à gauche une fois posé). */
function wordItems(ls: Letter[], H: number, t: number): Item[] {
  const out: Item[] = []
  ls.forEach((l, i) => {
    const next = ls[i + 1], joined = l.j && !!next && !next.solo, shapes = joined && l.m ? l.m : l.f
    for (let k = shapes.length - 1; k >= 0; k--) { out.push(stamp(shapes[k], H, t)); if (k > 0) out.push({ w: 1, cells: [], flex: 1 }) }
    if (next) out.push(joined ? { w: 1, cells: [], flex: 1 } : { w: 1, cells: [] })
  })
  return out
}
const widthOf = (it: Item[]) => it.reduce((s, i) => s + i.w, 0)

/** Une ligne en ordre visuel (de gauche à droite), étirée à `target` cases par ses liaisons, sinon par ses blancs. */
function line(words: Letter[][], H: number, t: number, gap: number, target = 0) {
  const it: Item[] = []
  words.forEach((w, i) => { if (i) it.push({ w: gap, cells: [], flex: 2 }); it.push(...wordItems(w, H, t)) })
  it.reverse()
  const links = it.filter((i) => i.flex === 1), pool = links.length ? links : it.filter((i) => i.flex === 2)
  if (pool.length) for (let k = 0, extra = target - widthOf(it); extra > 0; k++, extra--) pool[k % pool.length].w++
  const cells: Cell[] = []
  let x = 0, lo = 0
  for (const i of it) {
    if (i.flex === 1) for (let k = 0; k < i.w; k++) cells.push([x + k, 0])
    else for (const [cx, cy] of i.cells) { cells.push([x + cx, cy]); lo = Math.min(lo, cy) }
    x += i.w
  }
  return { w: x, lo, cells }
}

/** Coupe `nat` (largeurs des mots) en `k` lignes consécutives dont la plus large est la plus courte possible. */
function split(nat: number[], gap: number, k: number): { ends: number[]; wide: number } {
  const n = nat.length, pre = [0]
  for (const w of nat) pre.push(pre[pre.length - 1] + w)
  const cost = (i: number, j: number) => pre[j] - pre[i] + gap * (j - i - 1)
  const f = Array.from({ length: k + 1 }, () => new Array<number>(n + 1).fill(Infinity)), from = Array.from({ length: k + 1 }, () => new Array<number>(n + 1).fill(0))
  f[0][0] = 0
  for (let a = 1; a <= k; a++) for (let j = a; j <= n; j++) for (let i = a - 1; i < j; i++) { const v = Math.max(f[a - 1][i], cost(i, j)); if (v < f[a][j]) { f[a][j] = v; from[a][j] = i } }
  const ends: number[] = []
  for (let a = k, j = n; a > 0; j = from[a][j], a--) ends.unshift(j)
  return { ends, wide: f[k][n] }
}

export type Disposition = 'ligne' | 'bloc' | 'tournant'
export interface KuficOpts { disposition: Disposition; hampe: number; dent: number; espace: number; cadre: boolean }
const lim = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(v) || lo))

/** Le texte posé sur une trame. Sans lettre lisible : une trame vide de 12 × 12. */
export function compose(text: string, o: KuficOpts): Grid {
  const H = lim(o.hampe, 4, 14), t = lim(o.dent, 1, H), gap = lim(o.espace, 1, 4)
  const words = text.split(/\s+/).map(letters).filter((w) => w.length)
  if (!words.length) return blank(12, 12)
  let groups = [words]
  if (o.disposition === 'bloc' && words.length > 1) {
    // Autant de lignes qu'il faut pour approcher le carré (une ligne compte sa hampe, sa ligne d'écriture et ses jambages).
    const nat = words.map((w) => widthOf(wordItems(w, H, t)))
    let best = Infinity
    for (let k = 1; k <= Math.min(words.length, 10); k++) {
      const s = split(nat, gap, k), score = Math.abs(s.wide - (k * (H + 4) - 1))
      if (score < best) { best = score; groups = s.ends.map((e, i) => words.slice(i ? s.ends[i - 1] : 0, e)) }
    }
  }
  const W = Math.max(...groups.map((g) => line(g, H, t, gap).w)), done = groups.map((g) => line(g, H, t, gap, W))
  let g = blank(W, done.reduce((s, l) => s + H + 1 - l.lo, 0) + done.length - 1), y0 = 0
  for (const l of done) {
    for (const [x, y] of l.cells) g.on[(y0 + H - y) * W + (W - l.w) + x] = 1     // une ligne restée courte se cale à droite, où commence la lecture
    y0 += H + 2 - l.lo
  }
  if (o.disposition === 'tournant') {
    // Les quatre côtés d'un carré : la même bande, tournée d'un quart de tour à chaque fois, séparée par une case vide.
    const S = g.cols + g.rows + 1, out = blank(S, S)
    for (let y = 0; y < g.rows; y++) for (let x = 0; x < g.cols; x++) if (g.on[y * g.cols + x]) for (let k = 0, px = x, py = y; k < 4; k++) { out.on[py * S + px] = 1; [px, py] = [S - 1 - py, px] }
    g = out
  }
  if (o.cadre) {
    const out = blank(g.cols + 4, g.rows + 4)
    for (let y = 0; y < out.rows; y++) for (let x = 0; x < out.cols; x++) if (x === 0 || y === 0 || x === out.cols - 1 || y === out.rows - 1) out.on[y * out.cols + x] = 1
    for (let y = 0; y < g.rows; y++) for (let x = 0; x < g.cols; x++) out.on[(y + 2) * out.cols + x + 2] = g.on[y * g.cols + x]
    g = out
  }
  return g.cols <= KUFIC_MAX && g.rows <= KUFIC_MAX ? g : resize(g, Math.min(g.cols, KUFIC_MAX), Math.min(g.rows, KUFIC_MAX), 1)
}

// ---------- contrôle ----------
/**
 * La règle du coufique carré : plein et vide d'une case d'épaisseur. `pleins` et `vides` : coin haut-gauche de chaque
 * carré de 2 × 2 cases tout plein (trait trop épais) ou tout vide (blanc trop large). `morceaux` : pleins séparés (par les côtés).
 */
export function check(g: Grid): { pleins: number[]; vides: number[]; cases: number; morceaux: number } {
  const { cols, rows, on } = g, pleins: number[] = [], vides: number[] = []
  let cases = 0, morceaux = 0
  for (let i = 0; i < on.length; i++) cases += on[i]
  for (let r = 0; r + 1 < rows; r++) for (let c = 0; c + 1 < cols; c++) {
    const i = r * cols + c, s = on[i] + on[i + 1] + on[i + cols] + on[i + cols + 1]
    if (s === 4) pleins.push(i); else if (s === 0) vides.push(i)
  }
  const seen = new Uint8Array(on.length)
  for (let s = 0; s < on.length; s++) {
    if (!on[s] || seen[s]) continue
    morceaux++; seen[s] = 1
    for (const q = [s]; q.length;) {
      const i = q.pop()!, c = i % cols
      for (const j of [c > 0 ? i - 1 : -1, c < cols - 1 ? i + 1 : -1, i - cols, i + cols]) if (j >= 0 && j < on.length && on[j] && !seen[j]) { seen[j] = 1; q.push(j) }
    }
  }
  return { pleins, vides, cases, morceaux }
}

// ---------- dessin à la main ----------
export type Sym = 'aucune' | 'h' | 'v' | 'hv' | 'demi' | 'quart'
/** Une case et ses images par la symétrie choisie (le quart de tour ne vaut que sur une trame carrée). */
export function images(c: number, r: number, sym: Sym, cols: number, rows: number): Cell[] {
  const X = cols - 1 - c, Y = rows - 1 - r
  if (sym === 'h') return [[c, r], [X, r]]
  if (sym === 'v') return [[c, r], [c, Y]]
  if (sym === 'hv') return [[c, r], [X, r], [c, Y], [X, Y]]
  if (sym === 'demi') return [[c, r], [X, Y]]
  if (sym === 'quart' && cols === rows) return [[c, r], [Y, c], [X, Y], [r, X]]
  return [[c, r]]
}
/** Remplit (1) ou vide (0) des cases et leurs images. Modifie `g`. */
export function plot(g: Grid, pts: Cell[], v: 0 | 1, sym: Sym) {
  for (const [c, r] of pts) for (const [x, y] of images(c, r, sym, g.cols, g.rows)) if (x >= 0 && y >= 0 && x < g.cols && y < g.rows) g.on[y * g.cols + x] = v
}
/** Les cases traversées d'une case à une autre (pour qu'un geste rapide ne saute rien). */
export function between(c0: number, r0: number, c1: number, r1: number): Cell[] {
  const out: Cell[] = [], n = Math.max(Math.abs(c1 - c0), Math.abs(r1 - r0))
  for (let i = 0; i <= n; i++) out.push([Math.round(c0 + ((c1 - c0) * i) / (n || 1)), Math.round(r0 + ((r1 - r0) * i) / (n || 1))])
  return out
}
/** Trame redimensionnée. `ax` : 0 garde le bord gauche, 0.5 le centre, 1 le bord droit (où commence un texte arabe). */
export function resize(g: Grid, cols: number, rows: number, ax = 0.5): Grid {
  const out = blank(cols, rows), dx = Math.round((cols - g.cols) * ax), dy = Math.floor((rows - g.rows) * (ax === 1 ? 0 : 0.5))
  for (let y = 0; y < g.rows; y++) for (let x = 0; x < g.cols; x++) { const X = x + dx, Y = y + dy; if (g.on[y * g.cols + x] && X >= 0 && Y >= 0 && X < cols && Y < rows) out.on[Y * cols + X] = 1 }
  return out
}
export const shift = (g: Grid, dx: number, dy: number): Grid => { const out = blank(g.cols, g.rows); plot(out, [...g.on].flatMap((v, i) => (v ? [[(i % g.cols) + dx, Math.floor(i / g.cols) + dy] as Cell] : [])), 1, 'aucune'); return out }
export const invert = (g: Grid): Grid => ({ cols: g.cols, rows: g.rows, on: g.on.map((v) => (v ? 0 : 1)) })

// ---------- outils de dessin ----------
/** Trait droit d'une case à une autre : horizontal ou vertical, selon le plus grand des deux écarts (le coufique carré n'a pas d'oblique). */
export const straight = (c0: number, r0: number, c1: number, r1: number): Cell[] => (Math.abs(c1 - c0) >= Math.abs(r1 - r0) ? between(c0, r0, c1, r0) : between(c0, r0, c0, r1))
/** Contour d'un rectangle, d'une case d'épaisseur. */
export const outline = (c0: number, r0: number, c1: number, r1: number): Cell[] => [...between(c0, r0, c1, r0), ...between(c1, r0, c1, r1), ...between(c1, r1, c0, r1), ...between(c0, r1, c0, r0)]
/** Pot : la zone (pleine ou vide, voisines par les côtés) qui contient la case change d'état. Rend une nouvelle trame. */
export function flood(g: Grid, c: number, r: number): Grid {
  const out: Grid = { cols: g.cols, rows: g.rows, on: g.on.slice() }
  if (c < 0 || r < 0 || c >= g.cols || r >= g.rows) return out
  const from = g.on[r * g.cols + c], to = from ? 0 : 1
  for (const q = [r * g.cols + c]; q.length;) {
    const i = q.pop()!
    if (out.on[i] !== from) continue
    out.on[i] = to
    const x = i % g.cols
    if (x > 0) q.push(i - 1); if (x < g.cols - 1) q.push(i + 1); if (i >= g.cols) q.push(i - g.cols); if (i + g.cols < out.on.length) q.push(i + g.cols)
  }
  return out
}
/**
 * Image → trame : `lum` est la luminance moyenne de chaque case (0 noir, 1 blanc), rangées de haut en bas.
 * Le seuil est à mi-chemin du plus sombre et du plus clair ; l'encre est la teinte la moins répandue (dessin noir sur blanc ou blanc sur noir).
 */
export function fromLuminance(lum: ArrayLike<number>, cols: number, rows: number): Grid {
  const g = blank(cols, rows)
  let lo = Infinity, hi = -Infinity, dark = 0
  for (let i = 0; i < g.on.length; i++) { lo = Math.min(lo, lum[i]); hi = Math.max(hi, lum[i]) }
  if (!(hi - lo > 0.08)) return g                                        // image unie : rien à relever
  const th = (lo + hi) / 2
  for (let i = 0; i < g.on.length; i++) if (lum[i] < th) { g.on[i] = 1; dark++ }
  return dark * 2 > g.on.length ? invert(g) : g
}
