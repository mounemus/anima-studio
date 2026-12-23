/**
 * UbJewel — moteur NŪR : de l'écriture au trait. Une image « encre ou vide » (texte mis en forme par le navigateur,
 * photo d'une calligraphie, signature, SVG) devient des chemins [x, y, rayon] : l'axe médian et la demi-largeur
 * de l'encre en chaque point, donc les pleins et les déliés du calligraphe. Les chemins traversent les jonctions
 * par bonne continuation (deux branches alignées ne font qu'un trait) : c'est ce qui permet de tresser.
 * Fonctions pures ; y vers le haut à la sortie, unités = pixels de l'image, centrées.
 */
export interface Trait { p: number[]; closed: boolean; el: number; point?: boolean }   // p : x, y, r à la suite ; el : élément (groupe de lettres ou point)

/** Distance exacte au vide de chaque pixel plein (Felzenszwalb, deux passes). */
export function distanceMap(on: Uint8Array, w: number, h: number): Float32Array {
  const INF = 1e12, f = new Float64Array(w * h), n = Math.max(w, h), v = new Int32Array(n), z = new Float64Array(n + 1), a = new Float64Array(n), out = new Float64Array(n)
  for (let i = 0; i < f.length; i++) f[i] = on[i] ? INF : 0
  const pass = (len: number) => {
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF
    for (let q = 1; q < len; q++) {
      let s = (a[q] + q * q - a[v[k]] - v[k] * v[k]) / (2 * q - 2 * v[k])
      while (s <= z[k]) { k--; s = (a[q] + q * q - a[v[k]] - v[k] * v[k]) / (2 * q - 2 * v[k]) }
      k++; v[k] = q; z[k] = s; z[k + 1] = INF
    }
    for (let q = 0, j = 0; q < len; q++) { while (z[j + 1] < q) j++; out[q] = (q - v[j]) ** 2 + a[v[j]] }
  }
  for (let x = 0; x < w; x++) { for (let y = 0; y < h; y++) a[y] = f[y * w + x]; pass(h); for (let y = 0; y < h; y++) f[y * w + x] = out[y] }
  for (let y = 0; y < h; y++) { for (let x = 0; x < w; x++) a[x] = f[y * w + x]; pass(w); for (let x = 0; x < w; x++) f[y * w + x] = out[x] }
  return Float32Array.from(f, (d) => Math.sqrt(Math.min(d, 1e9)))
}

/** Amincissement de Zhang et Suen : il reste une ligne d'un pixel. Le bord de l'image doit être vide. */
function thin(on: Uint8Array, w: number): Uint8Array {
  const a = Uint8Array.from(on), D = [-w, -w + 1, 1, w + 1, w, w - 1, -1, -w - 1]
  let live: number[] = []
  for (let i = 0; i < a.length; i++) if (a[i]) live.push(i)
  for (let changed = true; changed;) {
    changed = false
    for (let ph = 0; ph < 2; ph++) {
      const rm: number[] = []
      for (const i of live) {
        let c = 0, runs = 0
        for (let j = 0; j < 8; j++) if (a[i + D[j]]) { c++; if (!a[i + D[(j + 1) & 7]]) runs++ }
        if (c < 2 || c > 6 || runs !== 1) continue
        const N = a[i - w], E = a[i + 1], S = a[i + w], O = a[i - 1]
        if (ph === 0 ? !(N && E && S) && !(E && S && O) : !(N && E && O) && !(N && S && O)) rm.push(i)
      }
      if (rm.length) { changed = true; for (const i of rm) a[i] = 0; live = live.filter((i) => a[i]) }
    }
  }
  return a
}

/** Étiquettes des morceaux d'encre (8 voisins), avec leur aire. */
function label(on: Uint8Array, w: number): { id: Int32Array; aire: number[] } {
  const id = new Int32Array(on.length).fill(-1), aire: number[] = [], D = [-w, -w + 1, 1, w + 1, w, w - 1, -1, -w - 1], stack: number[] = []
  for (let s = 0; s < on.length; s++) {
    if (!on[s] || id[s] >= 0) continue
    const k = aire.length; aire.push(0); id[s] = k; stack.push(s)
    while (stack.length) { const i = stack.pop()!; aire[k]++; for (const d of D) if (on[i + d] && id[i + d] < 0) { id[i + d] = k; stack.push(i + d) } }
  }
  return { id, aire }
}

