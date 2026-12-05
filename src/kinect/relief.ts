/**
 * Acquisition 3D — relief : creuser l'enveloppe des silhouettes d'après la profondeur de chaque photo.
 *
 * Les silhouettes ne donnent que l'enveloppe d'un objet : tout creux qu'aucun contour ne montre reste comblé (les
 * lames d'une rose des sables sortent en galet). Un réseau de neurones (`depth.ts`) estime, pour chaque photo, à
 * quelle distance se trouve chaque point de l'image. Cette profondeur est relative (ni échelle ni origine) : on la
 * cale sur l'enveloppe, qui est juste là où elle touche l'objet et jamais derrière lui, puis on retire du volume ce
 * que plusieurs photos voient vide devant la surface.
 *
 * Tout ici est du calcul, sans réseau de neurones : testable hors du navigateur.
 * Ce que cela ne fait pas : ajouter de la matière (l'enveloppe reste la limite), ni voir ce qu'aucune photo ne montre.
 */
import { FOCAL, lookup, reproject, type View } from './hull'

/** Profondeur relative rendue par le modèle pour un cadre de la photo : `d` plus grand = plus près (inverse d'une
 *  distance, à une échelle et un décalage près). Le cadre est en parts de la largeur et de la hauteur de la photo. */
export interface DepthMap { w: number; h: number; d: Float32Array; x0: number; y0: number; x1: number; y1: number }

const cam = (v: View) => { const L = Math.max(v.w, v.h); return { F: FOCAL * v.s * L, cx: v.w / 2 + v.ox * L, cy: v.h / 2 - v.oy * L } }

/** Le cadre carré donné au modèle : la silhouette avec une marge, pour que le sujet remplisse l'image. */
/** Une part de l'image (0 à 1 dans chaque sens). */
export interface Box { x0: number; y0: number; x1: number; y1: number }
/** Un cadre donné dans une image recadrée (`crop` : la part de la photo qu'elle couvre) → le même cadre dans la photo entière. */
export const inPhoto = (crop: Box | undefined, b: Box): Box => (crop ? { x0: crop.x0 + b.x0 * (crop.x1 - crop.x0), y0: crop.y0 + b.y0 * (crop.y1 - crop.y0), x1: crop.x0 + b.x1 * (crop.x1 - crop.x0), y1: crop.y0 + b.y1 * (crop.y1 - crop.y0) } : b)
export function cropBox(bin: ArrayLike<number>, w: number, h: number, margin = 0.15): Box {
  let x0 = w, y0 = h, x1 = -1, y1 = -1
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (bin[y * w + x] > 0.5) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
  if (x1 < 0) return { x0: 0, y0: 0, x1: 1, y1: 1 }
  const side = Math.max(x1 + 1 - x0, y1 + 1 - y0) * (1 + 2 * margin), cx = (x0 + x1 + 1) / 2, cy = (y0 + y1 + 1) / 2
  return { x0: (cx - side / 2) / w, y0: (cy - side / 2) / h, x1: (cx + side / 2) / w, y1: (cy + side / 2) / h }
}

/** Le volume vu depuis une photo : en chaque point de l'image (à la définition de la silhouette), la distance le long
 *  de la visée à laquelle le rayon entre dans le volume ; 0 là où il ne le touche pas. `all` : aussi hors silhouette. */
export function gridDepth(v: View, grid: Float32Array, n: number, bound: number, all = false): Float32Array {
  const val = lookup(grid, n, bound), { F, cx, cy } = cam(v), out = new Float32Array(v.w * v.h), R = bound * Math.sqrt(3), dz = bound / n   // pas d'une demi-case
  for (let y = 0; y < v.h; y++) for (let x = 0; x < v.w; x++) {
    if (!all && v.mask[y * v.w + x] < 0.5) continue
    const a = (x + 0.5 - cx) / F, b = -(y + 0.5 - cy) / F
    const dx = a * v.r[0] + b * v.u[0] + v.f[0], dy = a * v.r[1] + b * v.u[1] + v.f[1], dw = a * v.r[2] + b * v.u[2] + v.f[2]
    let prev = 0
    for (let z = Math.max(0.05, 1 - R); z <= 1 + R; z += dz) {
      const px = z * dx - v.f[0], py = z * dy - v.f[1], pz = z * dw - v.f[2]
      if (Math.abs(px) > bound || Math.abs(py) > bound || Math.abs(pz) > bound) { prev = 0; continue }
      const g = val(px, py, pz)
      if (g > 0.5) { out[y * v.w + x] = z - dz * (g - 0.5) / Math.max(1e-6, g - prev); break }
      prev = g
    }
  }
  return out
}

