/**
 * Art islamique — motifs géométriques (girih, zellige) par la méthode des « polygones en contact » (Hankin, Kaplan) :
 * on part d'un pavage de polygones, deux rayons quittent chaque arête à l'angle de contact et s'arrêtent où ils
 * se rencontrent. Les brins obtenus se croisent : on en tire l'entrelacs (dessus / dessous, alterné le long de
 * chaque brin) et les pièces fermées entre les brins (les carreaux d'un zellige, comptés par forme).
 * Tout est calculé en unités du pavage (arête = 1) ; `girih()` met ensuite à l'échelle du panneau.
 */
export type Pt = [number, number]
export interface Tiling { id: string; nom: string; ordre: number; t1: Pt; t2: Pt; polys: Pt[][] }

const D = Math.PI / 180
const ngon = (n: number, cx: number, cy: number, R: number, rot: number): Pt[] =>
  Array.from({ length: n }, (_, k) => [cx + R * Math.cos((rot + (360 * k) / n) * D), cy + R * Math.sin((rot + (360 * k) / n) * D)] as Pt)
const S3 = Math.sqrt(3), A8 = 1 + Math.SQRT2
const R8 = 0.5 / Math.sin(22.5 * D), R12 = 0.5 / Math.sin(15 * D), R10 = 0.5 / Math.sin(18 * D), AP10 = 0.5 / Math.tan(18 * D)
const tri = (d: number): { t1: Pt; t2: Pt } => ({ t1: [d, 0], t2: [d / 2, (d * S3) / 2] })
const at = (t1: Pt, t2: Pt, a: number, b: number): Pt => [t1[0] * a + t2[0] * b, t1[1] * a + t2[1] * b]

/** Pavages de départ, arête de longueur 1. `ordre` : la plus grande étoile qu'il donne. */
export const TILINGS: Tiling[] = (() => {
  const d12 = 2 + S3, l12 = tri(d12), d612 = 3 + S3, l612 = tri(d612), l36 = tri(2), d346 = 1 + S3, l346 = tri(d346)
  const t10a: Pt = [2 * AP10, 0], t10b: Pt = [2 * AP10 * Math.cos(72 * D), 2 * AP10 * Math.sin(72 * D)]
  const v10 = (o: Pt, deg: number): Pt => [o[0] + R10 * Math.cos(deg * D), o[1] + R10 * Math.sin(deg * D)]
  const o12 = at(t10a, t10b, 1, 1)
  const c = (l: { t1: Pt; t2: Pt }, k: number) => at(l.t1, l.t2, k, k)
  return [
    { id: 'carres', nom: 'Carrés', ordre: 4, t1: [1, 0], t2: [0, 1], polys: [ngon(4, 0, 0, Math.SQRT1_2, 45)] },
    { id: 'hexagones', nom: 'Hexagones', ordre: 6, t1: [1.5, S3 / 2], t2: [0, S3], polys: [ngon(6, 0, 0, 1, 0)] },
    { id: 'triangles', nom: 'Triangles', ordre: 6, t1: [1, 0], t2: [0.5, S3 / 2], polys: [[[0, 0], [1, 0], [0.5, S3 / 2]], [[1, 0], [1.5, S3 / 2], [0.5, S3 / 2]]] },
    { id: 'octogones', nom: 'Octogones et carrés', ordre: 8, t1: [A8, 0], t2: [0, A8], polys: [ngon(8, 0, 0, R8, 22.5), ngon(4, A8 / 2, A8 / 2, Math.SQRT1_2, 0)] },
    { id: 'hex-tri', nom: 'Hexagones et triangles', ordre: 6, ...l36, polys: [ngon(6, 0, 0, 1, 0), ngon(3, ...c(l36, 1 / 3), 1 / S3, 30), ngon(3, ...c(l36, 2 / 3), 1 / S3, 90)] },
    { id: 'hex-car-tri', nom: 'Hexagones, carrés, triangles', ordre: 6, ...l346, polys: [
      ngon(6, 0, 0, 1, 30), ngon(4, ...at(l346.t1, l346.t2, 0.5, 0), Math.SQRT1_2, 45), ngon(4, ...at(l346.t1, l346.t2, 0, 0.5), Math.SQRT1_2, 105),
      ngon(4, ...at(l346.t1, l346.t2, 0.5, 0.5), Math.SQRT1_2, 165), ngon(3, ...c(l346, 1 / 3), 1 / S3, 90), ngon(3, ...c(l346, 2 / 3), 1 / S3, 30)] },
    { id: 'decagones', nom: 'Décagones et nœuds papillon', ordre: 10, t1: t10a, t2: t10b, polys: [
      ngon(10, 0, 0, R10, 18), [v10([0, 0], 54), v10([0, 0], 18), v10(t10a, 126), v10(t10a, 90), v10(o12, 198), v10(t10b, 306)]] },
    { id: 'dodecagones', nom: 'Dodécagones et triangles', ordre: 12, ...l12, polys: [ngon(12, 0, 0, R12, 15), ngon(3, ...c(l12, 1 / 3), 1 / S3, 30), ngon(3, ...c(l12, 2 / 3), 1 / S3, 90)] },
    { id: 'dodec-hex-car', nom: 'Dodécagones, hexagones, carrés', ordre: 12, ...l612, polys: [
      ngon(12, 0, 0, R12, 15), ngon(4, ...at(l612.t1, l612.t2, 0.5, 0), Math.SQRT1_2, 45), ngon(4, ...at(l612.t1, l612.t2, 0, 0.5), Math.SQRT1_2, 105),
      ngon(4, ...at(l612.t1, l612.t2, 0.5, 0.5), Math.SQRT1_2, 165), ngon(6, ...c(l612, 1 / 3), 1, 0), ngon(6, ...c(l612, 2 / 3), 1, 0)] },
  ]
})()

