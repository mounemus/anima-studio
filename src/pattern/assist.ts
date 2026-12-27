/**
 * Assistant de l'atelier Motifs : ce que le modèle peut répondre (`ASSIST_SCHEMA`), le bornage de sa réponse, et
 * l'interprète local par mots-clés quand le modèle est injoignable. Aussi chargé par la route `api/pattern.ts` : rien du navigateur ici.
 */
import { CREATURES, DECORS, DEFAUTS, DEFORMS, PALETTES, STYLES, SYMS, crosses, sanitise, type Params, type Sym } from './motifs'

const P = PALETTES
/** Planches de départ : elles repartent des réglages par défaut et gardent seulement le format du panneau. */
export const PLANCHES: [string, unknown][] = [
  ['Rubans en fête', {}],
  ['Rubans doublés', { module: 60, brins: 2, epais: 0.6 }],
  ['Nœuds', { module: 58, brins: 2, croix: 0.5, epais: 0.7, seed: 21 }],
  ['Vagues carrées', { style: 'carres', module: 60, brins: 3, epais: 0.7, seed: 3 }],
  ['Labyrinthe', { style: 'labyrinthe', module: 26 }],
  ['Vannerie', { style: 'vannerie', module: 46, niveaux: 3, ...P.Cuivre }],
  ['Méandres', { style: 'meandres', module: 44, epais: 0.6, desordre: 0.1, coupes: 0, contour: 0, seed: 4, ...P.Sauge }],
  ['Formes découpées', { style: 'meandres', module: 70, epais: 0.68, desordre: 0.35, coupes: 0.4, contour: 0, seed: 12, ...P.Atelier }],
  ['Taches d’encre', { style: 'meandres', module: 44, epais: 0.7, desordre: 0.2, coupes: 0.45, contour: 0, seed: 9, ...P.Encre, fond: '#ffffff', couleurs: ['#0b0b0d'] }],
  ['Lagon', { style: 'meandres', module: 74, epais: 0.5, desordre: 0.9, coupes: 0.15, decor: 'pois', contour: 0, seed: 5, fond: '#ffffff', trait: '#0b6b52', couleurs: ['#12b18d'] }],
  ['Terrazzo', { style: 'galets', module: 100, jeu: 0.06, desordre: 0.9, decor: 'lisere', contour: 0, seed: 3, ...P.Terrazzo }],
  ['Galets quadrillés', { style: 'galets', module: 100, jeu: 0.03, desordre: 0.75, decor: 'grille', contour: 0, seed: 8, fond: '#fffdf8', trait: '#5b4a55', couleurs: ['#45897f', '#7e9b62', '#d95a4f', '#f9b84a', '#a32a17', '#c99f88'] }],
  ['Agates', { style: 'galets', module: 110, jeu: 0.08, desordre: 0.5, brins: 5, contour: 0, seed: 2, ...P.Menthe, couleurs: ['#bff0d4', '#3fa796', '#f5c26b', '#e8694f'] }],
  ['Triades en Y', { style: 'triades', module: 40, jeu: 0.17, contour: 3, ...P.Encre }],
  ['Barres tournantes', { style: 'briques', module: 34, contour: 4, jeu: 0.12, ...P.Encre }],
  ['Cubes lamés', { style: 'cubes', module: 50, niveaux: 4, ...P.Menthe }],
  ['Empilement', { style: 'empilement', module: 40, ...P['Nuit et jour'] }],
  ['Triangles impossibles', { style: 'tribar', module: 24, ...P.Gravure, fond: '#1d1a17', couleurs: ['#f2ead8', '#c8553d', '#8f8472'] }],
  ['Vol d’oiseaux', { style: 'creature', module: 110, creature: CREATURES.Oiseau, ...P['Nuit et jour'], couleurs: ['#f4f1e6', '#26304f'] }],
  ['Banc de poissons', { style: 'creature', module: 110, creature: CREATURES.Poisson, ...P.Riso }],
  ['Chats', { style: 'creature', module: 120, creature: CREATURES.Chat, fond: '#141414', trait: '#141414', couleurs: ['#f6e7c8', '#26304f'] }],
  ['Tortues', { style: 'creature', module: 70, creature: CREATURES.Tortue, ...P['Lézards'] }],
  ['Cocottes', { style: 'creature', module: 120, creature: CREATURES.Cocotte, ...P.Cuivre }],
  ['Danseurs', { style: 'creature', module: 90, creature: CREATURES.Danseur, ...P.Gravure }],
  ['Métamorphose', { style: 'creature', module: 50, creature: CREATURES.Oiseau, morphe: 'x', contour: 1, ...P.Gravure }],
  ['Éclosion', { style: 'creature', module: 38, creature: CREATURES.Tortue, morphe: 'centre', contour: 1, ...P['Lézards'] }],
  ['Limite du cercle', { style: 'limite', contour: 2.5, ...P['Lézards'] }],
  ['Triangles limites', { style: 'limite', figure: 'triangles', hp: 7, hq: 3, contour: 0, ...P.Gravure }],
  ['Spirale de tortues', { style: 'creature', creature: CREATURES.Tortue, deform: 'spirale', tours: 5, bras: 1, contour: 2, ...P['Lézards'] }],
  ['Rosace de cubes', { style: 'cubes', deform: 'spirale', tours: 9, bras: 2, contour: 2, ...P['Nuit et jour'] }],
  ['Triskel impossible', { style: 'tribar', deform: 'spirale', tours: 3, bras: 1, contour: 2, ...P.Riso, fond: '#1d3557' }],
  ['Bulle', { style: 'damier', deform: 'bulle', module: 36, force: 0.9, contour: 0, ...P.Gravure }],
  ['Houle', { style: 'damier', deform: 'vague', module: 26, force: 0.8, contour: 0, ...P.Encre, couleurs: ['#ffffff', '#0b0b0d'] }],
  ['Pied-de-poule', { style: 'poule', module: 22, contour: 0, ...P.Gravure }],
  ['Écailles', { style: 'ecailles', module: 52, niveaux: 4, ...P.Riso }],
  ['Feuille de chanvre', { style: 'asanoha', module: 110, ...P.Menthe }],
  ['Hexagones gigognes', { style: 'gigognes', module: 60, niveaux: 5, contour: 0, ...P.Cuivre }],
  ['Chevrons', { style: 'chevrons', module: 60, niveaux: 3, contour: 0, ...P.Riso }],
]
export const planche = (o: unknown, format?: Params) => sanitise({ ...(o as object), ...(format ? { largeur: format.largeur, hauteur: format.hauteur } : {}) }, DEFAUTS)


