/**
 * Moteur du modelage à la main : objets, brosses, masque, peinture, calques, symétries,
 * subdivision, historique. Calcul pur (aucun affichage), testé par `clay.test.ts`.
 *
 * Règle d'or de l'historique : `edit()` range l'état courant TEL QUEL et donne à l'objet actif
 * des copies de ses tableaux. Un tableau déjà rangé n'est donc jamais modifié ; les tableaux
 * d'index et les calques, eux, sont toujours remplacés, jamais écrits en place.
 */

export interface Layer { id: number; name: string; w: number; on: boolean; d: Float32Array }
export interface Piece {
  id: number; name: string; on: boolean
  idx: Uint32Array
  pos: Float32Array
  mask: Float32Array            // 0 = libre, 1 = protégé
  paint: Float32Array           // r, v, b (linéaires) et opacité de la peinture
  layers: Layer[]
  layer: number                 // id du calque qui reçoit les coups de brosse, 0 = la base
}
export interface MeshIn { pos: Float32Array; idx: Uint32Array; mask?: Float32Array; paint?: Float32Array }

export type Brush =
  | 'argile' | 'brosse' | 'deplacer' | 'etirer' | 'elastique' | 'lisser' | 'gonfler' | 'pli' | 'pincer'
  | 'aplatir' | 'racler' | 'combler' | 'couche' | 'pousser' | 'tampon'
  | 'masque' | 'peindre' | 'estomper'
/** Outils qui suivent un point attrapé au début du geste. */
export const GRABS: Brush[] = ['deplacer', 'elastique']

export interface Sym { x: boolean; y: boolean; z: boolean; radial: number }
type M3 = number[]

/** Les transformations de la symétrie : l'identité d'abord, puis miroirs et rotations autour de Y. */
export function symmetries(s: Sym): M3[] {
  const out: M3[] = [], n = Math.max(1, Math.round(s.radial))
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2, c = Math.cos(a), q = Math.sin(a)
    for (const sx of s.x ? [1, -1] : [1]) for (const sy of s.y ? [1, -1] : [1]) for (const sz of s.z ? [1, -1] : [1]) {
      const m = [c * sx, 0, q * sz, 0, sy, 0, -q * sx, 0, c * sz]
      if (!out.some((o) => o.every((v, i) => Math.abs(v - m[i]) < 1e-6))) out.push(m)   // radial pair + miroirs : des doublons
    }
  }
  return out
}
const mul = (m: M3, v: ArrayLike<number>): number[] => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]]

// ── Topologie : triangles et voisins de chaque sommet, en tableaux plats ──
export interface Topo { ts: Uint32Array; t: Uint32Array; ns: Uint32Array; n: Uint32Array; edge: Uint8Array }
const topos = new WeakMap<Uint32Array, Topo>()
export function topoOf(idx: Uint32Array, V: number): Topo {
  const known = topos.get(idx); if (known) return known
  const ts = new Uint32Array(V + 1)
  for (let i = 0; i < idx.length; i++) ts[idx[i] + 1]++
  for (let i = 0; i < V; i++) ts[i + 1] += ts[i]
  const at = ts.slice(), t = new Uint32Array(idx.length)
  for (let i = 0; i < idx.length; i++) t[at[idx[i]]++] = (i / 3) | 0
  const ns = new Uint32Array(V + 1), n = new Uint32Array(idx.length * 2), edge = new Uint8Array(V)
  const stamp = new Int32Array(V).fill(-1), seen = new Uint8Array(V)
  let w = 0
  for (let v = 0; v < V; v++) {
    const from = w
    for (let k = ts[v]; k < ts[v + 1]; k++) for (let j = 0; j < 3; j++) {
      const u = idx[t[k] * 3 + j]; if (u === v) continue
      if (stamp[u] !== v) { stamp[u] = v; seen[u] = 1; n[w++] = u } else seen[u]++
    }
    for (let k = from; k < w; k++) if (seen[n[k]] === 1) { edge[v] = 1; break }   // voisin vu une seule fois : bord ouvert
    ns[v + 1] = w
  }
  const topo = { ts, t, ns, n: n.slice(0, w), edge }
  topos.set(idx, topo)
  return topo
}

export function normalsOf(pos: Float32Array, idx: Uint32Array): Float32Array {
  const out = new Float32Array(pos.length)
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2]
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx
    for (const q of [a, b, c]) { out[q] += x; out[q + 1] += y; out[q + 2] += z }
  }
  for (let i = 0; i < out.length; i += 3) { const l = Math.hypot(out[i], out[i + 1], out[i + 2]) || 1; out[i] /= l; out[i + 1] /= l; out[i + 2] /= l }
  return out
}

/** Un seul maillage à partir de plusieurs. */
export function joinMeshes(ms: MeshIn[]): Required<MeshIn> {
  const nv = ms.reduce((a, m) => a + m.pos.length / 3, 0), ni = ms.reduce((a, m) => a + m.idx.length, 0)
  const out = { pos: new Float32Array(nv * 3), idx: new Uint32Array(ni), mask: new Float32Array(nv), paint: new Float32Array(nv * 4) }
  let v = 0, i = 0
  for (const m of ms) {
    out.pos.set(m.pos, v * 3); if (m.mask) out.mask.set(m.mask, v); if (m.paint) out.paint.set(m.paint, v * 4)
    for (let k = 0; k < m.idx.length; k++) out.idx[i + k] = m.idx[k] + v
    v += m.pos.length / 3; i += m.idx.length
  }
  return out
}