export const area = (p: Pt[]) => { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1] } return a / 2 }
const centroid = (p: Pt[]): Pt => { let x = 0, y = 0; for (const v of p) { x += v[0]; y += v[1] } return [x / p.length, y / p.length] }
const inside = (p: Pt[], x: number, y: number) => {
  let c = false
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > y) !== (p[j][1] > y) && x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c
  return c
}

/** Polygones du pavage qui couvrent le rectangle w × h centré sur l'origine (plus une marge), tous dans le sens direct. */
export function patch(t: Tiling, w: number, h: number): Pt[][] {
  const det = t.t1[0] * t.t2[1] - t.t2[0] * t.t1[1]
  const base = t.polys.map((p) => (area(p) < 0 ? [...p].reverse() : p))
  let rmax = 0
  for (const p of base) { const c = centroid(p); for (const v of p) rmax = Math.max(rmax, Math.hypot(v[0] - c[0], v[1] - c[1])) }
  const pad = 2.5 * rmax, hw = w / 2 + pad, hh = h / 2 + pad
  let lo = [Infinity, Infinity], hi = [-Infinity, -Infinity]
  for (const [x, y] of [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]]) {
    const a = (x * t.t2[1] - y * t.t2[0]) / det, b = (y * t.t1[0] - x * t.t1[1]) / det
    lo = [Math.min(lo[0], a), Math.min(lo[1], b)]; hi = [Math.max(hi[0], a), Math.max(hi[1], b)]
  }
  const out: Pt[][] = []
  for (let i = Math.floor(lo[0]) - 1; i <= Math.ceil(hi[0]) + 1; i++) for (let j = Math.floor(lo[1]) - 1; j <= Math.ceil(hi[1]) + 1; j++) {
    const ox = i * t.t1[0] + j * t.t2[0], oy = i * t.t1[1] + j * t.t2[1]
    for (const p of base) {
      const c = centroid(p)
      if (Math.abs(c[0] + ox) <= hw && Math.abs(c[1] + oy) <= hh) out.push(p.map(([x, y]) => [x + ox, y + oy] as Pt))
    }
  }
  return out
}

