/**
 * Acquisition 3D — moteur « silhouettes » : reconstruire un objet d'après ses contours, sans serveur ni logiciel
 * à installer. Tout se calcule dans le navigateur, téléphone compris.
 *
 * Principe (enveloppe visuelle, « shape from silhouette ») : chaque photo détourée dit « l'objet est quelque part
 * dans ce cône ». Un point de l'espace qui tombe dans la silhouette de toutes les vues fait partie de l'objet ;
 * on sculpte ainsi une grille de volume, on en tire la surface (marching cubes), puis chaque sommet prend la
 * couleur des photos qui le voient de face.
 *
 * D'où viennent les prises de vue : pas de recherche de points communs entre photos (c'est le travail de COLMAP).
 * L'orientation de l'appareil vient de son gyroscope, et on suppose que l'objet est au centre de l'image, à
 * distance à peu près constante. Les écarts (objet décentré, pas en avant ou en arrière) sont rattrapés en
 * recalant chaque silhouette sur le volume trouvé par les autres.
 *
 * Limites, par construction : les creux qu'aucun contour ne montre (intérieur d'un bol, cavité) sont comblés ;
 * le dessous n'est connu que si l'on a photographié à plusieurs hauteurs ; pas d'échelle (donnée par l'utilisateur).
 */
import { marchingCubes } from '../morpho/marching'
import type { Mesh } from './core'

/** Focale en part du côté long de l'image : caméra principale d'un téléphone en vidéo, environ 66° sur le côté long.
 *  Une erreur ici change surtout l'échelle, que l'on ne connaît de toute façon pas. */
export const FOCAL = 0.5 / Math.tan((66 / 2) * Math.PI / 180)

export interface View {
  w: number; h: number; mask: Float32Array                 // silhouette adoucie (0 dehors, 1 dedans)
  cw: number; ch: number; rgb: ArrayLike<number> | null    // la photo réduite (RGBA), pour la couleur
  r: number[]; u: number[]; f: number[]                    // droite, haut et visée de la caméra dans le monde (y en haut)
  ox: number; oy: number; s: number                        // recalage : décalage (en côtés longs) et échelle
}
type V3 = [number, number, number]
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: number[], b: number[]): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a: number[]): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l] }

// ───────── d'où la photo a été prise ─────────

/** Repère de la caméra du dos d'après `deviceorientation` (degrés) et l'angle de l'écran : [droite, haut, visée],
 *  dans un monde où y est la verticale (la gravité, donc exacte) et où le cap de départ est quelconque. */
export function cameraBasis(alpha: number, beta: number, gamma: number, screenAngle = 0): number[] {
  const D = Math.PI / 180, a = alpha * D, b = beta * D, g = gamma * D, s = screenAngle * D
  const cz = Math.cos(a), sz = Math.sin(a), cx = Math.cos(b), sx = Math.sin(b), cy = Math.cos(g), sy = Math.sin(g)
  // axes de l'appareil dans le monde est-nord-haut (convention du W3C : Z, X, Y)
  const X = [cz * cy - sz * sx * sy, cy * sz + cz * sx * sy, -cx * sy], Y = [-cx * sz, cz * cx, sx], Z = [cz * sy + sz * sx * cy, sz * sy - cz * sx * cy, cx * cy]
  const yUp = (v: number[]): V3 => [v[0], v[2], -v[1]]
  const right = X.map((x, i) => Math.cos(s) * x - Math.sin(s) * Y[i]), up = X.map((x, i) => Math.sin(s) * x + Math.cos(s) * Y[i])
  return [...yUp(right), ...yUp(up), ...yUp(Z.map((z) => -z))]
}
/** Sans gyroscope (photos choisies sur le disque) : on suppose un tour régulier autour de l'objet, à hauteur fixe.
 *  `sens` : +1 ou −1, le sens dans lequel on a tourné. */
export function ringBasis(i: number, n: number, elevDeg: number, sens = 1, half = false): number[] {
  // `half` : demi-tour, de la face (première photo) au dos (dernière), pour un objet symétrique
  const a = sens * (half ? Math.PI * i / Math.max(1, n - 1) : 2 * Math.PI * i / n), e = elevDeg * Math.PI / 180
  const f: V3 = [-Math.cos(e) * Math.cos(a), -Math.sin(e), -Math.cos(e) * Math.sin(a)], r = unit(cross(f, [0, 1, 0]))
  return [...r, ...cross(r, f), ...f]
}
/** Les mêmes photos, comme si l'on avait tourné dans l'autre sens autour de l'objet (monde vu dans un miroir, image
 *  non retournée). Sert à essayer l'hypothèse « le cap du gyroscope est lu à l'envers sur cet appareil ». */
