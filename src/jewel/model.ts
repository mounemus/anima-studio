/**
 * UbJewel — le bijou : tous les réglages, leur bornage, et le « plan de pièce » : la liste des volumes simples
 * (traits, fils, bandeau, plaque, sièges de pierre) que `solid.ts` réunit en un seul métal. Rien de three.js ici.
 * Repère : la surface du bijou est dépliée en (x, y, z) mm, z vers le dehors ; à plat pour un pendentif,
 * enroulée autour du doigt ou du poignet pour une bague ou un bracelet (x = longueur d'arc, y = hauteur, z = rayon).
 */
import { alternate, bounds, compose, crossings, editElements, relax, resample, type Compo, type Croix, type Edit, type Trait } from './strokes'
import { CULASSE, GEMMES, TAILLES, outline, type Taille } from './gems'
import { girih, TILINGS, classicAngle } from '../islamic/girih'
import { motif, RESEAUX, SOURCES, type Source } from './motifs'
import { grille, type Relief } from './relief'

export const BIJOUX = { pendentif: 'Pendentif', collier: 'Collier', boucles: "Boucles d'oreilles", bague: 'Bague', bracelet: 'Bracelet', cles: 'Porte-clés', broche: 'Broche', manchettes: 'Boutons de manchette', peigne: 'Peigne à cheveux' } as const
export type Bijou = keyof typeof BIJOUX
export const SECTIONS = { ovale: 'Ovale (jonc)', fil: 'Ronde (fil)', plat: 'Ruban plat', bombe: 'Bombée, dos plat', arete: 'À arête (triangulaire)', concave: 'Concave (gorge)', asym: 'Asymétrique' } as const
export type Section = keyof typeof SECTIONS
export const TRESSES = { fusion: 'Fusionné', tresse: 'Tressé', niveaux: 'Superposé' } as const
export const PONTS = { organique: 'Organique', discret: 'Discret', arriere: 'Par l’arrière', aucun: 'Aucun' } as const
export const CADRES = { aucun: 'Sans cadre', cercle: 'Cercle', ovale: 'Ovale', coussin: 'Coussin', losange: 'Losange' } as const
export const FONDS = { ouvert: 'Ouvert', plein: 'Plein', girih: 'Motif géométrique ajouré', moucharabieh: 'Moucharabieh (treillis à perles)' } as const
export const FERMOIRS = { aucun: 'Aucun', baton: 'Bâtonnet et anneau', crochet: 'Crochet en S', charniere: 'Charnière et goupille (bracelet)' } as const
export const SUPPORTS = { anneau: 'Prénom et anneau fin', ajoure: 'Ajouré entre deux joncs', bandeau: 'Relief sur bandeau', grave: 'Gravé dans le bandeau' } as const
export const BELIERES = { profil: 'De profil (chaîne passante)', face: 'De face (anneau)', aucune: 'Aucune' } as const
export const SERTIS = { clos: 'Clos', demi: 'Demi-clos', griffes: 'Griffes', grain: 'Grains', rail: 'Rail (pavage)', siege: 'Siège seul' } as const
export const COMPOS: Record<Compo, string> = { ligne: 'En ligne', miroir: 'En miroir', arc: 'En arc', cercle: 'En cercle', rosace: 'En rosace', spirale: 'En spirale' }

/** Densités usuelles en g/cm³ : elles varient avec l'alliage exact du fondeur, d'où la masse « indicative ». */
export const METAUX: Record<string, { nom: string; densite: number; couleur: string; rug: number }> = {
  or22: { nom: 'Or jaune 22 ct', densite: 17.8, couleur: '#ffc14a', rug: 0 }, or18: { nom: 'Or jaune 18 ct', densite: 15.5, couleur: '#ffc665', rug: 0 }, or14: { nom: 'Or jaune 14 ct', densite: 13.1, couleur: '#f8cd80', rug: 0 }, or9: { nom: 'Or jaune 9 ct', densite: 11.3, couleur: '#f0d091', rug: 0 },
  gris18: { nom: 'Or blanc 18 ct', densite: 15.7, couleur: '#e6e1d6', rug: 0 }, rose18: { nom: 'Or rose 18 ct', densite: 15.0, couleur: '#f6b196', rug: 0 }, argent: { nom: 'Argent 925', densite: 10.36, couleur: '#f7f5f0', rug: 0 },
  platine: { nom: 'Platine 950', densite: 20.7, couleur: '#d9dade', rug: 0.02 }, palladium: { nom: 'Palladium 950', densite: 11.8, couleur: '#cfcfd2', rug: 0.03 }, laiton: { nom: 'Laiton', densite: 8.5, couleur: '#e6bf5c', rug: 0.05 },
  bronze: { nom: 'Bronze', densite: 8.8, couleur: '#cd8a55', rug: 0.06 }, titane: { nom: 'Titane', densite: 4.5, couleur: '#9c9aa0', rug: 0.15 }, acier: { nom: 'Acier 316L', densite: 8.0, couleur: '#c8ccd2', rug: 0.05 },
}
export const FINIS = { poli: 'Poli miroir', satine: 'Satiné', brosse: 'Brossé', sable: 'Sablé' } as const

export interface Params {
  source: Source; graine: number; densite: number; desordre: number; relief: number; reliefBord: number
  texte: string; police: string; graisse: number; comp: Compo; n: number; chev: number; arc: number; etire: number
  taille: number; largeur: number; contraste: number; epaisseur: number; modele: number; section: Section; plancher: number; torsion: number; galbe: number; adouci: number
  tresse: keyof typeof TRESSES; leve: number; trans: number; pont: keyof typeof PONTS; pontD: number
  bijou: Bijou; cadre: keyof typeof CADRES; cadreL: number; cadreRatio: number; remplissage: number; fond: keyof typeof FONDS; fondE: number; maille: string; module: number; bande: number
  beliere: keyof typeof BELIERES; belD: number; belF: number; belX: number
  support: keyof typeof SUPPORTS; doigt: number; poignet: number; ovale: number; corpsL: number; corpsE: number; couvre: number; repet: number; ouverture: number; gravure: string
  points: boolean; pierre: Taille; gemme: string; serti: keyof typeof SERTIS; pierreD: number; paves: number; paveD: number
  metal: string; metal2: string; fini: keyof typeof FINIS; fermoir: keyof typeof FERMOIRS
}
export const DEFAUTS: Params = {
  source: 'texte', graine: 7, densite: 0.45, desordre: 0.3, relief: 2.2, reliefBord: 0.8,
  texte: 'نور', police: 'Amiri', graisse: 0, comp: 'ligne', n: 6, chev: 0.25, arc: 150, etire: 1,
  taille: 34, largeur: 1, contraste: 1, epaisseur: 1.8, modele: 0.35, section: 'bombe', plancher: 0.9, torsion: 0, galbe: 0, adouci: 0.35,
  tresse: 'tresse', leve: 0.8, trans: 3, pont: 'organique', pontD: 1,
  bijou: 'pendentif', cadre: 'aucun', cadreL: 1.6, cadreRatio: 1, remplissage: 1.02, fond: 'ouvert', fondE: 0.9, maille: 'octogones', module: 7, bande: 0.9,
  beliere: 'profil', belD: 3, belF: 1.2, belX: 0,
  support: 'anneau', doigt: 17.3, poignet: 165, ovale: 1, corpsL: 9, corpsE: 1.6, couvre: 150, repet: 1, ouverture: 0, gravure: '',
  points: true, pierre: 'rond', gemme: 'diamant', serti: 'clos', pierreD: 0, paves: 0, paveD: 1.3,
  metal: 'or18', metal2: '', fini: 'poli', fermoir: 'aucun',
}
const NUM: Partial<Record<keyof Params, [number, number]>> = {
  graine: [0, 9999], densite: [0, 1], desordre: [0, 1], relief: [0, 8], reliefBord: [0, 3], graisse: [0, 0.06], n: [1, 16], chev: [0, 0.9], arc: [30, 330], etire: [0.5, 2], taille: [8, 120], largeur: [0.4, 2], contraste: [0, 1.6], epaisseur: [0.6, 6], modele: [0, 1], plancher: [0.4, 2], torsion: [-90, 90], galbe: [0, 8], adouci: [0, 1],
  leve: [0, 3], trans: [1, 10], pontD: [0.5, 3], cadreL: [0.8, 5], cadreRatio: [0.5, 2], remplissage: [0.5, 1.15], fondE: [0.5, 3], module: [3, 30], bande: [0.5, 3], belD: [1.2, 12], belF: [0.7, 3], belX: [-1, 1],
  doigt: [12, 26], poignet: [120, 240], ovale: [0.7, 1], corpsL: [2, 40], corpsE: [0.8, 5], couvre: [30, 340], repet: [1, 12], ouverture: [0, 60], pierreD: [0, 12], paves: [0, 40], paveD: [0.8, 4],
}
const LIST: Partial<Record<keyof Params, object>> = { source: SOURCES, comp: COMPOS, section: SECTIONS, tresse: TRESSES, pont: PONTS, bijou: BIJOUX, cadre: CADRES, fond: FONDS, fermoir: FERMOIRS, beliere: BELIERES, support: SUPPORTS, pierre: TAILLES, gemme: GEMMES, serti: SERTIS, metal: METAUX, fini: FINIS, maille: Object.fromEntries(TILINGS.map((t) => [t.id, 1])) }
const INT = new Set(['n', 'repet', 'paves', 'graine'])
export const ranges = NUM, lists = LIST

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {})
/** Réglages venus d'un fichier, de l'assistant ou du navigateur : bornés, listes fermées ; ce qui manque garde la valeur de `d`. */
export function sanitise(raw: unknown, d: Params = DEFAUTS): Params {
  const r = obj(raw), out = { ...d } as unknown as Record<string, unknown>
  for (const k of Object.keys(DEFAUTS) as (keyof Params)[]) {
    if (!Object.hasOwn(r, k)) continue
    const v = r[k], lim = NUM[k], lst = LIST[k]
    if (lim) { const x = typeof v === 'number' ? v : NaN; if (Number.isFinite(x)) out[k] = INT.has(k) ? Math.round(Math.min(lim[1], Math.max(lim[0], x))) : Math.min(lim[1], Math.max(lim[0], x)) }
    else if (lst) { if (typeof v === 'string' && Object.hasOwn(lst, v)) out[k] = v }
    else if (k === 'metal2') { if (v === '' || (typeof v === 'string' && Object.hasOwn(METAUX, v))) out[k] = v }
    else if (k === 'points') { if (typeof v === 'boolean') out[k] = v }
    else if (typeof v === 'string') out[k] = v.replace(/[<>]/g, '').slice(0, k === 'texte' ? 120 : 60)
  }
  return out as unknown as Params
}