export interface GirihParams {
  tiling: string
  angle: number      // angle de contact, degrés (20 à 80)
  saut: number       // 1 : le rayon rejoint celui de l'arête voisine ; 2, 3 : il saute des arêtes (étoiles plus fermées, brins qui se croisent)
  delta: number      // 0 : un point de contact au milieu de l'arête ; jusqu'à 0.4 : deux points écartés (bandes doublées)
  module: number     // longueur d'une arête du pavage, mm
  rotation: number   // degrés
  bande: number      // largeur de la bande, mm
  style: 'entrelacs' | 'lignes' | 'zellige'
}
export const GIRIH_DEFAULTS: GirihParams = { tiling: 'octogones', angle: 67.5, saut: 1, delta: 0, module: 60, rotation: 0, bande: 9, style: 'entrelacs' }

/** Brin élémentaire : part d'un point de contact `a` sur une arête et s'arrête au coude `b`, où il rejoint `mate`. */
export interface Seg { a: Pt; b: Pt; poly: number; mate: number }

function meet(p: Pt, d: Pt, q: Pt, e: Pt): Pt | null {
  const det = d[0] * e[1] - d[1] * e[0], rx = q[0] - p[0], ry = q[1] - p[1]
  if (Math.abs(det) < 1e-9) {
    // Rayons parallèles : s'ils sont sur la même droite et se font face, ils se rejoignent à mi-chemin.
    if (Math.abs(rx * d[1] - ry * d[0]) > 1e-9 || rx * d[0] + ry * d[1] <= 0 || d[0] * e[0] + d[1] * e[1] >= 0) return null
    return [p[0] + rx / 2, p[1] + ry / 2]
  }
  const t = (rx * e[1] - ry * e[0]) / det, u = (rx * d[1] - ry * d[0]) / det
  return t > 1e-7 && u > 1e-7 ? [p[0] + d[0] * t, p[1] + d[1] * t] : null
}

/** Les brins d'un pavage (unités du pavage). */
export function hankin(polys: Pt[][], angleDeg: number, saut = 1, delta = 0): Seg[] {
  const th = angleDeg * D, co = Math.cos(th), si = Math.sin(th), segs: Seg[] = []
  polys.forEach((p, pi) => {
    const n = p.length, s = Math.max(1, Math.min(Math.round(saut), Math.floor((n - 1) / 2)))
    const fw: { o: Pt; d: Pt }[] = [], bw: { o: Pt; d: Pt }[] = []
    for (let i = 0; i < n; i++) {
      const a = p[i], b = p[(i + 1) % n], len = Math.hypot(b[0] - a[0], b[1] - a[1]), ex = (b[0] - a[0]) / len, ey = (b[1] - a[1]) / len
      const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, off = delta * len
      fw.push({ o: [mx - ex * off, my - ey * off], d: [ex * co - ey * si, ex * si + ey * co] })       // vers le sommet suivant, tourné vers l'intérieur
      bw.push({ o: [mx + ex * off, my + ey * off], d: [-ex * co - ey * si, ex * si - ey * co] })      // vers le sommet précédent
    }
    const join = (f: { o: Pt }, g: { o: Pt }, x: Pt) => { const k = segs.length; segs.push({ a: f.o, b: x, poly: pi, mate: k + 1 }, { a: g.o, b: x, poly: pi, mate: k }) }
    const freeF: number[] = [], freeB = new Set<number>(bw.map((_, i) => i))
    for (let i = 0; i < n; i++) {
      const j = (i + s) % n, x = meet(fw[i].o, fw[i].d, bw[j].o, bw[j].d)
      if (x && inside(p, x[0], x[1])) { join(fw[i], bw[j], x); freeB.delete(j) } else freeF.push(i)
    }
    // Rayons restés seuls (autour d'un sommet rentrant, les voisins se tournent le dos) : on les marie
    // au plus court, comme le fait Kaplan, pour qu'aucun brin ne s'arrête en plein polygone.
    const cand: { i: number; j: number; x: Pt; cost: number }[] = []
    for (const i of freeF) for (const j of freeB) {
      if (j === i) continue
      const x = meet(fw[i].o, fw[i].d, bw[j].o, bw[j].d)
      if (x && inside(p, x[0], x[1])) cand.push({ i, j, x, cost: Math.hypot(x[0] - fw[i].o[0], x[1] - fw[i].o[1]) + Math.hypot(x[0] - bw[j].o[0], x[1] - bw[j].o[1]) })
    }
    cand.sort((a, b) => a.cost - b.cost)
    const doneF = new Set<number>()
    for (const c of cand) if (!doneF.has(c.i) && freeB.has(c.j)) { join(fw[c.i], bw[c.j], c.x); doneF.add(c.i); freeB.delete(c.j) }
  })
  return segs
}

