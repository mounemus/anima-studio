/**
 * Art islamique — l'état de l'atelier et son assistant. Le modèle (route `/api/islamic`) lit une description,
 * une image de référence et les réglages actuels, puis propose des réglages ; il ne calcule aucune géométrie.
 * Tout ce qu'il renvoie est borné ici avant de servir. Sans modèle joignable, `localAssist` lit quelques
 * mots-clés du texte (et le dit).
 */
import { GIRIH_DEFAULTS, TILINGS, classicAngle, type GirihParams } from './girih'
import { ARABESQUE_DEFAULTS, sanitiseArabesque, type ArabesqueParams } from './arabesque'
import { MUQ_DEFAULTS, type MuqParams } from './muqarnas'
import { KUFIC_MAX, type Disposition, type Sym } from './kufic'
import type { Profil } from './knot'

export type Mode = 'motif' | 'arabesque' | 'calligraphie' | 'muqarnas'
export const MODES: Mode[] = ['motif', 'arabesque', 'calligraphie', 'muqarnas']
export type Composition = 'ligne' | 'miroir' | 'cercle' | 'arc' | 'rosace' | 'trame'   // trame : coufique carré, dessiné case par case
export interface CalliParams {
  texte: string
  police: string
  composition: Composition
  n: number          // cercle : répétitions du texte ; rosace : nombre de copies
  taille: number     // part du panneau occupée (0.3 à 1)
  graisse: number    // épaississement du trait (0 à 0.06 de la hauteur des lettres)
  mosaique: number   // 0 : lettres pleines ; sinon nombre de tesselles sur la largeur (16 à 96)
}
export const CALLI_DEFAULTS: CalliParams = { texte: 'السلام', police: 'Amiri', composition: 'cercle', n: 4, taille: 0.86, graisse: 0, mosaique: 0 }

/** Coufique carré : réglages de la composition automatique, puis la trame elle-même une fois reprise à la main. */
export interface KuficParams {
  disposition: Disposition           // en ligne, en bloc justifié, ou tournant sur les quatre côtés
  hampe: number                      // cases au-dessus de la ligne d'écriture (4 à 14)
  dent: number                       // hauteur des dents (ba, noun, sin…), de 1 à la hampe
  espace: number                     // cases vides entre deux mots (1 à 4)
  cadre: boolean                     // filet d'une case autour, à une case du texte
  sym: Sym                           // symétrie du dessin à la main
  manuel: boolean                    // vrai : la trame ci-dessous fait foi, le texte ne la change plus
  cols: number; rows: number; cells: string   // « 0 » et « 1 », rangée par rangée
}
export const KUFIC_DEFAULTS: KuficParams = { disposition: 'bloc', hampe: 6, dent: 2, espace: 1, cadre: true, sym: 'aucune', manuel: false, cols: 0, rows: 0, cells: '' }

export type Rendu = 'ajoure' | 'relief' | 'moule'
export interface Panneau {
  largeur: number; hauteur: number   // mm
  cadre: number                      // bordure pleine, mm (0 : aucune)
  palette: string
  rendu: Rendu                       // 3D : découpé à jour, bas-relief, ou son négatif (moule)
  epaisseur: number                  // mm : épaisseur de la plaque ajourée, ou hauteur du relief
  semelle: number                    // mm sous le relief
  adouci: number                     // 0 à 1 : arêtes du relief arrondies (stuc) ou vives
  inverse: boolean                   // matière et vide échangés (lettres découpées dans la plaque, carreaux en saillie)
  noeud: number                      // 0 à 0.8 : entrelacs en volume, écart entre le brin du dessus et celui du dessous (0 : bandes plates)
  profil: Profil                     // 3D : dessus des brins et des lettres plat, bombé ou biseauté
}
export const PANNEAU_DEFAULTS: Panneau = { largeur: 600, hauteur: 600, cadre: 18, palette: 'fes', rendu: 'ajoure', epaisseur: 12, semelle: 6, adouci: 0.3, inverse: false, noeud: 0.5, profil: 'plat' }

