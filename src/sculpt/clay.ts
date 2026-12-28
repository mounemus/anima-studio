/**
 * Moteur du modelage à la main : objets, brosses, masque, peinture, calques, symétries,
 * subdivision, historique. Calcul pur (aucun affichage), testé par `clay.test.ts`.
 *
 * Règle d'or de l'historique : `edit()` range l'état courant TEL QUEL et donne à l'objet actif
 * des copies de ses tableaux. Un tableau déjà rangé n'est donc jamais modifié ; les tableaux
 * d'index, les calques, le caché et les groupes, eux, sont toujours remplacés, jamais écrits en place.
 */

import { caps, type Warp } from './forge'
import { catmull, quadAt } from './quad'

export interface Layer { id: number; name: string; w: number; on: boolean; d: Float32Array }
export interface Piece {
  id: number; name: string; on: boolean
  idx: Uint32Array
  pos: Float32Array
  mask: Float32Array            // 0 = libre, 1 = protégé
  paint: Float32Array           // r, v, b (linéaires) et opacité de la peinture
  hid?: Uint8Array              // 1 = caché : ni affiché, ni touché
  quad?: Uint32Array            // le même tableau que `idx` tant que les triangles vont par paires (voir quad.ts)
  grp?: Uint8Array              // groupe de faces, 0 = aucun
  layers: Layer[]
  layer: number                 // id du calque qui reçoit les coups de brosse, 0 = la base
}
export interface MeshIn { pos: Float32Array; idx: Uint32Array; mask?: Float32Array; paint?: Float32Array; grp?: Uint8Array; quads?: boolean }

export type Brush =
  | 'argile' | 'brosse' | 'deplacer' | 'etirer' | 'elastique' | 'lisser' | 'gonfler' | 'pli' | 'pincer'
  | 'aplatir' | 'racler' | 'combler' | 'couche' | 'pousser' | 'tampon'
  | 'masque' | 'peindre' | 'estomper' | 'cacher' | 'groupe' | 'gommer' | 'vdm'
/** Outils qui marquent la surface sans la déformer. */
export const MARKS: Brush[] = ['masque', 'peindre', 'estomper', 'cacher', 'groupe']
export const MAX_GROUPS = 60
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
  const out = { pos: new Float32Array(nv * 3), idx: new Uint32Array(ni), mask: new Float32Array(nv), paint: new Float32Array(nv * 4), grp: new Uint8Array(nv), quads: false }
  let v = 0, i = 0
  for (const m of ms) {
    out.pos.set(m.pos, v * 3); if (m.mask) out.mask.set(m.mask, v); if (m.paint) out.paint.set(m.paint, v * 4); if (m.grp) out.grp.set(m.grp, v)
    for (let k = 0; k < m.idx.length; k++) out.idx[i + k] = m.idx[k] + v
    v += m.pos.length / 3; i += m.idx.length
  }
  return out
}

/** Placement d'un motif dans la brosse. */
export interface AlphaT { scale: number; rot: number; flip: boolean; inv: boolean; tile: number; proj: 'surface' | 'ecran' | 'objet' }
export interface DabOpts {
  brush: Brush; r: number; s: number; neg: boolean
  color?: [number, number, number]
  alpha?: { w: number; h: number; d: Float32Array } | null    // motif en niveaux 0..1
  at?: AlphaT
  up?: number[]                    // haut du motif
  roll?: number                    // motif déroulé le long du trait : distance parcourue
  fall?: Float32Array | null       // profil du centre au bord ; absent : celui de l'outil
  view?: number[]                  // direction du regard
  cyl?: boolean                    // la brosse est un cylindre dans l'axe du regard, pas une boule
  front?: boolean                  // seulement les faces tournées vers l'œil
  bare?: boolean                   // ignore le masque : la zone protégée se travaille aussi
  vdm?: Vdm | null                 // tampon en volume : trois déplacements par point
  stay?: boolean                   // seulement le groupe de faces touché au départ
  grp?: number                     // groupe posé par l'outil Groupes
  linked?: boolean                 // seulement la surface reliée au point touché
  flat?: boolean                   // sans accumulation : repasser dans le même trait n'ajoute rien
  auto?: number                    // lissage après chaque touche
  normR?: number; posR?: number    // rayons de lecture de l'orientation et du plan, en part de la brosse
  lock?: boolean                   // l'orientation du début du trait est gardée
  k?: number[]                     // réglages propres à l'outil (voir SPECS)
}
/** Déplacements (droite, haut, dehors), en part du rayon. `square` : le motif occupe tout le carré. */
export interface Vdm { w: number; h: number; d: Float32Array; square?: boolean }
export interface Spec { label: string; min: number; max: number; step: number; def: number; hint: string }
const plan: Spec[] = [{ label: 'Décalage du plan', min: -0.5, max: 0.5, step: 0.01, def: 0, hint: 'Au-dessus ou au-dessous de la surface moyenne' }]
/** Les réglages que seul cet outil possède. */
export const SPECS: Partial<Record<Brush, Spec[]>> = {
  argile: [{ label: 'Épaisseur du boudin', min: 0.02, max: 0.6, step: 0.01, def: 0.16, hint: 'Hauteur ajoutée à chaque passage, en part du rayon' }],
  brosse: [{ label: 'Pincement', min: 0, max: 1, step: 0.02, def: 0, hint: 'Resserre la matière en la soulevant : crête plus nette' }],
  etirer: [{ label: 'Pincement', min: 0, max: 1, step: 0.02, def: 0, hint: 'Affine la mèche pendant qu’on la tire' }],
  elastique: [{ label: 'Portée', min: 2, max: 10, step: 0.5, def: 6, hint: 'Jusqu’où le voisinage suit, en rayons' }],
  lisser: [{ label: 'Passes par touche', min: 1, max: 12, step: 1, def: 3, hint: 'Un maillage fin demande plus de passes' }, { label: 'Garder le volume', min: 0, max: 1, step: 0.05, def: 0, hint: 'Lisse sans faire fondre la forme' }],
  pli: [{ label: 'Pincement', min: 0, max: 1, step: 0.02, def: 0.25, hint: 'Resserrement du sillon' }, { label: 'Profondeur', min: 0, max: 1, step: 0.02, def: 0.22, hint: 'Creux du sillon' }],
  couche: [{ label: 'Épaisseur', min: 0.02, max: 1, step: 0.02, def: 0.25, hint: 'En part du rayon' }],
  tampon: [{ label: 'Profondeur', min: 0.02, max: 1.5, step: 0.02, def: 0.35, hint: 'Relief du motif, en part du rayon' }],
  vdm: [{ label: 'Hauteur', min: 0.1, max: 3, step: 0.05, def: 1, hint: 'Longueur de la forme, en part du rayon' }],
  aplatir: plan, racler: plan, combler: plan,
}
interface Grab { i: Uint32Array; f: Float32Array; m: M3; c: number[] }
interface Snap { pieces: Piece[]; cur: number }