/** Points confondus à `eps` près -> même numéro (grille de hachage, voisines comprises). */
class Snap {
  pts: Pt[] = []
  private map = new Map<string, number[]>()
  private eps = 1e-6
  id(x: number, y: number): number {
    const gx = Math.floor(x / this.eps), gy = Math.floor(y / this.eps)
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const k of this.map.get(`${gx + i},${gy + j}`) ?? []) if (Math.abs(this.pts[k][0] - x) <= this.eps && Math.abs(this.pts[k][1] - y) <= this.eps) return k
    const k = this.pts.push([x, y]) - 1, key = `${gx},${gy}`
    const l = this.map.get(key); if (l) l.push(k); else this.map.set(key, [k])
    return k
  }
}

export interface Cross { x: number; y: number; ox: number; oy: number }   // croisement, et direction unitaire du brin qui passe dessus
export interface Face { pts: Pt[]; area: number; cls: number }
export interface PieceClass { nom: string; cotes: number; aire: number; count: number }
/** Passage d'un brin élémentaire par un croisement : `t` de 0 (contact) à 1 (coude), dessus ou dessous. */
export interface Pass { t: number; over: boolean }
/** `passes[i]` : croisements du brin i, dans l'ordre ; `cont[i]` : le brin qui prolonge i au-delà de son point de contact (−1 : aucun). */
export interface Weave { crosses: Cross[]; conflicts: number; strands: number; faces: Face[]; classes: PieceClass[]; passes: Pass[][]; cont: number[] }