export interface IslamicState { mode: Mode; motif: GirihParams; arabesque: ArabesqueParams; calligraphie: CalliParams; kufic: KuficParams; muqarnas: MuqParams; panneau: Panneau }
export const STATE_DEFAULTS: IslamicState = { mode: 'motif', motif: GIRIH_DEFAULTS, arabesque: { ...ARABESQUE_DEFAULTS, sym: 'rosace', n: 8 }, calligraphie: CALLI_DEFAULTS, kufic: KUFIC_DEFAULTS, muqarnas: MUQ_DEFAULTS, panneau: PANNEAU_DEFAULTS }

export const PALETTE_IDS = ['fes', 'alhambra', 'ispahan', 'bois', 'platre', 'nuit'] as const
const E = {
  style: ['entrelacs', 'lignes', 'zellige'], composition: ['ligne', 'miroir', 'cercle', 'arc', 'rosace', 'trame'], rendu: ['ajoure', 'relief', 'moule'], dessus: ['plat', 'bombe', 'biseau'],
  type: ['dome', 'demi', 'trompe', 'corniche'], silhouette: ['sphere', 'ogive', 'cone', 'cloche'], onde: ['pointe', 'arc', 'lobe'],
  profil: ['quart', 'ogive', 'facette', 'gradin'], volume: ['coque', 'bloc', 'noyau'], sym: ['miroir', 'tapis', 'rosace', 'frise'],
  disposition: ['ligne', 'bloc', 'tournant'], symTrame: ['aucune', 'h', 'v', 'hv', 'demi', 'quart'],
} as const

type Rec = Record<string, unknown>
const obj = (v: unknown): Rec => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : {})
const own = (o: Rec, k: string) => (Object.hasOwn(o, k) ? o[k] : undefined)
const num = (o: Rec, k: string, lo: number, hi: number, d: number, int = false) => { const v = own(o, k); if (typeof v !== 'number' || !Number.isFinite(v)) return d; const x = Math.min(hi, Math.max(lo, v)); return int ? Math.round(x) : x }
const pick = <T extends string>(o: Rec, k: string, list: readonly T[], d: T): T => { const v = own(o, k); return typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : d }
const bool = (o: Rec, k: string, d: boolean) => { const v = own(o, k); return typeof v === 'boolean' ? v : d }