const lengthOf = (p: number[]) => { let s = 0; for (let i = 3; i < p.length; i += 3) s += Math.hypot(p[i] - p[i - 3], p[i + 1] - p[i - 2]); return s }

/** Rééchantillonne un chemin (`dim` nombres par point) à pas constant ; un chemin fermé ne répète pas son premier point. */
export function resample(p: number[], step: number, closed: boolean, dim = 3): number[] {
  const q = closed ? [...p, ...p.slice(0, dim)] : p, n = q.length / dim
  if (n < 2) return p.slice()
  const s = [0]
  for (let i = 1; i < n; i++) s.push(s[i - 1] + Math.hypot(q[i * dim] - q[(i - 1) * dim], q[i * dim + 1] - q[(i - 1) * dim + 1]))
  const L = s[n - 1]
  if (L < 1e-9) return p.slice(0, dim)
  const m = Math.max(closed ? 6 : 1, Math.round(L / step)), out: number[] = []
  for (let k = 0, i = 0; k < (closed ? m : m + 1); k++) {
    const t = (L * k) / m
    while (i < n - 2 && s[i + 1] < t) i++
    const u = Math.min(1, Math.max(0, (t - s[i]) / (s[i + 1] - s[i] || 1)))
    for (let d = 0; d < dim; d++) out.push(q[i * dim + d] * (1 - u) + q[(i + 1) * dim + d] * u)
  }
  return out
}

/** Adoucit positions et rayons (moyenne 1-2-1), bouts fixes. */
export function relax(p: number[], closed: boolean, times: number, dim = 3): number[] {
  const n = p.length / dim
  let a = p.slice()
  if (n < 3) return a
  for (let t = 0; t < times; t++) {
    const b = a.slice()
    for (let i = closed ? 0 : 1; i < (closed ? n : n - 1); i++) for (let d = 0; d < dim; d++) b[i * dim + d] = (a[((i + n - 1) % n) * dim + d] + 2 * a[i * dim + d] + a[((i + 1) % n) * dim + d]) / 4
    a = b
  }
  return a
}

interface Branch { a: number; b: number; px: number[] }                        // nœuds aux deux bouts (-1 : boucle isolée)

function branches(sk: Uint8Array, w: number): { br: Branch[]; seuls: number[]; deg: Map<number, number> } {
  const D = [-w, -w + 1, 1, w + 1, w, w - 1, -1, -w - 1], nb = new Map<number, number[]>(), deg = new Map<number, number>()
  for (let i = 0; i < sk.length; i++) {
    if (!sk[i]) continue
    const l: number[] = []
    // Une diagonale doublée par un voisin droit n'est pas un lien de plus.
    for (let j = 0; j < 8; j++) if (sk[i + D[j]] && !(j & 1 && (sk[i + D[j - 1]] || sk[i + D[(j + 1) & 7]]))) l.push(i + D[j])
    nb.set(i, l); deg.set(i, l.length)
  }
  const br: Branch[] = [], seuls: number[] = [], seen = new Set<number>(), key = (x: number, y: number) => Math.min(x, y) * sk.length + Math.max(x, y)
  const walk = (s: number, first: number, loop: boolean) => {
    const px = [s]
    let u = s, v = first
    while (!seen.has(key(u, v))) { seen.add(key(u, v)); px.push(v); if (v === s || nb.get(v)!.length !== 2) break; const l = nb.get(v)!; const x = l[0] === u ? l[1] : l[0]; u = v; v = x }
    if (px.length > 1) br.push({ a: loop ? -1 : s, b: loop ? -1 : px[px.length - 1], px })
  }
  for (const [i, l] of nb) if (l.length === 0) seuls.push(i); else if (l.length !== 2) for (const v of l) if (!seen.has(key(i, v))) walk(i, v, false)
  for (const [i, l] of nb) if (l.length === 2 && !seen.has(key(i, l[0]))) walk(i, l[0], true)
  return { br, seuls, deg }
}

