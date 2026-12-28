/** Réglages de chaque outil de sculpture : chacun garde les siens, dans ce navigateur. */
import { SPECS, type AlphaT, type Brush } from './clay'
import type { AlphaKind } from './clayKit'
import type { VdmKind } from './vdm'

export type FallKind = 'outil' | 'dome' | 'doux' | 'plein' | 'plat' | 'lineaire' | 'pointe' | 'anneau' | 'perso'
export interface ToolSet {
  size: number; force: number; neg: boolean
  space: 'ecran' | 'objet'                       // rayon en pixels, ou fixe par rapport à l'objet
  mode: 'points' | 'rouler' | 'rayon' | 'force'  // touches, motif déroulé, une touche dont on tire la taille ou la force
  gap: number; even: boolean                     // espacement des touches (part du rayon), force compensée
  rope: number; smooth: number                   // corde (px) et lissage du geste
  vdm: VdmKind; alpha: AlphaKind; at: AlphaT; spin: number     // motif, placement, rotation au hasard
  fall: FallKind; pts: number[]; shift: number; cyl: boolean
  flat: boolean; front: boolean; linked: boolean; dyn: boolean; mask: boolean; stay: boolean; auto: number; normR: number; posR: number; lock: boolean
  pForce: number; pSize: number; pCurve: number  // pression du stylet (ou de la pince)
  k: number[]
}
const BASE: ToolSet = {
  size: 60, force: 0.5, neg: false, space: 'ecran', mode: 'points', gap: 0.16, even: false, rope: 0, smooth: 0,
  vdm: 'corne', alpha: 'aucun', at: { scale: 1, rot: 0, flip: false, inv: false, tile: 1, proj: 'surface' }, spin: 0,
  fall: 'outil', pts: [1, 0.85, 0.5, 0.15, 0], shift: 0, cyl: false, flat: false, front: false, linked: false, dyn: true, mask: true, stay: false, auto: 0, normR: 0.6, posR: 0.6, lock: false, pForce: 1, pSize: 0, pCurve: 1, k: [],
}
const OWN: Record<string, Partial<ToolSet>> = {
  vdm: { mode: 'rayon', force: 1, front: true, size: 50 }, tampon: { mode: 'rayon', alpha: 'etoile', force: 0.8, front: true }, etirer: { gap: 0.1 }, pousser: { gap: 0.1 }, deplacer: { size: 90, force: 0.75 }, elastique: { size: 90, force: 0.75 },
  masque: { force: 0.8 }, peindre: { force: 0.8 }, pli: { size: 36 }, pincer: { size: 36 }, cacher: { front: true, force: 1 }, groupe: { front: true, force: 1 }, tube: { size: 14 }, gommer: { force: 0.8 },
}
export type Sets = Record<string, Partial<ToolSet>>
export const origin = (tool: string): ToolSet => ({ ...BASE, ...OWN[tool], at: { ...BASE.at }, k: (SPECS[tool as Brush] ?? []).map((s) => s.def) })
export const setOf = (sets: Sets, tool: string): ToolSet => { const d = origin(tool), s = sets[tool]; return s ? { ...d, ...s, at: { ...d.at, ...s.at }, k: d.k.map((v, i) => s.k?.[i] ?? v) } : d }

const KEY = 'digiart:sculpt:outils'
export function loadSets(): Sets {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, Record<string, unknown>>, out: Sets = {}
    // Ce qui n'a pas le type attendu est laissé de côté : un réglage abîmé ne bloque pas l'outil.
    for (const t of Object.keys(raw)) { const d = origin(t) as unknown as Record<string, unknown>, o: Record<string, unknown> = {}; for (const k of Object.keys(d)) { const v = raw[t]?.[k]; if (v !== undefined && v !== null && typeof v === typeof d[k] && Array.isArray(v) === Array.isArray(d[k]) && (typeof v !== 'number' || Number.isFinite(v))) o[k] = v } if (o.alpha === 'image') delete o.alpha; if (o.vdm === 'image') delete o.vdm; out[t] = o as Partial<ToolSet> }
    return out
  } catch { return {} }
}
export const saveSets = (s: Sets) => { try { localStorage.setItem(KEY, JSON.stringify(s)) } catch { /* stockage indisponible */ } }

export const FALLS: { kind: FallKind; label: string }[] = [{ kind: 'outil', label: 'Outil' }, { kind: 'dome', label: 'Dôme' }, { kind: 'doux', label: 'Doux' }, { kind: 'plein', label: 'Plein' }, { kind: 'plat', label: 'Plat' }, { kind: 'lineaire', label: 'Cône' }, { kind: 'pointe', label: 'Pointe' }, { kind: 'anneau', label: 'Anneau' }, { kind: 'perso', label: 'Dessiné' }]
/** Hauteur du profil à la distance `u` du centre (0) au bord (1). */
export function height(s: Pick<ToolSet, 'fall' | 'pts' | 'shift'>, u: number): number {
  const x = Math.max(0, Math.min(1, u)) ** (2 ** (s.shift * 2))
  switch (s.fall) {
    case 'dome': return Math.sqrt(1 - x * x)
    case 'doux': return (1 - x) * (1 - x) * (1 + 2 * x)
    case 'plein': return 1 - x * x * x
    case 'plat': return x < 0.9 ? 1 : (1 - x) * 10
    case 'lineaire': return 1 - x
    case 'pointe': return (1 - x) ** 3
    case 'anneau': return Math.max(0, 1 - ((x - 0.7) / 0.28) ** 2)
    case 'perso': { const n = s.pts.length - 1, p = Math.min(0.99999, x) * n, i = p | 0, t = p - i, e = t * t * (3 - 2 * t); return Math.max(0, Math.min(1, s.pts[i] + (s.pts[i + 1] - s.pts[i]) * e)) }
    default: return (1 - x * x) ** 2
  }
}
let last = '', lut: Float32Array | null = null
export function fallOf(s: ToolSet): Float32Array | null {
  if (s.fall === 'outil' && !s.shift) return null
  const key = `${s.fall}|${s.shift}|${s.pts.join()}`
  if (key !== last) { last = key; lut = Float32Array.from({ length: 65 }, (_, i) => height(s, i / 64)) }
  return lut
}
/** Pression 0..1 (`null` : souris) → part de force ou de taille, 1 à mi-pression. */
export const pressed = (p: number | null, amount: number, gamma: number) => (p === null ? 1 : 1 - amount + amount * Math.min(1.8, 2 * Math.max(0.01, p) ** gamma))
