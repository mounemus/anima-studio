/**
 * UbJewel — assistant : une description (et une image) deviennent des réglages. Le modèle ne modèle rien : il choisit
 * parmi les réglages de l'atelier, qui les borne (`sanitise`) et calcule toute la géométrie. Sans modèle joignable,
 * un interprète local lit quelques mots-clés, et le dit.
 */
import { BELIERES, BIJOUX, CADRES, COMPOS, DEFAUTS, FINIS, FONDS, METAUX, PONTS, SECTIONS, SERTIS, SUPPORTS, TRESSES, ranges, sanitise, type Params } from './model'
import { GEMMES, TAILLES } from './gems'

/** Polices proposées : libres, servies par Google Fonts à la demande. Les styles sont des interprétations. */
export const POLICES: { css: string; nom: string; g?: string }[] = [
  { css: 'Amiri', nom: 'Naskh classique — Amiri', g: 'Amiri:wght@400;700' }, { css: 'Scheherazade New', nom: 'Naskh ample — Scheherazade', g: 'Scheherazade+New:wght@400;700' },
  { css: 'Aref Ruqaa', nom: 'Ruqʿah — Aref Ruqaa', g: 'Aref+Ruqaa:wght@400;700' }, { css: 'Noto Nastaliq Urdu', nom: 'Nastaliq — Noto Nastaliq', g: 'Noto+Nastaliq+Urdu' }, { css: 'Gulzar', nom: 'Nastaliq souple — Gulzar', g: 'Gulzar' },
  { css: 'Reem Kufi', nom: 'Koufi — Reem Kufi', g: 'Reem+Kufi:wght@400;700' }, { css: 'Noto Kufi Arabic', nom: 'Koufi gras — Noto Kufi', g: 'Noto+Kufi+Arabic:wght@400;700' }, { css: 'Kufam', nom: 'Koufi contemporain — Kufam', g: 'Kufam:wght@400;700' },
  { css: 'Katibeh', nom: 'Geste rapide — Katibeh', g: 'Katibeh' }, { css: 'Rakkas', nom: 'Affiche — Rakkas', g: 'Rakkas' }, { css: 'Lemonada', nom: 'Contemporain rond — Lemonada', g: 'Lemonada:wght@400;600' }, { css: 'El Messiri', nom: 'Contemporain — El Messiri', g: 'El+Messiri:wght@400;600' },
  { css: 'Great Vibes', nom: 'Latin, cursive — Great Vibes', g: 'Great+Vibes' }, { css: 'Pacifico', nom: 'Latin, pinceau — Pacifico', g: 'Pacifico' },
]

const keys = (o: object) => Object.keys(o)
const LISTES: Record<string, string[]> = { comp: keys(COMPOS), section: keys(SECTIONS), tresse: keys(TRESSES), pont: keys(PONTS), bijou: keys(BIJOUX), cadre: keys(CADRES), fond: keys(FONDS), beliere: keys(BELIERES), support: keys(SUPPORTS), pierre: keys(TAILLES), gemme: keys(GEMMES), serti: keys(SERTIS), metal: keys(METAUX), fini: keys(FINIS), police: POLICES.map((f) => f.css) }
const props: Record<string, unknown> = { texte: { type: 'string' }, gravure: { type: 'string' }, points: { type: 'boolean' }, metal2: { type: 'string', enum: ['', ...keys(METAUX)] } }
for (const k of Object.keys(ranges)) props[k] = { type: 'number' }
for (const [k, v] of Object.entries(LISTES)) props[k] = { type: 'string', enum: v }
export const ASSIST_SCHEMA = { type: 'object', additionalProperties: false, required: ['reglages', 'explication', 'conseil'], properties: { reglages: { type: 'object', additionalProperties: false, properties: props }, explication: { type: 'string' }, conseil: { type: 'string' } } }

export interface Assist { p: Params; explication: string; conseil: string; source: 'modele' | 'local' }
export function applyAssist(raw: unknown, prev: Params): Assist | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (!r.reglages || typeof r.reglages !== 'object') return null
  const s = (v: unknown) => (typeof v === 'string' ? v.replace(/[<>]/g, '').slice(0, 500) : '')
  return { p: sanitise(r.reglages, prev), explication: s(r.explication), conseil: s(r.conseil), source: 'modele' }
}