/** L'image `f` (encre de 0 à 1, w × h, haut en premier) → les traits. Vide si rien n'est lisible. */
export function skeleton(f: ArrayLike<number>, w0: number, h0: number): Trait[] {
  const m = 3, w = w0 + 2 * m, h = h0 + 2 * m, on = new Uint8Array(w * h)
  let encre = 0
  for (let y = 0; y < h0; y++) for (let x = 0; x < w0; x++) if (f[y * w0 + x] >= 0.5) { on[(y + m) * w + x + m] = 1; encre++ }
  if (!encre) return []
  const { id, aire } = label(on, w)
  for (let i = 0; i < on.length; i++) if (on[i] && aire[id[i]] < Math.max(6, encre * 0.0008)) on[i] = 0   // poussières d'une photo
  const R = distanceMap(on, w, h), X = (i: number) => (i % w) - w / 2 + 0.5, Y = (i: number) => h / 2 - Math.floor(i / w) - 0.5
  const out: Trait[] = [], rmax = new Float32Array(aire.length), peak = new Int32Array(aire.length).fill(-1)
  for (let i = 0; i < on.length; i++) if (on[i] && R[i] > rmax[id[i]]) { rmax[id[i]] = R[i]; peak[id[i]] = i }
  // Numéros d'éléments de droite à gauche, comme on lit.
  const order = [...peak.keys()].filter((k) => peak[k] >= 0).sort((a, b) => X(peak[b]) - X(peak[a])), el = new Map(order.map((k, i) => [k, i]))
  const isPoint = (k: number) => aire[k] < 1.9 * Math.PI * rmax[k] ** 2
  for (const k of order) if (isPoint(k)) out.push({ p: [X(peak[k]), Y(peak[k]), Math.sqrt(aire[k] / Math.PI)], closed: false, el: el.get(k)!, point: true })
  const ink = Uint8Array.from(on, (v, i) => (v && !isPoint(id[i]) ? 1 : 0)), sk = thin(ink, w)
  let g = branches(sk, w)
  // Barbes : une branche plus courte que la demi-largeur du trait dont elle sort n'est que le coin de la plume.
  for (let t = 0; t < 5; t++) {
    let cut = false
    for (const b of g.br) {
      if (b.a < 0) continue
      const da = g.deg.get(b.a)!, db = g.deg.get(b.b)!
      if ((da === 1) === (db === 1)) continue
      const node = da === 1 ? b.b : b.a
      if (b.px.length > 1.15 * R[node] + 2) continue
      for (const i of b.px) if (i !== node) sk[i] = 0
      cut = true
    }
    if (!cut) break
    g = branches(sk, w)
  }
  for (const i of g.seuls) out.push({ p: [X(i), Y(i), R[i]], closed: false, el: el.get(id[i])!, point: true })
  // Nœuds voisins (deux jonctions en T au lieu d'un croisement) : réunis, la petite branche qui les sépare disparaît.
  const parent = new Map<number, number>(), root = (i: number): number => { const p = parent.get(i) ?? i; return p === i ? i : root(p) }
  const keep: Branch[] = []
  for (const b of g.br) {
    const inner = b.a >= 0 && b.a !== b.b && g.deg.get(b.a)! > 2 && g.deg.get(b.b)! > 2 && b.px.length < 1.25 * Math.max(R[b.a], R[b.b]) + 2
    if (inner) parent.set(root(b.a), root(b.b)); else keep.push(b)
  }
  const pts = keep.map((b) => b.px.flatMap((i) => [X(i), Y(i), R[i]])), ends = new Map<number, { e: number; dx: number; dy: number }[]>()   // e = 2 × branche + bout
  const centre = new Map<number, number[]>()
  for (const [i, d] of g.deg) if (d > 2) { const r = root(i), c = centre.get(r) ?? [0, 0, 0, 0]; c[0] += X(i); c[1] += Y(i); c[2] = Math.max(c[2], R[i]); c[3]++; centre.set(r, c) }
  for (const c of centre.values()) { c[0] /= c[3]; c[1] /= c[3] }
  const mate = new Map<number, number>()
  keep.forEach((b, k) => {
    if (b.a < 0) return
    const L = lengthOf(pts[k])
    for (let s = 0; s < 2; s++) {
      const r = root(s ? b.b : b.a), c = centre.get(r)
      if (!c) continue
      const p = pts[k], n = p.length / 3, at = (i: number) => (s ? n - 1 - i : i) * 3, near = Math.min(0.9 * c[2], 0.3 * L), far = Math.min(3 * c[2], 0.7 * L)
      let i0 = 0; while (i0 < n - 2 && Math.hypot(p[at(i0)] - c[0], p[at(i0) + 1] - c[1]) < near) i0++
      let i1 = i0 + 1; while (i1 < n - 1 && Math.hypot(p[at(i1)] - p[at(i0)], p[at(i1) + 1] - p[at(i0) + 1]) < far - near) i1++
      const dx = p[at(i1)] - p[at(i0)], dy = p[at(i1) + 1] - p[at(i0) + 1], l = Math.hypot(dx, dy) || 1
      const list = ends.get(r) ?? []; list.push({ e: 2 * k + s, dx: dx / l, dy: dy / l }); ends.set(r, list)
    }
  })
  const trim = new Set<number>()
  for (const list of ends.values()) {
    const c: [number, number, number][] = []
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) c.push([list[i].dx * list[j].dx + list[i].dy * list[j].dy, i, j])
    c.sort((a, b) => a[0] - b[0])
    const used = new Set<number>()
    for (const [dot, i, j] of c) if (dot < -0.35 && !used.has(i) && !used.has(j)) { used.add(i); used.add(j); mate.set(list[i].e, list[j].e); mate.set(list[j].e, list[i].e); trim.add(list[i].e); trim.add(list[j].e) }
  }
  const cooked = keep.map((b, k) => {
    let p = pts[k]
    if (b.a < 0) return p
    const L = lengthOf(p)
    for (let s = 1; s >= 0; s--) {
      const c = centre.get(root(s ? b.b : b.a))
      if (!c) continue
      const lim = Math.min(0.9 * c[2], 0.3 * L)
      let n = 0; const tot = p.length / 3, at = (i: number) => (s ? tot - 1 - i : i) * 3
      while (n < tot - 2 && Math.hypot(p[at(n)] - c[0], p[at(n) + 1] - c[1]) < lim) n++
      p = s ? p.slice(0, p.length - 3 * n) : p.slice(3 * n)
      if (!trim.has(2 * k + s)) { const q = [c[0], c[1], Math.min(c[2], p[s ? p.length - 1 : 2] * 1.1)]; p = s ? [...p, ...q] : [...q, ...p] }   // bout libre : il va jusqu'au cœur de la jonction
    }
    return p
  })
  const done = new Set<number>()
  const follow = (start: number) => {
    let e = start, closed = false
    const p: number[] = []
    for (;;) {
      const k = e >> 1; done.add(k)
      const c = cooked[k]
      if (e & 1) for (let i = c.length - 3; i >= 0; i -= 3) p.push(c[i], c[i + 1], c[i + 2]); else p.push(...c)
      const nx = mate.get(e ^ 1)
      if (nx === undefined) break
      if (done.has(nx >> 1)) { closed = nx === start; break }
      e = nx
    }
    const el0 = el.get(id[keep[start >> 1].px[Math.floor(keep[start >> 1].px.length / 2)]])!
    let mean = 0; for (let i = 2; i < p.length; i += 3) mean += p[i]; mean /= p.length / 3
    const step = Math.max(2, mean * 0.4), q = relax(resample(relax(p, closed, 4), step, closed), closed, 3)
    if (q.length >= 6) out.push({ p: q, closed, el: el0 })
  }
  keep.forEach((b, k) => { if (b.a < 0) { done.add(k); const p = cooked[k].slice(0, -3); const r = relax(resample(relax(p, true, 4), Math.max(2, p[2] * 0.4), true), true, 3); out.push({ p: r, closed: true, el: el.get(id[b.px[0]])! }) } })
  for (let k = 0; k < keep.length; k++) for (let s = 0; s < 2; s++) if (!done.has(k) && !mate.has(2 * k + s)) follow(2 * k + s)
  for (let k = 0; k < keep.length; k++) if (!done.has(k)) follow(2 * k)
  return out
}