/** Réglages chiffrés que le modèle peut changer (bornés ensuite par `sanitise`). */
export const NOMS = ['module', 'rotation', 'contour', 'epais', 'brins', 'melange', 'croix', 'coupes', 'desordre', 'niveaux', 'jeu', 'hp', 'hq', 'force', 'tours', 'bras', 'seed'] as const
const obj = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })
const list = (items: unknown) => ({ type: 'array', items }), num = { type: 'number' }, str = { type: 'string' }
// Les sorties structurées refusent bornes et tailles de listes : elles sont dites dans la consigne et tenues par `applyAssist`.
export const ASSIST_SCHEMA = obj({
  style: { type: 'string', enum: Object.keys(STYLES) },
  reglages: list(obj({ nom: { type: 'string', enum: [...NOMS] }, valeur: num })),
  deform: { type: 'string', enum: [...DEFORMS] }, morphe: { type: 'string', enum: ['non', 'x', 'y', 'centre'] }, figure: { type: 'string', enum: ['poissons', 'triangles'] }, decor: { type: 'string', enum: [...DECORS] },
  fond: str, trait: str, couleurs: list(str),
  creature: { type: 'string', enum: ['actuelle', 'nouvelle', ...Object.keys(CREATURES)] },
  dessin: obj({ sym: { type: 'string', enum: [...SYMS] }, lisse: { type: 'boolean' }, bords: list(list(obj({ u: num, v: num }))), yeux: list(obj({ x: num, y: num })) }),
  explication: str, conseil: str,
})
export interface Assist { params: Params; explication: string; conseil: string }

/** Applique la réponse du modèle aux réglages en place ; null si elle est inexploitable. */
export function applyAssist(x: unknown, cur: Params): Assist | null {
  if (!x || typeof x !== 'object') return null
  const o = x as Record<string, unknown>, patch: Record<string, unknown> = { style: o.style, deform: o.deform, morphe: o.morphe, figure: o.figure, decor: o.decor, fond: o.fond, trait: o.trait, couleurs: o.couleurs }
  if (typeof o.style !== 'string' || !Object.hasOwn(STYLES, o.style)) return null
  for (const q of Array.isArray(o.reglages) ? o.reglages : []) if (q && NOMS.includes(q.nom)) patch[q.nom] = q.valeur
  let conseil = typeof o.conseil === 'string' ? o.conseil.slice(0, 400) : ''
  if (o.creature === 'nouvelle') {
    const d = (o.dessin ?? {}) as { sym?: Sym; lisse?: boolean; bords?: unknown; yeux?: unknown }, arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((q) => q && typeof q === 'object') : [])
    if (d.sym && SYMS.includes(d.sym)) {
      const raw = { sym: d.sym, lisse: d.lisse, bords: (Array.isArray(d.bords) ? d.bords : []).map((l) => arr(l).map((q) => [q.u, q.v])), yeux: arr(d.yeux).map((q) => [q.x, q.y, d.sym === 'tiers' ? 0.06 : 0.04]), traits: [] }
      let c = sanitise({ creature: raw }, cur).creature
      // Une figure dont les bords se croisent n'est plus un pavage : on aplatit jusqu'à ce qu'elle tienne.
      for (let k = 0; k < 6 && crosses(c); k++) c = { ...c, bords: c.bords.map((l) => l.map(([u, v]) => [u, v * 0.8] as [number, number])) }
      if (!crosses(c)) patch.creature = c
      else conseil = `La figure dessinée par le modèle se croisait : figure précédente gardée. ${conseil}`
    }
  } else if (typeof o.creature === 'string' && Object.hasOwn(CREATURES, o.creature)) patch.creature = CREATURES[o.creature]
  return { params: sanitise(patch, cur), explication: typeof o.explication === 'string' ? o.explication.slice(0, 600) : '', conseil }
}

