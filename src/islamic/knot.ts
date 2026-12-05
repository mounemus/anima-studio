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

// ---------- tressage réel : chaque brin est un ruban qui passe vraiment dessus ou dessous ----------
export type Profil = 'plat' | 'bombe' | 'biseau'
/** Coupes en travers d'un ruban (u de −1 à 1) : là où son dessus change de pente. */
const ACROSS: Record<Profil, number[]> = { plat: [-1, 1], biseau: [-1, -0.55, 0.55, 1], bombe: Array.from({ length: 9 }, (_, k) => -Math.cos((k * Math.PI) / 8)) }
/** Hauteur du dessus au-dessus de l'axe, en part de la demi-épaisseur : 1 au milieu, 0,4 au bord pour un brin bombé ou biseauté. */
export const crown = (p: Profil, u: number) => (p === 'plat' ? 1 : p === 'biseau' ? Math.min(1, 0.4 + (1 - Math.abs(u)) / 0.75) : 0.4 + 0.6 * Math.sqrt(Math.max(0, 1 - u * u)))

export interface RibbonOpts { W: number; H: number; bande: number; epaisseur: number; amp: number; cadre: number; profil: Profil; socle: number }
interface V { x: number; y: number; zt: number; zb: number; wall: boolean }   // `wall` : l'arête qui part de ce point est un flanc à fermer

/**
 * Les brins en rubans d'épaisseur constante, qui ondulent : au croisement, celui du dessus est posé sur celui du
 * dessous (ils se pénètrent un peu, pour ne faire qu'une pièce à l'impression) et ses flancs restent verticaux.
 * Hauteur totale `epaisseur` ; `amp` (0 à 1) règle l'écart entre les deux nappes (0 : rubans à plat).
 * `socle` > 0 : une semelle sous les rubans, qui descendent jusqu'à elle (bas-relief sans contre-dépouille).
 * Chaque ruban, la bordure et la semelle sont des volumes fermés qui se recouvrent ; y vers le haut, z vers le haut.
 */