const HISTORY_BYTES = 500e6, HISTORY_STEPS = 60
export const MAX_VERTS = 600_000

export class Clay {
  pieces: Piece[] = []
  cur = 0                                  // id de l'objet actif
  sel: number[] = []                       // objets choisis en plus de l'actif
  nrm: Float32Array = new Float32Array(0)                // normales de l'objet actif
  past: Snap[] = []; future: Snap[] = []
  version = 0                              // change à toute modification
  private ids = 1
  private mark = new Uint32Array(0); private tick = 0
  // le geste en cours
  private p0: Float32Array | null = null; private n0: Float32Array | null = null
  private lay: Float32Array | null = null; private pt0: Float32Array | null = null; private mk0: Float32Array | null = null
  private held: number[][] = []; private home: number[] = []; private hid0?: Uint8Array; private grp0?: Uint8Array
  private liveKey = ''; private liveV = -1
  private grabs: Grab[] = []; private lastGrab: Set<number> | null = null
  touched = new Set<number>()

  get piece(): Piece { return this.pieces.find((p) => p.id === this.cur) ?? this.pieces[0] }
  get V() { return this.piece.pos.length / 3 }
  topo() { return topoOf(this.piece.idx, this.V) }
  newId() { return this.ids++ }

  make(m: MeshIn, name: string): Piece {
    const V = m.pos.length / 3
    return { id: this.newId(), name, on: true, idx: m.idx, pos: m.pos, mask: m.mask?.length === V ? m.mask : new Float32Array(V), paint: m.paint?.length === V * 4 ? m.paint : new Float32Array(V * 4), grp: m.grp?.length === V && m.grp.some((g) => g > 0) ? m.grp : undefined, quad: m.quads ? m.idx : undefined, layers: [], layer: 0 }
  }
  /** Remplace toute la scène (chargement, boule neuve) : l'historique repart de zéro. */
  load(pieces: Piece[], cur?: number) {
    this.pieces = pieces; this.cur = cur ?? pieces[0].id
    this.ids = Math.max(this.ids, 1 + Math.max(0, ...pieces.flatMap((p) => [p.id, ...p.layers.map((l) => l.id)])))
    this.past = []; this.future = []; this.fresh()
  }
  /** Après un changement d'objet actif, de maillage ou de positions d'un bloc. */
  fresh() { this.nrm = normalsOf(this.piece.pos, this.piece.idx); if (this.mark.length < this.V) { this.mark = new Uint32Array(this.V); this.tick = 0 } this.version++ }
  /** Les objets visés par une opération d'ensemble : l'actif et ceux choisis avec lui. */
  chosen(): Piece[] { const a = this.piece; return this.sel.length ? this.pieces.filter((p) => p === a || (p.on && this.sel.includes(p.id))) : [a] }
  /** Ajoute un objet au choix, ou l'en retire. */
  toggle(id: number) {
    const now = this.chosen().map((p) => p.id), next = now.includes(id) ? now.filter((k) => k !== id) : [...now, id]; if (!next.length) return
    this.cur = next.includes(id) ? id : next[next.length - 1]; this.sel = next; this.fresh()
  }
  choose(ids: number[]) { const k = ids.filter((id) => this.pieces.some((p) => p.id === id && p.on)); if (!k.length) return; if (!k.includes(this.cur)) this.cur = k[k.length - 1]; this.sel = k; this.fresh() }
  select(id: number) { if (this.sel.length) { this.sel = []; this.version++ } if (id !== this.cur && this.pieces.some((p) => p.id === id)) { this.cur = id; this.fresh() } }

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

  /** Réglage en direct : tant que rien d'autre ne change, chaque appel remplace le précédent (un seul Annuler). `f` doit passer par `edit()`. */
  live(key: string, f: () => void) { if (this.living === key) { this.undo(); this.future.pop() } f(); this.liveKey = key; this.liveV = this.version }
  get living() { return this.liveV === this.version ? this.liveKey : '' }

  // ── Geste ──
  begin() {
    this.edit()
    const h = this.past[this.past.length - 1]
    const o = h.pieces.find((p) => p.id === h.cur)!; this.p0 = o.pos; this.pt0 = o.paint; this.mk0 = o.mask; this.hid0 = o.hid; this.grp0 = o.grp; this.held = []; this.home = []; this.n0 = this.nrm.slice(); this.lay = null; this.grabs = []; this.lastGrab = null; this.touched.clear()
  }
  end() {
    const p = this.piece, L = p.layers.find((l) => l.id === p.layer)
    if (L && this.p0 && this.touched.size) {
      const d = L.d.slice(), w = Math.max(0.05, L.w)
      for (const i of this.touched) for (let k = i * 3; k < i * 3 + 3; k++) d[k] += (p.pos[k] - this.p0[k]) / w
      p.layers = p.layers.map((l) => (l === L ? { ...L, d } : l))
    }
    this.p0 = this.n0 = this.lay = this.pt0 = this.mk0 = null; this.grabs = []; this.lastGrab = null; this.version++
  }

