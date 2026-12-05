/**
 * Art islamique — l'entrelacs en volume (effet « nœud ») : là où deux brins d'un motif géométrique se croisent,
 * celui du dessus garde toute sa hauteur et celui du dessous plonge, puis remonte vers son croisement suivant.
 * On lit les croisements brin par brin (`Weave.passes`), on en tire le niveau le long de chaque brin
 * (+1 dessus, −1 dessous, raccord doux entre deux croisements), puis une carte de hauteurs du panneau.
 * La carte sert aux trois volumes : bas-relief, moule, et plaque ajourée (`piercedSolid`). Fonctions pures.
 */
import type { Seg, Pass } from './girih'

export interface KnotInput { segs: Seg[]; passes: Pass[][]; cont: number[] }
/** Croisements vus d'un brin : abscisses `s` (depuis son point de contact, mêmes unités que les brins) et niveaux `l`. */
export interface Knots { s: number[]; l: number[] }

const lenOf = (s: Seg) => Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1])

/**
 * Les croisements de chaque brin élémentaire, y compris le premier rencontré au-delà de chacun de ses bouts
 * (en suivant le brin : par le coude vers son jumeau, par le point de contact vers son prolongement).
 */
export function knotLevels(k: KnotInput): Knots[] {
  const { segs, passes, cont } = k, len = segs.map(lenOf)
  const beyond = (i: number, end: 'a' | 'b'): [number, number] | null => {
    let dist = 0, cur = i, e = end
    for (let step = 0; step < 48; step++) {
      const nxt = e === 'b' ? segs[cur].mate : cont[cur]
      if (nxt < 0 || nxt === i) return null
      const ps = passes[nxt]
      if (ps.length) { const p = e === 'b' ? ps[ps.length - 1] : ps[0]; return [dist + (e === 'b' ? 1 - p.t : p.t) * len[nxt], p.over ? 1 : -1] }
      dist += len[nxt]; cur = nxt; e = e === 'b' ? 'a' : 'b'      // entré par le coude, on ressort par le contact, et inversement
    }
    return null
  }
  return segs.map((_, i) => {
    const s: number[] = [], l: number[] = [], ps = passes[i]
    const A = ps.length && ps[0].t < 1e-9 ? null : beyond(i, 'a'), B = beyond(i, 'b')
    if (A) { s.push(-A[0]); l.push(A[1]) }
    for (const p of ps) { s.push(p.t * len[i]); l.push(p.over ? 1 : -1) }
    if (B) { s.push(len[i] + B[0]); l.push(B[1]) }
    return { s, l }
  })
}

/** Niveau du brin à l'abscisse `x` : un palier de `flat` autour de chaque croisement, un raccord en S entre deux. Sans croisement : dessus. */
export function levelAt(k: Knots, x: number, flat: number): number {
  const n = k.s.length
  if (!n) return 1
  if (x <= k.s[0]) return k.l[0]
  if (x >= k.s[n - 1]) return k.l[n - 1]
  let i = 0
  while (x > k.s[i + 1]) i++
  const D = k.s[i + 1] - k.s[i], p = Math.min(flat, 0.45 * D), u = D - 2 * p > 1e-9 ? Math.min(1, Math.max(0, (x - k.s[i] - p) / (D - 2 * p))) : 0.5
  return k.l[i] + (k.l[i + 1] - k.l[i]) * u * u * (3 - 2 * u)
}

export interface KnotOpts { W: number; H: number; nx: number; ny: number; bande: number; amp: number; cadre: number }
/** `f` : couverture par la matière (0 à 1) ; `z` : hauteur relative de la matière en ce point (1 − amp à 1) ; `h` = f · z, le bas-relief. */
export interface KnotField { f: Float32Array; z: Float32Array; h: Float32Array }

/**
 * Carte nx × ny du panneau W × H (rangées de haut en bas, un point par nœud de la grille de `reliefSolid`).
 * `amp` (0 à 1) : part de la hauteur que perd le brin qui passe dessous. Les coudes sont en onglet, comme à plat.
 */