export function knotRibbons(k: KnotInput, o: RibbonOpts): { positions: Float32Array; indices: Uint32Array } {
  const { segs, cont } = k, { W, H } = o, w2 = o.bande / 2, t = o.epaisseur / (1 + o.amp), gap = o.epaisseur - t, flat = 0.6 * o.bande, top = o.socle + o.epaisseur
  const pos: number[] = [], idx: number[] = [], grid = new Map<number, number[]>(), EPS = 1e-4
  // Points confondus -> même numéro (cases de hachage, voisines comprises) : les tronçons d'un ruban se soudent.
  const vid = (x: number, y: number, z: number): number => {
    const Y = H - y, gx = Math.floor(x / EPS), gy = Math.floor(Y / EPS), gz = Math.floor(z / EPS)
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
      const l = grid.get(((gx + a) * 73856093) ^ ((gy + b) * 19349663) ^ ((gz + c) * 83492791))
      if (l) for (const i of l) if (Math.abs(pos[i * 3] - x) <= EPS && Math.abs(pos[i * 3 + 1] - Y) <= EPS && Math.abs(pos[i * 3 + 2] - z) <= EPS) return i
    }
    const i = pos.length / 3, key = (gx * 73856093) ^ (gy * 19349663) ^ (gz * 83492791), l = grid.get(key)
    pos.push(x, Y, z); if (l) l.push(i); else grid.set(key, [i])
    return i
  }
  const tri = (a: number, b: number, c: number) => { if (a !== b && b !== c && a !== c) idx.push(a, b, c) }
  /** Un prisme : le polygone (convexe) entre ses deux nappes, flancs fermés là où `wall` le demande. */
  const prism = (p: V[]) => {
    const n = p.length
    if (n < 3) return
    let area = 0
    for (let i = 0; i < n; i++) { const a = p[i], b = p[(i + 1) % n]; area += a.x * b.y - b.x * a.y }
    if (Math.abs(area) < 1e-9) return
    // Sens direct dans le repère de sortie (y vers le haut), pour des faces tournées vers l'extérieur.
    const q = area > 0 ? p.map((_, i) => ({ ...p[n - 1 - i], wall: p[(2 * n - 2 - i) % n].wall })) : p
    const T = q.map((v) => vid(v.x, v.y, v.zt)), B = q.map((v) => vid(v.x, v.y, v.zb))
    for (let i = 1; i + 1 < n; i++) { tri(T[0], T[i], T[i + 1]); tri(B[0], B[i + 1], B[i]) }
    for (let i = 0; i < n; i++) if (q[i].wall) { const j = (i + 1) % n; tri(B[i], B[j], T[j]); tri(B[i], T[j], T[i]) }
  }
  const clip = (p: V[], side: (v: V) => number): V[] => {
    const out: V[] = []
    for (let i = 0; i < p.length; i++) {
      const A = p[i], B = p[(i + 1) % p.length], da = side(A), db = side(B)
      if (da >= 0) out.push(Math.abs(da) < 1e-9 && Math.abs(db) < 1e-9 ? { ...A, wall: true } : A)   // arête posée sur le bord du panneau : c'est un flanc
      if ((da >= 0) !== (db >= 0)) { const f = da / (da - db); out.push({ x: A.x + (B.x - A.x) * f, y: A.y + (B.y - A.y) * f, zt: A.zt + (B.zt - A.zt) * f, zb: A.zb + (B.zb - A.zb) * f, wall: da >= 0 ? true : A.wall }) }
    }
    return out
  }
  const m = o.cadre > 0 ? o.cadre / 2 : 0, x0 = m, y0 = m, x1 = W - m, y1 = H - m      // les bouts des rubans entrent dans la bordure
  const sides = [(v: V) => v.x - x0, (v: V) => x1 - v.x, (v: V) => v.y - y0, (v: V) => y1 - v.y]

  const len = segs.map(lenOf), dir = segs.map((s, i) => [(s.b[0] - s.a[0]) / (len[i] || 1), (s.b[1] - s.a[1]) / (len[i] || 1)]), knots = knotLevels(k)
  const lv = (i: number, s: number) => levelAt(knots[i], s, flat)
  // Niveau aux deux bouts, pris une seule fois par raccord : les deux tronçons s'y rejoignent exactement.
  const atEnd = segs.map((s, i) => { const j = Math.min(i, s.mate); return lv(j, len[j]) }), atStart = segs.map((_, i) => (cont[i] >= 0 && cont[i] < i ? lv(cont[i], 0) : lv(i, 0)))
  const us = ACROSS[o.profil], J = us.length - 1, ds = Math.max(0.5, 0.2 * o.bande), far = 5 * o.bande
  segs.forEach((s, i) => {
    if (len[i] < 1e-9 || Math.max(s.a[0], s.b[0]) < x0 - far || Math.min(s.a[0], s.b[0]) > x1 + far || Math.max(s.a[1], s.b[1]) < y0 - far || Math.min(s.a[1], s.b[1]) > y1 + far) return
    const d = dir[i], n = [-d[1], d[0]], dm = dir[s.mate], nm = [-dm[1], dm[0]]
    // Coude en onglet : la coupe suit la bissectrice, la même vue des deux tronçons.
    let M = [n[0] - nm[0], n[1] - nm[1]]
    const ml = Math.hypot(M[0], M[1])
    M = ml < 1e-9 ? n : [M[0] / ml, M[1] / ml]
    let L = w2 / Math.max(1e-6, M[0] * n[0] + M[1] * n[1]), e = L * (M[0] * d[0] + M[1] * d[1])
    const emax = Math.min(0.9 * len[i], 0.9 * len[s.mate], 4 * o.bande)
    if (Math.abs(e) > emax) { L *= emax / Math.abs(e); e = Math.sign(e) * emax }
    const sEnd = (len[i] - Math.abs(e)) * 0.98, K = Math.max(1, Math.ceil(sEnd / ds))
    const station = (lx: number, ly: number, rx: number, ry: number, level: number): V[] => {
      const zc = o.socle + o.epaisseur / 2 + (gap / 2) * level, zb = o.socle > 0 ? o.socle / 2 : zc - t / 2
      return us.map((u) => { const f = (u + 1) / 2; return { x: lx + (rx - lx) * f, y: ly + (ry - ly) * f, zt: zc + (t / 2) * crown(o.profil, u), zb, wall: false } })
    }
    const st: V[][] = []
    for (let q = 0; q <= K; q++) {
      const sq = (sEnd * q) / K, px = s.a[0] + d[0] * sq, py = s.a[1] + d[1] * sq
      st.push(station(px + n[0] * w2, py + n[1] * w2, px - n[0] * w2, py - n[1] * w2, q ? lv(i, sq) : atStart[i]))
    }
    st.push(station(s.b[0] + M[0] * L, s.b[1] + M[1] * L, s.b[0] - M[0] * L, s.b[1] - M[1] * L, atEnd[i]))
    for (let q = 0; q + 1 < st.length; q++) for (let j = 0; j < J; j++) {
      let p: V[] = [{ ...st[q][j], wall: q === 0 && cont[i] < 0 }, { ...st[q][j + 1], wall: j + 1 === J }, { ...st[q + 1][j + 1], wall: false }, { ...st[q + 1][j], wall: j === 0 }]
      if (p.some((v) => v.x <= x0 || v.x >= x1 || v.y <= y0 || v.y >= y1)) for (const side of sides) { p = clip(p, side); if (p.length < 3) break }
      prism(p)
    }
  })
  const box = (pts: [number, number, boolean][], zb: number) => prism(pts.map(([x, y, wall]) => ({ x, y, zt: top, zb, wall })))
  if (o.cadre > 0) {
    // Bordure : quatre trapèzes qui se rejoignent en onglet, de toute la hauteur.
    const c = Math.min(o.cadre, W / 2, H / 2), zb = o.socle > 0 ? o.socle / 2 : 0
    box([[0, 0, true], [W, 0, false], [W - c, c, true], [c, c, false]], zb); box([[W, 0, true], [W, H, false], [W - c, H - c, true], [W - c, c, false]], zb)
    box([[W, H, true], [0, H, false], [c, H - c, true], [W - c, H - c, false]], zb); box([[0, H, true], [0, 0, false], [c, c, true], [c, H - c, false]], zb)
  }
  if (o.socle > 0) prism([[0, 0], [W, 0], [W, H], [0, H]].map(([x, y]) => ({ x, y, zt: o.socle, zb: 0, wall: true })))
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) }
}