export interface DabOpts {
  brush: Brush; r: number; s: number; neg: boolean
  color?: [number, number, number]
  alpha?: { w: number; h: number; d: Float32Array } | null    // motif en niveaux 0..1
  up?: number[]                                                // haut du motif du tampon
}
interface Grab { i: Uint32Array; f: Float32Array; m: M3; c: number[] }
interface Snap { pieces: Piece[]; cur: number }

const HISTORY_BYTES = 500e6, HISTORY_STEPS = 60
export const MAX_VERTS = 600_000

export class Clay {
  pieces: Piece[] = []
  cur = 0                                  // id de l'objet actif
  nrm: Float32Array = new Float32Array(0)                // normales de l'objet actif
  past: Snap[] = []; future: Snap[] = []
  version = 0                              // change à toute modification
  private ids = 1
  private mark = new Uint32Array(0); private tick = 0
  // le geste en cours
  private p0: Float32Array | null = null; private n0: Float32Array | null = null
  private lay: Float32Array | null = null
  private grabs: Grab[] = []; private lastGrab: Set<number> | null = null
  touched = new Set<number>()

  get piece(): Piece { return this.pieces.find((p) => p.id === this.cur) ?? this.pieces[0] }
  get V() { return this.piece.pos.length / 3 }
  topo() { return topoOf(this.piece.idx, this.V) }
  newId() { return this.ids++ }

  make(m: MeshIn, name: string): Piece {
    const V = m.pos.length / 3
    return { id: this.newId(), name, on: true, idx: m.idx, pos: m.pos, mask: m.mask?.length === V ? m.mask : new Float32Array(V), paint: m.paint?.length === V * 4 ? m.paint : new Float32Array(V * 4), layers: [], layer: 0 }
  }
  /** Remplace toute la scène (chargement, boule neuve) : l'historique repart de zéro. */
  load(pieces: Piece[], cur?: number) {
    this.pieces = pieces; this.cur = cur ?? pieces[0].id
    this.ids = Math.max(this.ids, 1 + Math.max(0, ...pieces.flatMap((p) => [p.id, ...p.layers.map((l) => l.id)])))
    this.past = []; this.future = []; this.fresh()
  }
  /** Après un changement d'objet actif, de maillage ou de positions d'un bloc. */
  fresh() { this.nrm = normalsOf(this.piece.pos, this.piece.idx); if (this.mark.length < this.V) { this.mark = new Uint32Array(this.V); this.tick = 0 } this.version++ }
  select(id: number) { if (id !== this.cur && this.pieces.some((p) => p.id === id)) { this.cur = id; this.fresh() } }

  // ── Historique ──
  private snap(): Snap { return { pieces: this.pieces.map((p) => ({ ...p, layers: p.layers.map((l) => ({ ...l })) })), cur: this.cur } }
  /** À appeler avant toute modification. */
  edit() {
    this.past.push(this.snap()); this.future = []
    let bytes = 0
    for (let i = this.past.length - 1; i >= 0; i--) { bytes += (this.past[i].pieces.find((p) => p.id === this.past[i].cur)?.pos.length ?? 0) * 11; if (bytes > HISTORY_BYTES || this.past.length - i > HISTORY_STEPS) { this.past.splice(0, i + 1); break } }
    const p = this.piece
    p.pos = p.pos.slice(); p.mask = p.mask.slice(); p.paint = p.paint.slice()
  }
  private back(from: Snap[], to: Snap[]): boolean {
    const s = from.pop(); if (!s) return false
    to.push(this.snap()); this.pieces = s.pieces; this.cur = s.cur; this.fresh(); return true
  }
  undo() { return this.back(this.past, this.future) }
  redo() { return this.back(this.future, this.past) }

  // ── Geste ──
  begin() {
    this.edit()
    const h = this.past[this.past.length - 1]
    this.p0 = h.pieces.find((p) => p.id === h.cur)!.pos; this.n0 = this.nrm.slice(); this.lay = null; this.grabs = []; this.lastGrab = null; this.touched.clear()
  }
  end() {
    const p = this.piece, L = p.layers.find((l) => l.id === p.layer)
    if (L && this.p0 && this.touched.size) {
      const d = L.d.slice(), w = Math.max(0.05, L.w)
      for (const i of this.touched) for (let k = i * 3; k < i * 3 + 3; k++) d[k] += (p.pos[k] - this.p0[k]) / w
      p.layers = p.layers.map((l) => (l === L ? { ...L, d } : l))
    }
    this.p0 = this.n0 = this.lay = null; this.grabs = []; this.lastGrab = null; this.version++
  }