const sampleMap = (m: DepthMap, fx: number, fy: number): number => {
  const x = (fx - m.x0) / (m.x1 - m.x0) * m.w - 0.5, y = (fy - m.y0) / (m.y1 - m.y0) * m.h - 0.5
  if (x < 0 || y < 0 || x > m.w - 1 || y > m.h - 1) return NaN
  const i = Math.min(m.w - 2, Math.floor(x)), j = Math.min(m.h - 2, Math.floor(y)), a = x - i, b = y - j, o = j * m.w + i
  return (m.d[o] * (1 - a) + m.d[o + 1] * a) * (1 - b) + (m.d[o + m.w] * (1 - a) + m.d[o + m.w + 1] * a) * b
}

/** Options du calage : `k` part du relief gardée (0 = l'enveloppe, 1 = ce que dit le modèle) ; `tau` dissymétrie de
 *  l'ajustement ; `win` taille du voisinage où le modèle doit toucher l'enveloppe, en part du côté long de l'image ;
 *  `ab` : échelle et décalage imposés (banc d'essai). */
export interface AlignOptions { k?: number; tau?: number; win?: number; c?: number; calm?: number; ab?: [number, number] }

/** Le plancher de l'écart autour de chaque point : sa moyenne dans un carré de `r` points, moins `c` fois sa dispersion
 *  (les points sans mesure, à l'infini, sont ignorés). Un vrai minimum suivrait le bruit du modèle et pousserait tout
 *  en arrière ; moyenne et dispersion donnent zéro là où une moitié du voisinage touche l'enveloppe et l'autre non. */
function floorOf(e: Float32Array, w: number, h: number, r: number, c: number): Float32Array {
  const sum = new Float32Array(w * h), sq = new Float32Array(w * h), cnt = new Float32Array(w * h), out = new Float32Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0, q = 0, n = 0
    for (let X = Math.max(0, x - r); X <= Math.min(w - 1, x + r); X++) { const v = e[y * w + X]; if (v !== Infinity) { s += v; q += v * v; n++ } }
    sum[y * w + x] = s; sq[y * w + x] = q; cnt[y * w + x] = n
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0, q = 0, n = 0
    for (let Y = Math.max(0, y - r); Y <= Math.min(h - 1, y + r); Y++) { const p = Y * w + x; s += sum[p]; q += sq[p]; n += cnt[p] }
    const m = n ? s / n : 0
    out[y * w + x] = m - c * Math.sqrt(Math.max(0, n ? q / n - m * m : 0))
  }
  return out
}

/**
 * Cale la profondeur du modèle sur l'enveloppe vue depuis la même photo (`zh`, rendue par `gridDepth`) et rend la
 * distance de la surface en chaque point de la silhouette (0 là où l'on ne sait pas : bord de la silhouette, hors cadre).
 *
 * Le modèle voit juste de près (une lame devant une autre, un creux entre deux) et faux de loin (deux parties
 * éloignées de l'objet ne sont pas à la bonne distance l'une de l'autre). L'enveloppe, c'est l'inverse : juste dans
 * l'ensemble, aveugle au détail, et jamais derrière l'objet. D'où deux temps :
 * 1. une échelle et un décalage pour toute l'image, par un ajustement dissymétrique : un point où le modèle passerait
 *    devant l'enveloppe pèse `1 / tau` fois plus qu'un point où il passe derrière (c'est permis : un creux) ;
 * 2. dans chaque voisinage, le modèle est ramené au contact de l'enveloppe : ce qu'il a de plus proche d'elle la
 *    touche, le reste est derrière, de ce que dit le modèle.
 * `null` si le modèle ne s'accorde pas du tout avec l'enveloppe.
 */