export const plain = (t: string) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/œ/g, 'oe')
const MOTS: [string, string][] = [
  ['chat|matou|felin', 'Chats'], ['spirale? de tortue', 'Spirale de tortues'], ['tortue|lezard|reptile', 'Tortues'], ['oiseau|vol d|hirondelle', 'Vol d’oiseaux'], ['poisson', 'Banc de poissons'], ['cocotte|pajarita|nasride', 'Cocottes'], ['danseur|personnage|bonhomme', 'Danseurs'],
  ['metamorphos|transform', 'Métamorphose'], ['cercle|poincare|hyperbol', 'Limite du cercle'], ['impossible|penrose|tribar', 'Triangles impossibles'], ['triade|en y|tripode', 'Triades en Y'], ['barre|brique', 'Barres tournantes'],
  ['empil|escalier|ville', 'Empilement'], ['cube|isometri', 'Cubes lamés'], ['noeud|celt|entrelac', 'Nœuds'], ['labyrinth', 'Labyrinthe'], ['vanner|tress|panier|osier', 'Vannerie'], ['bulle|sphere|vasarely|op.?art', 'Bulle'], ['houle|vague|ondul', 'Houle'],
  ['galet|caillou|terrazzo', 'Terrazzo'], ['agate', 'Agates'], ['tache', 'Taches d’encre'], ['decoup|matisse', 'Formes découpées'], ['blob|meandre|organique|amibe|turing', 'Méandres'],
  ['pied.de.poule|tissu', 'Pied-de-poule'], ['ecaille|seigaiha|sirene', 'Écailles'], ['chanvre|asanoha|japon|etoile', 'Feuille de chanvre'], ['hexagon|alveol|miel', 'Hexagones gigognes'], ['chevron|zigzag', 'Chevrons'], ['damier|echec', 'Bulle'], ['ruban|truchet|courbe|serpent', 'Rubans en fête'],
]
const TEINTES: [string, string][] = [['noir et blanc|noir|encre', 'Encre'], ['gravure|sepia|escher', 'Gravure'], ['multicolore|color|fete', 'Fête'], ['bleu|nuit', 'Nuit et jour'], ['cuivre|orange|bois|terre|marron', 'Cuivre'], ['vif|pop|riso|primaire', 'Riso'], ['menthe|vert|turquoise', 'Menthe']]
/** Sans modèle : la planche et la palette que les mots désignent. Ne lit pas les images. */
export function localAssist(texte: string, cur: Params): Assist | null {
  const t = plain(texte), find = (l: [string, string][]) => l.find(([m]) => new RegExp(`(^|[^a-z])(${m})`).test(t))?.[1]
  const nom = find(MOTS), teinte = find(TEINTES), spirale = /(^|[^a-z])spiral/.test(t), fin = /(^|[^a-z])(fin|petit|dense|serre)/.test(t), gros = /(^|[^a-z])(gros|grand|large)/.test(t)
  if (!nom && !teinte && !spirale && !fin && !gros) return null
  let p = nom ? planche(PLANCHES.find(([n]) => n === nom)![1], cur) : cur
  if (teinte) { const q = PALETTES[teinte]; p = { ...p, ...q, couleurs: teinte === 'Encre' && !['triades', 'briques'].includes(p.style) ? ['#ffffff', '#0b0b0d', '#8a8a92'] : q.couleurs } }
  if (spirale && p.style !== 'limite') p = { ...p, deform: 'spirale', morphe: 'non' }
  if (fin !== gros) p = { ...p, module: p.module * (fin ? 0.6 : 1.6), tours: Math.round(p.tours * (fin ? 1.6 : 0.7)) }
  return { params: sanitise(p, cur), explication: `Mots reconnus : ${[nom, teinte && `palette ${teinte}`, spirale && 'spirale', fin && 'plus fin', gros && 'plus gros'].filter(Boolean).join(', ')}.`, conseil: '' }
}

/** Demande au modèle ; rejette avec un message lisible (pas de session, pas de clé, hors ligne). */
export async function askAssist(prompt: string, image: string | null, cur: Params): Promise<Assist> {
  let r: Response
  try { r = await fetch('/api/pattern', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt, image, state: cur }) }) } catch { throw new Error('serveur injoignable') }
  // La réponse reste ouverte pendant le calcul : des espaces, puis le JSON.
  let body: { error?: string; answer?: unknown } | null = null
  try { body = JSON.parse(await r.text()) } catch { /* page d'erreur, ou route absente en local */ }
  if (!r.ok || !body || body.error) throw new Error(r.status === 401 ? 'session du studio fermée (se reconnecter)' : body?.error || `erreur ${r.status}`)
  const a = applyAssist(body.answer, cur); if (!a) throw new Error('réponse du modèle inexploitable')
  return a
}