  /** Attrape la matière autour d'un point (Déplacer, Élastique). */
  grab(c: ArrayLike<number>, o: DabOpts, sym: M3[]) {
    const { pos, mask, hid, grp } = this.piece, V = this.V
    this.grabs = sym.map((m, which) => {
      const q = mul(m, c), is: number[] = [], fs: number[] = [], el = o.brush === 'elastique', R = el ? o.r * (o.k?.[0] ?? 6) : o.r, R2 = R * R
      const w = o.view ? mul(m, o.view) : null, keep = o.linked ? this.island(q, R) : null, home = o.stay ? this.homeOf(which, q) : -1
      for (let i = 0; i < V; i++) {
        const x = pos[i * 3] - q[0], y = pos[i * 3 + 1] - q[1], z = pos[i * 3 + 2] - q[2]; let d2 = x * x + y * y + z * z
        if (w && o.cyl) d2 -= (x * w[0] + y * w[1] + z * w[2]) ** 2
        if (d2 > R2 || (keep && !keep.has(i)) || hid?.[i] || (home >= 0 && (grp?.[i] ?? 0) !== home)) continue
        const see = w && o.front ? facing(this.nrm, i, w) : 1; if (!see) continue
        const t = 1 - d2 / R2, f = (o.fall && !el ? curve(o.fall, Math.sqrt(d2 / R2)) : t * t) * see * (o.bare ? 1 : 1 - mask[i])
        if (f > 0) { is.push(i); fs.push(f) }
      }
      return { i: Uint32Array.from(is), f: Float32Array.from(fs), m, c: q }
    })
  }
  /** Le groupe de faces sous le point touché, retenu pour tout le geste. */
  private homeOf(which: number, c: number[]) { return (this.home[which] ??= this.groupAt(c)) }
  groupAt(c: ArrayLike<number>): number { const { pos, grp, hid } = this.piece; if (!grp) return 0; let b = Infinity, k = 0; for (let i = 0; i < grp.length; i++) { const q = (pos[i * 3] - c[0]) ** 2 + (pos[i * 3 + 1] - c[1]) ** 2 + (pos[i * 3 + 2] - c[2]) ** 2; if (q < b && !hid?.[i]) { b = q; k = i } } return grp[k] }
  /** Les sommets d'une boule reliés au point touché sans en sortir. */
  private island(c: number[], R: number): Set<number> {
    const { pos } = this.piece, topo = this.topo(), R2 = R * R, d = (i: number) => (pos[i * 3] - c[0]) ** 2 + (pos[i * 3 + 1] - c[1]) ** 2 + (pos[i * 3 + 2] - c[2]) ** 2
    let from = 0, best = Infinity; for (let i = 0; i < this.V; i++) { const q = d(i); if (q < best) { best = q; from = i } }
    const seen = new Set([from]), todo = [from]; while (todo.length) { const v = todo.pop()!; for (let e = topo.ns[v]; e < topo.ns[v + 1]; e++) { const u = topo.n[e]; if (!seen.has(u) && d(u) < R2) { seen.add(u); todo.push(u) } } }
    return seen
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
  restart() { const p0 = this.p0; if (!p0) return; const { pos } = this.piece; for (const i of this.touched) for (let k = i * 3; k < i * 3 + 3; k++) pos[k] = p0[k]; this.refresh([...this.touched]); this.touched.clear(); this.lay = null; this.piece.paint.set(this.pt0!); this.piece.mask.set(this.mk0!); this.piece.hid = this.hid0; this.piece.grp = this.grp0; this.version++ }
  /** Une touche de brosse en `c`. `d` : déplacement depuis la touche précédente. */
  dab(c: ArrayLike<number>, d: ArrayLike<number>, o: DabOpts, sym: M3[]) {
    const all = new Set<number>()
    sym.forEach((m, i) => this.one(mul(m, c), mul(m, d), o, m, all, i))
    this.version++
    if (MARKS.includes(o.brush)) return
    for (const i of all) this.touched.add(i)
    this.refresh(all)
  }

  private one(c: number[], d: number[], o: DabOpts, m: M3, all: Set<number>, which: number) {
    const P = this.piece, { pos, mask, paint } = P, V = this.V, nrm = this.nrm, r = o.r, r2 = r * r, s = o.s, sg = o.neg ? -1 : 1
    const free = (i: number) => (o.bare ? 1 : 1 - mask[i])
    const { hid, grp } = P, home = o.stay ? this.homeOf(which, c) : -1, reveal = o.brush === 'cacher' && o.neg
    const near: number[] = [], fall: number[] = [], w = o.view ? mul(m, o.view) : null, cyl = !!(o.cyl && w), keep = o.linked ? this.island(c, r * 1.2) : null
    const nr = r2 * (o.normR ?? 0.6) ** 2, pr = r2 * (o.posR ?? 0.6) ** 2
    let ax = 0, ay = 0, az = 0, cx = 0, cy = 0, cz = 0, cw = 0, nw = 0
    for (let i = 0; i < V; i++) {
      const x = pos[i * 3] - c[0]; if (!cyl && (x > r || x < -r)) continue
      const y = pos[i * 3 + 1] - c[1], z = pos[i * 3 + 2] - c[2]; let q = x * x + y * y + z * z
      if (cyl) q -= (x * w![0] + y * w![1] + z * w![2]) ** 2
      if (q >= r2) continue
      const see = w && o.front ? facing(nrm, i, w) : 1; if (!see) continue
      if ((keep && !keep.has(i)) || (hid?.[i] && !reveal) || (home >= 0 && (grp?.[i] ?? 0) !== home)) continue
      const t = 1 - q / r2, f = t * t * see
      near.push(i); fall.push(o.fall ? curve(o.fall, Math.sqrt(q / r2)) * see : f)
      if (q < nr) { ax += nrm[i * 3] * f; ay += nrm[i * 3 + 1] * f; az += nrm[i * 3 + 2] * f; nw += f }
      if (q < pr) { cx += pos[i * 3] * f; cy += pos[i * 3 + 1] * f; cz += pos[i * 3 + 2] * f; cw += f }
    }
    if (!near.length) return
    if (nw === 0) for (const i of near) { ax += nrm[i * 3]; ay += nrm[i * 3 + 1]; az += nrm[i * 3 + 2] }
    if (cw === 0) { cx = c[0]; cy = c[1]; cz = c[2]; cw = 1 }
    { const l = Math.hypot(ax, ay, az) || 1; ax /= l; ay /= l; az /= l; cx /= cw; cy /= cw; cz /= cw }
    if (o.lock) { const h = (this.held[which] ??= [ax, ay, az]); [ax, ay, az] = h }

    // Le motif : une valeur par sommet, qui module n'importe quel outil.
    let al: Float32Array | null = null
    if (o.alpha) {
      const T = o.at ?? { scale: 1, rot: 0, flip: false, inv: false, tile: 1, proj: 'surface' }, A = o.alpha; al = new Float32Array(near.length)
      let n = [ax, ay, az]; if (T.proj === 'ecran' && w) n = [-w[0], -w[1], -w[2]]
      const rolled = o.roll !== undefined && Math.hypot(d[0], d[1], d[2]) > 1e-9, u = rolled ? d : mul(m, o.up ?? [0, 1, 0]), k0 = u[0] * n[0] + u[1] * n[1] + u[2] * n[2]
      let bx = u[0] - k0 * n[0], by = u[1] - k0 * n[1], bz = u[2] - k0 * n[2]; const l = Math.hypot(bx, by, bz)
      if (l < 1e-3 * Math.hypot(u[0], u[1], u[2])) { bx = Math.abs(n[0]) < 0.9 ? 1 : 0; by = bx ? 0 : 1; bz = 0 } else { bx /= l; by /= l; bz /= l }
      const h = (Math.sign(m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6])) || 1) * (T.flip ? -1 : 1)   // miroir : le motif aussi
      const tx = (by * n[2] - bz * n[1]) * h, ty = (bz * n[0] - bx * n[2]) * h, tz = (bx * n[1] - by * n[0]) * h, co = Math.cos(T.rot), si = Math.sin(T.rot), sc = Math.max(0.05, T.scale), tile = Math.max(1, T.tile)
      for (let k = 0; k < near.length; k++) {
        const j = near[k] * 3, ex = pos[j] - c[0], ey = pos[j + 1] - c[1], ez = pos[j + 2] - c[2]; let v: number
        if (T.proj === 'objet') {     // motif collé à l'objet, projeté selon les trois axes et mêlé d'après l'orientation
          const g = tile / (2 * r * sc), nx = Math.abs(nrm[j]) ** 3, ny = Math.abs(nrm[j + 1]) ** 3, nz = Math.abs(nrm[j + 2]) ** 3, one = (p: number, q: number) => sample(A, frac(p * g * co - q * g * si), frac(p * g * si + q * g * co))
          v = (one(pos[j + 2], pos[j + 1]) * nx + one(pos[j], pos[j + 2]) * ny + one(pos[j], pos[j + 1]) * nz) / (nx + ny + nz || 1)
        } else {
          let p = (ex * tx + ey * ty + ez * tz) / (r * sc), q = (ex * bx + ey * by + ez * bz) / (r * sc)
          if (rolled) q += o.roll! / (r * sc)
          const p2 = p * co - q * si; q = p * si + q * co; p = p2
          const U = p * 0.5 * tile + 0.5, W = 0.5 - q * 0.5 * tile
          v = rolled || tile > 1 ? sample(A, tile > 1 || rolled && (U < 0 || U > 1) ? frac(U) : U, frac(W)) : U < 0 || W < 0 || U > 1 || W > 1 ? 0 : sample(A, U, W)
        }
        al[k] = T.inv ? 1 - v : v
      }
    }
    /** Poids d'un sommet : le profil choisi tel quel, sinon celui de l'outil (renforcé de `b`), fois le motif. */
    const F = (k: number, b: number) => (o.fall ? fall[k] : Math.min(1, fall[k] * b)) * (al ? al[k] : 1)
    const K = (i: number) => o.k?.[i] ?? SPECS[o.brush]?.[i]?.def ?? 0