export function alignDepth(v: View, m: DepthMap, zh: Float32Array, bound: number, o: AlignOptions = {}): Float32Array | null {
  const { k = 1, tau = 0.25, win = 0.1, c = 0.5, calm = 1 } = o, at: number[] = [], ds: number[] = [], ts: number[] = []
  for (let y = 0; y < v.h; y++) for (let x = 0; x < v.w; x++) {
    const p = y * v.w + x
    if (zh[p] <= 0 || v.mask[p] < 0.9) continue            // la silhouette est adoucie : 0,9 écarte son bord, où le modèle mélange sujet et décor
    const d = sampleMap(m, (x + 0.5) / v.w, (y + 0.5) / v.h)
    if (Number.isFinite(d)) { at.push(p); ds.push(d); ts.push(1 / zh[p]) }
  }
  const N = at.length
  if (N < 40) return null
  let [a, b] = o.ab ?? [0, 0]
  for (let it = 0; it < 12 && !o.ab; it++) {
    let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0
    for (let i = 0; i < N; i++) { const w = it && a * ds[i] + b < ts[i] ? tau : 1; sw += w; sx += w * ds[i]; sy += w * ts[i]; sxx += w * ds[i] * ds[i]; sxy += w * ds[i] * ts[i] }
    const det = sw * sxx - sx * sx
    if (Math.abs(det) < 1e-12) return null
    a = (sw * sxy - sx * sy) / det; b = (sy - a * sx) / sw
  }
  if (!(a > 0)) return null                                 // le modèle voit le relief à l'envers de l'enveloppe : inutilisable
  const e = new Float32Array(v.w * v.h).fill(Infinity)      // de combien le modèle passe derrière l'enveloppe
  for (let i = 0; i < N; i++) { const q = a * ds[i] + b; e[at[i]] = (q > 1e-3 ? 1 / q : 1e3) - zh[at[i]] }
  const base = win > 0 ? floorOf(e, v.w, v.h, Math.max(1, Math.round(win * Math.max(v.w, v.h))), c) : null, out = new Float32Array(v.w * v.h)
  // Le bruit du modèle : l'objet n'est jamais devant son enveloppe, donc tout ce qui passe devant le plancher est de
  // l'erreur. Elle donne la mesure de ce qu'il ne faut pas croire de l'autre côté non plus : en deçà de `calm` fois ce
  // bruit on ne creuse pas, au-delà de trois fois on creuse de tout l'écart, en douceur entre les deux. Sans ce seuil,
  // le bruit, toujours compté « derrière », rabote partout une fine couche (un objet sans creux perdait 6 % de sa largeur).
  let s2 = 0, sn = 0
  for (let i = 0; i < N; i++) { const r = e[at[i]] - (base ? base[at[i]] : 0); if (r < 0) { s2 += r * r; sn++ } }
  const lo = calm * (sn ? Math.sqrt(s2 / sn) : 0), hi = 3 * lo
  for (let i = 0; i < N; i++) {
    const p = at[i], r = e[p] - (base ? base[p] : 0), t = hi > lo ? Math.max(0, Math.min(1, (r - lo) / (hi - lo))) : r > 0 ? 1 : 0
    out[p] = zh[p] + k * Math.max(0, Math.min(bound, r)) * t * t * (3 - 2 * t)   // jamais devant l'enveloppe, jamais plus d'un demi-cube derrière
  }
  // Au bord d'une lame, le modèle passe en douceur de la lame au fond : sur un ou deux points, il la voit trop loin, et
  // le creusement lui rognerait l'arête. Dans le doute on ne creuse pas : chaque point prend le plus proche de ses voisins.
  const near = new Float32Array(v.w * v.h)
  for (let i = 0; i < N; i++) {
    const p = at[i], x = p % v.w
    let z = out[p]
    for (const d of [-v.w - 1, -v.w, -v.w + 1, -1, 1, v.w - 1, v.w, v.w + 1]) { const q = p + d; if (q >= 0 && q < out.length && Math.abs((q % v.w) - x) <= 1 && out[q] > 0 && out[q] < z) z = out[q] }
    near[p] = Math.max(zh[p], z)
  }
  return near
}