export const yawFlip = (b: number[]): number[] => [-b[0], -b[1], b[2], b[3], b[4], -b[5], b[6], b[7], -b[8]]
/** Hauteur de la prise de vue (degrés au-dessus de l'horizontale) d'après le repère de la caméra : elle ne dépend
 *  que de la gravité, donc elle est sûre même quand le cap ne l'est pas. */
export const elevationOf = (b: number[]) => Math.asin(Math.max(-1, Math.min(1, -b[7]))) * 180 / Math.PI

// ───────── ce que l'on sait d'avance de l'objet : chaque certitude remplace des photos ─────────

export type Shape = 'libre' | 'symetrique' | 'revolution'
export type Subject = 'objet' | 'personne'
/** `min` : le plus petit nombre de photos avec lequel le moteur accepte de travailler. */
export const SHAPES: { id: Shape; label: string; min: number; hint: string }[] = [
  { id: 'libre', label: 'Libre', min: 8, hint: 'Forme quelconque : 12 à 24 photos, un tour complet puis quelques-unes de plus haut (8 au minimum).' },
  { id: 'symetrique', label: 'Symétrique', min: 4, hint: 'Sujet symétrique gauche-droite (visage, buste, véhicule, chaise) : 6 à 10 photos sur un demi-tour, la première bien de face, la dernière de dos.' },
  { id: 'revolution', label: 'De révolution', min: 1, hint: 'Objet tourné (vase, bol, bouteille, verre) : 1 à 3 photos de côté, appareil à mi-hauteur de l’objet.' },
]
export const SUBJECTS: { id: Subject; label: string; hint: string }[] = [
  { id: 'objet', label: 'Objet', hint: 'Objet seul, posé sur une surface dégagée, fond uni si possible.' },
  { id: 'personne', label: 'Personne, buste', hint: 'Personne immobile, expression neutre, devant un fond clair.' },
]
export const shapeOf = (id: unknown) => SHAPES.find((x) => x.id === id) ?? SHAPES[0]
export const subjectOf = (id: unknown) => SUBJECTS.find((x) => x.id === id) ?? SUBJECTS[0]
/** Comment les vues sont prises : on tourne autour du sujet, ou le sujet tourne sur une table devant l'appareil posé. */
export type Capture = 'main' | 'table'
export const CAPTURES: { id: Capture; label: string; hint: string }[] = [
  { id: 'main', label: 'À la main : je tourne autour', hint: 'Tourner autour du sujet, à distance constante.' },
  { id: 'table', label: 'Table tournante : l’appareil reste fixe', hint: 'Table tournante : appareil posé (trépied, appui), 20 à 30° au-dessus du sujet, sujet au centre de la table. Un tour filmé suffit : les images sont prises seules, à des angles exacts.' },
]
export const captureOf = (id: unknown) => CAPTURES.find((x) => x.id === id) ?? CAPTURES[0]
/** Relief par IA (`relief.ts`) : sans, prudent (ce dont le modèle de profondeur est sûr), marqué (tout ce qu'il voit). */
export type Relief = '' | 'prudent' | 'marque'
export const RELIEFS: { id: Relief; label: string }[] = [{ id: '', label: 'Sans' }, { id: 'prudent', label: 'Prudent' }, { id: 'marque', label: 'Marqué' }]

const rotY = (v: number[], a: number): number[] => { const c = Math.cos(a), s = Math.sin(a); return [c * v[0] + s * v[2], v[1], -s * v[0] + c * v[2]] }
/** Table tournante : le sujet a tourné de `a` devant l'appareil fixe, ce qui revient à faire tourner l'appareil
 *  d'autant autour de la verticale. Son repère réel (roulis et hauteur lus sur la gravité) est gardé. */
export const turnBasis = (b: number[], a: number): number[] => [...rotY(b.slice(0, 3), a), ...rotY(b.slice(3, 6), a), ...rotY(b.slice(6, 9), a)]

/**
 * Table tournante filmée : `d[i]` = écart entre l'image i et la première (niveaux de couleur, sur 255). Rend le numéro de l'image
 * qui referme le tour (celle qui ressemble de nouveau à la première), ou `null` tant que le tour n'est pas bouclé.
 * `force` (arrêt à la main, quand on voit le sujet revenu à sa place) : la meilleure ressemblance de la dernière
 * seconde et demie si elle est nette, sinon la fin du film.
 * ponytail: un sujet qui se ressemble d'un demi-tour à l'autre boucle au demi-tour ; l'arrêt à la main reste possible.
 */
