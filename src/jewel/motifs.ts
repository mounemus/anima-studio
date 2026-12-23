/**
 * Motifs génératifs : des dessins sans écriture, rendus dans le même format que les traits d'une calligraphie
 * (`x, y, rayon`), donc composés, tressés, sertis et montés par la même chaîne. Domaine : disque de rayon 1, ou
 * rectangle `[-aspect, aspect] × [-1, 1]` pour une bague ou un bracelet. Tout est tiré d'une graine : même graine,
 * même pièce.
 */
import { skeleton, type Trait } from './strokes'

export const SOURCES = {
  texte: 'Écriture', cellules: 'Cellules', veines: 'Nervures de feuille', corail: 'Corail ramifié',
  labyrinthe: 'Labyrinthe (réaction-diffusion)', spirales: 'Spirales croisées', ondes: 'Ondes', image: 'Image → bas-relief',
} as const
export type Source = keyof typeof SOURCES
/** Réseaux dont les brins se rejoignent bout à bout : rien à tresser. */
export const RESEAUX = new Set<Source>(['cellules', 'veines', 'corail', 'labyrinthe'])
export interface MotifO { graine: number; densite: number; desordre: number; aspect: number; rond: boolean }

const rng = (s: number) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
const dedans = (x: number, y: number, o: MotifO) => (o.rond ? Math.abs(x) <= o.aspect && Math.abs(y) <= 1 : x * x + y * y <= 1)
const semis = (n: number, o: MotifO, R: () => number) => { const q: number[][] = []; while (q.length < n) { const x = (R() * 2 - 1) * (o.rond ? o.aspect : 1), y = R() * 2 - 1; if (dedans(x, y, o)) q.push([x, y]) } return q }
const contour = (o: MotifO) => { const q: number[][] = []; if (o.rond) return [[-o.aspect, -1], [o.aspect, -1], [o.aspect, 1], [-o.aspect, 1]]; for (let i = 0; i < 64; i++) q.push([Math.cos((i / 64) * 2 * Math.PI), Math.sin((i / 64) * 2 * Math.PI)]); return q }

// ── Cellules : diagramme de Voronoï, assagi par quelques tours de Lloyd ──
function cellules(o: MotifO, R: () => number): Trait[] {
  const n = Math.round(o.rond ? (4 + o.densite * 14) * o.aspect : 10 + o.densite * 60)
  let s = semis(n, o, R)
  const dom = contour(o).map((p) => ({ p, tag: -1 }))
  // ponytail: O(n²) demi-plans par cellule ; triangulation de Delaunay si l'on passe 500 cellules
  const cell = (i: number) => {
    let poly = dom
    for (let j = 0; j < s.length && poly.length; j++) {
      if (j === i) continue
      const nx = s[j][0] - s[i][0], ny = s[j][1] - s[i][1], c = (nx * (s[i][0] + s[j][0]) + ny * (s[i][1] + s[j][1])) / 2, out: typeof poly = []
      for (let k = 0; k < poly.length; k++) {
        const a = poly[k], b = poly[(k + 1) % poly.length], da = nx * a.p[0] + ny * a.p[1] - c, db = nx * b.p[0] + ny * b.p[1] - c
        if (da <= 0) out.push(a)
        if (da <= 0 !== db <= 0) { const t = da / (da - db); out.push({ p: [a.p[0] + (b.p[0] - a.p[0]) * t, a.p[1] + (b.p[1] - a.p[1]) * t], tag: da <= 0 ? j : a.tag }) }
      }
      poly = out
    }
    return poly
  }
  for (let it = Math.round(5 * (1 - o.desordre)); it > 0; it--) s = s.map((_, i) => { const q = cell(i); if (q.length < 3) return s[i]; let A = 0, cx = 0, cy = 0; for (let k = 0; k < q.length; k++) { const a = q[k].p, b = q[(k + 1) % q.length].p, w = a[0] * b[1] - b[0] * a[1]; A += w; cx += (a[0] + b[0]) * w; cy += (a[1] + b[1]) * w } return A ? [cx / (3 * A), cy / (3 * A)] : s[i] })
  const out: Trait[] = [], pas = Math.sqrt((4 * o.aspect) / n), r0 = Math.min(0.045, pas * 0.11)
  // Les deux bouts d'un bandeau ouvert sont fermés par un montant.
  for (let i = 0; i < s.length; i++) { const q = cell(i); for (let k = 0; k < q.length; k++) { const a = q[k], b = q[(k + 1) % q.length]; const bout = o.rond && a.tag < 0 && Math.abs(Math.abs(a.p[0]) - o.aspect) < 1e-6 && Math.abs(Math.abs(b.p[0]) - o.aspect) < 1e-6; if (a.tag <= i && !bout) continue; const L = Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1]); if (L < pas * 0.04) continue; const r = r0 * Math.min(1.5, 0.75 + (0.35 * L) / pas); out.push({ p: [a.p[0], a.p[1], r, b.p[0], b.p[1], r], closed: false, el: 0 }) } }
  if (!o.rond) out.push({ p: contour(o).flatMap((p) => [p[0], p[1], r0 * 1.5]), closed: true, el: 0 })
  return out
}