// ───────────── composition ─────────────
export type Compo = 'ligne' | 'miroir' | 'arc' | 'cercle' | 'rosace' | 'spirale'
export interface Box2 { x0: number; y0: number; x1: number; y1: number }
export function bounds(ts: { p: number[] }[], ink = true): Box2 {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
  for (const t of ts) for (let i = 0; i < t.p.length; i += 3) { const r = ink ? t.p[i + 2] : 0; b.x0 = Math.min(b.x0, t.p[i] - r); b.x1 = Math.max(b.x1, t.p[i] + r); b.y0 = Math.min(b.y0, t.p[i + 1] - r); b.y1 = Math.max(b.y1, t.p[i + 1] + r) }
  return b
}
const mapped = (ts: Trait[], f: (x: number, y: number) => [number, number], k: (x: number, y: number) => number = () => 1): Trait[] =>
  ts.map((t) => { const p: number[] = []; for (let i = 0; i < t.p.length; i += 3) { const [x, y] = f(t.p[i], t.p[i + 1]); p.push(x, y, t.p[i + 2] * k(t.p[i], t.p[i + 1])) } return { ...t, p } })

export interface Edit { dx: number; dy: number; rot: number; s: number; off?: boolean }     // dx, dy en hauteurs de texte ; rot en degrés
/** Déplace, tourne, met à l'échelle ou retire chaque élément (groupe de lettres, point). */
export function editElements(ts: Trait[], edits: Record<number, Edit>): Trait[] {
  const H = (() => { const b = bounds(ts); return b.y1 - b.y0 })(), out: Trait[] = []
  for (const t of ts) {
    const e = edits[t.el]
    if (!e) { out.push(t); continue }
    if (e.off) continue
    const b = bounds(ts.filter((u) => u.el === t.el)), cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, a = (e.rot * Math.PI) / 180, c = Math.cos(a) * e.s, s = Math.sin(a) * e.s
    out.push(mapped([t], (x, y) => [cx + (x - cx) * c - (y - cy) * s + e.dx * H, cy + (x - cx) * s + (y - cy) * c + e.dy * H], () => e.s)[0])
  }
  return out
}