export function turnEnd(d: number[], force = false): number | null {
  const n = d.length
  // ce que vaut un pas de film au départ : l'image qui referme le tour est à moins d'un pas de la première, donc
  // aussi proche d'elle que l'était la deuxième (plus un niveau, pour le bruit). Un palier plus haut n'est pas le
  // retour (mesuré : la courbe en marque un à 15 % de son maximum pendant une seconde, juste avant le vrai creux).
  const step = n > 2 ? Math.max(d[1], d[2] / 2) + 1 : Infinity
  let hi = 0
  for (let i = 1; i < n; i++) {
    hi = Math.max(hi, d[i])
    // le plus bas à trois images de part et d'autre ; 6 niveaux : en dessous, rien ne tourne (bruit du capteur)
    if (i >= 8 && i + 3 < n && hi >= 6 && d[i] < Math.min(0.35 * hi, step) && d[i] <= Math.min(d[i - 1], d[i - 2], d[i - 3], d[i + 1], d[i + 2], d[i + 3])) return i
  }
  if (!force) return null
  let lo = n
  for (let i = Math.max(1, n - 8); i < n; i++) if (hi >= 6 && d[i] < 0.5 * hi && (lo === n || d[i] < d[lo])) lo = i
  return lo
}
/** Un tour filmé → `want` images à intervalles de temps égaux, et la part de tour de chacune (0 à 1), d'après
 *  l'heure réelle de chaque image. `end` : l'image qui referme le tour (`times.length` si le film s'arrête avant). */
export function pickTurn(times: number[], end: number, want: number): { ids: number[]; turns: number[] } {
  const n = times.length, last = Math.min(end, n)
  if (last < 1) return { ids: [], turns: [] }
  const t0 = times[0], T = (end < n ? times[end] : times[n - 1] + (times[n - 1] - t0) / Math.max(1, n - 1)) - t0 || 1, m = Math.min(want, last), ids: number[] = []
  let j = 0
  for (let k = 0; k < m; k++) { const t = t0 + k * T / m; while (j + 1 < last && Math.abs(times[j + 1] - t) <= Math.abs(times[j] - t)) j++; if (ids[ids.length - 1] !== j) ids.push(j) }
  return { ids, turns: ids.map((i) => (times[i] - t0) / T) }
}

/** Objet de révolution (tourné : vase, bol, bouteille) : une photo vaut pour tous les azimuts. Chaque vue est
 *  répétée `per` fois autour de la verticale. Rend aussi, pour chaque vue produite, le numéro de la photo d'origine. */
export function revolve(views: View[], per: number): { views: View[]; owner: number[] } {
  const out: View[] = [], owner: number[] = []
  views.forEach((v, i) => { for (let k = 0; k < per; k++) { const a = 2 * Math.PI * (k + i / views.length) / per; out.push({ ...v, r: rotY(v.r, a), u: rotY(v.u, a), f: rotY(v.f, a) }); owner.push(i) } })
  return { views: out, owner }
}
/** Objet symétrique gauche-droite (visage, buste, véhicule, chaise) : chaque photo vaut aussi pour le point de vue
 *  d'en face, image retournée. Le plan de symétrie est vertical et contient `front`, la visée de la photo de face. */
export function mirror(views: View[], front: number[]): { views: View[]; owner: number[] } {
  const owner = views.map((_, i) => i)
  if (Math.hypot(front[0], front[2]) < 0.2) return { views, owner }                       // photo « de face » prise du dessus : pas de plan
  const n = unit([front[2], 0, -front[0]]), R = (v: number[]) => { const d = 2 * dot(v, n); return [v[0] - d * n[0], v[1] - d * n[1], v[2] - d * n[2]] }
  const flip = <T extends Float32Array | Uint8ClampedArray | Uint8Array>(m: T, w: number, h: number, c: number): T => {
    const o = new (m.constructor as new (n: number) => T)(m.length)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let k = 0; k < c; k++) o[(y * w + x) * c + k] = m[(y * w + (w - 1 - x)) * c + k]
    return o
  }
  const twins = views.map((v): View => ({ ...v, mask: flip(v.mask, v.w, v.h, 1), rgb: v.rgb ? flip(v.rgb as Uint8ClampedArray, v.cw, v.ch, 4) : null, r: R(v.r).map((x) => -x), u: R(v.u), f: R(v.f), ox: -v.ox }))
  return { views: [...views, ...twins], owner: [...owner, ...owner] }
}

// ───────── silhouettes ─────────