// ── Nervures et corail : colonisation de l'espace (les pousses vont vers les points encore libres) ──
function croissance(o: MotifO, R: () => number, centre: boolean): Trait[] {
  const att = semis(Math.round(120 + o.densite * 520) * (o.rond ? Math.ceil(o.aspect * 0.5) : 1), o, R), D = 0.04, tue = D * (2.2 - o.densite), vue = 0.5
  const root = centre ? [0, 0] : o.rond ? [-o.aspect * 0.98, 0] : [0, -0.97]
  const nx = [root[0]], ny = [root[1]], par = [-1]
  const near = new Int32Array(att.length).fill(-1), nd = new Float64Array(att.length).fill(Infinity), vivant = new Uint8Array(att.length).fill(1)
  const voir = (from: number) => { for (let a = 0; a < att.length; a++) if (vivant[a]) for (let k = from; k < nx.length; k++) { const d = Math.hypot(att[a][0] - nx[k], att[a][1] - ny[k]); if (d < nd[a]) { nd[a] = d; near[a] = k } } }
  voir(0)
  const pris = new Set<string>()
  for (let it = 0, portee = vue; it < 400 && nx.length < 2500; it++) {
    const dx = new Map<number, [number, number]>()
    for (let a = 0; a < att.length; a++) { if (!vivant[a] || nd[a] > portee) continue; const k = near[a], v = dx.get(k) ?? [0, 0]; v[0] += (att[a][0] - nx[k]) / nd[a]; v[1] += (att[a][1] - ny[k]) / nd[a]; dx.set(k, v) }
    if (!dx.size) { if (portee > 4 || !vivant.some(Boolean)) break; portee *= 1.6; continue }   // rien en vue : regarder plus loin
    const from = nx.length
    for (const [k, v] of dx) {
      const a = Math.atan2(v[1], v[0]) + (R() - 0.5) * o.desordre * 1.2, x = nx[k] + Math.cos(a) * D, y = ny[k] + Math.sin(a) * D, cle = `${Math.round(x / (D * 0.35))}|${Math.round(y / (D * 0.35))}`
      if (!dedans(x * 0.99, y * 0.99, o) || pris.has(cle)) continue   // une pousse tirée entre deux points referait sans fin la même branche
      pris.add(cle); nx.push(x); ny.push(y); par.push(k)
    }
    if (nx.length === from) { for (let a = 0; a < att.length; a++) if (vivant[a] && nd[a] <= portee) vivant[a] = 0; continue }   // bloqué : ces points sont hors d'atteinte
    voir(from)
    for (let a = 0; a < att.length; a++) if (vivant[a] && nd[a] < tue) vivant[a] = 0
  }
  // Loi de Murray : le rayon d'une branche suit ce qu'elle porte.
  const N = nx.length, poids = new Float64Array(N).fill(1), kids: number[][] = Array.from({ length: N }, () => [])
  for (let i = N - 1; i > 0; i--) { poids[par[i]] += poids[i]; kids[par[i]].push(i) }
  const ray = (i: number) => Math.min(0.075, 0.011 * poids[i] ** 0.36 + 0.012), out: Trait[] = [], pile: [number, number][] = [[0, -1]]
  while (pile.length) {
    let [i, p] = pile.pop()!
    const q: number[] = p < 0 ? [] : [nx[p], ny[p], ray(i)]
    for (;;) { q.push(nx[i], ny[i], ray(i)); const k = kids[i].sort((a, b) => poids[b] - poids[a]); if (!k.length) break; for (let j = 1; j < k.length; j++) pile.push([k[j], i]); p = i; i = k[0] }
    if (q.length >= 6) out.push({ p: q, closed: false, el: 0 })
  }
  return out
}