/** Entrelacs et pièces d'un ensemble de brins. `keep` : ne garder que les pièces dont le centre y répond. */
export function weave(segs: Seg[], keep: (x: number, y: number) => boolean = () => true): Weave {
  const snap = new Snap(), ns = segs.length
  const ia = segs.map((s) => snap.id(s.a[0], s.a[1])), ib = segs.map((s) => snap.id(s.b[0], s.b[1]))
  const dir = segs.map((s) => { const l = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) || 1; return [(s.b[0] - s.a[0]) / l, (s.b[1] - s.a[1]) / l] as Pt })
  // Passages de chaque brin par un point : (point, position le long du brin).
  const stops: { v: number; t: number }[][] = segs.map(() => [])
  const byPoly = new Map<number, number[]>()
  segs.forEach((s, i) => { const l = byPoly.get(s.poly); if (l) l.push(i); else byPoly.set(s.poly, [i]) })
  for (const list of byPoly.values()) for (let x = 0; x < list.length; x++) for (let y = x + 1; y < list.length; y++) {
    const i = list[x], j = list[y]
    if (segs[i].mate === j) continue
    const p = segs[i].a, q = segs[j].a, d: Pt = [segs[i].b[0] - p[0], segs[i].b[1] - p[1]], e: Pt = [segs[j].b[0] - q[0], segs[j].b[1] - q[1]]
    const det = d[0] * e[1] - d[1] * e[0]
    if (Math.abs(det) < 1e-9) continue
    const rx = q[0] - p[0], ry = q[1] - p[1], t = (rx * e[1] - ry * e[0]) / det, u = (rx * d[1] - ry * d[0]) / det
    if (t < 1e-6 || t > 1 - 1e-6 || u < 1e-6 || u > 1 - 1e-6) continue
    const v = snap.id(p[0] + d[0] * t, p[1] + d[1] * t)
    stops[i].push({ v, t }); stops[j].push({ v, t: u })
  }
  // Suite d'un brin au-delà de son point de contact : le brin du polygone voisin, dans le prolongement.
  const starts = new Map<number, number[]>()
  ia.forEach((v, i) => { const l = starts.get(v); if (l) l.push(i); else starts.set(v, [i]) })
  const cont = new Int32Array(ns).fill(-1)
  for (const l of starts.values()) for (const i of l) for (const j of l) if (i !== j && Math.abs(dir[i][0] * dir[j][1] - dir[i][1] * dir[j][0]) < 1e-6 && dir[i][0] * dir[j][0] + dir[i][1] * dir[j][1] < 0) cont[i] = j
  // Deux brins non alignés qui partent du même point de contact s'y croisent.
  for (const [v, l] of starts) if (l.some((i) => l.some((j) => Math.abs(dir[i][0] * dir[j][1] - dir[i][1] * dir[j][0]) > 1e-6))) for (const i of l) stops[i].push({ v, t: 0 })
  for (const s of stops) s.sort((a, b) => a.t - b.t)

  // ---------- entrelacs : on suit chaque brin d'un bout à l'autre et on alterne dessus / dessous ----------
  const seen = new Uint8Array(ns), visits: { strand: number; k: number; dx: number; dy: number }[][] = snap.pts.map(() => [])
  let strands = 0
  for (let s0 = 0; s0 < ns; s0++) {
    if (seen[s0]) continue
    // Remonter jusqu'au début du brin (ou revenir au départ s'il boucle). Un pas : contact -> voisin -> son coude -> son jumeau.
    let cur = s0, guard = 0
    while (cont[cur] >= 0 && guard++ < ns) { const prev = segs[cont[cur]].mate; if (prev === s0) break; cur = prev }
    // Descendre : `cur` de a vers b, puis son jumeau de b vers a, puis la suite au-delà du contact.
    let k = 0, last = -1, first = -1
    const pass = (i: number, fwd: boolean) => {
      seen[i] = 1
      const l = stops[i]
      for (let x = 0; x < l.length; x++) { const st = l[fwd ? x : l.length - 1 - x]; if (st.v === last) continue; last = st.v; if (first < 0) first = st.v; visits[st.v].push({ strand: strands, k: k++, dx: dir[i][0], dy: dir[i][1] }) }
    }
    for (let i = cur; i >= 0 && !seen[i]; i = cont[segs[i].mate]) { pass(i, true); pass(segs[i].mate, false) }
    // Brin fermé : il revient à son premier croisement, qui ne compte qu'une fois (sinon ce croisement-là n'était plus tressé).
    if (k > 1 && last === first) visits[first].pop()
    strands++
  }
  // Contrainte en chaque croisement simple : un seul des deux passages est dessus. Phase de chaque brin par parcours.
  const adj: { to: number; par: number }[][] = Array.from({ length: strands }, () => [])
  let conflicts = 0
  const simple = visits.map((l) => l.length === 2 && Math.abs(l[0].dx * l[1].dy - l[0].dy * l[1].dx) > 1e-6)
  visits.forEach((l, v) => {
    if (!simple[v]) return
    const par = (l[0].k + l[1].k + 1) & 1
    if (l[0].strand === l[1].strand) { if (par) conflicts++; return }
    adj[l[0].strand].push({ to: l[1].strand, par }); adj[l[1].strand].push({ to: l[0].strand, par })
  })
  const phase = new Int8Array(strands).fill(-1)
  for (let s = 0; s < strands; s++) {
    if (phase[s] >= 0) continue
    phase[s] = 0
    for (const q = [s]; q.length;) { const a = q.pop()!; for (const { to, par } of adj[a]) { if (phase[to] < 0) { phase[to] = phase[a] ^ par; q.push(to) } else if ((phase[to] ^ phase[a]) !== par) conflicts++ } }
  }
  const crosses: Cross[] = [], overAt = new Map<number, { dx: number; dy: number }>()
  visits.forEach((l, v) => {
    if (!simple[v]) return
    const o = ((l[0].k + phase[l[0].strand]) & 1) === 0 ? l[0] : l[1]
    crosses.push({ x: snap.pts[v][0], y: snap.pts[v][1], ox: o.dx, oy: o.dy }); overAt.set(v, o)
  })
  // Le même entrelacs lu brin par brin (pour le sculpter en volume) : un brin est dessus s'il a la direction du passage du dessus.
  const passes: Pass[][] = stops.map((l, i) => l.flatMap((st) => { const o = overAt.get(st.v); return o ? [{ t: st.t, over: Math.abs(dir[i][0] * o.dy - dir[i][1] * o.dx) < 1e-6 }] : [] }))

  // ---------- pièces : faces du graphe plan formé par les brins ----------
  const out: number[][] = snap.pts.map(() => []), heTo: number[] = [], heFrom: number[] = []
  segs.forEach((_, i) => {
    const chain = [ia[i], ...stops[i].filter((s) => s.t > 0).map((s) => s.v), ib[i]]
    for (let x = 0; x + 1 < chain.length; x++) {
      if (chain[x] === chain[x + 1]) continue
      const h = heTo.length
      heFrom.push(chain[x], chain[x + 1]); heTo.push(chain[x + 1], chain[x])   // h et son jumeau h ^ 1
      out[chain[x]].push(h); out[chain[x + 1]].push(h + 1)
    }
  })
  const ang = (h: number) => Math.atan2(snap.pts[heTo[h]][1] - snap.pts[heFrom[h]][1], snap.pts[heTo[h]][0] - snap.pts[heFrom[h]][0])
  const rank = new Int32Array(heTo.length)
  for (const l of out) { l.sort((a, b) => ang(a) - ang(b)); l.forEach((h, r) => { rank[h] = r }) }
  const used = new Uint8Array(heTo.length), faces: Face[] = [], sig = new Map<string, number>(), classes: PieceClass[] = []
  for (let h0 = 0; h0 < heTo.length; h0++) {
    if (used[h0]) continue
    const loop: number[] = []
    let h = h0, spur = false
    do {
      used[h] = 1; loop.push(h)
      const l = out[heTo[h]], tw = h ^ 1
      h = l[(rank[tw] - 1 + l.length) % l.length]      // l'arête suivante en tournant à gauche : la face reste à gauche
      if (h === tw) spur = true
    } while (h !== h0 && loop.length < 4000)
    if (spur || loop.length < 3) continue
    let pts = loop.map((e) => snap.pts[heFrom[e]])
    const a = area(pts)
    if (a <= 1e-9) continue                              // face extérieure (sens inverse) ou dégénérée
    pts = pts.filter((p, i) => { const q = pts[(i + pts.length - 1) % pts.length], r = pts[(i + 1) % pts.length]; return Math.abs((p[0] - q[0]) * (r[1] - p[1]) - (p[1] - q[1]) * (r[0] - p[0])) > 1e-7 })
    const c = centroid(pts)
    if (pts.length < 3 || !keep(c[0], c[1])) continue
    const key = `${pts.length}:${a.toPrecision(4)}`
    let cls = sig.get(key)
    if (cls === undefined) { cls = classes.push({ nom: nameOf(pts), cotes: pts.length, aire: a, count: 0 }) - 1; sig.set(key, cls) }
    classes[cls].count++
    faces.push({ pts, area: a, cls })
  }
  // Classes rangées de la plus grande pièce à la plus petite (c'est l'ordre des couleurs).
  const order = classes.map((_, i) => i).sort((x, y) => classes[y].aire - classes[x].aire), remap = new Map(order.map((o, i) => [o, i]))
  for (const f of faces) f.cls = remap.get(f.cls)!
  return { crosses, conflicts, strands, faces, classes: order.map((o) => classes[o]), passes, cont: Array.from(cont) }
}