/** Silhouette nette (0 ou 1) → adoucie sur `r` points, pour que la surface passe en douceur entre deux cases. */
export function softMask(bin: ArrayLike<number>, w: number, h: number, r = 2): Float32Array {
  const a = new Float32Array(w * h), b = new Float32Array(w * h), k = 2 * r + 1
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let d = -r; d <= r; d++) s += bin[y * w + Math.max(0, Math.min(w - 1, x + d))] ? 1 : 0; a[y * w + x] = s / k }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let d = -r; d <= r; d++) s += a[Math.max(0, Math.min(h - 1, y + d)) * w + x]; b[y * w + x] = s / k }
  return b
}
export interface MaskStats { area: number; cx: number; cy: number; radius: number; bottom: number; cut: boolean }
/** Aire (en part de l'image), centre, plus grand écart au centre, ligne la plus basse, et si le bord de l'image la coupe. */
export function maskStats(mask: ArrayLike<number>, w: number, h: number): MaskStats {
  let n = 0, sx = 0, sy = 0, bottom = 0, edge = 0
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x] > 0.5) { n++; sx += x; sy += y; if (y > bottom) bottom = y; if (x === 0 || y === 0 || x === w - 1 || y === h - 1) edge++ }
  if (!n) return { area: 0, cx: w / 2, cy: h / 2, radius: 0, bottom: 0, cut: false }
  const cx = sx / n + 0.5, cy = sy / n + 0.5
  let r2 = 0
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x] > 0.5) { const d = (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2; if (d > r2) r2 = d }
  return { area: n / (w * h), cx, cy, radius: Math.sqrt(r2), bottom: bottom + 1, cut: edge > 2 * (w + h) * 0.04 }
}
/** Une vue prête à sculpter : la silhouette est adoucie et son centre est pris pour le centre de l'objet. */
export function makeView(bin: ArrayLike<number>, w: number, h: number, basis: number[], rgb: ArrayLike<number> | null = null, cw = 0, ch = 0): View {
  const st = maskStats(bin, w, h), L = Math.max(w, h)
  return { w, h, mask: softMask(bin, w, h), cw, ch, rgb, r: basis.slice(0, 3), u: basis.slice(3, 6), f: basis.slice(6, 9), ox: (st.cx - w / 2) / L, oy: (h / 2 - st.cy) / L, s: 1 }
}
const sample = (m: Float32Array, w: number, h: number, px: number, py: number) => {
  const x = px - 0.5, y = py - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0
  const at = (i: number, j: number) => m[Math.max(0, Math.min(h - 1, j)) * w + Math.max(0, Math.min(w - 1, i))]
  return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy
}

// ───────── sculpter ─────────

/** Demi-côté du cube à sculpter : ce que la plus large des silhouettes peut contenir, avec une marge. */
export function boundOf(views: View[]): number {
  const r = views.map((v) => maskStats(v.mask, v.w, v.h).radius / (Math.max(v.w, v.h) * FOCAL * v.s)).sort((a, b) => a - b)
  return Math.max(0.02, (r[Math.floor(r.length * 0.9)] ?? 0.2) * 1.25)
}
/** Combien de vues ont le droit de « dire non » à tort (silhouette mal détourée, prise de vue de travers). */
export const dissent = (n: number, tol: number) => Math.min(3, Math.floor(n * tol))

/**
 * La grille de volume : en chaque nœud, la plus petite valeur des silhouettes qui le voient, en ignorant les
 * `dissent` plus sévères. Plus de 0,5 = dans l'objet. Un nœud hors du cadre d'une photo n'est pas jugé par elle.
 * `floor` : hauteur de la table, sous laquelle il n'y a rien.
 */
export function carve(views: View[], n: number, bound: number, tol = 0.05, floor = -Infinity): Float32Array {
  const dim = n + 1, N = dim * dim * dim, step = 2 * bound / n, K = dissent(views.length, tol) + 1
  const low = [new Float32Array(N).fill(2), new Float32Array(N).fill(2), new Float32Array(N).fill(2), new Float32Array(N).fill(2)]
  for (const v of views) {
    const L = Math.max(v.w, v.h), F = FOCAL * v.s * L, cx = v.w / 2 + v.ox * L, cy = v.h / 2 - v.oy * L
    let q = 0
    for (let k = 0; k < dim; k++) { const z = -bound + k * step
      for (let j = 0; j < dim; j++) { const y = -bound + j * step
        // le long d'une rangée, les trois coordonnées dans la caméra avancent d'un pas constant
        let xc = -bound * v.r[0] + y * v.r[1] + z * v.r[2], yc = -bound * v.u[0] + y * v.u[1] + z * v.u[2], zc = -bound * v.f[0] + y * v.f[1] + z * v.f[2] + 1
        const dx = step * v.r[0], dy = step * v.u[0], dz = step * v.f[0]
        for (let i = 0; i < dim; i++, q++, xc += dx, yc += dy, zc += dz) {
          if (zc < 0.05) continue
          const px = cx + F * xc / zc, py = cy - F * yc / zc
          if (px < 0 || py < 0 || px > v.w || py > v.h) continue
          let m = sample(v.mask, v.w, v.h, px, py)
          for (let s = 0; s < K; s++) if (m < low[s][q]) { const t = low[s][q]; low[s][q] = m; m = t }   // garde les K plus petites, triées
        }
      }
    }
  }
  const out = new Float32Array(N), last = low[K - 1]
  for (let q = 0; q < N; q++) {
    let v = last[q]
    for (let s = K - 2; v > 1 && s >= 0; s--) v = low[s][q]      // vu par moins de K photos : la plus sévère de celles qui le voient
    out[q] = v > 1 || -bound + (Math.floor(q / dim) % dim) * step < floor ? 0 : v
  }
  // rien ne touche le bord du cube : la surface est toujours fermée
  for (let k = 0; k < dim; k++) for (let j = 0; j < dim; j++) for (let i = 0; i < dim; i++) if (i === 0 || j === 0 || k === 0 || i === n || j === n || k === n) out[i + j * dim + k * dim * dim] = 0
  return out
}

