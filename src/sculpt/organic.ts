/**
 * ORGANIC-PARAMETRIC generator for the SCULPTURE studio.
 *
 * The forms this targets (perforated bio-shells, loop lattices, twisted ribbons) are
 * high-genus CONTINUOUS surfaces — they can't be made by replicating instances, so this
 * composes a signed-distance field and polygonises it with marching cubes:
 *
 *   body (revolve / ovoid / torus / ribbon)
 *     → shell   (hollow it : |d| - t, so the interior becomes visible through the holes)
 *     → subtract a perforation field with a SMOOTH boolean (the blend `k` is what turns
 *       sharp cuts into thick rounded organic struts — the whole "grown, not cut" look)
 *     → bilateral mirror, then twist / taper / bend / organic noise as domain warps
 *
 * Everything is a pure function of `OrganicParams`, so it is testable headless and can be
 * evaluated inside a worker (see organic.worker.ts) — HD meshing never blocks the UI.
 */
import * as THREE from 'three'
import { marchingCubes, type Field } from '../morpho/marching'
import type { BodyField } from './meshField'
import {
  sdSphere, sdTorus, sdBox, metaballs, gyroid, voronoiWalls,
  fSubtract, fShell, fDisplace, smin, opTwist, opTaper, opBend, opStretch, opMirrorX,
  type NoiseType,
} from '../morpho/fields'
import { flowerParts } from './flower'
import { latticeRelief, isScattered, reliefCount, sampleSurface, plantElements, type OrgRelief } from './ornament'
import { trame } from './trame'
import { mathParts, isMathForm, MATH_FORMS, type MathForm } from './mathform'
export { MATH_FORMS, isMathForm, mathIsWall, twistLabel, type MathForm } from './mathform'
export { ORG_RELIEFS, reliefCount, isScattered, type OrgRelief } from './ornament'

export const ORG_BOUND = 1.15

export type OrgForm = 'ovoide' | 'colonne' | 'lyre' | 'tore' | 'ruban' | 'mesh' | 'goutte' | 'gourde' | 'dome' | 'dalle' | 'fleur' | 'anneau' | 'profil' | MathForm
export type OrgPore = 'aucun' | 'pores' | 'boucles' | 'lattice' | 'cellules' | 'grille' | 'alveoles' | 'resille' | 'trame'

export const ORG_FORMS: { kind: OrgForm; label: string }[] = [
  { kind: 'mesh', label: '📥 Ma forme (sculptée / importée)' },
  { kind: 'fleur', label: '🌺 Fleur mécanique (rubans, étamines, roue)' },
  { kind: 'profil', label: '✏️ Profil sur mesure (tourné)' },
  { kind: 'lyre', label: '🏺 Lyre (bulbe · taille · bulbe)' },
  { kind: 'ovoide', label: '🥚 Ovoïde' },
  { kind: 'goutte', label: '💧 Goutte (ronde en bas, pointue en haut)' },
  { kind: 'gourde', label: '🍐 Gourde (panse et col)' },
  { kind: 'dome', label: '🍄 Dôme (posé à plat)' },
  { kind: 'dalle', label: '🪵 Dalle (panneau à sculpter)' },
  { kind: 'anneau', label: '💍 Anneau / bracelet (bande ouverte)' },
  { kind: 'colonne', label: '🗼 Colonne' },
  { kind: 'tore', label: '⭕ Tore' },
  { kind: 'ruban', label: '🎗 Ruban (plat, à torsader)' },
  // — formes mathématiques (mathform.ts) —
  { kind: 'selles', label: '♾ Selles de Scherk-Collins (anneau de selles)' },
  { kind: 'mobius', label: '➰ Ruban de Möbius / anneau torsadé' },
  { kind: 'noeud', label: '🪢 Nœud torique (trèfle, boucles)' },
  { kind: 'gyroide', label: '🌀 Gyroïde (surface minimale)' },
  { kind: 'schwarz', label: '🔳 Surface P de Schwarz' },
  { kind: 'diamant', label: '💠 Surface D (diamant)' },
  { kind: 'polyedre', label: '🔶 Polyèdre de Platon (plein ou cage)' },
]
export const ORG_PORES: { kind: OrgPore; label: string }[] = [
  { kind: 'alveoles', label: '🐝 Alvéoles de surface (nid d\'abeille ↔ veines)' },
  { kind: 'resille', label: '💠 Résille en losanges (hélices croisées)' },
  { kind: 'trame', label: '🔲 Trame paramétrique (cases réglables)' },
  { kind: 'grille', label: '🔷 Grille paramétrique (design)' },
  { kind: 'boucles', label: '🔗 Boucles (fentes allongées)' },
  { kind: 'pores', label: '🕳 Pores (perforations rondes)' },
  { kind: 'lattice', label: '🧬 Lattice gyroïde' },
  { kind: 'cellules', label: '🫧 Cellules (Voronoï)' },
  { kind: 'aucun', label: '— Aucune (surface pleine)' },
]

export interface OrganicParams {
  form: OrgForm
  pore: OrgPore
  poreRows: number      // anneaux de perforations le long de la hauteur
  poreCount: number     // perforations par anneau = symétrie radiale
  poreSize: number      // rayon des perforations
  poreRadius: number    // distance des perforations à l'axe
  blend: number         // douceur du booléen → épaisseur/rondeur des entretoises
  latticeFreq: number   // fréquence du gyroïde / échelle des cellules
  shell: number         // 0 = plein ; > 0 = coque creuse d'épaisseur 2·shell
  mirror: boolean       // symétrie bilatérale
  twist: number
  taper: number
  bend: number
  noiseAmp: number
  noiseFreq: number
  noiseType: NoiseType
  res: number           // résolution marching cubes
  poreJitter: number    // alvéoles : 0 = nid d'abeille régulier, 1 = cellules organiques
  relief: OrgRelief     // ce qui est AJOUTÉ au corps (voir ornament.ts)
  reliefDensity: number // 0..1 → nombre de côtes / colonnes / éléments (reliefCount)
  reliefHeight: number  // hauteur du relief
  reliefSize: number    // 0..1 → largeur des éléments par rapport à leur espacement
  open: number          // 0 = fermé ; 0.5 = coupé à mi-hauteur (vase, coupe, abat-jour)
  seed: number          // tirage des éléments semés et du désordre des alvéoles
  petals: number        // fleur : nombre de pétales en ruban
  curl: number          // fleur : 0 = pétales ouverts à plat, 1 = rubans refermés en boucle
  stamens: number       // fleur : nombre d'étamines
  rim: number           // lisière pleine en haut et en bas : les ajours s'arrêtent avant le bord
  poreGrade: number     // alvéoles : -1..1, cellules subdivisées vers le pied (−) ou vers le haut (+)
  layers: number        // 1 ou 2 parois ajourées emboîtées, réunies par leurs lisières
  layerTwist: number    // 2 couches : glissement en hélice du motif de la paroi intérieure
  ruffle: number        // volants : amplitude des lobes de la paroi vers le bord
  ruffleCount: number   // volants : nombre de lobes
  profile: number[]     // corps « profil » : rayons du pied au bord, à intervalles égaux
  foot: number          // pied annulaire sous la pièce : sa hauteur (0 = aucun)
  footSize: number      // pied : son diamètre, en part de celui de la base
  cellGutter: number    // trame : largeur de la gouttière entre deux cases, en part du pas
  cellCorner: number    // trame : 0 = coins vifs, 1 = cases rondes
  cellRot: number       // trame : rotation de chaque case, en degrés
  cellGrade: number     // trame : -1..1, cases de plus en plus petites vers le pied (−) ou le haut (+)
  cellStagger: boolean  // trame : un rang sur deux décalé d'une demi-case
  reliefSunk: boolean   // relief en nappe gravé en creux au lieu d'être en saillie
  // Formes mathématiques : cinq réglages partagés, lus différemment par chaque forme (MATH_FORMS).
  mathN: number         // trous (selles), tours p (nœud), mailles (surfaces minimales), solide 1-5 (polyèdre)
  mathM: number         // branches de selle, côtés de la section (Möbius), enroulements q (nœud)
  mathTwist: number     // torsion en crans (selles), demi-tours (Möbius), vrilles du ruban (nœud)
  mathWidth: number     // 0..1 : largeur des ailes / du ruban / du tube ; ouverture des faces (polyèdre)
  mathThick: number     // 0..1 : épaisseur des voiles ; ruban plat ↔ tube rond (nœud)
}