export function knotField(k: KnotInput, o: KnotOpts): KnotField {
  const { segs } = k, { W, H, nx, ny } = o, w2 = o.bande / 2, px = W / (nx - 1), py = H / (ny - 1), aa = Math.max(px, py)
  const f = new Float32Array(nx * ny), z = new Float32Array(nx * ny).fill(1), h = new Float32Array(nx * ny)
  const knots = knotLevels(k), len = segs.map(lenOf), dir = segs.map((s, i) => [(s.b[0] - s.a[0]) / (len[i] || 1), (s.b[1] - s.a[1]) / (len[i] || 1)])
  // Onglet au coude : il dépasse du coude de (bande / 2) / sin(angle / 2), borné pour les coudes très fermés.
  const miter = segs.map((s, i) => { const m = dir[s.mate], c = Math.min(1, Math.max(-1, dir[i][0] * m[0] + dir[i][1] * m[1])); return Math.min(4 * o.bande, w2 / Math.max(0.12, Math.sqrt((1 - c) / 2))) })
  // Brins rangés par cases, pour ne comparer chaque point qu'à ses voisins.
  const B = Math.max(2 * o.bande, 6 * aa), bw = Math.ceil(W / B) + 1, bh = Math.ceil(H / B) + 1, bins: number[][] = Array.from({ length: bw * bh }, () => [])
  segs.forEach((s, i) => {
    const r = w2 + aa, e = r + miter[i]
    const x0 = Math.min(s.a[0] - r, s.b[0] - e), x1 = Math.max(s.a[0] + r, s.b[0] + e), y0 = Math.min(s.a[1] - r, s.b[1] - e), y1 = Math.max(s.a[1] + r, s.b[1] + e)
    if (x1 < 0 || y1 < 0 || x0 > W || y0 > H) return
    for (let by = Math.max(0, Math.floor(y0 / B)); by <= Math.min(bh - 1, Math.floor(y1 / B)); by++) for (let bx = Math.max(0, Math.floor(x0 / B)); bx <= Math.min(bw - 1, Math.floor(x1 / B)); bx++) bins[by * bw + bx].push(i)
  })
  const cov = (q: number) => Math.min(1, Math.max(0, 0.5 + (w2 - Math.abs(q)) / aa)), flat = 0.6 * o.bande
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = i * px, y = j * py, at = j * nx + i
    if (o.cadre > 0 && (x < o.cadre || y < o.cadre || x > W - o.cadre || y > H - o.cadre)) { f[at] = h[at] = 1; continue }
    for (const si of bins[Math.min(bh - 1, Math.floor(y / B)) * bw + Math.min(bw - 1, Math.floor(x / B))]) {
      const s = segs[si], d = dir[si], rx = x - s.a[0], ry = y - s.a[1], along = rx * d[0] + ry * d[1]
      if (along < -aa) continue
      let c = cov(rx * d[1] - ry * d[0])
      if (c <= 0) continue
      if (along > len[si]) {
        // Au-delà du coude : seulement le coin d'onglet, c'est-à-dire ce qui est aussi dans la bande du jumeau, au-delà de son bout.
        const m = segs[s.mate], dm = dir[s.mate], mx = x - m.a[0], my = y - m.a[1]
        if (along > len[si] + miter[si] || mx * dm[0] + my * dm[1] <= len[s.mate]) continue
        c = Math.min(c, cov(mx * dm[1] - my * dm[0]))
        if (c <= 0) continue
      }
      const zf = 1 - (o.amp * (1 - levelAt(knots[si], Math.min(along, len[si]), flat))) / 2
      if (c > f[at]) f[at] = c
      if (c * zf > h[at]) { h[at] = c * zf; z[at] = zf }
    }
  }
  // La marche entre le brin du dessus et celui du dessous devient une courte pente (sinon elle sort en dents de scie
  // le long des brins en biais). Moyenne des voisins pondérée par la matière : le vide ne tire pas les bords vers le haut.
  for (let pass = 0; pass < 2; pass++) {
    const src = z.slice()
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const at = j * nx + i
      if (f[at] <= 0) continue
      let sum = 0, wt = 0
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const x = i + di, y = j + dj
        if (x < 0 || y < 0 || x >= nx || y >= ny) continue
        const k = y * nx + x, w = f[k] * (di && dj ? 1 : 2)
        sum += w * src[k]; wt += w
      }
      z[at] = sum / wt
    }
  }
  for (let i = 0; i < h.length; i++) h[i] = f[i] * z[i]
  return { f, z, h }
}