export type Touche = { op: 'gonfler' | 'pincer' | 'aplatir' | 'tordre' | 'soulever' | 'tirer'; x: number; y: number; r: number; f: number; dx?: number; dy?: number }
/** Ce que la main ajoute aux réglages : tout reste modifiable et annulable. */
export interface Main { edits: Record<number, Edit>; inverses: number[]; libres: Trait[]; touches: Touche[]; pierres: { x: number; y: number }[]; source: { nom: string; traits: Trait[] } | null; relief?: Relief | null }
export const MAIN0: Main = { edits: {}, inverses: [], libres: [], touches: [], pierres: [], source: null }
export interface Projet { p: Params; m: Main }

const num = (x: unknown, lo: number, hi: number, d = 0) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d)
const traits = (x: unknown): Trait[] => (Array.isArray(x) ? x : []).slice(0, 400).flatMap((t) => {
  const o = obj(t), p = Array.isArray(o.p) ? o.p : []
  if (p.length < 3 || p.length % 3 || p.length > 12000 || !p.every((v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e5)) return []
  return [{ p: p as number[], closed: o.closed === true, el: num(o.el, 0, 9999), point: o.point === true || p.length === 3 }]
})
/** Projet `.nur` relu d'un fichier : tout est vérifié. `null` si ce n'en est pas un. */
export function parseProjet(raw: unknown): Projet | null {
  const r = obj(raw)
  if (r.format !== 'nur' || !r.p) return null
  const m = obj(r.m), edits: Record<number, Edit> = {}
  for (const [k, v] of Object.entries(obj(m.edits)).slice(0, 200)) { const e = obj(v); if (/^\d{1,4}$/.test(k)) edits[Number(k)] = { dx: num(e.dx, -5, 5), dy: num(e.dy, -5, 5), rot: num(e.rot, -360, 360), s: num(e.s, 0.2, 4, 1), off: e.off === true } }
  const src = obj(m.source), ops = ['gonfler', 'pincer', 'aplatir', 'tordre', 'soulever', 'tirer']
  return { p: sanitise(r.p), m: {
    edits, inverses: (Array.isArray(m.inverses) ? m.inverses : []).filter((i): i is number => Number.isInteger(i) && i >= 0).slice(0, 500), libres: traits(m.libres),
    touches: (Array.isArray(m.touches) ? m.touches : []).slice(0, 200).map(obj).filter((t) => ops.includes(t.op as string)).map((t) => ({ op: t.op as Touche['op'], x: num(t.x, -300, 300), y: num(t.y, -300, 300), r: num(t.r, 0.5, 60, 4), f: num(t.f, -3, 3), dx: num(t.dx, -60, 60), dy: num(t.dy, -60, 60) })),
    pierres: (Array.isArray(m.pierres) ? m.pierres : []).slice(0, 100).map(obj).map((q) => ({ x: num(q.x, -400, 400), y: num(q.y, -100, 100) })),
    source: src.traits ? { nom: String(src.nom ?? 'dessin').slice(0, 80), traits: traits(src.traits) } : null,
    relief: (() => { const r = obj(m.relief), w = num(r.w, 0, 512), h = num(r.h, 0, 512); return Number.isInteger(w) && Number.isInteger(h) && w >= 4 && h >= 4 && typeof r.d === 'string' && r.d.length < 4e5 && /^[A-Za-z0-9+/=]+$/.test(r.d) ? { nom: String(r.nom ?? 'image').slice(0, 80), w, h, d: r.d } : null })() } }
}

// ───────────── plan de pièce ─────────────
/** Trait dans la surface dépliée : 6 nombres par point, x, y, z, demi-largeur, demi-épaisseur, torsion (rad). */
export interface OpTrait { k: 'trait'; g: number; own: 0 | 1 | 2; p: number[]; closed: boolean; sec: Section; creux?: boolean }
/** Fil rond : x, y, z, rayon ; `monde` : déjà en coordonnées de l'espace ; `fin` : posé après les perçages. */
export interface OpFil { k: 'fil'; g: number; own: 0 | 1 | 2; p: number[]; monde?: boolean; fin?: boolean }
export interface OpBande { k: 'bande'; g: number; own: 1; H: number; E: number; demi: number }                 // demi : demi-longueur d'arc (Infinity : fermé)
export interface OpPlaque { k: 'plaque'; g: number; own: 1; a: number; b: number; e: number; z: number; h: number }
export interface OpSiege { k: 'siege'; g: number; own: 2; o: V3; ax: V3; ay: V3; az: V3; d: number; c: number[]; serti: keyof typeof SERTIS; jeu: number; paroi: number; bas: number; pas?: number }
/** Charnière : charnons alternés autour d'un axe (ay), fente entre les deux moitiés, logement de goupille. */
export interface OpCharniere { k: 'charniere'; g: number; own: 1; o: V3; ax: V3; ay: V3; az: V3; H: number; rc: number; pin: number; gap: number; n: number }
/** Bas-relief : grille d'octets centrée sur l'origine (0 : vide ; 1 à 255 : hauteur), `px` mm par case. */
export interface OpRelief { k: 'relief'; g: number; own: 0; w: number; h: number; d: Uint8Array; px: number; haut: number; base: number; bord: number }
export type Op = OpTrait | OpFil | OpBande | OpPlaque | OpSiege | OpCharniere | OpRelief
export type V3 = [number, number, number]
/** Surface porteuse. `rond` : ellipse intérieure de demi-axes a (largeur) et b (profondeur), périmètre C. */
export interface Surf { rond: boolean; a: number; b: number; C: number; galbe: number; R: number }
export interface Pierre { x: number; y: number; z: number; d: number; o: V3; ax: V3; ay: V3; az: V3 }
export interface Plan { points: { x: number; y: number; r: number; el: number }[]; ops: Op[]; surf: Surf; lettres: { p: number[]; closed: boolean; el: number }[]; croix: Croix[]; conflits: number; ponts: number[][]; pierres: Pierre[]; cadre: { a: number; b: number; e: number } | null; bel: V3[]; cg: number; adouci: number; copies: number; attendu: number; alertes: string[]; box: { x0: number; y0: number; x1: number; y1: number } }

const EXP = { cercle: 2, ovale: 2, coussin: 4, losange: 1.25 } as const
const norm = (x: number, y: number, a: number, b: number, e: number) => (Math.abs(x / a) ** e + Math.abs(y / b) ** e) ** (1 / e)

/** Périmètre et table d'une ellipse : abscisse curviligne depuis l'avant (z = +b), positive vers la droite. */
export function ellipse(a: number, b: number, n = 1440) {
  const x = new Float64Array(n + 1), z = new Float64Array(n + 1), s = new Float64Array(n + 1)
  for (let i = 0; i <= n; i++) { const t = -Math.PI + (2 * Math.PI * i) / n; x[i] = a * Math.sin(t); z[i] = b * Math.cos(t); if (i) s[i] = s[i - 1] + Math.hypot(x[i] - x[i - 1], z[i] - z[i - 1]) }
  const C = s[n]; for (let i = 0; i <= n; i++) s[i] -= C / 2
  return { n, x, z, s, C }
}
const cache = new Map<string, ReturnType<typeof ellipse>>()
export const ell = (S: Surf) => { const k = `${S.a}|${S.b}`; let e = cache.get(k); if (!e) { if (cache.size > 20) cache.clear(); e = ellipse(S.a, S.b); cache.set(k, e) } return e }
/** Point de la surface dépliée → espace, avec le repère local (droite, haut, dehors). */
export function place(S: Surf, x: number, y: number, z: number): { o: V3; ax: V3; ay: V3; az: V3 } {
  if (!S.rond) { const k = S.galbe / (S.R * S.R), nx = 2 * k * x, ny = 2 * k * y, l = Math.hypot(nx, ny, 1), az: V3 = [nx / l, ny / l, 1 / l], m = Math.hypot(az[2], az[0]), ax: V3 = [az[2] / m, 0, -az[0] / m]; return { o: [x, y, z - k * (x * x + y * y)], ax, ay: [az[1] * ax[2] - az[2] * ax[1], az[2] * ax[0] - az[0] * ax[2], az[0] * ax[1] - az[1] * ax[0]], az } }
  const e = ell(S), u = x - e.C * Math.round(x / e.C), f = Math.min(e.n - 1, Math.max(0, bisect(e.s, u))), t = (u - e.s[f]) / (e.s[f + 1] - e.s[f] || 1)
  const px = e.x[f] + (e.x[f + 1] - e.x[f]) * t, pz = e.z[f] + (e.z[f + 1] - e.z[f]) * t, tx = e.x[f + 1] - e.x[f], tz = e.z[f + 1] - e.z[f], l = Math.hypot(tx, tz) || 1, nx = -tz / l, nz = tx / l
  return { o: [px + nx * z, y, pz + nz * z], ax: [tx / l, 0, tz / l], ay: [0, 1, 0], az: [nx, 0, nz] }
}
const bisect = (s: Float64Array, u: number) => { let lo = 0, hi = s.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (s[m] <= u) lo = m; else hi = m } return lo }