/** Ne garde que le plus gros morceau du volume : ce que le creusement a détaché n'est pas l'objet. */
export function mainPiece(grid: Float32Array, n: number): void {
  const dim = n + 1, N = grid.length, tag = new Int32Array(N), stack = new Int32Array(N), step = [1, -1, dim, -dim, dim * dim, -dim * dim]
  let best = 0, bestSize = 0, id = 0
  for (let s = 0; s < N; s++) {
    if (grid[s] <= 0.5 || tag[s]) continue
    let top = 0, size = 0
    stack[top++] = s; tag[s] = ++id
    while (top) { const q = stack[--top]; size++; for (const d of step) { const p = q + d; if (p >= 0 && p < N && grid[p] > 0.5 && !tag[p]) { tag[p] = id; stack[top++] = p } } }   // le bord du cube est vide : pas de saut d'une rangée à l'autre
    if (size > bestSize) { bestSize = size; best = id }
  }
  for (let q = 0; q < N; q++) if (grid[q] > 0.5 && tag[q] !== best) grid[q] = 0.4
}

/**
 * Creuse le volume : un nœud est retiré quand, en moyenne, les photos qui le voient le trouvent devant la surface.
 * `zs[i]` : la surface vue de la photo i (`alignDepth`), ou `null`. Une photo ne dit rien d'un nœud caché loin
 * derrière la surface qu'elle voit (`trunc`). Il faut `min` photos pour toucher à un nœud ; sinon l'enveloppe reste.
 * Rend le nouveau volume et la part retirée.
 * ponytail: toutes les photos pèsent pareil ; pondérer par l'angle sous lequel la surface est vue si le relief bave.
 */