/** Le volume revu depuis chaque photo : pour chaque vue, le recouvrement avec sa silhouette (0 à 1), le rapport des
 *  aires, l'écart des centres (en points de la silhouette) et la part de la silhouette que le volume remplit (`cover`).
 *  Sert à recaler, à noter la cohérence et à retenir le relief. */
export function reproject(views: View[], grid: Float32Array, n: number, bound: number) {
  const dim = n + 1, step = 2 * bound / n
  const inside: number[] = []
  for (let q = 0; q < grid.length; q++) if (grid[q] > 0.5) inside.push(q)
  return views.map((v) => {
    const L = Math.max(v.w, v.h), F = FOCAL * v.s * L, cx = v.w / 2 + v.ox * L, cy = v.h / 2 - v.oy * L, hit = new Uint8Array(v.w * v.h)
    const fat = Math.max(2, Math.ceil(step * F) + 1), off = (fat - 2) >> 1   // une case couvre `step · F` points d'image : pas de trous entre les cases, quelle que soit la finesse
    for (const q of inside) {
      const x = -bound + (q % dim) * step, y = -bound + (Math.floor(q / dim) % dim) * step, z = -bound + Math.floor(q / (dim * dim)) * step
      const zc = dot([x, y, z], v.f) + 1
      if (zc < 0.05) continue
      const px = Math.floor(cx + F * dot([x, y, z], v.r) / zc), py = Math.floor(cy - F * dot([x, y, z], v.u) / zc)
      for (let b = 0; b < fat; b++) for (let a = 0; a < fat; a++) { const X = px + a - off, Y = py + b - off; if (X >= 0 && Y >= 0 && X < v.w && Y < v.h) hit[Y * v.w + X] = 1 }
    }
    let both = 0, either = 0, ap = 0, am = 0, sxp = 0, syp = 0, sxm = 0, sym = 0
    for (let y = 0; y < v.h; y++) for (let x = 0; x < v.w; x++) {
      const p = hit[y * v.w + x], m = v.mask[y * v.w + x] > 0.5 ? 1 : 0
      if (p) { ap++; sxp += x; syp += y } if (m) { am++; sxm += x; sym += y } if (p & m) both++; if (p | m) either++
    }
    return { iou: either ? both / either : 0, cover: am ? both / am : 1, ratio: ap ? Math.sqrt(am / ap) : 1, dx: ap && am ? sxm / am - sxp / ap : 0, dy: ap && am ? sym / am - syp / ap : 0, empty: !ap }
  })
}
/** Recale chaque vue sur le volume trouvé par l'ensemble : rattrape un objet décentré et une distance qui a varié.
 *  L'échelle médiane reste 1 (sinon tout enflerait d'un tour à l'autre). */
export function register(views: View[], grid: Float32Array, n: number, bound: number): void {
  const fit = reproject(views, grid, n, bound), ratios = fit.filter((f) => !f.empty).map((f) => f.ratio).sort((a, b) => a - b), med = ratios[ratios.length >> 1] || 1
  views.forEach((v, i) => {
    const f = fit[i], L = Math.max(v.w, v.h)
    if (f.empty) return
    v.s *= Math.max(0.8, Math.min(1.25, f.ratio / med)); v.ox += 0.7 * f.dx / L; v.oy -= 0.7 * f.dy / L
  })
}

/** Hauteur de la table, quand on a photographié à plusieurs hauteurs : le point le plus bas de chaque silhouette est
 *  le bord du pied, vu sous un angle différent ; deux angles suffisent à séparer le rayon du pied de sa hauteur.
 *  `null` si toutes les photos sont à la même hauteur (moins de 8° d'écart) : le dessous reste alors indéterminé. */