interface Item { pts: number[]; soude: boolean; fort?: boolean }                // fort : assez solide pour porter la bélière (une lettre, le cadre)                               // x, y, z, r (plan), h : pour chercher les ponts

/** Réglages + traits du texte → plan de pièce. `grave` : traits de la gravure intérieure. */
export function planifier(pr: Projet, texte: Trait[], grave: Trait[] = []): Plan {
  const { p, m } = pr, ops: Op[] = [], alertes: string[] = [], rond = p.bijou === 'bague' || p.bijou === 'bracelet'
  let g = 0
  // 1. Surface porteuse
  let S: Surf = { rond: false, a: 1, b: 1, C: 0, galbe: p.galbe, R: p.taille / 2 }
  if (rond) {
    if (p.bijou === 'bague') { const r = p.doigt / 2; S = { rond, a: r, b: r, C: 2 * Math.PI * r, galbe: 0, R: r } }
    else { const c0 = ellipse(1, p.ovale).C, k = p.poignet / c0; S = { rond, a: k, b: k * p.ovale, C: p.poignet, galbe: 0, R: k } }
  }
  // 2. Composition et mise à l'échelle
  const fitH = p.support === 'bandeau' || p.support === 'grave' ? p.corpsL * 0.84 : p.corpsL
  const dessin = p.source === 'texte' ? texte : motif(p.source, { graine: p.graine, densite: p.densite, desordre: p.desordre, rond, aspect: rond ? (S.C * p.couvre) / 360 / p.repet / fitH : 1 })
  const base = editElements(m.source?.traits ?? dessin, m.edits)
  let ts = compose(base, rond && p.comp !== 'miroir' ? 'ligne' : p.comp, p)
  const demi = rond && p.ouverture > 0 ? (S.C - p.ouverture) / 2 : Infinity
  let cadre: Plan['cadre'] = null
  if (ts.length) {
    const b = bounds(ts), W = b.x1 - b.x0, H = b.y1 - b.y0, cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2
    let k: number
    if (rond) k = Math.min((S.C * p.couvre) / 360 / p.repet / W * (p.repet > 1 ? 0.97 : 1), (p.support === 'ajoure' ? p.corpsL : p.support === 'anneau' ? p.corpsL : p.corpsL * 0.84) / H)
    else if (p.cadre !== 'aucun') {
      const e = EXP[p.cadre], q = p.cadre === 'cercle' ? 1 : p.cadreRatio, a = (p.taille / 2 - p.cadreL / 2) * Math.min(1, 1 / q), bb = a * q
      cadre = { a, b: bb, e }
      let mx = 0; for (const t of ts) for (let i = 0; i < t.p.length; i += 3) mx = Math.max(mx, norm(t.p[i] - cx, t.p[i + 1] - cy, a, bb, e) + t.p[i + 2] / Math.min(a, bb))
      k = p.remplissage / mx
    } else k = p.taille / Math.max(W, H)
    const one = ts.map((t) => { const q = t.p.slice(); for (let i = 0; i < q.length; i += 3) { q[i] = (q[i] - cx) * k; q[i + 1] = (q[i + 1] - cy) * k; q[i + 2] *= k } return { ...t, p: q } })
    ts = one
    if (rond && p.repet > 1) { ts = []; const pas = demi === Infinity && p.couvre > 300 ? S.C / p.repet : (S.C * p.couvre) / 360 / p.repet; for (let i = 0; i < p.repet; i++) { const d = ((p.repet - 1) / 2 - i) * pas; ts.push(...one.map((t) => ({ ...t, p: t.p.map((v, j) => (j % 3 ? v : v + d)) }))) } }
  } else if (p.cadre !== 'aucun' && !rond) { const q = p.cadre === 'cercle' ? 1 : p.cadreRatio, a = (p.taille / 2 - p.cadreL / 2) * Math.min(1, 1 / q); cadre = { a, b: a * q, e: EXP[p.cadre] } }
  ts = [...ts, ...m.libres.map((t) => ({ ...t, el: -1 }))]

  // 3. Pleins et déliés, modelé, touches de sculpture
  let rm = 0, nr = 0; for (const t of ts) if (!t.point) for (let i = 2; i < t.p.length; i += 3) { rm += t.p[i]; nr++ } rm = nr ? rm / nr : 1
  const corps = rond && (p.support === 'bandeau' || p.support === 'grave'), zl = rond ? (corps ? p.corpsE + p.epaisseur * 0.32 : Math.max(p.corpsE, p.epaisseur) / 2) : 0
  const gravé = rond && p.support === 'grave', wmin = gravé ? 0.14 : p.plancher / 2          // un sillon gravé peut être fin : le plancher vaut pour le métal qui reste
  const w0 = (r: number) => Math.max(wmin, rm * (r / rm) ** p.contraste * p.largeur), h0 = (w: number) => Math.max(p.plancher / 2, p.section === 'fil' ? w : (p.epaisseur / 2) * (1 - p.modele + (p.modele * Math.min(1.6, w / rm))))
  const pas = Math.max(0.22, Math.min(0.6, rm * 0.5)), tors = (p.torsion * Math.PI) / 180
  const lettres: { p: number[]; closed: boolean; el: number }[] = [], dots: { x: number; y: number; r: number; el: number }[] = []
  for (const t of ts) {
    if (t.point) { dots.push({ x: t.p[0], y: t.p[1], r: t.p[2], el: t.el }); continue }
    const q = resample(t.p, pas, t.closed), o: number[] = []
    for (let i = 0; i < q.length; i += 3) {
      let x = q[i], y = q[i + 1], w = w0(q[i + 2]), h = h0(w), z = zl, tw = tors
      for (const c of m.touches) {
        const f = Math.exp(-2 * ((x - c.x) ** 2 + (y - c.y) ** 2) / (c.r * c.r)) * c.f
        if (Math.abs(f) < 0.002) continue
        if (c.op === 'gonfler') { w *= 1 + f; h *= 1 + f * 0.6 } else if (c.op === 'pincer') w /= 1 + f; else if (c.op === 'aplatir') { h /= 1 + f; w *= 1 + f * 0.3 }
        else if (c.op === 'tordre') tw += f * Math.PI / 2; else if (c.op === 'soulever') z += f * p.epaisseur; else { x += (c.dx ?? 0) * f; y += (c.dy ?? 0) * f }
      }
      o.push(x, y, z, Math.max(wmin, w), Math.max(p.plancher / 2, h), tw)
    }
    lettres.push({ p: o, closed: t.closed, el: t.el })
  }
  // 4. Tressage
  const flat = lettres.map((t) => ({ closed: t.closed, p: t.p.flatMap((_, i) => (i % 6 ? [] : [t.p[i], t.p[i + 1], t.p[i + 3]])) }))
  const croix = p.tresse === 'fusion' || corps || (!m.source && RESEAUX.has(p.source)) ? [] : crossings(flat)
  let conflits = 0
  if (p.tresse === 'niveaux') for (const c of croix) c.dessus = c.a >= c.b
  else conflits = alternate(croix, lettres.length)
  for (const i of m.inverses) if (croix[i]) croix[i].dessus = !croix[i].dessus
  if (croix.length && p.leve > 0) {
    const at = lettres.map(() => [] as { s: number; up: number }[])
    for (const c of croix) { at[c.a].push({ s: c.sa, up: c.dessus ? 1 : -1 }); at[c.b].push({ s: c.sb, up: c.dessus ? -1 : 1 }) }
    lettres.forEach((t, k) => {
      const v = at[k].sort((a, b) => a.s - b.s), n = t.p.length / 6
      if (!v.length) return
      const add = new Float64Array(n)
      v.forEach((c, j) => {
        // La bosse s'arrête à mi-chemin du croisement voisin : un dessus et un dessous qui se suivent ne s'annulent pas.
        const gap = (o: { s: number } | undefined) => (o ? Math.abs(o.s - c.s) : Infinity)
        const wrap = t.closed && v.length > 1, prev = j ? gap(v[j - 1]) : wrap ? c.s + n - v[v.length - 1].s : Infinity, next = j < v.length - 1 ? gap(v[j + 1]) : wrap ? v[0].s + n - c.s : Infinity
        const half = Math.max(2, Math.min((p.trans + t.p[Math.min(n - 1, Math.round(c.s)) * 6 + 3]) / pas, 0.75 * Math.min(prev, next)))
        for (let i = Math.floor(c.s - half); i <= Math.ceil(c.s + half); i++) {
          if (!t.closed && (i < 0 || i >= n)) continue
          const u = Math.min(1, Math.abs(i - c.s) / half); add[((i % n) + n) % n] += (rond ? Math.max(0, c.up) * 2 : c.up) * (p.leve / 2) * (0.5 + 0.5 * Math.cos(Math.PI * u))
        }
      })
      for (let i = 0; i < n; i++) t.p[i * 6 + 2] += add[i]
    })
  }
  const items: Item[] = []
  const zones = (o: number[], closed: boolean, soude = false) => { const s = Math.max(1, Math.floor(0.6 / pas)), pts: number[] = [], n = o.length / 6; for (let i = 0; i < n; i += s) pts.push(o[i * 6], o[i * 6 + 1], o[i * 6 + 2], o[i * 6 + 3], o[i * 6 + 4]); if (!closed) { const i = n - 1; pts.push(o[i * 6], o[i * 6 + 1], o[i * 6 + 2], o[i * 6 + 3], o[i * 6 + 4]) } items.push({ pts, soude, fort: true }) }
  const creux = rond && p.support === 'grave'
  const fond = Math.min(0.55, p.corpsE * 0.35)                                   // profondeur d'une gravure
  for (const t of lettres) { ops.push({ k: 'trait', g: g++, own: 0, p: creux ? t.p.map((v, i) => (i % 6 === 2 ? p.corpsE : i % 6 === 4 ? fond : v)) : t.p, closed: t.closed, sec: creux ? 'ovale' : p.section, creux }); if (!creux) zones(t.p, t.closed, corps) }

  // 5. Pierres : sur les points, posées à la main, en pavage le long du plus long trait
  const pierres: Pierre[] = [], jeu = 0.05, paroi = Math.max(0.45, p.plancher * 0.6), ratio = TAILLES[p.pierre].ratio
  const sertir = (x: number, y: number, z: number, d: number, bas: number, serti: Params['serti'], tan?: [number, number], pas?: number) => {
    const f = place(S, x, y, z), c = outline(p.pierre, d), gg = g++
    if (tan) { const l = Math.hypot(tan[0], tan[1]) || 1, tx = tan[0] / l, ty = tan[1] / l, ax = f.ax, ay = f.ay; f.ax = [0, 1, 2].map((i) => ax[i] * tx + ay[i] * ty) as V3; f.ay = [0, 1, 2].map((i) => ay[i] * tx - ax[i] * ty) as V3 }
    if (serti === 'rail' && !pas) serti = 'clos'                              // un rail tient une file de pierres, pas une pierre seule
    pierres.push({ x, y, z, d, ...f })
    ops.push({ k: 'siege', g: gg, own: 2, ...f, d, c, serti, jeu, paroi, bas, pas })
    const pt = (u: number, v: number, w: number): V3 => [0, 1, 2].map((i) => f.o[i] + f.ax[i] * u + f.ay[i] * v + f.az[i] * w) as V3
    if (serti === 'griffes' || serti === 'grain') {
      const n = c.length / 2, k = p.pierre === 'rond' && d >= 3 && serti === 'griffes' ? 6 : 4, r = Math.max(0.32, d * (serti === 'griffes' ? 0.085 : 0.12))
      for (let i = 0; i < k; i++) {
        // Quatre angles : en diagonale, sauf les pierres à pointe, tenues par leurs pointes.
        const pointe = p.pierre === 'poire' || p.pierre === 'marquise' || p.pierre === 'coeur', q = Math.round((n * (i + (pointe ? 0 : 0.5))) / k) % n
        let ux = c[q * 2], uy = c[q * 2 + 1]
        if (n === 4) { ux = c[i * 2]; uy = c[i * 2 + 1] } else if (n === 8) { ux = (c[(i * 4 + 2) % 16] + c[(i * 4 + 4) % 16]) / 2; uy = (c[(i * 4 + 3) % 16] + c[(i * 4 + 5) % 16]) / 2 }
        const l = Math.hypot(ux, uy) || 1, o = 1 + (jeu + r * 0.45) / l
        if (serti === 'griffes') ops.push({ k: 'fil', g: g, own: 2, monde: true, fin: true, p: [...pt(ux * 0.78, uy * 0.78, -bas + r * 0.5), r, ...pt(ux * o, uy * o, -0.02 * d), r, ...pt(ux * o * 0.95, uy * o * 0.95, 0.12 * d), r * 0.85] })
        else ops.push({ k: 'fil', g: g, own: 2, monde: true, fin: true, p: [...pt(ux * o, uy * o, -0.1 * d), r, ...pt(ux * o * 0.98, uy * o * 0.98, 0.05 * d), r * 0.8] })
      }
      g++
    }
  }
  const occupe = (x: number, y: number, d: number) => pierres.some((q) => Math.hypot(q.x - x, q.y - y) < (q.d + d) / 2 * Math.max(1, (1 + ratio) / 2) + paroi)
  for (const c of dots) {
    const r = Math.max(p.plancher * 0.75, w0(c.r)), d = p.pierreD > 0 ? p.pierreD : Math.max(1.2, 1.7 * r)
    if (p.points && !creux) {
      const h = p.epaisseur / 2, z = Math.max(zl + h - 0.08 * d, zl - h + (corps ? 0.3 : 0.5) * d)
      sertir(c.x, c.y, z, d, z - (zl - h), p.serti === 'siege' || p.serti === 'rail' ? 'clos' : p.serti)
      items.push({ pts: [c.x, c.y, zl, d / 2 + paroi, h], soude: corps })
    } else {
      const h = Math.max(p.plancher / 2, p.section === 'fil' ? r : p.epaisseur / 2), q = [c.x, c.y, creux ? p.corpsE : zl, r, creux ? fond : h, 0]
      ops.push({ k: 'trait', g: g++, own: 0, p: q, closed: false, sec: creux ? 'ovale' : p.section, creux }); if (!creux) items.push({ pts: q.slice(0, 5), soude: corps })
    }
  }
  const surface = (x: number, y: number) => { let z = corps ? p.corpsE : -Infinity, best = Infinity, h = p.corpsE; for (const t of lettres) for (let i = 0; i < t.p.length; i += 6) { const d = Math.hypot(t.p[i] - x, t.p[i + 1] - y); if (d < t.p[i + 3] && d < best && !creux) { best = d; z = t.p[i + 2] + t.p[i + 4]; h = 2 * t.p[i + 4] } } return z === -Infinity ? { z: zl + p.epaisseur / 2, h: p.epaisseur, sur: false } : { z, h, sur: true } }
  for (const q of m.pierres) { const d = p.pierreD > 0 ? p.pierreD : 2, s = surface(q.x, q.y); sertir(q.x, q.y, s.z - 0.03 * d, d, Math.max(s.h, 0.5 * d) - 0.03 * d, p.serti); items.push({ pts: [q.x, q.y, s.z - s.h / 2, d / 2 + paroi, s.h / 2], soude: corps }) }
  if (p.paves > 0) {
    let posees = 0
    const file: number[] = [], rail = p.serti === 'rail', gorge = (d: number) => { if (rail && file.length >= 12) ops.push({ k: 'trait', g: g++, own: 0, p: file, closed: false, sec: 'plat', creux: true }); void d }   // la gorge du rail : plus étroite que les pierres, elle suit la surface
    const lon = [...lettres].sort((a, b) => b.p.length - a.p.length)[0]
    if (corps && !lettres.length) {
      const arc = Math.min((S.C * p.couvre) / 360, demi * 2), tour = p.couvre >= 339 && demi === Infinity, st = tour ? S.C / p.paves : arc / Math.max(1, p.paves - 1)
      for (let i = 0; i < p.paves; i++) { const x = tour ? i * st - S.C / 2 : (i - (p.paves - 1) / 2) * st; if (!occupe(x, 0, p.paveD) && (!tour || st >= p.paveD + 0.3)) { sertir(x, 0, p.corpsE - (p.serti === 'rail' ? 0.25 : 0.05) * p.paveD, p.paveD, 0.5 * p.paveD, p.serti === 'clos' || p.serti === 'demi' ? 'grain' : p.serti, [1, 0], st); posees++ } }
      if (rail && posees > 1) { const x0 = tour ? -S.C / 2 : -((p.paves - 1) / 2) * st - st / 2, x1 = tour ? S.C / 2 : ((p.paves - 1) / 2) * st + st / 2; for (let x = x0; x <= x1 + 1e-6; x += 0.25) file.push(x, 0, p.corpsE, 0.4 * p.paveD, 0.3 * p.paveD, 0); gorge(p.paveD) }
    } else if (lon && !creux) {
      const n = lon.p.length / 6
      for (let i = 0; i < p.paves; i++) { const j = Math.min(n - 1, Math.floor((n * (i + 0.5)) / p.paves)) * 6, x = lon.p[j], y = lon.p[j + 1], d = p.paveD; if (occupe(x, y, d)) continue; const ja = Math.max(0, j - 6), jb = Math.min((n - 1) * 6, j + 6), pas = (Math.hypot(lon.p[jb] - lon.p[ja], lon.p[jb + 1] - lon.p[ja + 1]) / Math.max(1, (jb - ja) / 6)) * (n / p.paves); sertir(x, y, lon.p[j + 2] + lon.p[j + 4] - (p.serti === 'rail' ? 0.25 : 0.05) * d, d, Math.max(2 * lon.p[j + 4], 0.5 * d) - 0.05 * d, p.serti, [lon.p[jb] - lon.p[ja], lon.p[jb + 1] - lon.p[ja + 1]], Math.min(pas, d * 1.6)); posees++ }
      if (rail && posees > 1) { const ja = Math.floor((n * 0.5) / p.paves), jb = Math.min(n - 1, Math.floor((n * (p.paves - 0.5)) / p.paves)); for (let j = ja; j <= jb; j++) file.push(lon.p[j * 6], lon.p[j * 6 + 1], lon.p[j * 6 + 2] + lon.p[j * 6 + 4], 0.4 * p.paveD, 0.3 * p.paveD, 0); gorge(p.paveD) }
    }
    if (posees < p.paves) alertes.push(`${posees} pierres posées sur ${p.paves} : la place manque pour les autres.`)
  }

  // Bas-relief d'après une image : une seule pièce pleine, à plat.
  if (p.source === 'image' && m.relief) {
    if (rond) alertes.push('Le bas-relief d’après image se monte à plat (pendentif, broche, boucles, boutons de manchette) : choisir un de ces bijoux.')
    else {
      const R = m.relief, d = grille(R), pas2 = Math.max(1, Math.round(Math.max(R.w, R.h) / 48))
      let px = p.taille / Math.max(R.w, R.h)
      if (cadre) { let mx = 0; for (let y = 0; y < R.h; y += pas2) for (let x = 0; x < R.w; x += pas2) if (d[y * R.w + x]) mx = Math.max(mx, norm(x - R.w / 2, R.h / 2 - y, cadre.a, cadre.b, cadre.e)); px = mx ? p.remplissage / mx : px }
      ops.push({ k: 'relief', g: g++, own: 0, w: R.w, h: R.h, d, px, haut: p.relief, base: p.epaisseur, bord: p.reliefBord })
      const pts: number[] = []
      for (let y = 0; y < R.h; y += pas2) for (let x = 0; x < R.w; x += pas2) if (d[y * R.w + x]) pts.push((x + 0.5 - R.w / 2) * px, (R.h / 2 - y - 0.5) * px, 0, pas2 * px * 0.6, p.epaisseur / 2)
      if (pts.length) items.push({ pts, soude: false, fort: true })
    }
  }
  // 6. Supports : cadre, fond, corps de bague
  const hl = p.epaisseur / 2
  if (!rond) {
    const zf = -hl - p.fondE * 0.2, fond = p.fond !== 'ouvert'                      // le fond mord dans le dos des lettres
    const c = cadre ?? (fond ? (() => { const b = bounds(flat.length ? flat : [{ p: [0, 0, p.taille / 2] }]); return { a: (b.x1 - b.x0) / 2 + 1, b: (b.y1 - b.y0) / 2 + 1, e: 4 } })() : null)
    if (fond && !cadre) alertes.push('Un fond demande un cadre : contour en coussin ajouté autour du dessin.')
    if (c) {
      const lo = fond ? zf - p.fondE / 2 : -hl, hi = hl, o: number[] = [], n = 240
      for (let i = 0; i < n; i++) { const a = (2 * Math.PI * i) / n, co = Math.cos(a), si = Math.sin(a), r = 1 / (Math.abs(co / c.a) ** c.e + Math.abs(si / c.b) ** c.e) ** (1 / c.e); o.push(co * r, si * r, (lo + hi) / 2, p.cadreL / 2, (hi - lo) / 2, 0) }
      const oo = resample(o, 0.5, true, 6)
      ops.push({ k: 'trait', g: g++, own: 1, p: oo, closed: true, sec: fond ? 'plat' : p.section === 'fil' ? 'ovale' : p.section }); zones(oo, true)
      if (p.fond === 'plein') { ops.push({ k: 'plaque', g: g++, own: 1, a: c.a, b: c.b, e: c.e, z: zf, h: p.fondE / 2 }); for (const i of items) i.soude = true }
      if (p.fond === 'girih') {
        const W = 2 * c.a + 4, H = 2 * c.b + 4, t = TILINGS.find((x) => x.id === p.maille)!, gi = girih({ tiling: t.id, angle: classicAngle(t), saut: 1, delta: 0, module: p.module, rotation: 0, bande: p.bande, style: 'lignes' }, W, H), gg = g++
        for (const s of gi.segs) {
          // Le contour est convexe : un brin y entre et en sort une fois au plus.
          const q: number[] = []; const M = 16
          for (let i = 0; i <= M; i++) { const x = s.a[0] + ((s.b[0] - s.a[0]) * i) / M - W / 2, y = H / 2 - (s.a[1] + ((s.b[1] - s.a[1]) * i) / M); if (norm(x, y, c.a, c.b, c.e) <= 1) q.push(x, y) }
          if (q.length >= 4) { const o2 = [q[0], q[1], zf, p.bande / 2, p.fondE / 2, 0, q[q.length - 2], q[q.length - 1], zf, p.bande / 2, p.fondE / 2, 0]; ops.push({ k: 'trait', g: gg, own: 1, p: o2, closed: false, sec: 'plat' }) }
        }
        // Une lettre posée sur le treillis y est soudée dès qu'elle croise un brin.
        for (const it of items) if (it.pts.length > 5 * 4) it.soude = true
      }
      if (p.fond === 'moucharabieh') {
        // Treillis en losanges, une perle à chaque nœud : le claustra de bois tourné, à l'échelle du bijou.
        const gg = g++, st = p.module, R = Math.max(c.a, c.b) + st, d = Math.SQRT1_2, K = Math.ceil(R / st)
        for (const [ux, uy] of [[d, d], [d, -d]]) for (let k = -K; k <= K; k++) {
          const q: number[] = []
          for (let s = -R; s <= R; s += 0.5) { const x = ux * s - uy * k * st, y = uy * s + ux * k * st; if (norm(x, y, c.a, c.b, c.e) <= 1) q.push(x, y, zf, p.bande / 2, p.fondE / 2, 0) }
          if (q.length >= 12) ops.push({ k: 'trait', g: gg, own: 1, p: q, closed: false, sec: 'ovale' })
        }
        for (let i = -K; i <= K; i++) for (let j = -K; j <= K; j++) { const x = d * (j - i) * st, y = d * (i + j) * st; if (norm(x, y, c.a, c.b, c.e) <= 0.94) ops.push({ k: 'trait', g: gg, own: 1, p: [x, y, zf, p.bande * 1.05, p.fondE * 0.8, 0], closed: false, sec: 'ovale' }) }
        for (const it of items) if (it.pts.length > 5 * 4) it.soude = true
      }
      if (fond) { items[items.length - 1].soude = true }
    }
  } else {
    const ouvert = demi !== Infinity
    if (corps) { ops.push({ k: 'bande', g: g++, own: 1, H: p.corpsL, E: p.corpsE, demi }); items.push({ pts: [0, 0, p.corpsE / 2, 1, p.corpsE / 2], soude: true }) }
    else {
      const jonc = (f: (x: number) => number, x0: number, x1: number, closed: boolean) => { const n = Math.max(8, Math.ceil((x1 - x0) / 0.25)), o: number[] = []; for (let i = 0; i < (closed ? n : n + 1); i++) { const x = x0 + ((x1 - x0) * i) / n; o.push(x, f(x), p.corpsE / 2, p.cadreL / 2, p.corpsE / 2, 0) } ops.push({ k: 'trait', g: g++, own: 1, p: o, closed, sec: 'ovale' }); zones(o, closed) } // un jonc est ovale : pas d'arête vive contre le doigt, ni de bord dentelé au maillage
      const H = p.corpsL / 2
      if (p.support === 'ajoure') {
        for (const s of [1, -1]) jonc(() => s * H, ouvert ? -demi : -S.C / 2, ouvert ? demi : S.C / 2, !ouvert)
        if (ouvert) for (const s of [1, -1]) { const o: number[] = []; for (let i = 0; i <= 8; i++) o.push(s * demi, -H + (2 * H * i) / 8, p.corpsE / 2, p.cadreL / 2, p.corpsE / 2, 0); ops.push({ k: 'trait', g: g++, own: 1, p: o, closed: false, sec: p.section === 'fil' ? 'ovale' : p.section }); zones(o, false) }
      } else {
        // Anneau fin : il part de l'extrémité gauche du mot, fait le tour et revient à sa droite.
        const ext: { x0: number; y0: number; x1: number; y1: number }[] = [], par = Math.max(1, p.repet)
        const all = [...lettres.flatMap((t) => { const q: number[][] = []; for (let i = 0; i < t.p.length; i += 6) q.push([t.p[i], t.p[i + 1]]); return q }), ...dots.map((d) => [d.x, d.y])]
        if (all.length) {
          const X0 = Math.min(...all.map((q) => q[0])), X1 = Math.max(...all.map((q) => q[0])), pw = (X1 - X0) / par
          for (let i = 0; i < par; i++) { const s = all.filter((q) => q[0] >= X0 + i * pw - 1e-6 && q[0] <= X0 + (i + 1) * pw + 1e-6); if (!s.length) continue; const l = s.reduce((a, b) => (b[0] < a[0] ? b : a)), r = s.reduce((a, b) => (b[0] > a[0] ? b : a)); ext.push({ x0: l[0], y0: l[1], x1: r[0], y1: r[1] }) }
        }
        const ease = (t: number) => t * t * (3 - 2 * t)
        if (!ext.length) jonc(() => 0, ouvert ? -demi : -S.C / 2, ouvert ? demi : S.C / 2, !ouvert)
        else {
          for (let i = 0; i + 1 < ext.length; i++) { const a = ext[i], b = ext[i + 1]; if (b.x0 > a.x1 + 0.2) jonc((x) => a.y1 + (b.y0 - a.y1) * ease((x - a.x1) / (b.x0 - a.x1)), a.x1, b.x0, false) }
          const a = ext[ext.length - 1], b = ext[0], xb = b.x0 + S.C, yy = (x: number) => { const t = (x - a.x1) / (xb - a.x1), q = Math.min(1, Math.min(t, 1 - t) * 4); return (t < 0.5 ? a.y1 : b.y0) * (1 - ease(q)) }
          if (xb - a.x1 < 1) alertes.push('Le mot fait tout le tour : pas de place pour l’anneau.')
          else if (ouvert) { const mid = S.C / 2; jonc(yy, a.x1, Math.max(a.x1 + 1, mid - p.ouverture / 2), false); jonc(yy, Math.min(xb - 1, mid + p.ouverture / 2), xb, false) } else jonc(yy, a.x1, xb, false)
        }
      }
    }
    if (grave.length) {
      // Gravure intérieure : lue de l'intérieur, donc retournée ; 0,3 mm de profondeur.
      const b = bounds(grave), H = Math.min(p.corpsL * 0.55, 3), k = Math.min(H / (b.y1 - b.y0), (S.C * 0.6) / (b.x1 - b.x0)), cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2
      if (corps) { for (const t of grave) { const q = t.point ? t.p : resample(t.p, 0.25 / k, t.closed), o: number[] = []; for (let i = 0; i < q.length; i += 3) o.push(S.C / 2 - (q[i] - cx) * k, (q[i + 1] - cy) * k, 0, Math.max(0.12, q[i + 2] * k), 0.3, 0); ops.push({ k: 'trait', g: g++, own: 1, p: o, closed: t.closed, sec: 'plat', creux: true }) } if (demi !== Infinity) alertes.push('Gravure intérieure placée au dos : elle tombe sur l’ouverture.') }
      else alertes.push('La gravure intérieure demande un bandeau (relief ou gravé).')
    }
  }

  // 7. Centre de gravité (lettres et pierres) et bélière
  let mx = 0, mt = 0
  for (const t of lettres) for (let i = 0; i < t.p.length; i += 6) { const a = t.p[i + 3] * t.p[i + 4]; mx += a * t.p[i]; mt += a }
  const cg = mt && !cadre ? mx / mt : cadre && mt ? (mx / mt) * 0.4 : 0, bel: V3[] = []
  const accessoire = p.bijou === 'broche' || p.bijou === 'manchettes' || p.bijou === 'peigne'
  if (!rond && !accessoire && p.beliere !== 'aucune') {
    const f = p.belF / 2, R = p.belD / 2 + f, larg = cadre ? cadre.a : (() => { const b = bounds(flat.length ? flat : [{ p: [0, 0, 1] }]); return (b.x1 - b.x0) / 2 })()
    // Le point d'attache : le plus haut d'une lettre ou du cadre (jamais un serti ni un pont), sans trop s'écarter de l'aplomb voulu.
    const haut = (x0: number): [number, number] => {
      let best = -Infinity, bx = x0, by = 0
      for (const it of items.some((q) => q.fort) ? items.filter((q) => q.fort) : items) for (let i = 0; i < it.pts.length; i += 5) { const top = it.pts[i + 1] + it.pts[i + 3] * 0.85, sc = top - 1.2 * Math.abs(it.pts[i] - x0); if (sc > best) { best = sc; bx = it.pts[i]; by = top } }
      return [bx, by]
    }
    const oeil = (x: number, y: number, face: boolean) => {
      const o: number[] = [], n = 40, cy = y + R - f * 0.7, gg = g++
      for (let i = 0; i <= n; i++) { const a = (2 * Math.PI * i) / n; o.push(x + (face ? Math.sin(a) * R : 0), cy - Math.cos(a) * R, face ? 0 : Math.sin(a) * R, f) }
      ops.push({ k: 'fil', g: gg, own: 1, p: o }); ops.push({ k: 'fil', g: gg, own: 1, p: [x, y - f * 0.9, 0, f * 1.15, x, y + f * 0.4, 0, f * 1.05] }); bel.push([x, cy, 0]); items.push({ pts: [x, y - f * 0.6, 0, f, f], soude: false })
    }
    if (p.bijou === 'collier') { for (const s of [-1, 1]) { const [x, y] = haut(s * larg * (cadre ? 0.82 : 0.93)); oeil(x, y, true) } }
    else {
      const vise = cg + p.belX * larg * 0.6, [x, y] = haut(vise)
      oeil(x, y, p.beliere === 'face' || p.bijou === 'boucles')
      if (Math.abs(x - vise) > Math.max(1.5, larg * 0.15)) alertes.push(`Bélière à ${(Math.abs(x - vise)).toFixed(1).replace('.', ',')} mm de l’aplomb du centre de gravité : le pendentif penchera. Ajouter un cadre, déplacer l’attache, ou passer en collier à deux attaches.`)
    }
  }

  // 8. Ponts : l'arbre le plus court qui relie tout ce qui ne se touche pas
  const ponts: number[][] = []
  if (items.length > 1) {
    const N = items.length, used = new Uint8Array(N), dist = new Float64Array(N).fill(Infinity), ea = new Array<number[]>(N), eb = new Array<number[]>(N), per = rond ? S.C : 0
    const reach = (i: number) => {
      const A = items[i].pts
      for (let j = 0; j < N; j++) {
        if (used[j]) continue
        if (items[i].soude && items[j].soude) { dist[j] = -1; continue }
        const B = items[j].pts
        for (let a = 0; a < A.length; a += 5) for (let b = 0; b < B.length; b += 5) {
          let dx = A[a] - B[b]; if (per) dx -= per * Math.round(dx / per)
          const d = Math.max(Math.hypot(dx, A[a + 1] - B[b + 1]) - A[a + 3] - B[b + 3], Math.abs(A[a + 2] - B[b + 2]) - A[a + 4] - B[b + 4])
          if (d < dist[j]) { dist[j] = d; ea[j] = A.slice(a, a + 5); eb[j] = [A[a] - dx, B[b + 1], B[b + 2], B[b + 3], B[b + 4]] }
        }
      }
    }
    // Départ par la pièce la plus étendue.
    let cur = 0; items.forEach((it, i) => { if (it.pts.length > items[cur].pts.length) cur = i })
    for (let k = 1; k < N; k++) {
      used[cur] = 1; reach(cur)
      let best = -1; for (let j = 0; j < N; j++) if (!used[j] && (best < 0 || dist[j] < dist[best])) best = j
      cur = best
      if (dist[best] < -0.18 || p.pont === 'aucun') continue
      const a = ea[best], b = eb[best], r = p.pontD / 2, zz = (q: number[]) => (p.pont === 'arriere' ? q[2] - q[4] + r : q[2]), o: number[] = [], L = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), n = 10
      for (let i = 0; i <= n; i++) { const t = i / n, bout = Math.abs(2 * t - 1), gros = p.pont === 'organique' ? 1 + 0.3 * bout ** 2 * Math.min(1, L / 2) : 1; o.push(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, zz(a) + (zz(b) - zz(a)) * t, r * gros) }
      ops.push({ k: 'fil', g: g++, own: 1, p: o }); ponts.push(o)
    }
  }
  // 9. Fermoirs et charnières : des pièces à part, comptées dans `attendu`
  let attendu = 1
  {
    const tous = items.flatMap((it) => { const q: number[] = []; for (let i = 0; i < it.pts.length; i += 5) q.push(it.pts[i], it.pts[i + 1], it.pts[i + 3]); return q }), bb = bounds([{ p: tous.length ? tous : [0, 0, 5] }])
    const rondelle = (cx: number, cy: number, R: number, r: number, gg: number) => { const o: number[] = []; for (let i = 0; i <= 36; i++) { const a = (2 * Math.PI * i) / 36; o.push(cx + Math.cos(a) * R, cy + Math.sin(a) * R, 0, r) } ops.push({ k: 'fil', g: gg, own: 1, p: o, monde: true }) }
    if (!rond && p.fermoir === 'baton') {
      const y = bb.y0 - 9, ga = g++, gb = g++
      rondelle(-8, y, 4.3, 0.75, ga); rondelle(-14.1, y, 1.6, 0.55, ga)                // l'anneau et son œillet
      ops.push({ k: 'fil', g: gb, own: 1, monde: true, p: [1, y - 1.2, 0, 0.85, 15, y - 1.2, 0, 0.85] }); rondelle(8, y + 1.2, 1.6, 0.55, gb)   // le bâtonnet (14 mm, plus long que l'anneau n'est large) et son œillet
      attendu += 2
    }
    if (!rond && p.fermoir === 'crochet') {
      const y = bb.y0 - 8, o: number[] = [], R = 2.3
      for (let i = 30; i >= 0; i--) { const a = -Math.PI / 2 + (Math.PI * 1.45 * i) / 30; o.push(R * Math.cos(a), y + R + R * Math.sin(a), 0, 0.65) }
      for (let i = 1; i <= 30; i++) { const a = -Math.PI / 2 + (Math.PI * 1.45 * i) / 30; o.push(-R * Math.cos(a), y - R - R * Math.sin(a), 0, 0.65) }
      ops.push({ k: 'fil', g: g++, own: 1, p: o, monde: true }); attendu += 1
    }
    if (accessoire) {
      // Le métal le plus proche d'un point : c'est là qu'une tige peut se souder.
      const pres = (x: number, y: number) => { let b = [x, y, 0, 1, hl], d = Infinity; for (const it of items) for (let i = 0; i < it.pts.length; i += 5) { const q = Math.hypot(it.pts[i] - x, it.pts[i + 1] - y); if (q < d) { d = q; b = it.pts.slice(i, i + 5) } } return b }
      const dos = (q: number[]) => q[2] - q[4] - (p.fond !== 'ouvert' ? p.fondE : 0)
      if (p.bijou === 'broche') {
        // Deux tenons au dos, percés par l'épingle (apprêt rapporté : charnière et crochet à souder).
        for (const s of [-1, 1]) { const q = pres(((bb.x1 - bb.x0) / 2) * 0.62 * s + (bb.x0 + bb.x1) / 2, (bb.y0 + bb.y1) / 2 + (bb.y1 - bb.y0) * 0.12), z = dos(q); ops.push({ k: 'fil', g: g++, own: 1, monde: true, p: [q[0], q[1], z + 0.5, 0.95, q[0], q[1], z - 3, 0.95] }) }
      } else if (p.bijou === 'manchettes') {
        const q = pres((bb.x0 + bb.x1) / 2, (bb.y0 + bb.y1) / 2), z = dos(q), gg = g++
        ops.push({ k: 'fil', g: gg, own: 1, monde: true, p: [q[0], q[1], z + 0.5, 1.15, q[0], q[1], z - 9, 1.05] })
        ops.push({ k: 'fil', g: gg, own: 1, monde: true, p: [q[0] - 7, q[1], z - 9, 1.3, q[0], q[1], z - 9, 1.6, q[0] + 7, q[1], z - 9, 1.3] })
        if (p.fond === 'ouvert') alertes.push('Boutons de manchette : la tige se soude au brin le plus proche du centre. Un fond plein la tient mieux.')
      } else {
        // Peigne : une barre qui traverse le bas du dessin, et des dents effilées.
        const y = bb.y0 + (bb.y1 - bb.y0) * 0.14, xs: number[] = []
        for (const it of items) for (let i = 0; i < it.pts.length; i += 5) if (Math.abs(it.pts[i + 1] - y) < 1.2) xs.push(it.pts[i])
        const x0 = xs.length ? Math.min(...xs) : bb.x0, x1 = xs.length ? Math.max(...xs) : bb.x1, n = Math.max(3, Math.round((x1 - x0) / 4.5)), gg = g++, L = Math.max(30, (bb.y1 - bb.y0) * 1.1)
        ops.push({ k: 'fil', g: gg, own: 1, monde: true, p: [x0, y, 0, 1.2, x1, y, 0, 1.2] })
        for (let i = 0; i <= n; i++) { const x = x0 + ((x1 - x0) * i) / n; ops.push({ k: 'fil', g: gg, own: 1, monde: true, p: [x, y, 0, 1.05, x, y - L * 0.6, 0, 0.95, x, y - L, 0, 0.55] }) }
      }
    }
    if (p.fermoir === 'charniere' && p.bijou === 'bracelet') {
      if (p.ouverture > 0) alertes.push('Charnière : fermer l’ouverture du bracelet (ouverture à 0), sinon il n’y a rien à articuler.')
      else {
        const rc = Math.max(1.1, p.corpsE * 0.5 + 0.5), H = p.support === 'anneau' ? Math.max(p.cadreL, 3) : p.corpsL + (p.support === 'ajoure' ? p.cadreL : 0)
        for (const s of [-1, 1]) ops.push({ k: 'charniere', g: g++, own: 1, ...place(S, (s * S.C) / 4, 0, rc), H, rc, pin: 0.5, gap: 0.22, n: 3 })
        attendu = 2
        if (p.couvre * p.repet > 170 && p.support !== 'grave') alertes.push('La calligraphie passe sur les charnières (à un quart de tour de chaque côté) : réduire l’arc couvert sous 170°.')
      }
    }
  }
  const all = items.flatMap((it) => { const q: number[] = []; for (let i = 0; i < it.pts.length; i += 5) q.push(it.pts[i], it.pts[i + 1], it.pts[i + 3]); return q })
  return { points: dots, ops, surf: S, lettres, croix, conflits, ponts, pierres, cadre, bel, cg, adouci: p.adouci, copies: p.bijou === 'boucles' || p.bijou === 'manchettes' ? 2 : 1, attendu, alertes, box: bounds([{ p: all.length ? all : [0, 0, 5] }]) }
}