export const ORG_DEFAULTS: OrganicParams = {
  form: 'lyre', pore: 'boucles', poreRows: 4, poreCount: 6, poreSize: 0.15, poreRadius: 0.42,
  blend: 0.09, latticeFreq: 7, shell: 0.055, mirror: true,
  twist: 0, taper: 0, bend: 0, noiseAmp: 0, noiseFreq: 2.2, noiseType: 'fbm', res: 72,
  poreJitter: 0.5, relief: 'aucun', reliefDensity: 0.4, reliefHeight: 0.08, reliefSize: 0.8, open: 0, seed: 1,
  petals: 9, curl: 0.85, stamens: 16,
  rim: 0, poreGrade: 0, layers: 1, layerTwist: 0.8, ruffle: 0, ruffleCount: 6,
  profile: [0.3, 0.5, 0.52, 0.34, 0.22, 0.28], foot: 0, footSize: 0.85,
  cellGutter: 0.24, cellCorner: 1, cellRot: 0, cellGrade: 0, cellStagger: false, reliefSunk: false,
  mathN: 4, mathM: 2, mathTwist: 2, mathWidth: 0.6, mathThick: 0.3,
}

const clamp = (a: number, b: number, v: number) => Math.max(a, Math.min(b, v))

/** Surface of revolution from a radius profile r(t), t in [0,1] over y in [-half, half]. */
function revolve(prof: (t: number) => number, half: number): Field {
  return (x, y, z) => {
    const t = clamp(0, 1, (y + half) / (2 * half))
    const dr = Math.hypot(x, z) - prof(t), dy = Math.abs(y) - half
    const ox = Math.max(dr, 0), oy = Math.max(dy, 0)
    return Math.min(Math.max(dr, dy), 0) + Math.hypot(ox, oy)
  }
}

/** PROFIL SUR MESURE — the radius read off a handful of control points, from the foot (t = 0)
 *  to the lip (t = 1), joined by a smooth curve that passes through each of them. */
export const PROFILE_POINTS = 6
export function profileRadius(pr: number[], t: number): number {
  const n = pr.length - 1, f = clamp(0, 1, t) * n, i = Math.min(n - 1, Math.floor(f)), u = f - i
  const p0 = pr[Math.max(0, i - 1)], p1 = pr[i], p2 = pr[i + 1], p3 = pr[Math.min(n, i + 2)]
  return Math.max(0.04, 0.5 * (2 * p1 + (p2 - p0) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (3 * p1 - p0 - 3 * p2 + p3) * u * u * u))
}
/** The profile turned around the axis. The radial distance is divided by the slope of the
 *  profile, so a wall keeps its thickness on a shoulder as on a straight flank. */
function profileBody(pr: number[], half: number): Field {
  const e = 0.01
  return (x, y, z) => {
    const t = clamp(0, 1, (y + half) / (2 * half))
    const slope = (profileRadius(pr, t + e) - profileRadius(pr, t - e)) / (2 * e * 2 * half)
    const dr = (Math.hypot(x, z) - profileRadius(pr, t)) / Math.hypot(1, slope), dy = Math.abs(y) - half
    return Math.min(Math.max(dr, dy), 0) + Math.hypot(Math.max(dr, 0), Math.max(dy, 0))
  }
}

/** The base body silhouette. */
export function formField(form: OrgForm, profile: number[] = ORG_DEFAULTS.profile): Field {
  switch (form) {
    case 'profil': return profileBody(profile.length >= 2 ? profile : ORG_DEFAULTS.profile, 0.86)
    // bulbe · taille · bulbe — la silhouette « vase biologique »
    case 'lyre': return revolve((t) => 0.16 + 0.22 * Math.sin(Math.PI * t) + 0.12 * Math.sin(Math.PI * 3 * t), 0.86)
    case 'colonne': return opStretch(sdSphere(0.5), 0.62, 1.7, 0.62)
    case 'tore': return sdTorus(0.56, 0.28)
    case 'ruban': return opStretch(sdSphere(0.6), 1.05, 1.32, 0.34)
    case 'goutte': return revolve((t) => 0.725 * Math.pow(Math.sin(Math.PI * t), 0.75) * Math.pow(1 - t, 0.4), 0.9)
    case 'gourde': return revolve((t) => 0.1 + 0.45 * Math.exp(-(((t - 0.3) / 0.22) ** 2)) + 0.07 * Math.exp(-(((t - 0.92) / 0.1) ** 2)), 0.9)
    case 'dome': { const s = sdSphere(0.85); return (x, y, z) => Math.max(s(x, y + 0.45, z), -(y + 0.45)) }
    case 'dalle': { const b = sdBox(0.59, 0.87, 0.06); return (x, y, z) => b(x, y, z) - 0.03 }
    // Une bande : le tube est fermé ici, organicParts l'évide et le coupe aux deux bouts.
    case 'anneau': return revolve(() => 0.66, 0.9)
    case 'fleur': return flowerParts({ petals: 9, curl: 0.85, stamens: 16, res: 96, bound: ORG_BOUND }).field
    default: if (isMathForm(form)) return mathParts(form, { ...MATH_FORMS[form].init, res: 96 }, ORG_BOUND).field
      return opStretch(sdSphere(0.62), 0.88, 1.2, 0.88)
  }
}

/** Highest and lowest point of each body — what the « open » cut is measured between. */
const FORM_TOP: Record<OrgForm, number> = { lyre: 0.86, colonne: 0.85, ovoide: 0.744, tore: 0.28, ruban: 0.79, goutte: 0.9, gourde: 0.9, dome: 0.4, dalle: 0.9, mesh: 0.9, fleur: 0.9, anneau: 0.31, profil: 0.86, selles: 0.95, mobius: 0.95, noeud: 0.98, gyroide: 0.86, schwarz: 0.86, diamant: 0.86, polyedre: 0.85 }
const FORM_BASE: Record<OrgForm, number> = { lyre: -0.86, colonne: -0.85, ovoide: -0.744, tore: -0.28, ruban: -0.79, goutte: -0.9, gourde: -0.9, dome: -0.45, dalle: -0.9, mesh: -0.9, fleur: -0.9, anneau: -0.31, profil: -0.86, selles: -0.95, mobius: -0.95, noeud: -0.98, gyroide: -0.86, schwarz: -0.86, diamant: -0.86, polyedre: -0.85 }

/** Thickness of what is left between two surface openings, from the « taille des ouvertures »
 *  slider — bounded by the cell so that openings AND ligaments both always exist. */