// ── Labyrinthe : réaction-diffusion de Gray-Scott, puis le moteur NŪR en tire les traits ──
function labyrinthe(o: MotifO, R: () => number): Trait[] {
  const h = Math.round(56 + o.densite * 72), w = Math.min(420, Math.round(h * (o.rond ? o.aspect : 1))), n = w * h
  let U = new Float32Array(n).fill(1), V = new Float32Array(n), U2 = new Float32Array(n), V2 = new Float32Array(n)
  for (let k = Math.round(n / 90); k > 0; k--) { const x = 2 + Math.floor(R() * (w - 8)), y = 2 + Math.floor(R() * (h - 8)); for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) { V[(y + j) * w + x + i] = 0.25 + R() * 0.1; U[(y + j) * w + x + i] = 0.5 } }   // des taches trop petites ou trop fortes s'éteignent
  const F = 0.03 + 0.015 * (1 - o.desordre), K = 0.057 + (F - 0.03) / 3
  for (let it = 0; it < 2600; it++) {
    for (let y = 0; y < h; y++) { const yu = (y ? y - 1 : h - 1) * w, yd = (y === h - 1 ? 0 : y + 1) * w, y0 = y * w; for (let x = 0; x < w; x++) { const l = x ? x - 1 : w - 1, r = x === w - 1 ? 0 : x + 1, i = y0 + x, u = U[i], v = V[i], uvv = u * v * v
      U2[i] = u + 0.2 * (U[y0 + l] + U[y0 + r] + U[yu + x] + U[yd + x] - 4 * u) - uvv + F * (1 - u)
      V2[i] = v + 0.1 * (V[y0 + l] + V[y0 + r] + V[yu + x] + V[yd + x] - 4 * v) + uvv - (F + K) * v } }
    ;[U, U2, V, V2] = [U2, U, V2, V]
  }
  // Agrandi quatre fois pour que l'amincissement ait de quoi travailler, et borné au domaine.
  const Z = 4, W = w * Z, H = h * Z, f = new Float32Array(W * H)
  for (let Y = 0; Y < H; Y++) for (let X = 0; X < W; X++) {
    const gx = (X + 0.5) / Z - 0.5, gy = (Y + 0.5) / Z - 0.5, x0 = Math.max(0, Math.floor(gx)), y0 = Math.max(0, Math.floor(gy)), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), tx = Math.min(1, Math.max(0, gx - x0)), ty = Math.min(1, Math.max(0, gy - y0))
    const v = (V[y0 * w + x0] * (1 - tx) + V[y0 * w + x1] * tx) * (1 - ty) + (V[y1 * w + x0] * (1 - tx) + V[y1 * w + x1] * tx) * ty
    const ux = ((X + 0.5) / W) * 2 - 1, uy = ((Y + 0.5) / H) * 2 - 1
    f[Y * W + X] = (o.rond ? Math.abs(ux) < 0.985 && Math.abs(uy) < 0.94 : ux * ux + uy * uy < 0.9) && v > 0.18 ? 1 : 0
  }
  const ts = skeleton(f, W, H).filter((t) => !t.point).map((t) => ({ ...t, el: 0 }))
  // Les traits du squelette sont centrés sur l'image.
  if (!o.rond) { const Rc = (W / 2) * 0.955, q: number[] = []; for (let i = 0; i < 96; i++) q.push(Math.cos((i / 96) * 2 * Math.PI) * Rc, Math.sin((i / 96) * 2 * Math.PI) * Rc, Z * 1.6); ts.push({ p: q, closed: true, el: 0 }) }
  return ts
}