export function tableHeight(views: View[]): number | null {
  let a = 0, b = 0, c = 0, p = 0, q = 0, lo = Infinity, hi = -Infinity
  for (const v of views) {
    const st = maskStats(v.mask, v.w, v.h), L = Math.max(v.w, v.h), phi = Math.asin(Math.max(-1, Math.min(1, -v.f[1])))
    if (!st.area || st.bottom >= v.h - 1) continue                     // pied coupé par le bas de l'image : inutilisable
    const d = (st.bottom - (v.h / 2 - v.oy * L)) / (L * FOCAL * v.s)    // écart sous le centre, en unités du monde à distance 1
    // le bord du pied, à `rayon` du centre vers l'appareil et à `hauteur` : d·(1 − rayon·cos φ) = rayon·sin φ − hauteur·cos φ
    // (le facteur de gauche est la perspective : ce bord est plus près de l'appareil que le centre)
    const s = Math.sin(phi) + d * Math.cos(phi), k = -Math.cos(phi)
    a += s * s; b += s * k; c += k * k; p += s * d; q += k * d; lo = Math.min(lo, phi); hi = Math.max(hi, phi)
  }
  const det = a * c - b * b
  return hi - lo < 8 * Math.PI / 180 || Math.abs(det) < 1e-9 ? null : (a * q - b * p) / det
}

/** Sans table trouvée, le dessous est un cône que personne n'a vu : on en coupe la part demandée, à plat. */
export function trimBottom(grid: Float32Array, n: number, part: number): void {
  const dim = n + 1, row = (q: number) => Math.floor(q / dim) % dim
  let lo = dim, hi = -1
  for (let q = 0; q < grid.length; q++) if (grid[q] > 0.5) { const j = row(q); if (j < lo) lo = j; if (j > hi) hi = j }
  const cut = lo + Math.max(0, Math.min(0.6, part)) * (hi - lo)
  for (let q = 0; q < grid.length; q++) if (row(q) < cut) grid[q] = 0
}
/**
 * Photos prises d'une seule hauteur : un bout plat de l'objet (pied, dessus) devient un cône que personne n'a vu,
 * et l'objet sort trop haut. Ce cône se reconnaît : son bord est aligné avec l'appareil (à distance 1, hauteur
 * sin φ), donc son rayon croît en ligne droite depuis sa pointe, avec une pente que l'on connaît. On suit cette
 * droite depuis chaque bout et l'on coupe là où l'objet s'en écarte : c'est le vrai pied (ou le vrai dessus).
 * Ne coupe rien si le bout ne ressemble pas à ce cône (bout arrondi, section allongée) : mieux vaut laisser.
 */
export function trimCones(grid: Float32Array, n: number, bound: number, elevDeg: number): void {
  if (Math.abs(elevDeg) < 4) return                                           // vu de côté : pas de cône
  const dim = n + 1, step = 2 * bound / n, e = elevDeg * Math.PI / 180, dc = Math.cos(e), hc = Math.sin(e), R = new Float64Array(dim)
  for (let q = 0; q < grid.length; q++) if (grid[q] > 0.5) R[Math.floor(q / dim) % dim]++
  for (let j = 0; j < dim; j++) R[j] = Math.sqrt(R[j] / Math.PI) * step       // rayon du disque de même aire
  let lo = 0, hi = dim - 1
  while (lo < dim && !R[lo]) lo++
  while (hi >= 0 && !R[hi]) hi--
  if (hi - lo < 8) return
  const y = (j: number) => -bound + j * step
  const cone = (from: number, dir: 1 | -1) => {                               // nombre de couches qui suivent la droite du cône
    const tip = y(from) - dir * step / 2
    if (hc - tip < 0.05) return 0                                             // appareil pas au-dessus de ce bout : pas de cône de ce genre
    let k = 0
    for (let j = from; j >= lo && j <= hi; j += dir, k++) { const line = dc * Math.abs(y(j) - tip) / (hc - tip); if (Math.abs(R[j] - line) > Math.max(1.5 * step, 0.12 * line)) break }
    return k
  }
  const below = cone(lo, 1), above = cone(hi, -1), zero = (a: number, b: number) => { for (let q = 0; q < grid.length; q++) { const j = Math.floor(q / dim) % dim; if (j >= a && j <= b) grid[q] = 0 } }
  // les deux dernières couches qui suivent encore la droite sont déjà l'objet (le cône rejoint le bord du pied)
  if (below >= 4 && below < (hi - lo) / 2) zero(lo, lo + below - 3)
  if (above >= 4 && above < (hi - lo) / 2) zero(hi - above + 3, hi)
}

// ───────── surface et couleur ─────────