function ligament(poreSize: number, cellMin: number, res: number): number {
  // Une cloison plus fine qu'une maille et demie ne se polygonise pas : elle se rompt en
  // miettes (mesuré : 238 fragments à la résolution 72). Le plancher suit la résolution.
  const floor = 0.8 * ((2 * ORG_BOUND) / Math.max(24, res))
  return Math.min(Math.max(floor, 0.012 + Math.max(0, 0.32 - poreSize) * 0.08), cellMin * 0.3)
}
/** a − b, but `b` is only evaluated near a's surface : further out than the blend plus a
 *  couple of cells, subtracting cannot move the zero set, and the perforation fields are
 *  the expensive part (measured : alvéoles 2.9 s → at resolution 96 before this). Solid
 *  bodies carved through and through (shell 0) are not skipped on the inside. */
function carve(a: Field, b: Field, k: number): Field {
  const far = k + 0.07
  return (x, y, z) => {
    const A = a(x, y, z)
    if (A > far) return A
    const B = -b(x, y, z)
    if (k <= 1e-5) return Math.max(A, B)
    const h = clamp(0, 1, 0.5 + 0.5 * (B - A) / k)
    return A + (B - A) * h + k * h * (1 - h)
  }
}
function hash2(i: number, j: number, s: number): number { let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(s, 1274126177)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296 }

/**
 * ALVÉOLES — a Voronoï diagram drawn in SURFACE coordinates (angle × height), seeded on a
 * quincunx lattice. jitter 0 gives a regular honeycomb, jitter 1 an organic cell network
 * (veins, foam). Like the grid it does not depend on the distance to the axis, so every
 * cell is punched straight through the wall : clean rims, no grazing cuts, no debris.
 */
export function surfaceCells(cols: number, rows: number, poreSize: number, jitter: number, seed: number, res = 96, grade = 0): Field {
  const C = Math.max(3, Math.round(cols)), R = Math.max(1, Math.round(rows))
  const TAU = Math.PI * 2, rowH = 1.75 / R, J = clamp(0, 1, jitter) * 0.85
  const pitch = Math.min((TAU * 0.4) / C, rowH)
  const wall = ligament(poreSize, pitch, res)
  // SUBDIVISION : sur une part de la hauteur, chaque cellule laisse la place à quatre plus
  // petites (les germes d'un quinconce deux fois plus serré). Un diagramme de Voronoï reste
  // un pavage quels que soient ses germes : la zone de passage se raccorde toute seule.
  // Les cloisons s'affinent avec les cellules, sans passer sous le plancher de la maille :
  // à basse résolution les petites cellules se referment plutôt que de s'émietter.
  const G = clamp(-1, 1, grade), g = Math.abs(G), levels = g > 0.02 ? 2 : 1
  const floor = 0.8 * ((2 * ORG_BOUND) / Math.max(24, res))
  const wallFine = Math.max(floor, Math.min(wall * 0.62, pitch * 0.15))
  /** > 0 dans la zone des petites cellules ; la limite ondule pour ne pas tracer un trait. */
  const fine = (u: number, v: number) => { const t = v / 1.75 + 0.5 + 0.045 * Math.sin(3 * u + seed); return G > 0 ? t - (1 - g) : g - t }
  return (x, y, z) => {
    const rad = Math.max(Math.hypot(x, z), 1e-3), u = Math.atan2(z, x)
    let f1 = 1e9, f2 = 1e9
    for (let lv = 0; lv < levels; lv++) {
      const Cn = C << lv, rh = rowH / (1 << lv)
      const jc = Math.round(y / rh)
      for (let j = jc - 2; j <= jc + 2; j++) {
        const off = (((j % 2) + 2) % 2) * 0.5
        const ic = Math.round((u / TAU) * Cn - off)
        for (let i = ic - 1; i <= ic + 1; i++) {
          const iw = ((i % Cn) + Cn) % Cn
          if (levels === 2 && (fine(((iw + off) / Cn) * TAU, j * rh) > 0) !== (lv === 1)) continue
          const su = ((i + off + (hash2(iw, j, seed + lv * 31) - 0.5) * J) / Cn) * TAU
          const sv = (j + (hash2(iw, j, seed + 7 + lv * 31) - 0.5) * J) * rh
          let du = u - su; du -= TAU * Math.round(du / TAU)
          const d = Math.hypot(du * rad, y - sv)
          if (d < f1) { f2 = f1; f1 = d } else if (d < f2) f2 = d
        }
      }
    }
    let w = wall
    if (levels === 2) {
      const t0 = clamp(0, 1, 0.5 + fine(u, y) / 0.12), t = t0 * t0 * (3 - 2 * t0)
      w = wall + (wallFine - wall) * t
      // Près de l'axe (pôle, col), une petite cellule n'a plus la place de s'ouvrir d'une
      // maille : elle laisserait un grain isolé. On la referme franchement.
      w += 3 * Math.max(0, w + 0.6 * (floor / 0.8) - (Math.PI * rad) / (C * (1 + t)))
    }
    return w - (f2 - f1) * 0.5        // négatif dans la cellule, positif sur la cloison
  }
}

/**
 * RÉSILLE — two families of helices crossing each other leave diamond openings : the
 * turned-lattice look of 3D-printed lamps. Distances are divided by the local gradient so
 * the struts keep one width from the belly to the neck.
 */
export function helixNet(cols: number, rows: number, poreSize: number, res = 96): Field {
  const C = Math.max(3, Math.round(cols)), R = Math.max(1, Math.round(rows))
  const rowH = 1.75 / R, ky = Math.PI / (2 * rowH)
  const strut = ligament(poreSize, Math.min((Math.PI * 2 * 0.4) / C, rowH), res)
  const tri = (ph: number) => { const t = ph / Math.PI; return Math.abs(t - Math.round(t)) * Math.PI }
  return (x, y, z) => {
    const rad = Math.max(Math.hypot(x, z), 0.02), a = (C / 2) * Math.atan2(z, x)
    const g = Math.hypot(C / (2 * rad), ky)
    // Là où le corps est trop étroit pour loger une maille (col d'une gourde), les
    // losanges se réduiraient à des fentes qui se rejoignent : on referme la paroi.
    const tight = Math.max(0, 2.6 * strut - (Math.PI * rad) / C)
    return strut + tight - Math.min(tri(a + ky * y), tri(a - ky * y)) / g
  }
}

/**
 * GRILLE — the clean "parametric design" perforation: holes on a regular quincunx lattice
 * laid out in SURFACE coordinates (angle × height) rather than in space, so they follow the
 * body evenly instead of clustering. Their radius follows a smooth gradient over the height,
 * which is what reads as designed rather than randomly drilled.
 *
 * The field is independent of the distance to the axis, so subtracting it punches each hole
 * straight through the wall — no grazing cuts, which is also why this style produces far
 * less debris than the voronoï/gyroid ones.
 */