/** Dispose le mot. `chev` (0 à 1) : chevauchement des copies, ce qui crée les croisements à tresser ; `arc` en degrés. */
export function compose(src: Trait[], mode: Compo, o: { n: number; chev: number; arc: number; etire: number }): Trait[] {
  if (!src.length) return []
  const b0 = bounds(src), mx = (b0.x0 + b0.x1) / 2, my = (b0.y0 + b0.y1) / 2, ky = Math.max(0.2, o.etire)
  const ts = mapped(src, (x, y) => [x - mx, (y - my) * ky], () => Math.sqrt(ky)), b = bounds(ts), W = b.x1 - b.x0, H = b.y1 - b.y0, n = Math.max(1, Math.round(o.n))
  if (mode === 'miroir') { const d = (W / 2) * (1 - o.chev); return [...mapped(ts, (x, y) => [x + d, y]), ...mapped(ts, (x, y) => [-x - d, y])] }
  if (mode === 'arc') { const R = Math.max(W / ((Math.max(10, Math.min(340, o.arc)) * Math.PI) / 180), H * 0.62); return mapped(ts, (x, y) => [(R + y) * Math.sin(x / R), (R + y) * Math.cos(x / R)], (_, y) => (R + y) / R) }
  if (mode === 'cercle') {
    const pitch = W * (1.06 - 0.5 * o.chev), R = Math.max((n * pitch) / (2 * Math.PI), H * 0.72), out: Trait[] = []
    for (let i = 0; i < n; i++) { const a0 = (2 * Math.PI * i) / n; out.push(...mapped(ts, (x, y) => [(R + y) * Math.sin(a0 + x / R), (R + y) * Math.cos(a0 + x / R)], (_, y) => (R + y) / R)) }
    return out
  }
  if (mode === 'rosace') {
    const d = H * (1 - o.chev), out: Trait[] = []
    for (let i = 0; i < n; i++) { const a = (2 * Math.PI * i) / n, c = Math.cos(a), s = Math.sin(a); out.push(...mapped(ts, (x, y) => [x * c + (y + d) * s, -x * s + (y + d) * c])) }
    return out
  }
  if (mode === 'spirale') {
    // r = r0 + k·θ, un tour écarte de 1,12 hauteur : la suite du mot passe au-dessus de son début sans le toucher.
    const r0 = H * 0.75, k = (H * (1.12 - 0.4 * o.chev)) / (2 * Math.PI)
    const th = (x: number) => { const s = b.x1 - x; return (-r0 + Math.sqrt(r0 * r0 + 2 * k * s)) / k }
    return mapped(ts, (x, y) => { const t = th(x), r = r0 + k * t + y; return [r * Math.cos(t), r * Math.sin(t)] })
  }
  return ts
}