export function sanitiseMotif(raw: unknown, d: GirihParams = GIRIH_DEFAULTS): GirihParams {
  const o = obj(raw)
  return {
    tiling: pick(o, 'tiling', TILINGS.map((t) => t.id), d.tiling), angle: num(o, 'angle', 20, 80, d.angle), saut: num(o, 'saut', 1, 4, d.saut, true),
    delta: num(o, 'delta', 0, 0.4, d.delta), module: num(o, 'module', 10, 400, d.module), rotation: num(o, 'rotation', -90, 90, d.rotation),
    bande: num(o, 'bande', 1, 60, d.bande), style: pick(o, 'style', E.style, d.style),
  }
}
export function sanitiseCalli(raw: unknown, d: CalliParams = CALLI_DEFAULTS): CalliParams {
  const o = obj(raw), t = own(o, 'texte'), f = own(o, 'police')
  return {
    texte: typeof t === 'string' && t.trim() ? t.replace(/\p{Cc}/gu, (c) => (c === '\n' ? c : '')).slice(0, 200) : d.texte,
    police: typeof f === 'string' && /^[\w \-']{1,60}$/.test(f) ? f : d.police,
    composition: pick(o, 'composition', E.composition, d.composition), n: num(o, 'n', 1, 12, d.n, true),
    taille: num(o, 'taille', 0.3, 1, d.taille), graisse: num(o, 'graisse', 0, 0.06, d.graisse), mosaique: (() => { const m = num(o, 'mosaique', 0, 96, d.mosaique, true); return m > 0 && m < 16 ? 16 : m })(),
  }
}
export function sanitiseKufic(raw: unknown, d: KuficParams = KUFIC_DEFAULTS): KuficParams {
  const o = obj(raw), hampe = num(o, 'hampe', 4, 14, d.hampe, true), c = own(o, 'cells')
  const cols = num(o, 'cols', 0, KUFIC_MAX, d.cols, true), rows = num(o, 'rows', 0, KUFIC_MAX, d.rows, true)
  const ok = cols > 0 && rows > 0 && typeof c === 'string' && c.length === cols * rows && /^[01]+$/.test(c)   // une trame incohérente est oubliée
  return {
    disposition: pick(o, 'disposition', E.disposition, d.disposition), hampe, dent: num(o, 'dent', 1, hampe, Math.min(d.dent, hampe), true),
    espace: num(o, 'espace', 1, 4, d.espace, true), cadre: bool(o, 'cadre', d.cadre), sym: pick(o, 'sym', E.symTrame, d.sym),
    manuel: ok && bool(o, 'manuel', d.manuel), cols: ok ? cols : 0, rows: ok ? rows : 0, cells: ok ? (c as string) : '',
  }
}
export function sanitiseMuq(raw: unknown, d: MuqParams = MUQ_DEFAULTS): MuqParams {
  const o = obj(raw)
  return {
    type: pick(o, 'type', E.type, d.type), cells: num(o, 'cells', 1, 48, d.cells, true), tiers: num(o, 'tiers', 1, 14, d.tiers, true),
    rayon: num(o, 'rayon', 50, 10000, d.rayon), hauteur: num(o, 'hauteur', 50, 15000, d.hauteur), longueur: num(o, 'longueur', 100, 20000, d.longueur),
    silhouette: pick(o, 'silhouette', E.silhouette, d.silhouette), relief: num(o, 'relief', 0, 1, d.relief), onde: pick(o, 'onde', E.onde, d.onde),
    profil: pick(o, 'profil', E.profil, d.profil), facette: num(o, 'facette', 0, 0.7, d.facette), alterne: bool(o, 'alterne', d.alterne), reduction: bool(o, 'reduction', d.reduction),
    volume: pick(o, 'volume', E.volume, d.volume), paroi: num(o, 'paroi', 5, 500, d.paroi),
  }
}
export function sanitisePanneau(raw: unknown, d: Panneau = PANNEAU_DEFAULTS): Panneau {
  const o = obj(raw)
  return {
    largeur: num(o, 'largeur', 50, 5000, d.largeur), hauteur: num(o, 'hauteur', 50, 5000, d.hauteur), cadre: num(o, 'cadre', 0, 200, d.cadre),
    palette: pick(o, 'palette', PALETTE_IDS, d.palette as (typeof PALETTE_IDS)[number]), rendu: pick(o, 'rendu', E.rendu, d.rendu),
    epaisseur: num(o, 'epaisseur', 1, 200, d.epaisseur), semelle: num(o, 'semelle', 0, 100, d.semelle), adouci: num(o, 'adouci', 0, 1, d.adouci), inverse: bool(o, 'inverse', d.inverse), noeud: num(o, 'noeud', 0, 0.8, d.noeud), profil: pick(o, 'profil', E.dessus, d.profil),
  }
}
/** Tout l'état, borné. Ce qui manque dans `raw` garde la valeur de `prev` : sert au rechargement comme à la réponse du modèle. */
export function sanitiseState(raw: unknown, prev: IslamicState = STATE_DEFAULTS): IslamicState {
  const o = obj(raw), has = (k: string) => own(o, k) !== undefined && own(o, k) !== null
  return {
    mode: pick(o, 'mode', MODES, prev.mode),
    motif: has('motif') ? sanitiseMotif({ ...prev.motif, ...obj(o.motif) }) : prev.motif,
    arabesque: has('arabesque') ? sanitiseArabesque({ ...prev.arabesque, ...obj(o.arabesque) }) : prev.arabesque,
    calligraphie: has('calligraphie') ? sanitiseCalli({ ...prev.calligraphie, ...obj(o.calligraphie) }, prev.calligraphie) : prev.calligraphie,
    kufic: has('kufic') ? sanitiseKufic({ ...prev.kufic, ...obj(o.kufic) }, prev.kufic) : prev.kufic,
    muqarnas: has('muqarnas') ? sanitiseMuq({ ...prev.muqarnas, ...obj(o.muqarnas) }) : prev.muqarnas,
    panneau: has('panneau') ? sanitisePanneau({ ...prev.panneau, ...obj(o.panneau) }) : prev.panneau,
  }
}

const N = { type: 'number' } as const, I = { type: 'integer' } as const, B = { type: 'boolean' } as const, S = { type: 'string' } as const
const en = (l: readonly string[]) => ({ type: 'string', enum: [...l] })
const part = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, properties })
/** Schéma imposé au modèle : le mode, deux phrases, et seulement les réglages qu'il veut changer. */
export const ASSIST_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['mode', 'explication', 'conseil'],
  properties: {
    mode: en(MODES), explication: S, conseil: S,
    motif: part({ tiling: en(TILINGS.map((t) => t.id)), angle: N, saut: I, delta: N, module: N, rotation: N, bande: N, style: en(E.style) }),
    arabesque: part({ sym: en(E.sym), n: I, tours: N, depth: I, branches: I, leaves: I, leafSize: N, stem: N, flower: I, seed: I }),
    calligraphie: part({ texte: S, composition: en(E.composition), n: I, taille: N, graisse: N, mosaique: I }),
    kufic: part({ disposition: en(E.disposition), hampe: I, dent: I, espace: I, cadre: B }),
    muqarnas: part({ type: en(E.type), cells: I, tiers: I, rayon: N, hauteur: N, longueur: N, silhouette: en(E.silhouette), relief: N, onde: en(E.onde), profil: en(E.profil), facette: N, alterne: B, reduction: B, volume: en(E.volume), paroi: N }),
    panneau: part({ largeur: N, hauteur: N, cadre: N, palette: en(PALETTE_IDS), rendu: en(E.rendu), epaisseur: N, semelle: N, adouci: N, inverse: B, noeud: N, profil: en(E.dessus) }),
  },
} as const