export function fuse(views: View[], zs: (Float32Array | null)[], grid: Float32Array, n: number, bound: number, trunc = 0.1 * bound, min = Math.max(2, Math.round(zs.filter(Boolean).length / 12))): { grid: Float32Array; carved: number } {
  const dim = n + 1, N = grid.length, step = 2 * bound / n, acc = new Float32Array(N), cnt = new Uint8Array(N)
  views.forEach((v, vi) => {
    const zp = zs[vi]
    if (!zp) return
    const { F, cx, cy } = cam(v)
    let q = 0
    for (let k = 0; k < dim; k++) { const z = -bound + k * step
      for (let j = 0; j < dim; j++) { const y = -bound + j * step
        let xc = -bound * v.r[0] + y * v.r[1] + z * v.r[2], yc = -bound * v.u[0] + y * v.u[1] + z * v.u[2], zc = -bound * v.f[0] + y * v.f[1] + z * v.f[2] + 1
        const dx = step * v.r[0], dy = step * v.u[0], dz = step * v.f[0]
        for (let i = 0; i < dim; i++, q++, xc += dx, yc += dy, zc += dz) {
          if (grid[q] <= 0.05 || zc < 0.05) continue
          const px = Math.floor(cx + F * xc / zc), py = Math.floor(cy - F * yc / zc)
          if (px < 0 || py < 0 || px >= v.w || py >= v.h) continue
          const s = zp[py * v.w + px]
          if (s <= 0 || s - zc < -trunc) continue           // pas de mesure ici, ou nœud caché derrière la surface
          acc[q] += Math.min(1, (s - zc) / trunc); cnt[q]++
        }
      }
    }
  })
  // l'avis des photos, adouci sur les nœuds voisins (chaque photo lit sa profondeur au point d'image le plus proche,
  // d'où un grain d'un nœud à l'autre) ; là où trop peu de photos se prononcent, l'enveloppe reste
  let t = new Float32Array(N), u = new Float32Array(N)
  for (let q = 0; q < N; q++) t[q] = cnt[q] >= min ? 0.5 - 0.5 * acc[q] / cnt[q] : 1
  for (const d of [1, dim, dim * dim]) { for (let q = d; q < N - d; q++) u[q] = (t[q - d] + 2 * t[q] + t[q + d]) / 4; [t, u] = [u, t] }
  const out = new Float32Array(N)
  let before = 0, after = 0
  for (let q = 0; q < N; q++) { out[q] = Math.min(grid[q], t[q]); if (grid[q] > 0.5) before++ }
  // Réparation : aucune silhouette ne doit se vider. Une lame mince que le modèle a vue trop loin est creusée de part
  // en part ; la photo qui la voit par la tranche le sait, car plus rien ne remplit cette partie de sa silhouette. Un
  // rayon qui ne rencontre plus de matière reprend celle de l'enveloppe, sur toute sa longueur : pour une lame vue par
  // la tranche, c'est la lame. Un vrai creux n'est pas touché : au fond d'un creux, le rayon rencontre encore l'objet.
  const solid: number[] = []
  for (let q = 0; q < N; q++) if (grid[q] > 0.5) solid.push(q)
  for (const v of views) {
    const { F, cx, cy } = cam(v), kept = new Uint8Array(v.w * v.h), lost: number[] = [], where: number[] = []
    for (const q of solid) {
      const x = -bound + (q % dim) * step, y = -bound + (Math.floor(q / dim) % dim) * step, z = -bound + Math.floor(q / (dim * dim)) * step, zc = x * v.f[0] + y * v.f[1] + z * v.f[2] + 1
      if (zc < 0.05) continue
      const px = Math.floor(cx + F * (x * v.r[0] + y * v.r[1] + z * v.r[2]) / zc), py = Math.floor(cy - F * (x * v.u[0] + y * v.u[1] + z * v.u[2]) / zc)
      if (px < 1 || py < 1 || px >= v.w - 1 || py >= v.h - 1) continue
      const p = py * v.w + px
      if (out[q] > 0.5) { for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) kept[p + b * v.w + a] = 1 }   // un point de marge : une case ne tombe pas toujours pile sur son point d'image
      else { lost.push(q); where.push(p) }
    }
    for (let i = 0; i < lost.length; i++) if (!kept[where[i]] && v.mask[where[i]] > 0.5) out[lost[i]] = grid[lost[i]]
  }
  mainPiece(out, n)
  for (let q = 0; q < N; q++) if (out[q] > 0.5) after++
  return { grid: out, carved: before ? 1 - after / before : 0 }
}

/**
 * Creuse avec retenue. `zh[i]` : l'enveloppe vue de la photo i ; `zs[i]` : la surface que le modèle y voit (`alignDepth`).
 * Garde-fou : le volume creusé doit remplir chaque silhouette comme l'enveloppe le faisait (à `loss` près en
 * moyenne : un centième). Si une lame mince, vue trop loin, a disparu, ou si un objet sans creux se fait raboter, le relief est
 * réduit (`gain`) et l'on recommence ; `null` si, même réduit, il entame les silhouettes.
 */
export function dig(views: View[], zh: (Float32Array | null)[], zs: (Float32Array | null)[], grid: Float32Array, n: number, bound: number, loss = 0.01): { grid: Float32Array; carved: number; gain: number } | null {
  const cover = (g: Float32Array) => { const fit = reproject(views, g, n, bound); return fit.reduce((s, f) => s + f.cover, 0) / fit.length }
  const before = cover(grid)
  for (const gain of [1, 0.6, 0.35]) {
    const f = fuse(views, zs.map((z, i) => { const h = zh[i]; return z && h ? z.map((v, p) => (v > 0 ? h[p] + gain * (v - h[p]) : 0)) : null }), grid, n, bound)
    if (cover(f.grid) >= before - loss) return { ...f, gain }
  }
  return null
}