const POLY = ['', '', '', 'Triangle', 'Quadrilatère', 'Pentagone', 'Hexagone', 'Heptagone', 'Octogone', 'Ennéagone', 'Décagone', 'Hendécagone', 'Dodécagone']
function nameOf(p: Pt[]): string {
  const n = p.length
  let reflex = 0, alt = true
  const turn = p.map((v, i) => { const q = p[(i + n - 1) % n], r = p[(i + 1) % n]; return (v[0] - q[0]) * (r[1] - v[1]) - (v[1] - q[1]) * (r[0] - v[0]) < 0 })
  turn.forEach((t, i) => { if (t) reflex++; if (t === turn[(i + 1) % n]) alt = false })
  if (n >= 6 && n % 2 === 0 && alt && reflex === n / 2) return `Étoile à ${n / 2} branches`
  if (!reflex) return POLY[n] ?? `Polygone à ${n} côtés`
  return `Pièce à ${n} côtés`
}

export interface Girih { segs: Seg[]; weave: Weave; longueur: number; tiling: Tiling }

/** Le motif complet d'un panneau W × H, en millimètres, origine en haut à gauche du panneau. */
export function girih(p: GirihParams, W: number, H: number): Girih {
  const tiling = TILINGS.find((t) => t.id === p.tiling) ?? TILINGS[3], m = Math.max(1, p.module)
  const co = Math.cos(p.rotation * D), si = Math.sin(p.rotation * D)
  // Rectangle à couvrir dans le repère du pavage : le panneau tourné tient dans son cercle englobant.
  const r = Math.hypot(W, H) / m
  const unit = hankin(patch(tiling, r, r), p.angle, p.saut, p.delta)
  const map = ([x, y]: Pt): Pt => [W / 2 + (x * co - y * si) * m, H / 2 + (x * si + y * co) * m]
  const segs = unit.map((s) => ({ ...s, a: map(s.a), b: map(s.b) }))
  const w = weave(unit, (x, y) => { const q = map([x, y]); return q[0] >= 0 && q[0] <= W && q[1] >= 0 && q[1] <= H })
  let longueur = 0
  for (const s of segs) { const mx = (s.a[0] + s.b[0]) / 2, my = (s.a[1] + s.b[1]) / 2; if (mx >= 0 && mx <= W && my >= 0 && my <= H) longueur += Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) }
  return {
    segs, longueur, tiling,
    weave: {
      ...w,
      crosses: w.crosses.map((c) => { const q = map([c.x, c.y]); return { x: q[0], y: q[1], ox: c.ox * co - c.oy * si, oy: c.ox * si + c.oy * co } }).filter((c) => c.x >= -m && c.x <= W + m && c.y >= -m && c.y <= H + m),
      faces: w.faces.map((f) => ({ ...f, pts: f.pts.map(map), area: f.area * m * m })),
      classes: w.classes.map((c) => ({ ...c, aire: c.aire * m * m })),
    },
  }
}

/** Angle de contact « classique » d'un pavage : celui qui donne des étoiles régulières dans son plus grand polygone. */
export const classicAngle = (t: Tiling) => ({ 4: 45, 6: 60, 8: 67.5, 10: 54, 12: 60 } as Record<number, number>)[t.ordre] ?? 60