export const lookup = (grid: Float32Array, n: number, bound: number) => {
  const dim = n + 1, step = 2 * bound / n
  return (x: number, y: number, z: number) => {
    const gx = Math.max(0, Math.min(n - 1e-6, (x + bound) / step)), gy = Math.max(0, Math.min(n - 1e-6, (y + bound) / step)), gz = Math.max(0, Math.min(n - 1e-6, (z + bound) / step))
    const i = Math.floor(gx), j = Math.floor(gy), k = Math.floor(gz), fx = gx - i, fy = gy - j, fz = gz - k, o = i + j * dim + k * dim * dim, dj = dim, dk = dim * dim
    const c00 = grid[o] * (1 - fx) + grid[o + 1] * fx, c10 = grid[o + dj] * (1 - fx) + grid[o + dj + 1] * fx, c01 = grid[o + dk] * (1 - fx) + grid[o + dk + 1] * fx, c11 = grid[o + dk + dj] * (1 - fx) + grid[o + dk + dj + 1] * fx
    return (c00 * (1 - fy) + c10 * fy) * (1 - fz) + (c01 * (1 - fy) + c11 * fy) * fz
  }
}
/** La surface du volume, faces tournées vers l'extérieur. */
export function surface(grid: Float32Array, n: number, bound: number): Mesh {
  const dim = n + 1, step = 2 * bound / n, ix = (x: number) => Math.round((x + bound) / step)
  const g = marchingCubes((x, y, z) => 0.5 - grid[ix(x) + ix(y) * dim + ix(z) * dim * dim], n, bound, 0, undefined, true)
  const positions = Float32Array.from(g.getAttribute('position').array as ArrayLike<number>), indices = Uint32Array.from(g.getIndex()!.array as ArrayLike<number>)
  // le marching cubes du dépôt enroule ses triangles vers l'intérieur : on les retourne si le volume signé est négatif
  let vol = 0
  for (let t = 0; t < indices.length; t += 3) { const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3; vol += positions[a] * (positions[b + 1] * positions[c + 2] - positions[b + 2] * positions[c + 1]) + positions[a + 1] * (positions[b + 2] * positions[c] - positions[b] * positions[c + 2]) + positions[a + 2] * (positions[b] * positions[c + 1] - positions[b + 1] * positions[c]) }
  if (vol < 0) for (let t = 0; t < indices.length; t += 3) { const s = indices[t + 1]; indices[t + 1] = indices[t + 2]; indices[t + 2] = s }
  g.dispose()
  return { positions, colors: null, indices }
}
/** Chaque triangle coupé en quatre par le milieu de ses arêtes : la forme ne change pas, mais la couleur, portée par
 *  les sommets, gagne en finesse (deux fois plus de points dans chaque sens). */
export function subdivide(m: Mesh): Mesh {
  const nv = m.positions.length / 3, P = new Float32Array((nv + m.indices.length) * 3), I = new Uint32Array(m.indices.length * 4), mid = new Map<number, number>()
  P.set(m.positions)
  let n = nv
  const half = (a: number, b: number) => {
    const key = a < b ? a * nv + b : b * nv + a
    let i = mid.get(key)
    if (i === undefined) { i = n++; for (let c = 0; c < 3; c++) P[i * 3 + c] = (P[a * 3 + c] + P[b * 3 + c]) / 2; mid.set(key, i) }
    return i
  }
  for (let t = 0; t < m.indices.length; t += 3) { const a = m.indices[t], b = m.indices[t + 1], c = m.indices[t + 2], ab = half(a, b), bc = half(b, c), ca = half(c, a); I.set([a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca], t * 4) }
  return { positions: P.slice(0, n * 3), colors: null, indices: I }
}
const SHARP = 40
/** Couleur de chaque sommet : celle des photos qui le regardent le plus de face et que le volume ne cache pas. Le
 *  poids chute vite avec l'angle (`SHARP`) : deux ou trois photos voisines comptent, pas tout le tour, sinon les
 *  photos, qui ne se superposent jamais exactement sur un volume approché, se brouillent l'une l'autre.
 *  Sans photo qui le voie (dessous, creux), gris neutre. */