const word = (t: string, re: string) => new RegExp(`(^|[^\\p{L}])(${re})(?![\\p{L}])`, 'iu').test(t)
/** Interprète local : ne lit que des mots-clés. Sans mot reconnu, il ne change rien. */
export function localAssist(text: string, prev: Params): Assist {
  const t = text.toLowerCase(), o: Partial<Params> = {}, got: string[] = [], hit = (s: string) => got.push(s)
  const ar = /[؀-ۿ][؀-ۿ\sً-ْ]*/.exec(text); if (ar) { o.texte = ar[0].trim(); hit('le texte arabe') }
  for (const [k, re, nom] of [['bague', 'bagues?|alliances?|chevali[èe]res?|anneaux?', 'bague'], ['bracelet', 'bracelets?|joncs?|manchettes?', 'bracelet'], ['boucles', "boucles?( d'oreilles?)?|cr[ée]oles?|pendants d'oreilles?", "boucles d'oreilles"], ['collier', 'colliers?', 'collier'], ['cles', 'porte-?cl[ée]s?', 'porte-clés'], ['pendentif', 'pendentifs?|m[ée]daillons?', 'pendentif']] as const) if (word(t, re)) { o.bijou = k; hit(nom); break }
  for (const [k, re, nom] of [['broche', 'broches?|[ée]pingles?', 'broche'], ['manchettes', 'boutons? de manchettes?', 'boutons de manchette'], ['peigne', 'peignes?', 'peigne à cheveux']] as const) if (word(t, re)) { o.bijou = k; hit(nom); break }
  for (const [k, re, nom] of [['cellules', 'cellul\\w*|vorono[iï]|alv[ée]ol\\w*|nid d.abeilles?', 'motif cellulaire'], ['veines', 'nervur\\w*|veines?|feuilles?|hyphes?', 'nervures'], ['corail', 'coraux|corail|ramifi\\w*|branches?|dendrit\\w*|arbres?', 'corail ramifié'], ['labyrinthe', 'labyrinthes?|r[ée]action|turing|m[ée]andres?', 'labyrinthe'], ['spirales', 'tournesol|phyllotax\\w*|spirales crois[ée]es', 'spirales croisées'], ['ondes', 'ondes?|vagues?|feston\\w*', 'ondes']] as const) if (word(t, re)) { o.source = k; o.points = false; o.comp = 'ligne'; o.tresse = k === 'spirales' || k === 'ondes' ? 'tresse' : 'fusion'; hit(nom); break }
  if (word(t, 'm[ée]daillons?|cercle|rond|circulaire')) { o.cadre = 'cercle'; if (o.bijou !== 'bague' && o.bijou !== 'bracelet') { o.comp = 'cercle'; hit('médaillon en cercle') } }
  if (word(t, 'miroir|muthanna|sym[ée]trique')) { o.comp = 'miroir'; hit('en miroir') } else if (word(t, 'rosace|[ée]toile')) { o.comp = 'rosace'; hit('en rosace') } else if (word(t, 'spirale')) { o.comp = 'spirale'; hit('en spirale') } else if (word(t, 'arc|arche')) { o.comp = 'arc'; hit('en arc') }
  if (word(t, 'tress[ée]e?s?|entrelac[ée]?s?|nou[ée]e?s?')) { o.tresse = 'tresse'; o.leve = 0.9; hit('croisements tressés') } else if (word(t, 'fusionn[ée]e?s?|lisse|d\'un bloc')) { o.tresse = 'fusion'; hit('croisements fusionnés') }
  if (word(t, 'grav[ée]e?s?|gravure')) { o.support = 'grave'; hit('gravé') } else if (word(t, 'ajour[ée]e?s?|dentelle|moucharabieh')) { o.support = 'ajoure'; o.fond = 'girih'; hit('ajouré') } else if (word(t, 'relief|bandeau')) { o.support = 'bandeau'; hit('en relief sur bandeau') }
  if (word(t, 'rubans?|plats?')) { o.section = 'plat'; hit('rubans plats') } else if (word(t, 'fils?|ronds?')) { o.section = 'fil'; hit('fil rond') } else if (word(t, 'ar[êe]tes?|facett[ée]s?')) { o.section = 'arete'; hit('à arête') } else if (word(t, 'bomb[ée]e?s?')) { o.section = 'bombe'; hit('bombé') }
  for (const [k, re, nom] of [['rose18', 'or rose', 'or rose'], ['gris18', 'or (blanc|gris)', 'or blanc'], ['or22', '22 ?(carats?|ct|k)', 'or 22 ct'], ['or14', '14 ?(carats?|ct|k)', 'or 14 ct'], ['or9', '9 ?(carats?|ct|k)', 'or 9 ct'], ['or18', 'or( jaune)?|18 ?(carats?|ct|k)|dor[ée]e?', 'or jaune 18 ct'], ['argent', 'argent', 'argent 925'], ['platine', 'platine', 'platine'], ['titane', 'titane', 'titane'], ['laiton', 'laiton', 'laiton'], ['bronze', 'bronze', 'bronze'], ['acier', 'acier|inox', 'acier']] as const) if (word(t, re)) { o.metal = k; hit(nom); break }
  for (const [k, re] of [['satine', 'satin[ée]e?s?|mat'], ['brosse', 'bross[ée]e?s?'], ['sable', 'sabl[ée]e?s?'], ['poli', 'poli|miroir|brillant']] as const) if (word(t, re)) { o.fini = k; hit(`fini ${k}`); break }
  for (const [k, g] of Object.entries(GEMMES)) if (word(t, g.nom.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '.') + 's?')) { o.gemme = k; o.points = true; hit(g.nom.toLowerCase()); break }
  if (word(t, 'pav[ée]e?s?|pavage')) { o.paves = 9; hit('pavage') }
  if (word(t, 'griffes?')) { o.serti = 'griffes'; hit('serti griffes') } else if (word(t, 'clos')) { o.serti = 'clos'; hit('serti clos') } else if (word(t, 'grains?')) { o.serti = 'grain'; hit('serti grains') }
  for (const f of POLICES) { const cle = f.nom.split(/[ ,—]/)[0].toLowerCase().normalize('NFD').replace(/[^a-z]/g, ''); if (cle.length > 3 && word(t.normalize('NFD').replace(/[\u0300-\u036fʿ]/g, ''), cle)) { o.police = f.css; hit(`style ${cle}`); break } }
  const mm = /(\d+(?:[.,]\d+)?)\s*mm/.exec(t); if (mm) { o.taille = Number(mm[1].replace(',', '.')); hit(`${mm[1]} mm`) }
  if (word(t, 'fin|fine|d[ée]licate?|l[ée]g[èe]re?')) { o.largeur = 0.75; o.epaisseur = 1.2; hit('fin') } else if (word(t, '[ée]pais|massif|massive|g[ée]n[ée]reux')) { o.largeur = 1.3; o.epaisseur = 2.4; hit('épais') }
  return { p: sanitise(o, prev), explication: got.length ? `Compris sans modèle (mots-clés seulement) : ${got.join(', ')}.` : 'Sans modèle joignable, je ne lis que quelques mots-clés et je n’en ai reconnu aucun : rien n’a changé.', conseil: '', source: 'local' }
}

export async function askAssist(prompt: string, image: string | null, p: Params, mesures: unknown): Promise<Assist> {
  let r: Response
  try { r = await fetch('/api/jewel', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt, image, reglages: p, mesures }) }) } catch { throw new Error('serveur injoignable') }
  const body = await r.json().catch(() => null) as { error?: string; answer?: unknown } | null
  if (!r.ok) throw new Error(r.status === 401 ? 'session du studio fermée (se reconnecter)' : body?.error || `erreur ${r.status}`)
  const a = applyAssist(body?.answer, p)
  if (!a) throw new Error('réponse du modèle inexploitable')
  return a
}
export { DEFAUTS }