export interface Assist { state: IslamicState; explication: string; conseil: string; source: 'modele' | 'local' }
const line = (v: unknown, max = 500) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/** Réponse du modèle -> nouvel état, ou `null` si elle ne dit rien d'utilisable. */
export function applyAssist(raw: unknown, prev: IslamicState): Assist | null {
  const o = obj(raw)
  if (!MODES.includes(own(o, 'mode') as Mode)) return null
  const state = sanitiseState(o, prev)
  // Un nouveau texte ou de nouveaux réglages de coufique : la trame est recomposée, celle dessinée à la main ne fait plus foi.
  if (own(o, 'kufic') !== undefined || own(obj(o.calligraphie), 'texte') !== undefined) state.kufic = { ...state.kufic, manuel: false }
  return { state, explication: line(o.explication), conseil: line(o.conseil), source: 'modele' }
}

const word = (t: string, re: string) => new RegExp(`(^|[^\\p{L}])(${re})(?![\\p{L}])`, 'iu').test(t)
const first = (t: string, re: RegExp) => { const m = re.exec(t); return m ? Number(m[1].replace(',', '.')) : undefined }

/** Interprète local : ne lit que des mots-clés du texte. Rend ce qu'il a compris, mot par mot. */
export function localAssist(text: string, prev: IslamicState): Assist {
  const t = text.toLowerCase().normalize('NFC'), s: IslamicState = structuredClone(prev), got: string[] = []
  const hit = (label: string) => { got.push(label) }
  if (word(t, 'muqarnas|mouqarnas|stalactites?|coupole|d[oô]me|trompe|corniche|mihrab|iwan|niche')) {
    s.mode = 'muqarnas'
    if (word(t, 'demi[- ]coupole|demi[- ]d[oô]me|mihrab|iwan|niche|portail')) { s.muqarnas.type = 'demi'; hit('demi-coupole') }
    else if (word(t, 'trompe|angle|coin')) { s.muqarnas.type = 'trompe'; hit('trompe d\'angle') }
    else if (word(t, 'corniche|frise')) { s.muqarnas.type = 'corniche'; hit('corniche') }
    else if (word(t, 'coupole|d[oô]me')) { s.muqarnas.type = 'dome'; hit('coupole') }
    const r = first(t, /(\d+)\s*(?:rangs?|niveaux|étages|tiers)/u); if (r) { s.muqarnas.tiers = r; hit(`${r} rangs`) }
    const c = first(t, /(\d+)\s*(?:cellules|alvéoles|niches)/u); if (c) { s.muqarnas.cells = c; hit(`${c} cellules`) }
    if (word(t, 'festonn[ée]e?s?|arcs?|arrondie?s?')) { s.muqarnas.onde = 'arc'; hit('cellules en arc') }
    if (word(t, 'prismes?|prismatique|maghr[ée]bin|andalou|alhambra')) { s.muqarnas.onde = 'pointe'; s.muqarnas.profil = 'facette'; hit('prismes à facettes') }
    if (word(t, 'gradins?|escalier')) { s.muqarnas.profil = 'gradin'; hit('en gradins') }
    if (word(t, 'bloc|plein|imprimer|tailler')) { s.muqarnas.volume = 'bloc'; hit('bloc plein') }
    if (word(t, 'moule|noyau|contre[- ]moule')) { s.muqarnas.volume = 'noyau'; hit('noyau de moulage') }
  } else if (word(t, 'calligraphie|calligramme|coufique|kufi|thuluth|texte|mot|écrire|lettres?') || /[؀-ۿ]/.test(text)) {
    s.mode = 'calligraphie'
    const ar = /[؀-ۿ][؀-ۿ\sً-ْ]*/.exec(text); if (ar) { s.calligraphie.texte = ar[0].trim(); hit('le texte arabe') }
    const carre = word(t, '(coufique|kufi|koufique|kufique) carr[ée]|trame|grille|murabba\'?')
    if (carre) {
      s.calligraphie.composition = 'trame'; s.kufic.manuel = false; hit('coufique carré sur trame')
      if (word(t, 'tournant|quatre côtés|4 côtés|pivotant|rotation')) { s.kufic.disposition = 'tournant'; hit('tournant sur les quatre côtés') }
      else if (word(t, 'ligne|bandeau|frise')) { s.kufic.disposition = 'ligne'; hit('en ligne') }
      else if (word(t, 'bloc|carré plein|pavé')) { s.kufic.disposition = 'bloc'; hit('en bloc') }
    }
    else if (word(t, 'cercle|rond|circulaire|médaillon|anneau')) { s.calligraphie.composition = 'cercle'; hit('en cercle') }
    else if (word(t, 'miroir|muthanna|symétrique')) { s.calligraphie.composition = 'miroir'; hit('en miroir') }
    else if (word(t, 'rosace|étoile|tournant')) { s.calligraphie.composition = 'rosace'; hit('en rosace') }
    else if (word(t, 'arc|arche|voûte')) { s.calligraphie.composition = 'arc'; hit('en arc') }
    else if (word(t, 'ligne|bandeau')) { s.calligraphie.composition = 'ligne'; hit('en ligne') }
    if (!carre && word(t, 'mosa[ïi]que|briques?|tesselles|banna\'?i|pixels?|carr[ée]')) { s.calligraphie.mosaique = 40; hit('en mosaïque') }
    if (word(t, 'gras|épais')) { s.calligraphie.graisse = 0.04; hit('trait épaissi') }
  } else if (word(t, 'arabesques?|rinceaux?|rinceau|islimi|volutes?|feuilles?|floral|végétal|fleurs?|palmettes?')) {
    s.mode = 'arabesque'
    if (word(t, 'rosace|médaillon|rond|circulaire')) { s.arabesque.sym = 'rosace'; hit('rosace') }
    else if (word(t, 'frise|bordure|bandeau')) { s.arabesque.sym = 'frise'; hit('frise') }
    else if (word(t, 'tapis|carreaux?|répété')) { s.arabesque.sym = 'tapis'; hit('tapis') }
    else if (word(t, 'miroir|symétrique|panneau')) { s.arabesque.sym = 'miroir'; hit('miroir') }
    if (word(t, 'dense|touffu|riche|chargé')) { s.arabesque.depth = 3; s.arabesque.leaves = 6; hit('dense') }
    if (word(t, 'simple|sobre|épuré|léger')) { s.arabesque.depth = 1; s.arabesque.leaves = 2; hit('sobre') }
    if (word(t, 'sans fleurs?')) { s.arabesque.flower = 0; hit('sans fleuron') }
  } else if (word(t, 'étoiles?|girih|zellige|entrelacs|géométrique|moucharabieh|claustra|jali|octogones?|hexagones?|décagones?|dodécagones?|carrés?|triangles?|\\d+ branches')) {
    s.mode = 'motif'
  }
  if (s.mode === 'motif' && got.length === 0) {
    const b = first(t, /(?:étoiles? à |à )?(\d+)\s*(?:branches|pointes)/u)
    const byOrder: Record<number, string> = { 4: 'carres', 6: 'hexagones', 8: 'octogones', 10: 'decagones', 12: 'dodecagones' }
    if (b && byOrder[b]) { s.motif.tiling = byOrder[b]; hit(`étoiles à ${b} branches`) }
    for (const tl of TILINGS) if (!b && word(t, tl.nom.toLowerCase().split(/[ ,]+/)[0].replace(/s$/, 's?'))) { s.motif.tiling = tl.id; hit(tl.nom.toLowerCase()); break }
    if (got.length) s.motif.angle = classicAngle(TILINGS.find((x) => x.id === s.motif.tiling)!)
    if (word(t, 'zellige|carreaux|mosa[ïi]que|couleurs?')) { s.motif.style = 'zellige'; hit('zellige') }
    if (word(t, 'entrelacs|tress[ée]|nou[ée]')) { s.motif.style = 'entrelacs'; hit('entrelacs') }
    if (word(t, 'lignes?|filet|trait')) { s.motif.style = 'lignes'; hit('lignes') }
    if (word(t, 'serr[ée]|fin|petit')) { s.motif.module = Math.max(20, s.motif.module * 0.6); hit('maille serrée') }
    if (word(t, 'large|grand|ample')) { s.motif.module = Math.min(300, s.motif.module * 1.6); hit('grande maille') }
    if (word(t, 'doubl[ée]e?s?|deux brins')) { s.motif.delta = 0.18; hit('bandes doublées') }
  }
  if (s.mode !== 'muqarnas') {
    if (word(t, 'ajour[ée]e?s?|moucharabieh|claustra|jali|découp[ée]e?s?|laser|pochoir')) { s.panneau.rendu = 'ajoure'; hit('ajouré') }
    if (word(t, 'relief|sculpt[ée]|stuc|plâtre|gravé')) { s.panneau.rendu = 'relief'; hit('en relief') }
    if (word(t, 'n[oœ]uds?|nou[ée]e?s?|celtique|tress[ée]e?s?')) { s.panneau.noeud = 0.6; hit('entrelacs en volume') }
    if (word(t, 'bandes? plates?|à plat|sans n[oœ]ud')) { s.panneau.noeud = 0; hit('bandes plates') }
    if (word(t, 'bomb[ée]e?s?|arrondie?s?|coussin')) { s.panneau.profil = 'bombe'; hit('dessus bombé') } else if (word(t, 'biseau(t[ée]e?s?)?|chanfrein(é|ée|és)?')) { s.panneau.profil = 'biseau'; hit('dessus biseauté') }
    if (word(t, 'moule|négatif')) { s.panneau.rendu = 'moule'; hit('moule') }
    for (const [k, re] of [['bois', 'bois|cèdre|noyer'], ['platre', 'plâtre|stuc|blanc'], ['nuit', 'or|doré|nuit'], ['ispahan', 'turquoise|ispahan|perse|persan'], ['alhambra', 'alhambra|grenade|andalou'], ['fes', 'fès|fez|maroc|marocain']] as const) if (word(t, re)) { s.panneau.palette = k; hit(`palette ${k}`); break }
  }
  const state = sanitiseState(s, prev)
  return { state, explication: got.length ? `Compris sans modèle (mots-clés seulement) : ${got.join(', ')}.` : 'Sans modèle joignable, je ne lis que quelques mots-clés et je n\'en ai reconnu aucun : rien n\'a changé.', conseil: '', source: 'local' }
}

/** Demande au modèle. Rejette avec un message lisible si la route ne répond pas (pas de session, pas de clé, hors ligne). */
export async function askAssist(prompt: string, image: string | null, state: IslamicState, mesures: unknown): Promise<Assist> {
  let r: Response
  try {
    r = await fetch('/api/islamic', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt, image, state, mesures }) })
  } catch { throw new Error('serveur injoignable') }
  const body = await r.json().catch(() => null) as { error?: string; answer?: unknown } | null
  if (!r.ok) throw new Error(r.status === 401 ? 'session du studio fermée (se reconnecter)' : body?.error || `erreur ${r.status}`)
  const a = applyAssist(body?.answer, state)
  if (!a) throw new Error('réponse du modèle inexploitable')
  return a
}