export function gridPores(cols: number, rows: number, radius: number, gradient: number): Field {
  const C = Math.max(2, Math.round(cols)), R = Math.max(1, Math.round(rows))
  const H = 1.75, rowH = H / R          // hauteur couverte / pas vertical
  const TAU = Math.PI * 2
  // Un trou plus large que son pas fusionne avec ses voisins et DÉCOUPE la coque en
  // fragments (mesuré : 214 composants). On borne donc le rayon à une fraction du pas :
  // les ligaments survivent par construction, quels que soient les curseurs.
  const arcStep = (TAU * 0.4) / C       // pas angulaire, à un rayon de référence
  const rMax = Math.min(radius, 0.45 * Math.min(arcStep, rowH))
  return (x, y, z) => {
    const rad = Math.hypot(x, z)
    const u = Math.atan2(z, x)
    const j = Math.round(y / rowH)
    const off = (((j % 2) + 2) % 2) * 0.5          // quinconce : une ligne sur deux décalée
    const colF = (u / TAU) * C - off
    let best = 1e9
    // Les deux colonnes voisines suffisent (la maille est convexe).
    for (let dj = -1; dj <= 1; dj++) {
      const jj = j + dj
      const o = (((jj % 2) + 2) % 2) * 0.5
      const cf = (u / TAU) * C - o
      for (let di = -1; di <= 1; di++) {
        const i = Math.round(cf) + di
        const uc = ((i + o) / C) * TAU
        let du = u - uc
        du = du - TAU * Math.round(du / TAU)        // repli angulaire
        const arc = du * Math.max(rad, 1e-3)        // en longueur d'arc → trous ronds
        const dv = y - jj * rowH
        const d = Math.hypot(arc, dv)
        if (d < best) best = d
      }
    }
    void colF
    // Dégradé : petits près des extrémités, pleins au centre — la signature du style.
    const t = clamp(0, 1, y / H + 0.5)
    const g = 1 - gradient + gradient * Math.sin(Math.PI * t)
    return best - Math.max(0.004, rMax * g)
  }
}

/**
 * VOLANTS — the wall flares in and out in lobes that grow from mid-height to the lip, and a
 * second, twice finer wave joins in near the edge (the cascade of a ruffled leaf). It is a
 * change of radius applied to the BODY, before the shell : the result is divided by the
 * slope the lobes give it, so the wall keeps its thickness on the flanks of a fold. The
 * amplitude is bounded by the radius and the number of lobes : folds never cross the axis
 * nor get steeper than the surface patterns can pierce.
 */
function ruffled(body: Field, amp: number, count: number, y0: number, y1: number, full: boolean): Field {
  const n = clamp(3, 16, Math.round(count))
  return (x, y, z) => {
    const rad = Math.hypot(x, z)
    const s0 = full ? 1 : clamp(0, 1, (y - y0) / Math.max(1e-3, y1 - y0)), s = s0 * s0 * (3 - 2 * s0)
    if (s <= 0 || rad < 1e-4) return body(x, y, z)
    const A = Math.min(amp, (0.9 * rad) / n) * s, th = Math.atan2(z, x)
    const shift = A * (Math.cos(n * th) + 0.3 * s * Math.cos(2 * n * th + 1.3))
    const slope = (A * n * (Math.sin(n * th) + 0.6 * s * Math.sin(2 * n * th + 1.3))) / rad
    const k = (rad - shift) / rad
    return body(x * k, y, z * k) / Math.hypot(1, slope)
  }
}

/** The field that gets SUBTRACTED from the body to open it up. `null` = no perforation. */
/** Ajours en volume, par opposition à ceux tracés sur la surface. */
export const inMass = (k: OrgPore) => k === 'pores' || k === 'boucles' || k === 'lattice' || k === 'cellules'
export function poreField(p: OrganicParams): Field | null {
  if (p.pore === 'aucun') return null
  if (p.pore === 'grille') return gridPores(p.poreCount * 2, p.poreRows * 2, p.poreSize, 0.6)
  if (p.pore === 'alveoles') return surfaceCells(p.poreCount * 2, p.poreRows * 2, p.poreSize, p.poreJitter, p.seed, p.res, p.poreGrade)
  if (p.pore === 'resille') return helixNet(p.poreCount * 2, p.poreRows * 2, p.poreSize, p.res)
  if (p.pore === 'trame') return trame({ cols: p.poreCount * 2, rows: p.poreRows * 2, gutter: p.cellGutter, corner: p.cellCorner, rot: p.cellRot, grade: p.cellGrade, stagger: p.cellStagger, res: p.res, bound: ORG_BOUND }).field
  if (p.pore === 'lattice') return gyroid(p.latticeFreq, 0.62, ORG_BOUND * 1.4)
  if (p.pore === 'cellules') return voronoiWalls(Math.max(1.2, p.latticeFreq * 0.5), 0.05, ORG_BOUND * 1.4)
  // Discrete holes on rings around the axis. Smooth-unioned by metaballs(), so neighbours
  // merge into continuous slots instead of reading as drilled dots.
  const rows = Math.max(1, Math.round(p.poreRows)), per = Math.max(1, Math.round(p.poreCount))
  const pts: [number, number, number][] = []
  for (let r = 0; r < rows; r++) {
    const t = rows === 1 ? 0.5 : r / (rows - 1)
    const y = (t - 0.5) * 1.5
    const off = (r % 2) * (Math.PI / per)   // quinconce → maillage organique, pas une grille
    for (let k = 0; k < per; k++) {
      const a = (k / per) * Math.PI * 2 + off
      pts.push([Math.cos(a) * p.poreRadius, y, Math.sin(a) * p.poreRadius])
    }
  }
  const balls = metaballs(pts, Math.max(0.02, p.poreSize))
  // « Boucles » = mêmes trous étirés verticalement → il ne reste que de fines entretoises
  // courbes entre eux, ce qui lit comme des anses/boucles.
  return p.pore === 'boucles' ? opStretch(balls, 1, 2.1, 1) : balls
}

/** Forms that stand on a base a ring can sit under. */
const FOOTED: OrgForm[] = ['ovoide', 'colonne', 'lyre', 'goutte', 'gourde', 'dome', 'profil', 'mesh']
/**
 * PIED — a turned foot ring under the piece. Its place is read off the body itself : the
 * lowest point on the axis, the width of the base just above it, then the ring climbs
 * until it meets the surface, so it is fused to a round belly as well as to a flat bottom.
 * `null` when the body has no bottom on its axis to stand on.
 */
function footRing(bare: Field, depth: number, size: number, res: number): Field | null {
  let yb = NaN
  for (let y = -1.1; y < 0.2; y += 0.01) if (bare(0, y, 0) < 0) { yb = y - 0.005; break }
  if (!Number.isFinite(yb)) return null
  const width = (y: number) => { let r = 0; for (let q = 0.01; q < 1.1; q += 0.01) { if (bare(q, y, 0) > 0) break; r = q } return r }
  const w2 = Math.max(0.028, 1.2 * ((2 * ORG_BOUND) / Math.max(24, res)))
  const Rf = Math.max(w2 + 0.02, clamp(0.3, 1, size) * Math.max(width(yb + 0.015), 0.75 * width(yb + 0.12)) - w2)
  let ys = NaN
  for (let y = yb; y < yb + 0.4; y += 0.005) if (bare(Rf, y, 0) < 0) { ys = y; break }
  if (!Number.isFinite(ys)) return null
  const lo = yb - Math.max(0.01, depth), hi = ys + 0.03, yc = (lo + hi) / 2, hh = (hi - lo) / 2, rr = 0.01
  return (x, y, z) => {
    const qx = Math.abs(Math.hypot(x, z) - Rf) - (w2 - rr), qy = Math.abs(y - yc) - (hh - rr)
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rr
  }
}

/** What organicParts hands back. */
export interface OrganicBuild {
  field: Field
  height: Field
  /** The piece as a FULL solid : its outer skin with everything added to it, no hollow and
   *  no ajour, through the same deformations. What a mould is cast around. Built on demand. */
  solid: () => Field
  /** Negative inside the hollow of an open vessel, BEFORE mirror / twist / taper / bend
   *  (see `capacity` in mold.ts) ; null when the piece holds nothing. */
  cavity: Field | null
}