  /** Attrape la matière autour d'un point (Déplacer, Élastique). */
  grab(c: ArrayLike<number>, o: DabOpts, sym: M3[]) {
    const { pos, mask } = this.piece, V = this.V
    this.grabs = sym.map((m) => {
      const q = mul(m, c), is: number[] = [], fs: number[] = [], el = o.brush === 'elastique', R = el ? o.r * 6 : o.r, R2 = R * R
      for (let i = 0; i < V; i++) {
        const x = pos[i * 3] - q[0], y = pos[i * 3 + 1] - q[1], z = pos[i * 3 + 2] - q[2], d2 = x * x + y * y + z * z
        if (d2 > R2) continue
        const t = 1 - d2 / R2, f = (el ? t * t : t * t) * (1 - mask[i])
        if (f > 0) { is.push(i); fs.push(f) }
      }
      return { i: Uint32Array.from(is), f: Float32Array.from(fs), m, c: q }
    })
  }
  /** Tire ce qui a été attrapé : `d` est le déplacement total depuis le début du geste. */
  pull(d: ArrayLike<number>, o: DabOpts) {
    const p0 = this.p0; if (!p0) return
    const { pos } = this.piece, acc = new Map<number, [number, number, number, number]>()
    const eps = o.r, e2 = eps * eps
    for (const g of this.grabs) {
      const F = mul(g.m, d)
      for (let k = 0; k < g.i.length; k++) {
        const i = g.i[k], f = g.f[k]
        let ux = F[0] * f, uy = F[1] * f, uz = F[2] * f, w = f
        if (o.brush === 'elastique') {
          // Kelvinlet régularisé (de Goes et James 2017), ν = 0,5 : la matière alentour suit en gardant son volume.
          const x = p0[i * 3] - g.c[0], y = p0[i * 3 + 1] - g.c[1], z = p0[i * 3 + 2] - g.c[2], re2 = x * x + y * y + z * z + e2, re = Math.sqrt(re2)
          const A = (0.5 / re + 0.5 * e2 / (re2 * re)) * eps, B = (0.5 / (re2 * re)) * eps * (x * F[0] + y * F[1] + z * F[2])
          ux = (A * F[0] + B * x) * f; uy = (A * F[1] + B * y) * f; uz = (A * F[2] + B * z) * f; w = A * f
        }
        const a = acc.get(i); if (a) { a[0] += ux; a[1] += uy; a[2] += uz; a[3] += w } else acc.set(i, [ux, uy, uz, w])
      }
    }
    const s = Math.min(1, o.s * 1.4)
    for (const [i, a] of acc) { const k = s / Math.max(1, a[3]); pos[i * 3] = p0[i * 3] + a[0] * k; pos[i * 3 + 1] = p0[i * 3 + 1] + a[1] * k; pos[i * 3 + 2] = p0[i * 3 + 2] + a[2] * k; this.touched.add(i) }
    this.refresh(this.lastGrab ? new Set([...this.lastGrab, ...acc.keys()]) : acc.keys())
    this.lastGrab = new Set(acc.keys())
  }

  /** Défait le geste en cours sans le terminer (le tampon se redessine tant qu'on le tire). */
  restart() { const p0 = this.p0; if (!p0) return; const { pos } = this.piece; for (const i of this.touched) for (let k = i * 3; k < i * 3 + 3; k++) pos[k] = p0[k]; this.refresh([...this.touched]); this.touched.clear() }
  /** Une touche de brosse en `c`. `d` : déplacement depuis la touche précédente. */
  dab(c: ArrayLike<number>, d: ArrayLike<number>, o: DabOpts, sym: M3[]) {
    const all = new Set<number>()
    for (const m of sym) this.one(mul(m, c), mul(m, d), o, m, all)
    this.version++
    if (o.brush === 'masque' || o.brush === 'peindre' || o.brush === 'estomper') return
    for (const i of all) this.touched.add(i)
    this.refresh(all)
  }