/** Trait tracé au calame : la largeur suit l'angle de la plume, le contraste et la pression. */
export function calame(q: { x: number; y: number; f: number }[], o: { largeur: number; angle: number; contraste: number; lissage: number; effile: number }): Trait | null {
  if (q.length < 2) return null
  let p = q.flatMap((v) => [v.x, v.y, Math.max(0.15, v.f)])
  const L = (() => { let s = 0; for (let i = 1; i < q.length; i++) s += Math.hypot(q[i].x - q[i - 1].x, q[i].y - q[i - 1].y); return s })()
  if (L < 0.4) return null
  p = relax(resample(p, Math.max(0.25, o.largeur * 0.25), false), false, Math.round(o.lissage * 14))
  const n = p.length / 3, a = (o.angle * Math.PI) / 180, w: number[] = []
  for (let i = 0; i < n; i++) {
    const i0 = Math.max(0, i - 1) * 3, i1 = Math.min(n - 1, i + 1) * 3, dir = Math.atan2(p[i1 + 1] - p[i0 + 1], p[i1] - p[i0]), u = Math.min(i, n - 1 - i) / Math.max(1, (n - 1) * 0.18)
    w.push((o.largeur / 2) * (1 - o.contraste + o.contraste * Math.abs(Math.sin(dir - a))) * (0.5 + p[i * 3 + 2]) * (1 - o.effile * (1 - Math.min(1, u)) ** 1.5))
  }
  const out: number[] = []; for (let i = 0; i < n; i++) out.push(p[i * 3], p[i * 3 + 1], w[i])
  return { p: relax(out, false, 1), closed: false, el: -1 }
}