/**
 * Compose the full field — and, alongside it, the HEIGHT field used to colour the result.
 *
 *   body → lattice relief → shell → perforate → plant elements → foot → open the top
 *        → mirror → twist / taper / bend → noise
 *
 * `bodyField` overrides the primitive body — that is how a SCULPTED or IMPORTED mesh (baked
 * to an SDF by meshToField) goes through the exact same treatment.
 *
 * `height(x,y,z)` is the signed distance to the BARE body's outer surface, read through the
 * same warps as the field : positive on anything added (relief, elements), about zero on
 * the body's skin, negative inside the wall and in the hollows. The glaze colours come
 * from it (see shade.ts) — which is why it ignores the ornament on purpose.
 */
export function organicParts(p: OrganicParams, bodyField?: BodyField | null): OrganicBuild {
  // La fleur est faite de pièces : elle fournit aussi de quoi les colorer une par une.
  const flower = p.form === 'fleur' ? flowerParts({ petals: p.petals, curl: p.curl, stamens: p.stamens, res: p.res, bound: ORG_BOUND }) : null
  const band = p.form === 'anneau'
  // Une forme mathématique apporte son champ, et dit si elle est déjà une paroi (ruban,
  // voile, tube, cage) : dans ce cas ni coque ni ajour, il n'y a rien à évider ni à percer.
  const math = isMathForm(p.form) ? mathParts(p.form, p, ORG_BOUND) : null
  const bare = flower ? flower.field : math ? math.field : p.form === 'mesh' ? (bodyField ?? formField('ovoide')) : formField(p.form, p.profile)
  // Un anneau est une paroi : il a toujours une épaisseur.
  const own = p.form === 'mesh' ? bodyField : null       // ce qu'on sait de l'objet sculpté ou importé
  const shell = math?.wall || own?.wall ? 0 : band ? Math.max(0.025, p.shell) : p.shell > 0.001 ? p.shell : 0
  const top = FORM_TOP[p.form] ?? 0.9, base = FORM_BASE[p.form] ?? -0.9
  const cutY = top - clamp(0, 0.9, p.open) * (top - base)
  const body = p.ruffle > 0.001 && !flower && !math ? ruffled(bare, p.ruffle, p.ruffleCount, cutY - 0.6 * (cutY - base), cutY, band) : bare
  const nappe = latticeRelief(p), hollow = own?.hollow
  // Dans le creux d'un récipient, un relief ne tiendrait à rien : il reste sur la peau extérieure.
  const outward = (x: number, y: number, z: number) => { const t = clamp(0, 1, (hollow!(x, y, z) - 0.35) / 0.4); return 1 - t * t * (3 - 2 * t) }
  // Une paroi mince ne se grave pas, elle se percerait : on monte le fond autour du motif, l'œil lit le même creux.
  const engrave = !!own?.wall && p.reliefSunk, H = Math.max(0, p.reliefHeight)
  const relief: Field | null = nappe && hollow ? (x, y, z) => { const v = engrave ? H - nappe(x, y, z) : nappe(x, y, z); return v ? v * outward(x, y, z) : 0 } : nappe
  // Côtes et écailles convergent aux pôles et y font des aiguilles : elles s'effacent près
  // du pied, et du sommet quand il n'est pas coupé. Une bande n'a pas de pôles.
  // La trame aussi : sous un fond plat, ses rangs changent le long de la normale et
  // détacheraient une lamelle par colonne (18 fragments mesurés sous un vase tourné).
  const polar = (p.relief === 'cannelures' || p.relief === 'ecailles' || p.relief === 'trame') && !band
  const fade = (y: number) => { const a = clamp(0, 1, (y - base - 0.02) / 0.16), b = p.open > 0.01 ? 1 : clamp(0, 1, (top - 0.02 - y) / 0.16); return a * a * (3 - 2 * a) * b * b * (3 - 2 * b) }
  // En creux, le même relief est retiré au lieu d'être ajouté : une gravure, un estampage.
  const sg = p.reliefSunk && !engrave ? -1 : 1
  // La trame est lue AU PIED du point sur le corps, pas au point lui-même. Lue sur place,
  // elle change de rang quand on s'éloigne d'une surface en pente, et un morceau de la case
  // voisine flotte au-dessus de la pièce (10 à 32 fragments mesurés avec un relief haut sur
  // un profil tourné). Au pied, chaque case est un prisme droit, perpendiculaire à la peau.
  // Un objet sculpté a des pentes partout : tous ses reliefs se lisent ainsi.
  // Plus loin que le relief ne porte, il ne peut pas déplacer la surface : on ne le calcule pas.
  const reach = Math.max(0, p.reliefHeight) + shell + 0.03, E = 0.004
  const outer: Field = !relief ? body : p.relief === 'trame' || own ? (x, y, z) => {
    const d = body(x, y, z)
    if (d > reach || d < -reach) return d
    const gx = (body(x + E, y, z) - d) / E, gy = (body(x, y + E, z) - d) / E, gz = (body(x, y, z + E) - d) / E, k = d / Math.max(1e-6, gx * gx + gy * gy + gz * gz)
    const fy = y - gy * k
    return d - sg * relief(x - gx * k, fy, z - gz * k) * (polar ? fade(fy) : 1)
  } : polar ? (x, y, z) => body(x, y, z) - sg * relief(x, y, z) * fade(y) : (x, y, z) => body(x, y, z) - sg * relief(x, y, z)
  let f = shell ? fShell(outer, shell) : outer
  // Ajours taillés dans la masse (boucles, pores, gyroïde, cellules) : une paroi mince n'en garderait que des miettes.
  // Elle reçoit à la place des cellules irrégulières tracées sur sa surface.
  let holes = math?.wall ? null : poreField(own?.wall && inMass(p.pore) ? { ...p, pore: 'alveoles', poreJitter: 1, poreGrade: 0 } : p)
  // Deux parois ne tiennent ensemble que par leurs lisières : il leur en faut une.
  const two = p.layers >= 2 && shell > 0 && !!holes
  const rim = two ? Math.max(p.rim, 0.06) : Math.max(0, p.rim)
  // Écart entre les deux parois (de milieu à milieu) : un vide d'au moins deux mailles.
  const gap = two ? 2 * shell + Math.max(0.06, 2.2 * ((2 * ORG_BOUND) / Math.max(24, p.res))) : 0
  // À un bout fermé (pôle, pied), la paroi intérieure s'arrête un écart plus bas que
  // l'autre : la lisière commune descend d'autant, sinon elle ne la toucherait pas.
  const inTop = p.open > 0.01 || band ? 0 : gap, inBase = band ? 0 : gap
  const edge = (y: number) => Math.min(cutY - inTop - y, y - base - inBase)
  // LISIÈRE : à moins de `rim` du pied ou du bord, plus d'ajour — un bord plein et net.
  if (holes && rim > 0.001) { const open = holes; holes = (x, y, z) => Math.max(open(x, y, z), rim - edge(y)) }
  const k = Math.min(own?.wall ? 0.012 : Infinity, Math.max(0, p.blend))   // un fondu plus large qu'une paroi mince la ronge
  if (holes) f = carve(f, holes, k)
  if (two && holes) {
    // DOUBLE COUCHE : une seconde paroi, décalée vers l'intérieur, percée du même motif
    // glissé en hélice. Entre les deux, le vide ; dans les lisières, la matière qui les lie.
    const first = f, pattern = holes, tw = p.layerTwist
    const inner = carve(fShell((x, y, z) => outer(x, y, z) + gap, shell), (x, y, z) => { const a = 0.5 + tw * y, c = Math.cos(a), s = Math.sin(a); return pattern(c * x - s * z, y, s * x + c * z) }, k)
    f = (x, y, z) => {
      const join = Math.max(Math.abs(outer(x, y, z) + gap / 2) - (gap / 2 + shell), edge(y) - rim)
      return smin(smin(first(x, y, z), inner(x, y, z), 0.006), join, 0.006)
    }
  }
  let plant: ((base: Field) => Field) | null = null
  if (isScattered(p.relief) && p.reliefHeight > 1e-4) {
    // Les éléments se posent sur la peau extérieure (corps + épaisseur de coque).
    const skin: Field = (x, y, z) => outer(x, y, z) - shell
    const { anchors, spacing } = sampleSurface(skin, p.mirror ? Math.ceil(reliefCount(p) / 2) : reliefCount(p), p.seed, {
      xPositive: p.mirror,
      accept: ([x, y, z], n) => (!hollow || hollow(x, y, z) < 0.5) && (band ? y > base + 0.04 && y < cutY - 0.04 : p.open > 0.01 ? y < cutY - 0.03 : true)
        && (p.form === 'goutte' ? y < 0.68 : true)        // rien sur la pointe de la goutte
        && (p.form === 'dome' ? n[1] > -0.3 : true)       // pas sous la base du dôme
        && (p.form === 'dalle' ? n[2] > 0.5 : true),      // seulement la face avant du panneau
    })
    plant = plantElements({ ...p, shell }, anchors, spacing)
    if (plant) f = plant(f)
  }
  const foot = p.foot > 0.001 && FOOTED.includes(p.form) ? footRing(bare, p.foot, p.footSize, p.res) : null
  if (foot) { const b = f; f = (x, y, z) => smin(b(x, y, z), foot(x, y, z), 0.012) }
  if (p.open > 0.01 || band) f = fSubtract(f, (_x, y) => cutY - y, 0.012)
  if (band) f = fSubtract(f, (_x, y) => y - base, 0.012)
  /** miroir → torsion → effilé → courbure → grain : la même suite pour la pièce et son enveloppe. */
  const warp = (g: Field): Field => {
    if (p.mirror) g = opMirrorX(g)
    if (Math.abs(p.twist) > 0.001) g = opTwist(g, p.twist)
    if (Math.abs(p.taper) > 0.001) g = opTaper(g, p.taper)
    if (Math.abs(p.bend) > 0.001) g = opBend(g, p.bend)
    if (p.noiseAmp > 0.001) g = fDisplace(g, p.noiseType, own?.wall ? Math.min(0.01, p.noiseAmp) : p.noiseAmp, p.noiseFreq)
    return g
  }
  f = warp(f)

  // Un corps fait de pièces ou de faces donne lui-même ses couleurs — sauf s'il porte un
  // relief, qui doit garder la sienne.
  const tint = flower ? flower.part : math?.part && p.relief === 'aucun' ? math.part : null
  // Même chaîne de déformations que ci-dessus, dans l'ordre où le champ les traverse.
  const height: Field = (x, y, z) => {
    if (Math.abs(p.bend) > 0.001) { const c = Math.cos(p.bend * x), s = Math.sin(p.bend * x); const y2 = c * y - s * z; z = s * y + c * z; y = y2 }
    if (Math.abs(p.taper) > 0.001) { const s = clamp(0.05, 3, 1 - p.taper * (y * 0.5)); x /= s; z /= s }
    if (Math.abs(p.twist) > 0.001) { const c = Math.cos(p.twist * y), s = Math.sin(p.twist * y); const x2 = c * x - s * z; z = s * x + c * z; x = x2 }
    if (p.mirror) x = Math.abs(x)
    return tint ? tint(x, y, z) : body(x, y, z) - shell
  }
  const solid = (): Field => {
    let s: Field = shell ? (x, y, z) => outer(x, y, z) - shell : outer
    if (plant) s = plant(s)
    if (foot) { const b = s; s = (x, y, z) => smin(b(x, y, z), foot(x, y, z), 0.012) }
    if (p.open > 0.01 || band) { const b = s; s = (x, y, z) => Math.max(b(x, y, z), y - cutY) }
    if (band) { const b = s; s = (x, y, z) => Math.max(b(x, y, z), base - y) }
    return warp(s)
  }
  // Le creux d'un récipient : sous le bord, en deçà de la paroi (des deux, s'il y en a deux).
  const inset = shell + (two ? gap : 0)
  const cavity: Field | null = shell > 0 && p.open > 0.01 && !band && !flower ? (x, y, z) => Math.max(outer(x, y, z) + inset, y - cutY) : null
  return { field: f, height, solid, cavity }
}
export function organicField(p: OrganicParams, bodyField?: BodyField | null): Field { return organicParts(p, bodyField).field }