  private one(c: number[], d: number[], o: DabOpts, m: M3, all: Set<number>) {
    const P = this.piece, { pos, mask, paint } = P, V = this.V, nrm = this.nrm, r = o.r, r2 = r * r, s = o.s, sg = o.neg ? -1 : 1
    const near: number[] = [], fall: number[] = []
    let ax = 0, ay = 0, az = 0, cx = 0, cy = 0, cz = 0, cw = 0
    for (let i = 0; i < V; i++) {
      const x = pos[i * 3] - c[0]; if (x > r || x < -r) continue
      const y = pos[i * 3 + 1] - c[1], z = pos[i * 3 + 2] - c[2], q = x * x + y * y + z * z
      if (q >= r2) continue
      const t = 1 - q / r2, f = t * t
      near.push(i); fall.push(f)
      if (q < r2 * 0.36) { ax += nrm[i * 3] * f; ay += nrm[i * 3 + 1] * f; az += nrm[i * 3 + 2] * f; cx += pos[i * 3] * f; cy += pos[i * 3 + 1] * f; cz += pos[i * 3 + 2] * f; cw += f }
    }
    if (!near.length) return
    if (cw === 0) { for (let k = 0; k < near.length; k++) { const i = near[k]; ax += nrm[i * 3]; ay += nrm[i * 3 + 1]; az += nrm[i * 3 + 2] } cx = c[0]; cy = c[1]; cz = c[2]; cw = 1 }
    { const l = Math.hypot(ax, ay, az) || 1; ax /= l; ay /= l; az /= l; cx /= cw; cy /= cw; cz /= cw }

    if (o.brush === 'masque') { for (let k = 0; k < near.length; k++) { const i = near[k]; mask[i] = Math.max(0, Math.min(1, mask[i] + sg * Math.min(1, fall[k] * 2.5) * s)) } return }
    if (o.brush === 'peindre') {
      const q = o.color ?? [1, 1, 1]
      for (let k = 0; k < near.length; k++) {
        const i = near[k], a = Math.min(1, fall[k] * 2) * s * (1 - mask[i]), w = paint[i * 4 + 3]
        if (o.neg) { paint[i * 4 + 3] = w * (1 - a); continue }                    // gommer : la matière reparaît
        const na = w + a * (1 - w), t = na > 1e-4 ? a / na : 1
        for (let j = 0; j < 3; j++) paint[i * 4 + j] += (q[j] - paint[i * 4 + j]) * t
        paint[i * 4 + 3] = na
      }
      return
    }
    const topo = this.topo()
    if (o.brush === 'estomper') {
      const out = new Float32Array(near.length * 4)
      near.forEach((i, k) => { const a = topo.ns[i], b = topo.ns[i + 1], n = b - a; if (!n) return
        let w = 0; for (let e = a; e < b; e++) { const u = topo.n[e] * 4, al = paint[u + 3]; w += al; for (let j = 0; j < 3; j++) out[k * 4 + j] += paint[u + j] * al }
        for (let j = 0; j < 3; j++) out[k * 4 + j] = w > 1e-5 ? out[k * 4 + j] / w : paint[i * 4 + j]
        out[k * 4 + 3] = w / n })
      near.forEach((i, k) => { const f = Math.min(1, fall[k] * 2) * s * (1 - mask[i]); for (let j = 0; j < 4; j++) paint[i * 4 + j] += (out[k * 4 + j] - paint[i * 4 + j]) * f })
      return
    }

    for (const i of near) all.add(i)
    if (o.brush === 'lisser') {
      const passes = 1 + Math.round(s * 4)
      for (let p = 0; p < passes; p++) {
        const out = new Float32Array(near.length * 3)
        near.forEach((i, k) => { this.average(i, topo, pos, out, k) })
        near.forEach((i, k) => { const f = Math.min(1, fall[k] * 1.5) * Math.min(1, s * 1.5) * (1 - mask[i]) * 0.8; for (let j = 0; j < 3; j++) pos[i * 3 + j] += (out[k * 3 + j] - pos[i * 3 + j]) * f })
      }
      return
    }
    // repère tangent du tampon
    let tx = 0, ty = 0, tz = 0, bx = 0, by = 0, bz = 0
    if (o.alpha) {
      const u = mul(m, o.up ?? [0, 1, 0]); const k = u[0] * ax + u[1] * ay + u[2] * az
      bx = u[0] - k * ax; by = u[1] - k * ay; bz = u[2] - k * az; const l = Math.hypot(bx, by, bz)
      if (l < 1e-3) { bx = 1; by = 0; bz = 0 } else { bx /= l; by /= l; bz /= l }
      const h = Math.sign(m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6])) || 1   // miroir : le motif aussi
      tx = (by * az - bz * ay) * h; ty = (bz * ax - bx * az) * h; tz = (bx * ay - by * ax) * h
    }
    if (o.brush === 'couche' && !this.lay) this.lay = new Float32Array(V)
    const off = o.brush === 'argile' ? sg * r * 0.16 : 0
    for (let k = 0; k < near.length; k++) {
      const i = near[k], j = i * 3, free = 1 - mask[i]; if (free <= 0) continue
      let f = fall[k] * s * free
      const x = pos[j], y = pos[j + 1], z = pos[j + 2]
      if (o.alpha) {
        const ex = x - c[0], ey = y - c[1], ez = z - c[2], u = (ex * tx + ey * ty + ez * tz) / r * 0.5 + 0.5, v = 0.5 - (ex * bx + ey * by + ez * bz) / r * 0.5
        const a = sample(o.alpha, u, v)
        if (o.brush === 'tampon') { const e = (u < 0.02 || v < 0.02 || u > 0.98 || v > 0.98) ? 0 : a; f = e * s * free * Math.min(1, fall[k] * 6) } else f *= a
      }
      if (f === 0) continue
      switch (o.brush) {
        case 'brosse': case 'tampon': { const h = sg * r * (o.brush === 'tampon' ? 0.35 : 0.14) * f; pos[j] += ax * h; pos[j + 1] += ay * h; pos[j + 2] += az * h; break }
        case 'gonfler': { const h = sg * r * 0.14 * f; pos[j] += nrm[j] * h; pos[j + 1] += nrm[j + 1] * h; pos[j + 2] += nrm[j + 2] * h; break }
        case 'argile': { // remonte la matière vers un plan posé un peu au-dessus de la surface
          const h = off - ((x - cx) * ax + (y - cy) * ay + (z - cz) * az)
          if (h * sg > 0) { const g = Math.min(1, fall[k] * 3) * s * free * (o.alpha ? f / (fall[k] * s * free || 1) : 1) * 0.5; pos[j] += ax * h * g; pos[j + 1] += ay * h * g; pos[j + 2] += az * h * g }
          break }
        case 'aplatir': case 'racler': case 'combler': {
          const h = -((x - cx) * ax + (y - cy) * ay + (z - cz) * az)
          if ((o.brush === 'racler' && h * sg > 0) || (o.brush === 'combler' && h * sg < 0)) break
          const g = Math.min(1, fall[k] * 2) * s * free * 0.6 * (o.brush === 'aplatir' ? sg : 1); pos[j] += ax * h * g; pos[j + 1] += ay * h * g; pos[j + 2] += az * h * g; break }
        case 'pli': case 'pincer': {
          const ex = c[0] - x, ey = c[1] - y, ez = c[2] - z, q = ex * ax + ey * ay + ez * az, g = f * (o.brush === 'pincer' ? 0.35 * sg : 0.25)
          pos[j] += (ex - q * ax) * g; pos[j + 1] += (ey - q * ay) * g; pos[j + 2] += (ez - q * az) * g
          if (o.brush === 'pli') { const h = -sg * r * 0.22 * f * fall[k] * fall[k]; pos[j] += ax * h; pos[j + 1] += ay * h; pos[j + 2] += az * h }
          break }
        case 'couche': { // épaisseur constante, quel que soit le nombre de passages
          const L = this.lay!, p0 = this.p0!, n0 = this.n0!, g = Math.min(1, fall[k] * 3) * free * s * (o.alpha ? f / (fall[k] * s * free || 1) : 1)
          if (g > L[i]) { L[i] = g; const h = sg * r * 0.25 * g; pos[j] = p0[j] + n0[j] * h; pos[j + 1] = p0[j + 1] + n0[j + 1] * h; pos[j + 2] = p0[j + 2] + n0[j + 2] * h }
          break }
        case 'etirer': case 'pousser': {
          const q = o.brush === 'pousser' ? d[0] * ax + d[1] * ay + d[2] * az : 0, g = Math.min(1, fall[k] * s * 1.6) * free
          pos[j] += (d[0] - q * ax) * g; pos[j + 1] += (d[1] - q * ay) * g; pos[j + 2] += (d[2] - q * az) * g; break }
      }
    }
  }
  /** Moyenne des voisins ; un sommet de bord ouvert ne suit que le bord. */
  private average(i: number, topo: Topo, pos: Float32Array, out: Float32Array, k: number) {
    let n = 0; const rim = topo.edge[i]
    for (let e = topo.ns[i]; e < topo.ns[i + 1]; e++) { const u = topo.n[e]; if (rim && !topo.edge[u]) continue; n++; out[k * 3] += pos[u * 3]; out[k * 3 + 1] += pos[u * 3 + 1]; out[k * 3 + 2] += pos[u * 3 + 2] }
    if (n) { out[k * 3] /= n; out[k * 3 + 1] /= n; out[k * 3 + 2] /= n } else { out[k * 3] = pos[i * 3]; out[k * 3 + 1] = pos[i * 3 + 1]; out[k * 3 + 2] = pos[i * 3 + 2] }
  }

  /** Normales des sommets déplacés et de leurs voisins. */
  private refresh(list: Iterable<number>) {
    const P = this.piece, { idx, pos } = P, topo = this.topo(), nrm = this.nrm, t = ++this.tick, ring: number[] = []
    for (const i of list) { if (this.mark[i] !== t) { this.mark[i] = t; ring.push(i) } for (let e = topo.ns[i]; e < topo.ns[i + 1]; e++) { const u = topo.n[e]; if (this.mark[u] !== t) { this.mark[u] = t; ring.push(u) } } }
    for (const v of ring) {
      let x = 0, y = 0, z = 0
      for (let k = topo.ts[v]; k < topo.ts[v + 1]; k++) {
        const q = topo.t[k] * 3, a = idx[q] * 3, b = idx[q + 1] * 3, c = idx[q + 2] * 3
        const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2]
        x += uy * vz - uz * vy; y += uz * vx - ux * vz; z += ux * vy - uy * vx
      }
      const l = Math.hypot(x, y, z) || 1; nrm[v * 3] = x / l; nrm[v * 3 + 1] = y / l; nrm[v * 3 + 2] = z / l
    }
    this.version++
  }

  // ── Opérations d'un bloc (chacune est une étape de l'historique) ──
  mask(op: 'effacer' | 'inverser' | 'adoucir' | 'nettete' | 'tout') {
    this.edit(); const m = this.piece.mask, topo = this.topo()
    if (op === 'effacer') m.fill(0); else if (op === 'tout') m.fill(1)
    else if (op === 'inverser') for (let i = 0; i < m.length; i++) m[i] = 1 - m[i]
    else if (op === 'nettete') for (let i = 0; i < m.length; i++) m[i] = Math.max(0, Math.min(1, (m[i] - 0.5) * 2.5 + 0.5))
    else for (let p = 0; p < 4; p++) { const o = m.slice(); for (let i = 0; i < m.length; i++) { let s = o[i], n = 1; for (let e = topo.ns[i]; e < topo.ns[i + 1]; e++) { s += o[topo.n[e]]; n++ } m[i] = s / n } }
    this.version++
  }
  /** Masque (ou démasque) les sommets choisis par `inside`. */
  maskWhere(inside: (x: number, y: number, z: number) => boolean, v: number) { this.edit(); const { pos, mask } = this.piece; for (let i = 0; i < mask.length; i++) if (inside(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2])) mask[i] = v; this.version++ }
  /** Peint toute la partie libre, ou retire la peinture (`null`). */
  fill(q: [number, number, number] | null) {
    this.edit(); const { paint, mask } = this.piece
    for (let i = 0; i < mask.length; i++) { const f = 1 - mask[i]; if (!q) { paint[i * 4 + 3] *= 1 - f; continue } const w = paint[i * 4 + 3], na = w + f * (1 - w), t = na > 1e-4 ? f / na : 1; for (let j = 0; j < 3; j++) paint[i * 4 + j] += (q[j] - paint[i * 4 + j]) * t; paint[i * 4 + 3] = na }
    this.version++
  }
  /** Lisse toute la partie libre. */
  smoothAll() {
    this.begin(); const { pos, mask } = this.piece, topo = this.topo()
    for (let p = 0; p < 3; p++) { const out = new Float32Array(pos.length); for (let i = 0; i < mask.length; i++) this.average(i, topo, pos, out, i); for (let i = 0; i < mask.length; i++) for (let j = i * 3; j < i * 3 + 3; j++) pos[j] += (out[j] - pos[j]) * 0.6 * (1 - mask[i]) }
    for (let i = 0; i < mask.length; i++) if (mask[i] < 1) this.touched.add(i)
    this.end(); this.fresh()
  }
  /** Applique une matrice 4 × 4 (colonnes, comme three.js) à l'objet actif, moins sa partie masquée. */
  transform(e: ArrayLike<number>) {
    this.edit(); const P = this.piece, { pos, mask } = P
    const lin = (a: Float32Array, i: number, t: number) => { const j = i * 3, x = a[j], y = a[j + 1], z = a[j + 2], f = 1 - mask[i]; a[j] += (e[0] * x + e[4] * y + e[8] * z + e[12] * t - x) * f; a[j + 1] += (e[1] * x + e[5] * y + e[9] * z + e[13] * t - y) * f; a[j + 2] += (e[2] * x + e[6] * y + e[10] * z + e[14] * t - z) * f }
    for (let i = 0; i < mask.length; i++) lin(pos, i, 1)
    P.layers = P.layers.map((l) => { const d = l.d.slice(); for (let i = 0; i < mask.length; i++) lin(d, i, 0); return { ...l, d } })
    const det = e[0] * (e[5] * e[10] - e[6] * e[9]) - e[4] * (e[1] * e[10] - e[2] * e[9]) + e[8] * (e[1] * e[6] - e[2] * e[5])
    if (det < 0) { const q = P.idx.slice(); for (let i = 0; i < q.length; i += 3) { const u = q[i + 1]; q[i + 1] = q[i + 2]; q[i + 2] = u } P.idx = q }
    this.fresh()
  }

  // ── Objets ──
  add(m: MeshIn, name: string) { this.edit(); const p = this.make(m, name); this.pieces = [...this.pieces, p]; this.cur = p.id; this.fresh() }
  /** Un seul objet, neuf, à la place de toute la scène (réversible). */
  only(m: MeshIn, name: string) { this.edit(); const p = this.make(m, name); this.pieces = [p]; this.cur = p.id; this.fresh() }
  /** L'objet actif prend un autre maillage (retopologie) : ses calques sont fondus dans la forme. */
  swap(m: MeshIn, drop: number[] = []) {
    this.edit(); const o = this.piece, n = this.make(m, o.name); n.id = o.id
    this.pieces = this.pieces.filter((p) => !drop.includes(p.id)).map((p) => (p.id === o.id ? n : p)); this.fresh()
  }
  remove(id: number) { if (this.pieces.length < 2) return; this.edit(); this.pieces = this.pieces.filter((p) => p.id !== id); if (this.cur === id) this.cur = this.pieces[this.pieces.length - 1].id; this.fresh() }
  clone() { this.edit(); const o = this.piece, p: Piece = { ...o, id: this.newId(), name: `${o.name} copie`, pos: o.pos.slice(), mask: o.mask.slice(), paint: o.paint.slice(), layers: o.layers.map((l) => ({ ...l })) }; this.pieces = [...this.pieces, p]; this.cur = p.id; this.fresh() }
  set(id: number, o: Partial<Pick<Piece, 'name' | 'on'>>) { this.edit(); this.pieces = this.pieces.map((p) => (p.id === id ? { ...p, ...o } : p)); this.version++ }
  join() { const v = this.pieces.filter((p) => p.on); if (v.length < 2) return; this.edit(); const p = this.make(joinMeshes(v), this.piece.name); this.pieces = [...this.pieces.filter((q) => !q.on), p]; this.cur = p.id; this.fresh() }
  /** Extrait la partie masquée en une coque fermée d'épaisseur `t`, dans un nouvel objet. */
  extract(t: number): boolean {
    const { idx, pos, mask, paint } = this.piece, map = new Map<number, number>(), tri: number[] = []
    const id = (v: number) => { let q = map.get(v); if (q === undefined) { q = map.size; map.set(v, q) } return q }
    for (let i = 0; i < idx.length; i += 3) if (mask[idx[i]] > 0.5 && mask[idx[i + 1]] > 0.5 && mask[idx[i + 2]] > 0.5) tri.push(id(idx[i]), id(idx[i + 1]), id(idx[i + 2]))
    if (!tri.length) return false
    const n = map.size, P = new Float32Array(n * 6), C = new Float32Array(n * 8), e = new Set<number>(), out: number[] = []
    for (const [v, k] of map) for (let j = 0; j < 4; j++) { C[k * 4 + j] = C[(k + n) * 4 + j] = paint[v * 4 + j]; if (j < 3) { P[k * 3 + j] = pos[v * 3 + j] + this.nrm[v * 3 + j] * t; P[(k + n) * 3 + j] = pos[v * 3 + j] + this.nrm[v * 3 + j] * t * 0.02 } }
    for (let i = 0; i < tri.length; i += 3) for (let j = 0; j < 3; j++) e.add(tri[i + j] * 4194304 + tri[i + (j + 1) % 3])
    for (let i = 0; i < tri.length; i += 3) {
      out.push(tri[i], tri[i + 1], tri[i + 2], tri[i] + n, tri[i + 2] + n, tri[i + 1] + n)
      for (let j = 0; j < 3; j++) { const a = tri[i + j], b = tri[i + (j + 1) % 3]; if (!e.has(b * 4194304 + a)) out.push(a, a + n, b, b, a + n, b + n) }   // arête sans jumelle : le bord
    }
    this.add({ pos: P, idx: Uint32Array.from(out), paint: C }, 'Extrait'); return true
  }

  // ── Calques ──
  addLayer() { this.edit(); const P = this.piece, l: Layer = { id: this.newId(), name: `Calque ${P.layers.length + 1}`, w: 1, on: true, d: new Float32Array(P.pos.length) }; P.layers = [...P.layers, l]; P.layer = l.id; this.version++ }
  /** Force ou visibilité d'un calque ; `fine` = un cran d'un même geste, sans nouvelle étape. */
  setLayer(id: number, o: { w?: number; on?: boolean; name?: string }, fine = false) {
    if (!fine) this.edit()
    const P = this.piece, l = P.layers.find((x) => x.id === id); if (!l) return
    const n = { ...l, ...o }, k = (n.on ? n.w : 0) - (l.on ? l.w : 0)
    if (k) for (let i = 0; i < P.pos.length; i++) P.pos[i] += k * l.d[i]
    P.layers = P.layers.map((x) => (x === l ? n : x))
    if (!n.on && P.layer === id) P.layer = 0
    if (k) this.fresh(); else this.version++
  }
  pickLayer(id: number) { const P = this.piece, l = P.layers.find((x) => x.id === id); if (l && (!l.on || l.w < 0.05)) this.setLayer(id, { on: true, w: Math.max(l.w, 0.05) }); this.piece.layer = l ? id : 0; this.version++ }
  /** Retire un calque avec ce qu'il a sculpté, ou le fond dans la base. */
  dropLayer(id: number, keep: boolean) { this.edit(); const P = this.piece, l = P.layers.find((x) => x.id === id); if (!l) return; if (!keep && l.on) for (let i = 0; i < P.pos.length; i++) P.pos[i] -= l.w * l.d[i]; P.layers = P.layers.filter((x) => x !== l); if (P.layer === id) P.layer = 0; this.fresh() }

  // ── Topologie ──
  /** Subdivision de Loop : quatre fois plus de triangles, forme adoucie. Les calques suivent (l'opération est linéaire). */
  subdivide(): boolean {
    if (this.V * 4 > MAX_VERTS) return false
    this.edit(); this.split(null, true); return true
  }
  /** Coupe en deux les arêtes plus longues que `len` autour des sommets donnés (tous si `null`). Rend le nombre d'arêtes coupées. */
  refine(len: number, only: Set<number> | null): number {
    const { idx, pos } = this.piece, cut = new Set<number>(), l2 = len * len
    for (let i = 0; i < idx.length; i += 3) for (let j = 0; j < 3; j++) {
      const a = idx[i + j], b = idx[i + (j + 1) % 3]; if (only && !only.has(a) && !only.has(b)) continue
      const x = pos[a * 3] - pos[b * 3], y = pos[a * 3 + 1] - pos[b * 3 + 1], z = pos[a * 3 + 2] - pos[b * 3 + 2]
      if (x * x + y * y + z * z > l2) cut.add(ekey(a, b))
    }
    if (!cut.size || this.V + cut.size > MAX_VERTS) return 0
    const V = this.V; this.split(cut, false); if (only) for (let i = V; i < this.V; i++) only.add(i)
    return cut.size
  }
  /** Affine les arêtes de la partie masquée, une fois. */
  refineMask(): number {
    const { idx, mask } = this.piece, cut = new Set<number>()
    for (let i = 0; i < idx.length; i += 3) for (let j = 0; j < 3; j++) { const a = idx[i + j], b = idx[i + (j + 1) % 3]; if (mask[a] > 0.5 && mask[b] > 0.5) cut.add(ekey(a, b)) }
    if (!cut.size || this.V + cut.size > MAX_VERTS) return 0
    this.edit(); this.split(cut, false); return cut.size
  }
  private split(cut: Set<number> | null, loop: boolean) {
    const P = this.piece, { idx } = P, V = this.V, topo = this.topo(), mid = new Map<number, number>()
    const ea: number[] = [], eb: number[] = [], o1: number[] = [], o2: number[] = []
    for (let i = 0; i < idx.length; i += 3) for (let j = 0; j < 3; j++) {
      const a = idx[i + j], b = idx[i + (j + 1) % 3], c = idx[i + (j + 2) % 3], k = ekey(a, b); if (cut && !cut.has(k)) continue
      const e = mid.get(k); if (e === undefined) { mid.set(k, ea.length); ea.push(a); eb.push(b); o1.push(c); o2.push(-1) } else o2[e] = c
    }
    const N = V + ea.length
    const lerp = (a: Float32Array, n: number) => { const o = new Float32Array(N * n); o.set(a); for (let e = 0; e < ea.length; e++) for (let j = 0; j < n; j++) o[(V + e) * n + j] = (a[ea[e] * n + j] + a[eb[e] * n + j]) / 2; return o }
    const smooth = (a: Float32Array) => {
      const o = lerp(a, 3)
      for (let e = 0; e < ea.length; e++) if (o2[e] >= 0) for (let j = 0; j < 3; j++) o[(V + e) * 3 + j] = (a[ea[e] * 3 + j] + a[eb[e] * 3 + j]) * 0.375 + (a[o1[e] * 3 + j] + a[o2[e] * 3 + j]) * 0.125
      for (let v = 0; v < V; v++) {
        let x = 0, y = 0, z = 0, n = 0; const rim = topo.edge[v]
        for (let e = topo.ns[v]; e < topo.ns[v + 1]; e++) { const u = topo.n[e]; if (rim && !topo.edge[u]) continue; n++; x += a[u * 3]; y += a[u * 3 + 1]; z += a[u * 3 + 2] }
        if (n < 2) continue
        const q = rim ? 0.25 : n * (0.625 - (0.375 + 0.25 * Math.cos((2 * Math.PI) / n)) ** 2) / n
        o[v * 3] = a[v * 3] * (1 - q) + (x / n) * q; o[v * 3 + 1] = a[v * 3 + 1] * (1 - q) + (y / n) * q; o[v * 3 + 2] = a[v * 3 + 2] * (1 - q) + (z / n) * q
      }
      return o
    }
    const out: number[] = []
    for (let i = 0; i < idx.length; i += 3) {
      const v = [idx[i], idx[i + 1], idx[i + 2]], m = [0, 1, 2].map((j) => { const e = mid.get(ekey(v[j], v[(j + 1) % 3])); return e === undefined ? -1 : V + e }), n = m.filter((x) => x >= 0).length
      if (n === 0) out.push(v[0], v[1], v[2])
      else if (n === 3) out.push(v[0], m[0], m[2], m[0], v[1], m[1], m[2], m[1], v[2], m[0], m[1], m[2])
      else if (n === 1) { const j = m.findIndex((x) => x >= 0), a = v[j], b = v[(j + 1) % 3], c = v[(j + 2) % 3]; out.push(a, m[j], c, m[j], b, c) }
      else { const j = m.findIndex((x) => x < 0), a = v[j], b = v[(j + 1) % 3], c = v[(j + 2) % 3], q = m[(j + 1) % 3], r = m[(j + 2) % 3]; out.push(a, b, q, a, q, r, q, c, r) }
    }
    const f = loop ? smooth : (a: Float32Array) => lerp(a, 3)
    P.pos = f(P.pos); P.layers = P.layers.map((l) => ({ ...l, d: f(l.d) })); P.mask = lerp(P.mask, 1); P.paint = lerp(P.paint, 4); P.idx = Uint32Array.from(out)
    this.fresh()
  }
}
const ekey = (a: number, b: number) => (a < b ? a * 4194304 + b : b * 4194304 + a)

/** Lecture bilinéaire d'un motif, bords étirés. */
function sample(a: { w: number; h: number; d: Float32Array }, u: number, v: number): number {
  const x = Math.max(0, Math.min(a.w - 1.001, u * (a.w - 1))), y = Math.max(0, Math.min(a.h - 1.001, v * (a.h - 1))), i = x | 0, j = y | 0, s = x - i, t = y - j
  const g = (p: number, q: number) => a.d[p + q * a.w]
  return (g(i, j) * (1 - s) + g(i + 1, j) * s) * (1 - t) + (g(i, j + 1) * (1 - s) + g(i + 1, j + 1) * s) * t
}