// ───────────── mesures et prix ─────────────
export const masse = (mm3: number, metal: string) => (mm3 * (METAUX[metal]?.densite ?? 0)) / 1000
/** Tours de doigt : circonférence intérieure en mm (taille européenne ISO 8653) et taille américaine. */
export const tailles = (d: number) => ({ eu: Math.PI * d, us: (d - 11.63) / 0.8128 })

export interface Couts { gramme: number; gramme2: number; pierre: number; pertes: number; impression: number; fonte: number; sertissage: number; polissage: number; heures: number; taux: number; emballage: number; frais: number; marge: number }
export const COUTS0: Couts = { gramme: 0, gramme2: 0, pierre: 0, pertes: 10, impression: 0, fonte: 0, sertissage: 0, polissage: 0, heures: 0, taux: 0, emballage: 0, frais: 0, marge: 0 }
export function prix(c: Couts, g1: number, g2: number, pierres: number) {
  const metal = (g1 * c.gramme + g2 * c.gramme2) * (1 + c.pertes / 100), gemmes = pierres * (c.pierre + c.sertissage), atelier = c.impression + c.fonte + c.polissage + c.heures * c.taux + c.emballage
  const revient = (metal + gemmes + atelier) * (1 + c.frais / 100)
  return { metal, gemmes, atelier, revient, vente: revient * (1 + c.marge / 100) }
}
export { CULASSE }