/** Field → real, exportable geometry. `onProgress(0→1)` reports meshing progress. */
export function buildOrganic(p: OrganicParams, onProgress?: (t: number) => void, bodyField?: BodyField | null): THREE.BufferGeometry {
  return marchingCubes(organicField(p, bodyField), clamp(24, 160, Math.round(p.res)), ORG_BOUND, 0, onProgress)
}

/** Material + glaze colours + inner light that go with a preset (see organicAI OrgLook). */
export interface PresetLook { material: string; colorA: string; colorB: string; colorC: string; lamp?: boolean }
const PLAIN = { rim: 0, poreGrade: 0, layers: 1, ruffle: 0, foot: 0, reliefSunk: false, cellGutter: 0.24, cellCorner: 1, cellRot: 0, cellGrade: 0, cellStagger: false } as const
const BARE = { ...PLAIN, relief: 'aucun', open: 0, noiseAmp: 0, twist: 0, taper: 0, bend: 0 } as const
const SOLID = { ...PLAIN, pore: 'aucun', shell: 0, mirror: false, open: 0, noiseAmp: 0, twist: 0, taper: 0, bend: 0 } as const
const MATH = { ...PLAIN, pore: 'aucun', relief: 'aucun', shell: 0, mirror: false, open: 0, noiseAmp: 0, twist: 0, taper: 0, bend: 0 } as const

/** Ready-made looks matching the reference imagery. Each one sets EVERY field that matters
 *  to it (through BARE / SOLID), so a preset never inherits leftovers from the previous form. */