// ───────────── croisements ─────────────
export interface Croix { x: number; y: number; a: number; sa: number; b: number; sb: number; dessus: boolean }   // traits a et b, abscisses en points ; dessus : a passe sur b

/** Croisements des traits entre eux et avec eux-mêmes. Un bout qui s'arrête sur un trait est un contact, pas un croisement. */
export function crossings(ts: { p: number[]; closed: boolean }[], dim = 3): Croix[] {
  interface S { t: number; i: number; x0: number; y0: number; x1: number; y1: number }
  const segs: S[] = [], cell = new Map<string, number[]>(), size = 1.5
  ts.forEach((t, k) => { const n = t.p.length / dim; for (let i = 0; i < (t.closed ? n : n - 1); i++) { const j = (i + 1) % n; segs.push({ t: k, i, x0: t.p[i * dim], y0: t.p[i * dim + 1], x1: t.p[j * dim], y1: t.p[j * dim + 1] }) } })
  const out: Croix[] = []
  const free = (k: number, s: number) => {
    // Assez loin d'un bout libre pour être un vrai passage (plus d'une demi-largeur).
    const t = ts[k]; if (t.closed) return true
    const n = t.p.length / dim, i = Math.min(n - 1, Math.round(s)), x = t.p[i * dim], y = t.p[i * dim + 1], r = t.p[i * dim + 2] * 1.1
    return Math.hypot(x - t.p[0], y - t.p[1]) > r && Math.hypot(x - t.p[(n - 1) * dim], y - t.p[(n - 1) * dim + 1]) > r
  }
  segs.forEach((s, q) => {
    const done = new Set<number>()
    for (let cx = Math.floor(Math.min(s.x0, s.x1) / size); cx <= Math.floor(Math.max(s.x0, s.x1) / size); cx++) for (let cy = Math.floor(Math.min(s.y0, s.y1) / size); cy <= Math.floor(Math.max(s.y0, s.y1) / size); cy++) {
      const key = `${cx},${cy}`, l = cell.get(key) ?? []
      for (const o of l) {
        if (done.has(o)) continue
        done.add(o)
        const u = segs[o]
        if (u.t === s.t) { const n = ts[s.t].p.length / dim, d = Math.abs(u.i - s.i); if (Math.min(d, ts[s.t].closed ? n - d : d) < 3) continue }
        const ax = s.x1 - s.x0, ay = s.y1 - s.y0, bx = u.x1 - u.x0, by = u.y1 - u.y0, det = ax * by - ay * bx
        if (Math.abs(det) < 1e-9) continue
        const fx = u.x0 - s.x0, fy = u.y0 - s.y0, ta = (fx * by - fy * bx) / det, tb = (fx * ay - fy * ax) / det
        if (ta < 0 || ta >= 1 || tb < 0 || tb >= 1) continue
        const c: Croix = { x: s.x0 + ta * ax, y: s.y0 + ta * ay, a: s.t, sa: s.i + ta, b: u.t, sb: u.i + tb, dessus: true }
        const r = ts[s.t].p[s.i * dim + 2]
        if (!free(c.a, c.sa) || !free(c.b, c.sb) || out.some((e) => Math.hypot(e.x - c.x, e.y - c.y) < 0.5 * r && ((e.a === c.a && e.b === c.b) || (e.a === c.b && e.b === c.a)))) continue
        out.push(c)
      }
      l.push(q); cell.set(key, l)
    }
  })
  return out.sort((a, b) => b.x - a.x || b.y - a.y)
}

