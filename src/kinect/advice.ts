/**
 * Kinect — assistant du scan : ce que le modèle (route `/api/scan`) répond quand on lui montre un scan,
 * et ce qu'on en garde. Le modèle reconnaît l'objet, dit ce qui manque et choisit une recette de finition ;
 * tout ce qu'il renvoie est borné ici avant de servir. Sans modèle joignable, `localAdvice` propose une
 * recette d'après les seules mesures, sans rien reconnaître.
 */
import { RECIPE_DEFAULTS, type MeshStats, type Recipe } from './refine'

export interface Advice {
  nom: string; categorie: string; description: string
  confiance: number                                   // 0 à 1
  symetrie: 'aucune' | 'gauche-droite' | 'revolution'
  manque: string                                      // ce que le scan n'a pas saisi
  conseil: string                                     // comment refaire un meilleur scan
  recette: Recipe
}

/** Schéma imposé au modèle (sortie structurée). */
export const ADVICE_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['nom', 'categorie', 'description', 'confiance', 'symetrie', 'manque', 'conseil', 'recette'],
  properties: {
    nom: { type: 'string' }, categorie: { type: 'string' }, description: { type: 'string' }, confiance: { type: 'number' },
    symetrie: { type: 'string', enum: ['aucune', 'gauche-droite', 'revolution'] },
    manque: { type: 'string' }, conseil: { type: 'string' },
    recette: {
      type: 'object', additionalProperties: false, required: ['support', 'debris', 'smooth', 'holes', 'target'],
      properties: { support: { type: 'boolean' }, debris: { type: 'boolean' }, smooth: { type: 'integer' }, holes: { type: 'string', enum: ['aucun', 'petits', 'tous'] }, target: { type: 'integer' } },
    },
  },
} as const

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')
const HOLES = ['aucun', 'petits', 'tous'] as const, SYM = ['aucune', 'gauche-droite', 'revolution'] as const

export function sanitizeRecipe(raw: unknown): Recipe {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d)
  const target = num(r.target, 0, 2_000_000, RECIPE_DEFAULTS.target)
  return {
    support: typeof r.support === 'boolean' ? r.support : RECIPE_DEFAULTS.support,
    debris: typeof r.debris === 'boolean' ? r.debris : RECIPE_DEFAULTS.debris,
    smooth: num(r.smooth, 0, 3, RECIPE_DEFAULTS.smooth),
    holes: HOLES.includes(r.holes as never) ? (r.holes as Recipe['holes']) : RECIPE_DEFAULTS.holes,
    target: target > 0 && target < 2000 ? 2000 : target,   // en dessous, il ne reste plus d'objet
  }
}

/** Réponse du modèle -> avis utilisable, ou `null` si elle ne nomme rien. */
export function sanitizeAdvice(raw: unknown): Advice | null {
  if (!raw || typeof raw !== 'object') return null
  const a = raw as Record<string, unknown>, nom = text(a.nom, 80)
  if (!nom) return null
  return {
    nom, categorie: text(a.categorie, 60), description: text(a.description, 400),
    confiance: typeof a.confiance === 'number' && Number.isFinite(a.confiance) ? Math.max(0, Math.min(1, a.confiance)) : 0.5,
    symetrie: SYM.includes(a.symetrie as never) ? (a.symetrie as Advice['symetrie']) : 'aucune',
    manque: text(a.manque, 400), conseil: text(a.conseil, 400), recette: sanitizeRecipe(a.recette),
  }
}

/** Recette d'après les seules mesures : aucune reconnaissance. */
export function localAdvice(s: MeshStats): Recipe {
  return { support: false, debris: s.pieces > 1, smooth: 1, holes: s.holes ? 'petits' : 'aucun', target: s.triangles > 300_000 ? 150_000 : 0 }
}

/** Montre le scan au modèle. Rejette avec un message lisible si la route ne répond pas (pas de session, pas de clé, hors ligne). */
/** D'où vient le scan, quand ce n'est pas le Kinect : le modèle ne lit pas ses défauts de la même façon. */
export type Origin = 'photogrammetrie' | 'silhouettes'
export async function askAdvice(jpegBase64: string, stats: MeshStats, around: boolean, origine?: Origin): Promise<Advice> {
  let r: Response
  try {
    r = await fetch('/api/scan', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ image: jpegBase64, stats, around, origine }) })
  } catch { throw new Error('serveur injoignable') }
  const body = await r.json().catch(() => null) as { error?: string; advice?: unknown } | null
  if (!r.ok) throw new Error(r.status === 401 ? 'session du studio fermée (se reconnecter)' : body?.error || `erreur ${r.status}`)
  const a = sanitizeAdvice(body?.advice)
  if (!a) throw new Error('réponse du modèle inexploitable')
  return a
}