    if (o.brush === 'vdm') {
      const A = o.vdm; if (!A) return
      const T = o.at, u = mul(m, o.up ?? [0, 1, 0]), k0 = u[0] * ax + u[1] * ay + u[2] * az; let bx = u[0] - k0 * ax, by = u[1] - k0 * ay, bz = u[2] - k0 * az; const l = Math.hypot(bx, by, bz)
      if (l < 1e-3) { bx = Math.abs(ax) < 0.9 ? 1 : 0; by = bx ? 0 : 1; bz = 0; const q = bx * ax + by * ay; bx -= q * ax; by -= q * ay; bz -= q * az; const w = Math.hypot(bx, by, bz); bx /= w; by /= w; bz /= w } else { bx /= l; by /= l; bz /= l }
      const hand = (Math.sign(m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6])) || 1) * (T?.flip ? -1 : 1), tx = (by * az - bz * ay) * hand, ty = (bz * ax - bx * az) * hand, tz = (bx * ay - by * ax) * hand
      const a = T?.rot ?? 0, co = Math.cos(a), si = Math.sin(a), R = r * (A.square ? 0.7 : 1), amp = R * s * (o.k?.[0] ?? 1) * sg
      near.forEach((i, k) => {
        const j = i * 3, x = pos[j] - c[0], y = pos[j + 1] - c[1], z = pos[j + 2] - c[2], p0 = (x * tx + y * ty + z * tz) / R, q0 = (x * bx + y * by + z * bz) / R, p = p0 * co - q0 * si, q = p0 * si + q0 * co; if (Math.abs(p) > 1 || Math.abs(q) > 1) return
        const [vx, vy, vz] = sample3(A, p * 0.5 + 0.5, q * 0.5 + 0.5), X = vx * co + vy * si, Y = vy * co - vx * si, w = amp * free(i) * Math.min(1, fall[k] * 1e3); all.add(i)
        pos[j] += (tx * X + bx * Y + ax * vz) * w; pos[j + 1] += (ty * X + by * Y + ay * vz) * w; pos[j + 2] += (tz * X + bz * Y + az * vz) * w
      })
      return
    }
    if (o.brush === 'cacher' || o.brush === 'groupe') {
      const a = (o.brush === 'cacher' ? hid : grp)?.slice() ?? new Uint8Array(V), v = o.neg ? 0 : o.brush === 'cacher' ? 1 : o.grp ?? 1
      near.forEach((i, k) => { if (F(k, 8) > 0.5 && free(i) > 0.5) a[i] = v })
      if (o.brush === 'cacher') P.hid = a; else P.grp = a
      return
    }
    if (o.brush === 'masque') {
      const from = this.mk0; if (o.flat && !this.lay) this.lay = new Float32Array(V)
      near.forEach((i, k) => { let f = F(k, 2.5) * s; if (o.flat && from) { f = this.lay![i] = Math.max(this.lay![i], f); mask[i] = Math.max(0, Math.min(1, from[i] + sg * f)) } else mask[i] = Math.max(0, Math.min(1, mask[i] + sg * f)) })
      return
    }
    if (o.brush === 'peindre') {
      const q = o.color ?? [1, 1, 1], from = this.pt0; if (o.flat && !this.lay) this.lay = new Float32Array(V)
      near.forEach((i, k) => {
        let a = F(k, 2) * s * free(i)
        if (o.flat && from) { if (a <= this.lay![i]) return; this.lay![i] = a; for (let j = 0; j < 4; j++) paint[i * 4 + j] = from[i * 4 + j] }   // l'opacité du trait est un plafond
        const v = paint[i * 4 + 3]; if (o.neg) { paint[i * 4 + 3] = v * (1 - a); return }
        const na = v + a * (1 - v), t = na > 1e-4 ? a / na : 1
        for (let j = 0; j < 3; j++) paint[i * 4 + j] += (q[j] - paint[i * 4 + j]) * t
        paint[i * 4 + 3] = na
      })
      return
    }
    const topo = this.topo()
    if (o.brush === 'estomper') {
      const out = new Float32Array(near.length * 4)
      near.forEach((i, k) => { const a = topo.ns[i], b = topo.ns[i + 1], n = b - a; if (!n) return
        let q = 0; for (let e = a; e < b; e++) { const u = topo.n[e] * 4, v = paint[u + 3]; q += v; for (let j = 0; j < 3; j++) out[k * 4 + j] += paint[u + j] * v }
        for (let j = 0; j < 3; j++) out[k * 4 + j] = q > 1e-5 ? out[k * 4 + j] / q : paint[i * 4 + j]
        out[k * 4 + 3] = q / n })
      near.forEach((i, k) => { const f = F(k, 2) * s * free(i); for (let j = 0; j < 4; j++) paint[i * 4 + j] += (out[k * 4 + j] - paint[i * 4 + j]) * f })
      return
    }

    for (const i of near) all.add(i)
    const relax = (force: number) => {
      const out = new Float32Array(near.length * 3)
      near.forEach((i, k) => { this.average(i, topo, pos, out, k) })
      near.forEach((i, k) => { const f = Math.max(-1, Math.min(1, F(k, 1.5) * force * free(i))); for (let j = 0; j < 3; j++) pos[i * 3 + j] += (out[k * 3 + j] - pos[i * 3 + j]) * f })
    }
    if (o.brush === 'lisser') {
      const f = Math.min(1, s * 1.5) * 0.8, back = K(1)
      for (let p = 0; p < K(0); p++) { relax(f); if (back) relax(-f * back * 1.03) }      // Taubin : un pas en avant, un pas en arrière
      return
    }
    if (o.brush === 'gommer') { // retire ce que le calque actif a posé ici ; `end` le déduit du calque
      const L = P.layers.find((l) => l.id === P.layer); if (!L?.on || !this.p0) return
      near.forEach((i, k) => { const f = F(k, 2) * s * free(i); for (let j = i * 3; j < i * 3 + 3; j++) pos[j] -= f * (L.w * L.d[j] + pos[j] - this.p0![j]) })
      return
    }
    if (o.brush === 'couche' && !this.lay) this.lay = new Float32Array(V)
    const off = o.brush === 'argile' ? sg * r * K(0) : r * K(0), pinch = (j: number, x: number, y: number, z: number, g: number) => { const ex = c[0] - x, ey = c[1] - y, ez = c[2] - z, q = ex * ax + ey * ay + ez * az; pos[j] += (ex - q * ax) * g; pos[j + 1] += (ey - q * ay) * g; pos[j + 2] += (ez - q * az) * g }
    for (let k = 0; k < near.length; k++) {
      const i = near[k], j = i * 3, open = free(i); if (open <= 0) continue
      const f = F(k, 1) * s * open
      if (f === 0) continue
      const x = pos[j], y = pos[j + 1], z = pos[j + 2]
      switch (o.brush) {
        case 'brosse': { const h = sg * r * 0.14 * f; pos[j] += ax * h; pos[j + 1] += ay * h; pos[j + 2] += az * h; if (K(0)) pinch(j, x, y, z, f * K(0) * 0.35); break }
        case 'tampon': { const h = sg * r * K(0) * (o.fall ? f : (al ? al[k] : 1) * s * open * Math.min(1, fall[k] * 6)); pos[j] += ax * h; pos[j + 1] += ay * h; pos[j + 2] += az * h; break }
        case 'gonfler': { const h = sg * r * 0.14 * f; pos[j] += nrm[j] * h; pos[j + 1] += nrm[j + 1] * h; pos[j + 2] += nrm[j + 2] * h; break }
        case 'argile': { // remonte la matière vers un plan posé un peu au-dessus de la surface
          const h = off - ((x - cx) * ax + (y - cy) * ay + (z - cz) * az)
          if (h * sg > 0) { const g = F(k, 3) * s * open * 0.5; pos[j] += ax * h * g; pos[j + 1] += ay * h * g; pos[j + 2] += az * h * g }
          break }
        case 'aplatir': case 'racler': case 'combler': {
          const h = off - ((x - cx) * ax + (y - cy) * ay + (z - cz) * az)
          if ((o.brush === 'racler' && h * sg > 0) || (o.brush === 'combler' && h * sg < 0)) break
          const g = F(k, 2) * s * open * 0.6 * (o.brush === 'aplatir' ? sg : 1); pos[j] += ax * h * g; pos[j + 1] += ay * h * g; pos[j + 2] += az * h * g; break }
        case 'pincer': pinch(j, x, y, z, f * 0.35 * sg); break
        case 'pli': { pinch(j, x, y, z, f * K(0)); const h = -sg * r * K(1) * f * (o.fall ? 1 : fall[k] * fall[k]); pos[j] += ax * h; pos[j + 1] += ay * h; pos[j + 2] += az * h; break }
        case 'couche': { // épaisseur constante, quel que soit le nombre de passages
          const L = this.lay!, p0 = this.p0!, n0 = this.n0!, g = F(k, 3) * open * s
          if (g > L[i]) { L[i] = g; const h = sg * r * K(0) * g; pos[j] = p0[j] + n0[j] * h; pos[j + 1] = p0[j + 1] + n0[j + 1] * h; pos[j + 2] = p0[j + 2] + n0[j + 2] * h }
          break }
        case 'etirer': case 'pousser': {
          const q = o.brush === 'pousser' ? d[0] * ax + d[1] * ay + d[2] * az : 0, g = Math.min(1, F(k, 1) * s * 1.6) * open
          pos[j] += (d[0] - q * ax) * g; pos[j + 1] += (d[1] - q * ay) * g; pos[j + 2] += (d[2] - q * az) * g
          if (o.brush === 'etirer' && K(0)) pinch(j, x, y, z, f * K(0) * 0.12)
          break }
      }
      // Sans accumulation : le sommet ne s'éloigne pas de son départ de plus qu'un seul passage appuyé.
      if (o.flat && this.p0 && (o.brush === 'argile' || o.brush === 'brosse' || o.brush === 'gonfler' || o.brush === 'pli')) {
        const p0 = this.p0, ex = pos[j] - p0[j], ey = pos[j + 1] - p0[j + 1], ez = pos[j + 2] - p0[j + 2], e = Math.hypot(ex, ey, ez), max = r * (o.brush === 'argile' ? K(0) * 1.3 : o.brush === 'pli' ? K(1) * 2 : 0.4) * s
        if (e > max) { const q = max / e; pos[j] = p0[j] + ex * q; pos[j + 1] = p0[j + 1] + ey * q; pos[j + 2] = p0[j + 2] + ez * q }
      }
    }
    if (o.auto) relax(o.auto * 0.7)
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
  /** Marque les sommets choisis par `inside` : masque, caché ou groupe `v`. Ce qui est caché n'est pas touché. */
  markWhere(what: 'mask' | 'hid' | 'grp', inside: (x: number, y: number, z: number, i: number) => boolean, v: number) {
    this.edit(); const P = this.piece, { pos, hid } = P, a = what === 'mask' ? P.mask : P[what]?.slice() ?? new Uint8Array(this.V)
    for (let i = 0; i < a.length; i++) if ((!hid?.[i] || (what === 'hid' && !v)) && inside(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], i)) a[i] = v
    if (what !== 'mask') P[what] = a as Uint8Array
    this.version++
  }
  // ── Cacher ──
  hide(op: 'montrer' | 'inverser' | 'masque' | 'libre' | 'groupe' | 'autres', g = 0): string | void {
    const { hid, mask, grp } = this.piece, h = new Uint8Array(this.V)
    if (op !== 'montrer') for (let i = 0; i < h.length; i++) h[i] = +(op === 'inverser' ? !hid?.[i] : hid?.[i] && op !== 'autres' ? true : op === 'masque' ? mask[i] > 0.5 : op === 'libre' ? mask[i] <= 0.5 : op === 'groupe' ? (grp?.[i] ?? 0) === g : (grp?.[i] ?? 0) !== g)
    if (h.every((v) => v)) return 'Cela cacherait tout l’objet : cache-le plutôt dans la liste des objets.'
    this.edit(); this.piece.hid = h.some((v) => v) ? h : undefined; this.version++
  }
  // ── Groupes de faces ──
  /** Refait tous les groupes : par morceaux séparés ou selon les six directions. Rend leur nombre. */
  group(by: 'morceaux' | 'directions' | 'effacer'): number {
    const V = this.V, g = new Uint8Array(V); let n = 0
    if (by === 'directions') { for (let i = 0; i < V; i++) { const v = [0, 1, 2].map((k) => this.nrm[i * 3 + k]), a = v.map(Math.abs), k = a[0] >= a[1] && a[0] >= a[2] ? 0 : a[1] >= a[2] ? 1 : 2; g[i] = 1 + k * 2 + (v[k] < 0 ? 1 : 0) } n = new Set(g).size }
    else if (by === 'morceaux') { const topo = this.topo(), of = new Int32Array(V).fill(-1), size: number[] = []; for (let i = 0; i < V; i++) if (of[i] < 0) { const k = size.length, todo = [i]; of[i] = k; size.push(0); while (todo.length) { const v = todo.pop()!; size[k]++; for (let e = topo.ns[v]; e < topo.ns[v + 1]; e++) if (of[topo.n[e]] < 0) { of[topo.n[e]] = k; todo.push(topo.n[e]) } } } const rank = new Map(size.map((q, k) => [k, q]).sort((a, b) => b[1] - a[1]).slice(0, MAX_GROUPS).map(([k], r) => [k, r + 1])); for (let i = 0; i < V; i++) g[i] = rank.get(of[i]) ?? 0; n = size.length }
    this.edit(); this.piece.grp = n ? g : undefined; this.version++; return n
  }
  /** Fait de quelques faces un objet à part ; les deux moitiés sont rebouchées. */
  detach(pred: (i: number) => boolean, name: string): boolean {
    const P = this.piece, { idx } = P, inn: number[] = [], out: number[] = []
    for (let i = 0; i < idx.length; i += 3) (pred(idx[i]) && pred(idx[i + 1]) && pred(idx[i + 2]) ? inn : out).push(idx[i], idx[i + 1], idx[i + 2])
    if (!inn.length || !out.length) return false
    const part = (tri: number[]): MeshIn => {
      const map = new Map<number, number>(), t = tri.map((v) => { let q = map.get(v); if (q === undefined) { q = map.size; map.set(v, q) } return q }), old = [...map.keys()], p0 = new Float32Array(old.length * 3); old.forEach((v, k) => { for (let j = 0; j < 3; j++) p0[k * 3 + j] = P.pos[v * 3 + j] })
      const c = caps(p0, t); for (const k of c.near) old.push(old[k])
      const pos = new Float32Array(old.length * 3), mask = new Float32Array(old.length), paint = new Float32Array(old.length * 4), grp = new Uint8Array(old.length); pos.set(p0); pos.set(c.pos, p0.length)
      old.forEach((v, k) => { mask[k] = P.mask[v]; grp[k] = P.grp?.[v] ?? 0; for (let j = 0; j < 4; j++) paint[k * 4 + j] = P.paint[v * 4 + j] })
      for (const v of c.idx) t.push(v); return { pos, idx: Uint32Array.from(t), mask, paint, grp }
    }
    const a = this.make(part(out), P.name), b = this.make(part(inn), name)
    this.edit(); this.pieces = this.pieces.flatMap((p) => (p.id === P.id ? [a, b] : [p])); this.cur = b.id; this.fresh(); return true
  }
  /** Boîte de ce qui se travaille : ni caché, ni masqué (tout, si rien n'est libre). */
  bounds(): { min: number[]; max: number[] } {
    const go = (all: boolean) => { const b = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }; for (const { pos, mask, hid } of this.chosen()) for (let i = 0; i < mask.length; i++) if (all || (mask[i] < 0.5 && !hid?.[i])) for (let k = 0; k < 3; k++) { const v = pos[i * 3 + k]; if (v < b.min[k]) b.min[k] = v; if (v > b.max[k]) b.max[k] = v } return b }, b = go(false)
    return b.min[0] === Infinity ? go(true) : b
  }
  /** Déforme la partie libre ; chaque calque garde sa part. */
  warp(f: Warp) {
    this.edit(); for (const P of this.chosen()) {
    if (P.id !== this.cur) P.pos = P.pos.slice()
    const { pos, mask, hid } = P, p0 = pos.slice(), a = [0, 0, 0], b = [0, 0, 0], L = P.layers.map((l) => ({ ...l, d: l.d.slice() }))
    for (let i = 0; i < mask.length; i++) {
      const w = hid?.[i] ? 0 : 1 - mask[i]; if (w <= 0) continue
      const j = i * 3; f(p0[j], p0[j + 1], p0[j + 2], a); for (let k = 0; k < 3; k++) pos[j + k] += (a[k] - p0[j + k]) * w
      for (const l of L) { const d = l.d; if (!d[j] && !d[j + 1] && !d[j + 2]) continue; f(p0[j] - d[j], p0[j + 1] - d[j + 1], p0[j + 2] - d[j + 2], b); for (let k = 0; k < 3; k++) d[j + k] += (a[k] - b[k] - d[j + k]) * w }
    }
    P.layers = L
    }
    this.fresh()
  }
  /** Range l'objet actif sur un axe, par rapport à l'origine ou aux autres objets visibles. */
  align(k: 0 | 1 | 2, how: 'min' | 'mid' | 'max', ref: 'origine' | 'autres'): boolean {
    const b = this.bounds(), at = (m: { min: number[]; max: number[] }) => (how === 'min' ? m.min[k] : how === 'max' ? m.max[k] : (m.min[k] + m.max[k]) / 2); let to = 0
    if (ref === 'autres') { let lo = Infinity, hi = -Infinity; const mine = this.chosen(); for (const p of this.pieces) if (p.on && !mine.includes(p)) for (let i = k; i < p.pos.length; i += 3) { lo = Math.min(lo, p.pos[i]); hi = Math.max(hi, p.pos[i]) } if (lo === Infinity) return false; to = how === 'min' ? lo : how === 'max' ? hi : (lo + hi) / 2 }
    const e = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; e[12 + k] = to - at(b); this.transform(e); return true
  }
  /** Peint toute la partie libre, ou retire la peinture (`null`). */
  fill(q: [number, number, number] | null) {
    this.edit(); const { paint, mask, hid } = this.piece
    for (let i = 0; i < mask.length; i++) { const f = hid?.[i] ? 0 : 1 - mask[i]; if (!q) { paint[i * 4 + 3] *= 1 - f; continue } const w = paint[i * 4 + 3], na = w + f * (1 - w), t = na > 1e-4 ? f / na : 1; for (let j = 0; j < 3; j++) paint[i * 4 + j] += (q[j] - paint[i * 4 + j]) * t; paint[i * 4 + 3] = na }
    this.version++
  }
  /** Lisse toute la partie libre. */
  smoothAll() {
    this.begin(); const { pos, mask, hid } = this.piece, topo = this.topo()
    for (let p = 0; p < 3; p++) { const out = new Float32Array(pos.length); for (let i = 0; i < mask.length; i++) this.average(i, topo, pos, out, i); for (let i = 0; i < mask.length; i++) for (let j = i * 3; j < i * 3 + 3; j++) pos[j] += (out[j] - pos[j]) * 0.6 * (hid?.[i] ? 0 : 1 - mask[i]) }
    for (let i = 0; i < mask.length; i++) if (mask[i] < 1) this.touched.add(i)
    this.end(); this.fresh()
  }
  /** Applique une matrice 4 × 4 (colonnes, comme three.js) à l'objet actif, moins sa partie masquée. */
  transform(e: ArrayLike<number>) {
    this.edit(); for (const P of this.chosen()) {
    if (P.id !== this.cur) P.pos = P.pos.slice()
    const { pos, mask, hid } = P
    const lin = (a: Float32Array, i: number, t: number) => { const j = i * 3, x = a[j], y = a[j + 1], z = a[j + 2], f = hid?.[i] ? 0 : 1 - mask[i]; a[j] += (e[0] * x + e[4] * y + e[8] * z + e[12] * t - x) * f; a[j + 1] += (e[1] * x + e[5] * y + e[9] * z + e[13] * t - y) * f; a[j + 2] += (e[2] * x + e[6] * y + e[10] * z + e[14] * t - z) * f }
    for (let i = 0; i < mask.length; i++) lin(pos, i, 1)
    P.layers = P.layers.map((l) => { const d = l.d.slice(); for (let i = 0; i < mask.length; i++) lin(d, i, 0); return { ...l, d } })
    const det = e[0] * (e[5] * e[10] - e[6] * e[9]) - e[4] * (e[1] * e[10] - e[2] * e[9]) + e[8] * (e[1] * e[6] - e[2] * e[5])
    if (det < 0) { const q = P.idx.slice(), four = P.quad === P.idx; if (four) for (let f = 0; f < q.length / 6; f++) { const [a, b, c, d] = quadAt(P.idx, f); q.set([a, d, c, a, c, b], f * 6) } else for (let i = 0; i < q.length; i += 3) { const u = q[i + 1]; q[i + 1] = q[i + 2]; q[i + 2] = u } P.idx = q; P.quad = four ? q : undefined }
    }
    this.fresh()
  }

  // ── Objets ──
  add(m: MeshIn, name: string, alone = false) { this.edit(); const p = this.make(m, name); this.pieces = [...(alone ? this.pieces.map((q) => ({ ...q, on: false })) : this.pieces), p]; this.cur = p.id; this.fresh() }
  /** Un seul objet, neuf, à la place de toute la scène (réversible). */
  only(m: MeshIn, name: string) { this.edit(); const p = this.make(m, name); this.pieces = [p]; this.cur = p.id; this.fresh() }
  /** L'objet actif prend un autre maillage (retopologie) : ses calques sont fondus dans la forme. */
  swap(m: MeshIn, drop: number[] = []) {
    this.edit(); const o = this.piece, n = this.make(m, o.name); n.id = o.id
    this.pieces = this.pieces.filter((p) => !drop.includes(p.id)).map((p) => (p.id === o.id ? n : p)); this.fresh()
  }
  /** Retire tous les objets choisis (il en reste toujours un). */
  removeChosen(): boolean { const c = this.chosen(); if (c.length >= this.pieces.length) return false; this.edit(); const id = c.map((p) => p.id); this.pieces = this.pieces.filter((p) => !id.includes(p.id)); this.sel = []; this.cur = this.pieces[this.pieces.length - 1].id; this.fresh(); return true }
  hideChosen() { const id = this.chosen().map((p) => p.id); this.edit(); this.pieces = this.pieces.map((p) => (id.includes(p.id) ? { ...p, on: false } : p)); this.sel = []; this.cur = this.pieces.find((p) => p.on)?.id ?? this.cur; this.fresh() }
  remove(id: number) { if (this.pieces.length < 2) return; this.edit(); this.pieces = this.pieces.filter((p) => p.id !== id); if (this.cur === id) this.cur = this.pieces[this.pieces.length - 1].id; this.fresh() }
  clone() {
    const c = this.chosen(); this.edit()
    const n = c.map((o): Piece => ({ ...o, id: this.newId(), name: `${o.name} copie`, pos: o.pos.slice(), mask: o.mask.slice(), paint: o.paint.slice(), layers: o.layers.map((l) => ({ ...l })) }))
    this.pieces = [...this.pieces, ...n]; this.cur = n[n.length - 1].id; this.sel = n.length > 1 ? n.map((p) => p.id) : []; this.fresh()
  }
  set(id: number, o: Partial<Pick<Piece, 'name' | 'on'>>) { this.edit(); this.pieces = this.pieces.map((p) => (p.id === id ? { ...p, ...o } : p)); this.version++ }
  join() { const c = this.chosen(), v = c.length > 1 ? c : this.pieces.filter((p) => p.on); if (v.length < 2) return; this.edit(); const p = this.make(joinMeshes(v), this.piece.name); this.pieces = [...this.pieces.filter((q) => !v.some((k) => k.id === q.id)), p]; this.cur = p.id; this.sel = []; this.fresh() }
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
    this.edit(); const P = this.piece
    if (P.quad !== P.idx) { this.split(null, true); return true }
    const c = catmull(P.idx, this.V), tag = (a?: Uint8Array) => a && Uint8Array.from(c.near, (v) => a[v])
    P.pos = c.apply(P.pos, 3, true); P.layers = P.layers.map((l) => ({ ...l, d: c.apply(l.d, 3, true) })); P.mask = c.apply(P.mask, 1, false); P.paint = c.apply(P.paint, 4, false); P.hid = tag(P.hid); P.grp = tag(P.grp); P.idx = P.quad = c.idx
    this.fresh(); return true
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
    const tag = (a?: Uint8Array) => { if (!a) return a; const o = new Uint8Array(N); o.set(a); for (let e = 0; e < ea.length; e++) o[V + e] = a[ea[e]] === a[eb[e]] ? a[ea[e]] : Math.min(a[ea[e]], a[eb[e]]); return o }
    P.hid = tag(P.hid); P.grp = tag(P.grp)
    P.pos = f(P.pos); P.layers = P.layers.map((l) => ({ ...l, d: f(l.d) })); P.mask = lerp(P.mask, 1); P.paint = lerp(P.paint, 4); P.idx = Uint32Array.from(out)
    this.fresh()
  }
}
const ekey = (a: number, b: number) => (a < b ? a * 4194304 + b : b * 4194304 + a)