// ── Spirales croisées : deux familles de spirales logarithmiques, comme les rangs d'un tournesol ──
function spirales(o: MotifO, R: () => number): Trait[] {
  const n = Math.round(3 + o.densite * 9), tours = 0.35 + o.desordre * 0.9, r0 = 0.14, ph = R() * 6.28, out: Trait[] = []
  const w = (r: number) => 0.016 + 0.03 * r
  for (const s of [1, -1]) for (let i = 0; i < n; i++) { const q: number[] = []; for (let k = 0; k <= 60; k++) { const t = k / 60, r = r0 * (1 / r0) ** t, a = ph + (i / n) * 2 * Math.PI + s * tours * 2 * Math.PI * t; q.push(Math.cos(a) * r, Math.sin(a) * r, w(r)) } out.push({ p: q, closed: false, el: 0 }) }
  for (const r of [r0, 1]) { const q: number[] = []; for (let k = 0; k < 72; k++) q.push(Math.cos((k / 72) * 2 * Math.PI) * r, Math.sin((k / 72) * 2 * Math.PI) * r, w(r) * 1.25); out.push({ p: q, closed: true, el: 0 }) }
  return out
}

// ── Ondes : anneaux festonnés dont les lobes se croisent d'un anneau à l'autre ──
function ondes(o: MotifO, R: () => number): Trait[] {
  const m = Math.round(3 + o.densite * 5), lobes = 3 + Math.floor(R() * 6), pas = 1 / (m + 0.6), amp = pas * (0.55 + o.desordre * 0.5), out: Trait[] = []
  for (let i = 1; i <= m; i++) { const q: number[] = [], Rm = i * pas, N = 180; for (let k = 0; k < N; k++) { const a = (k / N) * 2 * Math.PI, r = Rm + amp * Math.sin(lobes * a + i * Math.PI); q.push(Math.cos(a) * r, Math.sin(a) * r, 0.02 + 0.014 * i / m) } out.push({ p: q, closed: true, el: 0 }) }
  return out
}

const cache = new Map<string, Trait[]>()
export function motif(source: Source, o: MotifO): Trait[] {
  if (source === 'texte' || source === 'image') return []
  const oo = { ...o, aspect: o.rond ? Math.min(12, Math.max(1, Math.round(o.aspect * 4) / 4)) : 1 }, key = `${source}|${oo.graine}|${oo.densite.toFixed(3)}|${oo.desordre.toFixed(3)}|${oo.aspect}|${oo.rond}`
  let t = cache.get(key)
  if (!t) {
    const R = rng(Math.round(oo.graine) * 7919 + 13)
    t = source === 'cellules' ? cellules(oo, R) : source === 'veines' ? croissance(oo, R, false) : source === 'corail' ? croissance(oo, R, true) : source === 'labyrinthe' ? labyrinthe(oo, R) : source === 'spirales' ? spirales(oo, R) : ondes(oo, R)
    if (cache.size > 24) cache.clear()
    cache.set(key, t)
  }
  return t
}