/** Alternance dessus / dessous le long de chaque trait. Rend le nombre de passages où l'alternance était impossible. */
export function alternate(cs: Croix[], nTraits: number): number {
  const visits: { c: number; s: number; first: boolean }[][] = Array.from({ length: nTraits }, () => [])
  cs.forEach((c, i) => { visits[c.a].push({ c: i, s: c.sa, first: true }); visits[c.b].push({ c: i, s: c.sb, first: false }) })
  for (const v of visits) v.sort((a, b) => a.s - b.s)
  const set = new Int8Array(cs.length), place = (v: { c: number; first: boolean }, up: boolean) => { cs[v.c].dessus = up === v.first; set[v.c] = 1 }
  const isUp = (v: { c: number; first: boolean }) => cs[v.c].dessus === v.first
  for (let i0 = 0; i0 < cs.length; i0++) {
    if (set[i0]) continue
    cs[i0].dessus = true; set[i0] = 1
    const q = [cs[i0].a, cs[i0].b]
    while (q.length) {
      const v = visits[q.pop()!]
      for (let pass = 0; pass < 2; pass++) for (let k = 0; k < v.length; k++) {
        const i = pass ? v.length - 1 - k : k, p = pass ? i + 1 : i - 1
        if (set[v[i].c] || p < 0 || p >= v.length || !set[v[p].c]) continue
        place(v[i], !isUp(v[p])); q.push(cs[v[i].c].a, cs[v[i].c].b)
      }
    }
  }
  let bad = 0
  for (const v of visits) for (let i = 1; i < v.length; i++) if (isUp(v[i]) === isUp(v[i - 1])) bad++
  return bad
}

/** Encre d'une image quelconque (RGBA) : seuil d'Otsu, sens choisi d'après le bord ; une image à fond transparent se lit par son opacité. */
export function inkOf(px: ArrayLike<number>, w: number, h: number): Float32Array {
  const n = w * h, f = new Float32Array(n)
  let clear = 0
  for (let i = 0; i < n; i++) if (px[i * 4 + 3] < 40) clear++
  if (clear > n * 0.1) { for (let i = 0; i < n; i++) f[i] = px[i * 4 + 3] / 255; return f }
  const hist = new Float64Array(256), g = new Uint8Array(n)
  for (let i = 0; i < n; i++) { g[i] = Math.round(0.3 * px[i * 4] + 0.59 * px[i * 4 + 1] + 0.11 * px[i * 4 + 2]); hist[g[i]]++ }
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i]
  let wb = 0, sb = 0, best = -1, lo = 127, hi = 127
  for (let t = 0; t < 256; t++) { wb += hist[t]; if (!wb || wb === n) continue; sb += t * hist[t]; const v = wb * (n - wb) * (sb / wb - (sum - sb) / (n - wb)) ** 2; if (v > best * (1 + 1e-9)) { best = v; lo = hi = t } else if (v >= best * (1 - 1e-9)) hi = t }
  const th = (lo + hi) / 2 + 0.5
  let edge = 0, dark = 0
  for (let x = 0; x < w; x++) for (const y of [0, h - 1]) { edge++; if (g[y * w + x] < th) dark++ }
  for (let y = 0; y < h; y++) for (const x of [0, w - 1]) { edge++; if (g[y * w + x] < th) dark++ }
  const darkInk = dark < edge / 2
  for (let i = 0; i < n; i++) f[i] = g[i] < th === darkInk ? 1 : 0
  return f
}