/** À quel point un sommet regarde l'œil : 0 de dos, 1 de face, fondu sur la tranche pour ne pas laisser d'arête. */
const facing = (n: Float32Array, i: number, w: number[]) => Math.max(0, Math.min(1, -(n[i * 3] * w[0] + n[i * 3 + 1] * w[1] + n[i * 3 + 2] * w[2]) * 4))
const frac = (v: number) => v - Math.floor(v)
/** Profil échantillonné du centre (0) au bord (1). */
const curve = (c: Float32Array, u: number) => { const x = Math.min(0.99999, Math.max(0, u)) * (c.length - 1), i = x | 0; return c[i] + (c[i + 1] - c[i]) * (x - i) }

/** Lecture bilinéaire de trois déplacements ; la première ligne est en bas. */
function sample3(a: Vdm, u: number, v: number): [number, number, number] {
  const x = Math.max(0, Math.min(a.w - 1.001, u * (a.w - 1))), y = Math.max(0, Math.min(a.h - 1.001, v * (a.h - 1))), i = x | 0, j = y | 0, s = x - i, t = y - j, g = (p: number, q: number, k: number) => a.d[(p + q * a.w) * 3 + k]
  return [0, 1, 2].map((k) => (g(i, j, k) * (1 - s) + g(i + 1, j, k) * s) * (1 - t) + (g(i, j + 1, k) * (1 - s) + g(i + 1, j + 1, k) * s) * t) as [number, number, number]
}
/** Lecture bilinéaire d'un motif, bords étirés. */
function sample(a: { w: number; h: number; d: Float32Array }, u: number, v: number): number {
  const x = Math.max(0, Math.min(a.w - 1.001, u * (a.w - 1))), y = Math.max(0, Math.min(a.h - 1.001, v * (a.h - 1))), i = x | 0, j = y | 0, s = x - i, t = y - j
  const g = (p: number, q: number) => a.d[p + q * a.w]
  return (g(i, j) * (1 - s) + g(i + 1, j) * s) * (1 - t) + (g(i, j + 1) * (1 - s) + g(i + 1, j + 1) * s) * t
}