export function colorize(m: Mesh, views: View[], grid: Float32Array, n: number, bound: number): Float32Array {
  const val = lookup(grid, n, bound), e = 2 * bound / n, p = m.positions, nv = p.length / 3, out = new Float32Array(nv * 3)
  const seen = views.filter((v) => v.rgb && v.cw && v.ch)
  for (let i = 0; i < nv; i++) {
    const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2]
    const nrm = unit([val(x - e, y, z) - val(x + e, y, z), val(x, y - e, z) - val(x, y + e, z), val(x, y, z - e) - val(x, y, z + e)])   // vers l'extérieur : là où le volume décroît
    let r = 0, g = 0, b = 0, wsum = 0
    for (const v of seen) {
      const to = unit([-v.f[0] - x, -v.f[1] - y, -v.f[2] - z]), facing = dot(nrm, to)
      if (facing < 0.2) continue
      let hidden = false
      for (let s = 2; s <= 12 && !hidden; s += 2) hidden = val(x + to[0] * e * s, y + to[1] * e * s, z + to[2] * e * s) > 0.6   // autre partie de l'objet sur le trajet
      if (hidden) continue
      const zc = dot([x, y, z], v.f) + 1, L = Math.max(v.cw, v.ch), F = FOCAL * v.s * L
      const px = Math.floor(v.cw / 2 + v.ox * L + F * dot([x, y, z], v.r) / zc), py = Math.floor(v.ch / 2 - v.oy * L - F * dot([x, y, z], v.u) / zc)
      if (px < 0 || py < 0 || px >= v.cw || py >= v.ch) continue
      const o = (py * v.cw + px) * 4, w = facing ** SHARP
      r += v.rgb![o] * w; g += v.rgb![o + 1] * w; b += v.rgb![o + 2] * w; wsum += w
    }
    out[i * 3] = wsum ? r / wsum / 255 : 0.6; out[i * 3 + 1] = wsum ? g / wsum / 255 : 0.6; out[i * 3 + 2] = wsum ? b / wsum / 255 : 0.6
  }
  return out
}

// ───────── le tout ─────────

/** `cut` : part de la hauteur à couper sous l'objet quand la table n'a pas pu être trouvée (une seule hauteur de prise de vue).
 *  `color: false` : sans couleur, pour un essai rapide (comparer des hypothèses). */
export interface HullOptions { res: number; tol: number; cut?: number; color?: boolean; /** maillage affiné avant la couleur */ fine?: boolean; onStep?: (label: string, t: number) => void
  /** Passe facultative sur le volume fini, avant la surface : le relief d'après la profondeur des photos (`relief.ts`). */
  relief?: (views: View[], grid: Float32Array, n: number, bound: number) => Promise<Float32Array | null> }
export interface HullResult { mesh: Mesh; coherence: number; worst: number[]; table: boolean; views: number }
export const HULL_DEFAULTS: HullOptions = { res: 96, tol: 0.05 }
const breathe = () => new Promise<void>((ok) => setTimeout(ok, 0))

/**
 * Photos détourées → maillage coloré. Trois passes : volume grossier, recalage des vues (deux fois), volume fin.
 * `coherence` : recouvrement moyen entre le volume revu depuis chaque photo et sa silhouette (1 = parfait) ;
 * `worst` : les vues qui s'accordent le moins avec les autres (numéros dans `views`).
 * ponytail : calcul dans le fil d'affichage, avec une respiration entre les passes ; à mettre dans un worker si
 * la page doit rester fluide pendant le calcul.
 */
export async function reconstruct(views: View[], o: HullOptions = HULL_DEFAULTS): Promise<HullResult> {
  if (views.length < 4) throw new Error('il faut au moins quatre photos détourées')
  const coarse = Math.min(48, o.res)
  let bound = boundOf(views)
  for (let pass = 0; pass < 2; pass++) {
    o.onStep?.('Recalage des photos', 0.1 + pass * 0.2); await breathe()
    register(views, carve(views, coarse, bound, o.tol), coarse, bound)
    bound = boundOf(views)
  }
  o.onStep?.('Sculpture du volume', 0.5); await breathe()
  const floor = tableHeight(views)
  let grid = carve(views, o.res, bound, o.tol, floor ?? -Infinity)
  if (floor === null) {
    trimCones(grid, o.res, bound, views.reduce((s, v) => s + Math.asin(Math.max(-1, Math.min(1, -v.f[1]))), 0) / views.length * 180 / Math.PI)
    if (o.cut) trimBottom(grid, o.res, o.cut)
  }
  if (o.relief) grid = (await o.relief(views, grid, o.res, bound)) ?? grid
  o.onStep?.('Surface', 0.75); await breathe()
  let mesh = surface(grid, o.res, bound)
  if (mesh.indices.length < 12) throw new Error('les silhouettes ne se recoupent pas : objet pas au centre des photos, ou détourage raté')
  if (o.color !== false) { o.onStep?.('Couleur', 0.85); await breathe(); if (o.fine) mesh = subdivide(mesh); mesh.colors = colorize(mesh, views, grid, o.res, bound) }
  const fit = reproject(views, grid, o.res, bound), coherence = fit.reduce((s, f) => s + f.iou, 0) / fit.length
  const worst = fit.map((f, i) => [f.iou, i]).filter(([iou]) => iou < coherence - 0.15).sort((a, b) => a[0] - b[0]).map(([, i]) => i)
  return { mesh, coherence, worst, table: floor !== null, views: views.length }
}