export const ORG_PRESETS: { name: string; desc: string; params: Partial<OrganicParams>; look: PresetLook }[] = [
  { name: '🪸 Récif émaillé', desc: 'Goutte couverte de rosettes cannelées — céramique à trois émaux.', params: { ...SOLID, form: 'goutte', relief: 'rosettes', reliefDensity: 0.4, reliefHeight: 0.05, reliefSize: 1, blend: 0.03, noiseAmp: 0.004, noiseFreq: 8, noiseType: 'worley', res: 128 }, look: { material: 'email', colorA: '#2f9c96', colorB: '#f08a3c', colorC: '#17555c' } },
  { name: '🌺 Fleur mécanique', desc: 'Pétales en rubans torsadés qui se referment en boucle, étamines à boules, roue dentée au cœur.', params: { ...SOLID, form: 'fleur', relief: 'aucun', petals: 9, curl: 0.85, stamens: 16, res: 120 }, look: { material: 'matte', colorA: '#d21f3c', colorB: '#c4c8cf', colorC: '#d88cc4' } },
  { name: '♾ Selles de Scherk', desc: 'Quatre selles en anneau, torsion d\'un demi-tour — la sculpture de Séquin et Collins.', params: { ...MATH, form: 'selles', mathN: 4, mathM: 2, mathTwist: 2, mathWidth: 0.6, mathThick: 0.3, res: 132 }, look: { material: 'matte', colorA: '#f1eee8', colorB: '#f1eee8', colorC: '#c9ced6' } },
  { name: '🐒 Selles de singe', desc: 'Cinq selles à trois branches, une seule face : la torsion impaire la referme comme un ruban de Möbius.', params: { ...MATH, form: 'selles', mathN: 5, mathM: 3, mathTwist: 3, mathWidth: 0.8, mathThick: 0.3, res: 140 }, look: { material: 'email', colorA: '#c8794a', colorB: '#e2a476', colorC: '#7a3f2c' } },
  { name: '➰ Ruban de Möbius', desc: 'Une bande, un demi-tour, une seule face et un seul bord.', params: { ...MATH, form: 'mobius', mathN: 1, mathM: 2, mathTwist: 1, mathWidth: 0.75, mathThick: 0.2, res: 128 }, look: { material: 'matte', colorA: '#f07a1a', colorB: '#f39a45', colorC: '#b9530c' } },
  { name: '🔺 Prisme torsadé', desc: 'Anneau de section triangulaire qui tourne d\'un tiers de tour : trois faces qui n\'en font qu\'une.', params: { ...MATH, form: 'mobius', mathN: 1, mathM: 3, mathTwist: 1, mathWidth: 0.7, mathThick: 0.3, res: 128 }, look: { material: 'chrome', colorA: '#d9dde2', colorB: '#eef0f3', colorC: '#7f8791' } },
  { name: '🪢 Nœud de trèfle', desc: 'Nœud torique (2, 3) en tube rond.', params: { ...MATH, form: 'noeud', mathN: 2, mathM: 3, mathTwist: 0, mathWidth: 0.85, mathThick: 1, res: 128 }, look: { material: 'email', colorA: '#2c3f6e', colorB: '#3d5594', colorC: '#161f3a' } },
  { name: '🎗 Ruban sans fin', desc: 'Large bande posée sur une boucle à deux ondes, vrillée d\'un tour : deux faces, deux tons.', params: { ...MATH, form: 'noeud', mathN: 1, mathM: 2, mathTwist: 2, mathWidth: 1, mathThick: 0.12, res: 132 }, look: { material: 'matte', colorA: '#f07a1a', colorB: '#f39a45', colorC: '#d9620f' } },
  { name: '🌀 Gyroïde', desc: 'Surface minimale triplement périodique taillée dans une sphère, une couleur par face.', params: { ...MATH, form: 'gyroide', mathN: 2, mathM: 2, mathTwist: 0, mathWidth: 0.6, mathThick: 0.3, res: 132 }, look: { material: 'email', colorA: '#a9c9b4', colorB: '#dcebdc', colorC: '#4f7f6c' } },
  { name: '🔳 Cellule de Schwarz', desc: 'Une maille de la surface P : une coque à six ouvertures rondes.', params: { ...MATH, form: 'schwarz', mathN: 1, mathM: 2, mathTwist: 0, mathWidth: 0.6, mathThick: 0.4, res: 120 }, look: { material: 'porcelaine', colorA: '#efe9df', colorB: '#fbf8f2', colorC: '#b3a592' } },
  { name: '🔶 Cage dodécaèdre', desc: 'Les trente arêtes du dodécaèdre, en tubes.', params: { ...MATH, form: 'polyedre', mathN: 4, mathM: 2, mathTwist: 0, mathWidth: 0.6, mathThick: 0.3, res: 124 }, look: { material: 'chrome', colorA: '#d9dde2', colorB: '#eef0f3', colorC: '#7f8791' } },
  { name: '🦔 Oursin', desc: 'Corps plein hérissé d\'épines à bout rond.', params: { ...SOLID, form: 'goutte', relief: 'epines', reliefDensity: 0.52, reliefHeight: 0.2, reliefSize: 0.62, blend: 0.08, res: 124 }, look: { material: 'email', colorA: '#e9643a', colorB: '#f4e7c3', colorC: '#8f2f1a' } },
  { name: '🫧 Balanes', desc: 'Dôme creux couvert de tubes ouverts qui traversent la paroi.', params: { ...SOLID, form: 'dome', shell: 0.04, relief: 'polypes', reliefDensity: 0.42, reliefHeight: 0.13, reliefSize: 1, blend: 0.05, res: 124 }, look: { material: 'porcelaine', colorA: '#efe9df', colorB: '#fbf8f2', colorC: '#b3a592' } },
  { name: '🍃 Vase à pétales', desc: 'Écailles imbriquées entraînées par la torsion, haut ouvert.', params: { ...SOLID, form: 'colonne', shell: 0.035, open: 0.1, relief: 'ecailles', reliefDensity: 0.3, reliefHeight: 0.075, reliefSize: 1, twist: 0.9, res: 128 }, look: { material: 'matte', colorA: '#2c3f6e', colorB: '#3d5594', colorC: '#161f3a' } },
  { name: '🐝 Lampe alvéoles', desc: 'Nid d\'abeille percé droit dans une coque fine, éclairé de l\'intérieur.', params: { ...BARE, form: 'ovoide', pore: 'alveoles', poreCount: 9, poreRows: 6, poreSize: 0.24, poreJitter: 0.12, blend: 0.012, shell: 0.03, mirror: false, res: 120 }, look: { material: 'porcelaine', colorA: '#efe9df', colorB: '#fbf8f2', colorC: '#e9d9bd', lamp: true } },
  { name: '💠 Lampe résille', desc: 'Deux familles d\'hélices croisées : des losanges du pied au col.', params: { ...BARE, form: 'gourde', pore: 'resille', poreCount: 9, poreRows: 7, poreSize: 0.22, blend: 0.008, shell: 0.03, mirror: false, res: 124 }, look: { material: 'porcelaine', colorA: '#efe9df', colorB: '#fbf8f2', colorC: '#e9d9bd', lamp: true } },
  { name: '🐚 Gourde cannelée', desc: 'Côtes fines en spirale sur une paroi mince.', params: { ...SOLID, form: 'gourde', shell: 0.03, open: 0.05, relief: 'cannelures', reliefDensity: 0.3, reliefHeight: 0.05, reliefSize: 0.55, twist: 1.3, res: 128 }, look: { material: 'porcelaine', colorA: '#efe9df', colorB: '#fbf8f2', colorC: '#b3a592' } },
  { name: '🧠 Corail cerveau', desc: 'Méandres en relief sur une goutte pleine.', params: { ...SOLID, form: 'goutte', relief: 'meandres', reliefDensity: 0.45, reliefHeight: 0.035, reliefSize: 0.45, res: 132 }, look: { material: 'email', colorA: '#e9643a', colorB: '#7fd0c0', colorC: '#8f2f1a' } },
  { name: '💍 Bracelet cellulaire', desc: 'Bande à deux parois de cellules, décalées en hélice et réunies par leurs lisières.', params: { ...BARE, form: 'anneau', pore: 'alveoles', poreCount: 12, poreRows: 7, poreSize: 0.27, poreJitter: 0.7, blend: 0.012, shell: 0.028, rim: 0.035, layers: 2, layerTwist: 0.8, mirror: false, res: 128 }, look: { material: 'chrome', colorA: '#d9dde2', colorB: '#eef0f3', colorC: '#7f8791' } },
  { name: '🌿 Lampe hyphes', desc: 'Grandes cellules au pied, de plus en plus fines vers le haut, comme un réseau de nervures qui pousse.', params: { ...BARE, form: 'ovoide', pore: 'alveoles', poreCount: 6, poreRows: 4, poreSize: 0.28, poreJitter: 1, poreGrade: 0.55, blend: 0.014, shell: 0.03, rim: 0.05, mirror: false, res: 132 }, look: { material: 'porcelaine', colorA: '#efe9df', colorB: '#fbf8f2', colorC: '#e9d9bd', lamp: true } },
  { name: '🌊 Coupe à volants', desc: 'Coupe dont la paroi part en lobes vers le bord, une vague fine sur la grande.', params: { ...SOLID, form: 'ovoide', relief: 'aucun', shell: 0.03, open: 0.42, ruffle: 0.1, ruffleCount: 7, res: 128 }, look: { material: 'email', colorA: '#a9c9b4', colorB: '#dcebdc', colorC: '#4f7f6c' } },
  { name: '🕸 Cage double', desc: 'Deux résilles emboîtées qui tournent en sens contraire, bord plein en haut et en bas.', params: { ...BARE, form: 'ovoide', pore: 'resille', poreCount: 8, poreRows: 6, poreSize: 0.24, blend: 0.01, shell: 0.028, rim: 0.07, layers: 2, layerTwist: 1.4, open: 0.14, mirror: false, res: 128 }, look: { material: 'matte', colorA: '#c9a8d8', colorB: '#e6d3ee', colorC: '#5a3f70' } },
  { name: '🏮 Lanterne tramée', desc: 'Pastilles percées dans une coque tournée, de plus en plus petites vers le haut, sur un pied.', params: { ...BARE, form: 'profil', profile: [0.3, 0.5, 0.52, 0.34, 0.22, 0.28], pore: 'trame', poreCount: 8, poreRows: 6, cellGutter: 0.22, cellCorner: 1, cellGrade: 0.6, cellStagger: true, blend: 0.008, shell: 0.03, rim: 0.06, open: 0.06, foot: 0.05, mirror: false, res: 124 }, look: { material: 'porcelaine', colorA: '#efe9df', colorB: '#fbf8f2', colorC: '#e9d9bd', lamp: true } },
  { name: '💎 Vase à pointes de diamant', desc: 'Trame de losanges taillés en pointe sur un profil tourné.', params: { ...SOLID, form: 'profil', profile: [0.3, 0.5, 0.52, 0.34, 0.22, 0.28], relief: 'trame', reliefDensity: 0.1, reliefHeight: 0.09, reliefSize: 0, cellGutter: 0.05, cellCorner: 0, cellRot: 45, cellStagger: true, shell: 0.035, open: 0.06, foot: 0.04, res: 128 }, look: { material: 'email', colorA: '#2c3f6e', colorB: '#3d5594', colorC: '#161f3a' } },
  { name: '☕ Gobelet estampé', desc: 'Carreaux gravés en creux sur un gobelet tourné, avec son pied.', params: { ...SOLID, form: 'profil', profile: [0.32, 0.34, 0.36, 0.38, 0.4, 0.42], relief: 'trame', reliefSunk: true, reliefDensity: 0.22, reliefHeight: 0.022, reliefSize: 0.9, cellGutter: 0.3, cellCorner: 0.25, shell: 0.035, open: 0.05, foot: 0.045, footSize: 0.8, res: 128 }, look: { material: 'email', colorA: '#a9c9b4', colorB: '#dcebdc', colorC: '#4f7f6c' } },
  { name: '🥣 Bol sur pied', desc: 'Bol tourné à cannelures creusées, sur un pied annulaire : il se moule en une partie.', params: { ...SOLID, form: 'profil', profile: [0.22, 0.4, 0.5, 0.56, 0.6, 0.62], relief: 'cannelures', reliefSunk: true, reliefDensity: 0.45, reliefHeight: 0.02, reliefSize: 0.5, shell: 0.03, open: 0.3, foot: 0.06, footSize: 0.9, res: 124 }, look: { material: 'email', colorA: '#c8794a', colorB: '#e2a476', colorC: '#7a3f2c' } },
  { name: '🪵 Panneau érodé', desc: 'Dalle pleine creusée de cellules aux bords fondus, comme du bois flotté.', params: { ...BARE, form: 'dalle', pore: 'cellules', latticeFreq: 6, blend: 0.12, shell: 0, mirror: false, res: 124 }, look: { material: 'matte', colorA: '#e9dcc9', colorB: '#f5ecdf', colorC: '#a8916f' } },
  { name: '🪻 Dentelle de veines', desc: 'Réseau de cellules irrégulières percé dans une coque — la corbeille lilas.', params: { ...BARE, form: 'ovoide', pore: 'alveoles', poreCount: 10, poreRows: 8, poreSize: 0.3, poreJitter: 1, blend: 0.02, shell: 0.028, mirror: false, res: 132 }, look: { material: 'matte', colorA: '#c9a8d8', colorB: '#e6d3ee', colorC: '#7d5c93' } },
  { name: '🔷 Vase ajouré (design)', desc: 'Grille régulière à dégradé sur une coque torsadée — le style « design paramétrique ».', params: { ...BARE, form: 'lyre', pore: 'grille', poreCount: 11, poreRows: 7, poreSize: 0.05, blend: 0.012, shell: 0.03, mirror: false, twist: 0.9, taper: 0.1, res: 120 }, look: { material: 'porcelaine', colorA: '#efe9df', colorB: '#fbf8f2', colorC: '#b3a592' } },
  { name: '🫀 Bio-lattice', desc: 'Coque perforée à entretoises épaisses — la référence turquoise.', params: { ...BARE, form: 'lyre', pore: 'boucles', poreRows: 4, poreCount: 6, poreSize: 0.15, poreRadius: 0.42, blend: 0.09, shell: 0.055, mirror: true, res: 96 }, look: { material: 'bio', colorA: '#9fd8d0', colorB: '#c9efe9', colorC: '#3f8f8a' } },
  { name: '🌸 Rosace radiale', desc: 'Symétrie radiale dense, lecture frontale en rosace.', params: { ...BARE, form: 'ovoide', pore: 'boucles', poreRows: 3, poreCount: 8, poreSize: 0.17, poreRadius: 0.46, blend: 0.11, shell: 0.05, mirror: true, twist: 0.3, res: 96 }, look: { material: 'email', colorA: '#a9c9b4', colorB: '#dcebdc', colorC: '#4f7f6c' } },
  { name: '🎗 Ruban chromé', desc: 'Surface pleine torsadée, sans perforation — pour un rendu métal.', params: { ...SOLID, form: 'ruban', relief: 'aucun', twist: 2.4, taper: 0.2, res: 96 }, look: { material: 'chrome', colorA: '#d9dde2', colorB: '#d9dde2', colorC: '#8a9098' } },
  { name: '🧬 Os gyroïde', desc: 'Porosité continue type trabéculaire, imprimable.', params: { ...BARE, form: 'colonne', pore: 'lattice', latticeFreq: 8, blend: 0.04, shell: 0, mirror: false, twist: 0.6, res: 96 }, look: { material: 'matte', colorA: '#efe9df', colorB: '#fbf8f2', colorC: '#b3a592' } },
  { name: '🪨 Corail cellulaire', desc: 'Parois de Voronoï + bruit organique.', params: { ...BARE, form: 'ovoide', pore: 'cellules', latticeFreq: 7, blend: 0.05, shell: 0, mirror: false, noiseAmp: 0.035, noiseFreq: 3, res: 96 }, look: { material: 'clay', colorA: '#c8794a', colorB: '#e2a476', colorC: '#7a3f2c' } },
]
