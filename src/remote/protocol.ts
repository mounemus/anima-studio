/**
 * Télécommande : ce que la tablette ou le téléphone envoie à l'application ouverte sur le PC, et le calcul
 * des positions. Le PC revalide tout ce qui arrive (`parse`) : rien n'est cru sur parole.
 */

export type Msg =
  /** pointeur dans la vue du PC (0..1 depuis le coin haut gauche), posé ou non ; pression du stylet, −1 sans stylet ;
   *  `c` : en levant, jeter le trait (c'était un toucher ou le début d'un geste à deux doigts) ;
   *  `e` : bouton du stylet tenu, ce geste efface au lieu de tracer ;
   *  `tx`, `ty` : inclinaison du stylet en degrés (0 sans stylet, ou s'il ne la mesure pas) */
  | { t: 'ptr'; x: number; y: number; d: boolean; p: number; c: boolean; e: boolean; tx: number; ty: number }
  /** toucher bref : choisir l'objet sous le pointeur */
  | { t: 'tap'; x: number; y: number }
  /** manier l'espace : glisser (en largeurs de vue), zoom autour de (cx, cy), pivoter, tourner ; `end` clôt le geste */
  | { t: 'nav'; dx: number; dy: number; s: number; r: number; yaw: number; pitch: number; cx: number; cy: number; end: boolean }
  /** la télécommande reçoit (ou ne reçoit plus) la scène en vidéo : le PC cesse (ou reprend) l'envoi d'images fixes */
  | { t: 'vid'; on: boolean }
  /** pose de l'appareil : cap et inclinaison en radians (`on: false` : le gyroscope est coupé) */
  | { t: 'gyro'; on: boolean; h: number; tilt: number }
  /** `mem` : mémoriser la vue en cours ; `onobj` : faire passer le plan de dessin par l'objet choisi ;
   *  `apply` : donner à l'objet choisi les réglages du trait (couleur, matière, section, épaisseur) ;
   *  `raise` : élever le trait choisi (sa copie à la hauteur du plan horizontal, reliée par des montants) */
  | { t: 'cmd'; name: 'undo' | 'redo' | 'fit' | 'recenter' | 'delete' | 'mem' | 'onobj' | 'apply' | 'raise' }
  /** plan de travail, là où tombe le trait : automatique, sol, face, côté du dessin, ou face à l'écran ; `next` : le suivant */
  | { t: 'cmd'; name: 'wplane'; data: typeof WPLANES[number] | 'next' }
  /** `section` et `mat` : section et matière du trait ; `color` : sa couleur (#rrggbb) */
  | { t: 'cmd'; name: 'plane' | 'tool' | 'section' | 'mat' | 'color'; data: string }
  /** épaisseur du trait, de 1 à 40 */
  | { t: 'cmd'; name: 'size'; data: number }
  /** symétrie du dessin : aucune, miroir, ou radiale autour de l'axe vertical */
  | { t: 'cmd'; name: 'sym'; data: 'none' | 'mirror' | 'radial' }
  /** `symn` : répétitions de la symétrie radiale ; `view` : revenir à la vue mémorisée de ce rang (0 = la première) ; `forget` : l'oublier */
  | { t: 'cmd'; name: 'symn' | 'view' | 'forget'; data: number }
  | { t: 'cmd'; name: 'zoom'; data: number }
  /** avancer (positif) ou reculer (négatif) le plan de dessin, en pas */
  | { t: 'cmd'; name: 'depth'; data: number }
  /** poser le plan de dessin à cette profondeur (−3 loin … +3 près, 0 au centre) : le curseur de la télécommande */
  | { t: 'cmd'; name: 'depthto'; data: number }
  | { t: 'cmd'; name: 'orbit'; data: [number, number] }

export interface Choice { id: string; label: string }
/** Ce que le PC annonce à la télécommande : proportions de sa vue, outil en cours, liste des outils, symétrie du dessin,
 *  nombre de vues mémorisées, réglages du trait (couleur, épaisseur, section, matière) avec leurs choix,
 *  position du plan de travail le long de sa normale (`depth`) et s'il y a un objet choisi (`sel`). */
export interface Hello {
  t: 'hello'; aspect: number; tool: string; tools: { id: string; icon: string; label: string }[]; sym: 'none' | 'mirror' | 'radial'; symN: number; views: number
  color: string; size: number; section: string; mat: string; sections: Choice[]; mats: Choice[]; swatches: string[]
  depth: number; sel: boolean
  /** plan de travail choisi, et plan en vigueur (0 côté, 1 sol, 2 face, 3 écran : en « auto » il suit la vue du PC) */
  wp: typeof WPLANES[number]; wax: number
}

const clamp = (lo: number, hi: number, v: number) => Math.min(hi, Math.max(lo, v))
const num = (v: unknown, lo: number, hi: number): number | null => typeof v === 'number' && Number.isFinite(v) ? clamp(lo, hi, v) : null
const or = (v: unknown, lo: number, hi: number, dflt: number) => num(v, lo, hi) ?? dflt
const word = (v: unknown): string | null => typeof v === 'string' && /^[a-z0-9-]{1,16}$/.test(v) ? v : null
const hex = (v: unknown): string | null => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null
const SIMPLE = ['undo', 'redo', 'fit', 'recenter', 'delete', 'mem', 'onobj', 'apply', 'raise'] as const
export const WPLANES = ['auto', 'floor', 'front', 'side', 'screen'] as const
export const SYMS = ['none', 'mirror', 'radial'] as const
export const MAX_VIEWS = 12

/** Un message reçu du réseau, remis dans les bornes ; `null` s'il n'est pas reconnu. */
export function parse(raw: unknown): Msg | null {
  let m: any = raw
  if (typeof raw === 'string') { if (raw.length > 400) return null; try { m = JSON.parse(raw) } catch { return null } }
  if (!m || typeof m !== 'object') return null
  switch (m.t) {
    case 'ptr': case 'tap': {
      const x = num(m.x, 0, 1), y = num(m.y, 0, 1); if (x === null || y === null) return null
      return m.t === 'tap' ? { t: 'tap', x, y } : { t: 'ptr', x, y, d: m.d === true, p: or(m.p, -1, 1, -1), c: m.c === true, e: m.e === true, tx: or(m.tx, -90, 90, 0), ty: or(m.ty, -90, 90, 0) }
    }
    case 'nav': return {
      t: 'nav', dx: or(m.dx, -1, 1, 0), dy: or(m.dy, -1, 1, 0), s: or(m.s, 0.5, 2, 1), r: or(m.r, -1, 1, 0),
      yaw: or(m.yaw, -1, 1, 0), pitch: or(m.pitch, -1, 1, 0), cx: or(m.cx, 0, 1, 0.5), cy: or(m.cy, 0, 1, 0.5), end: m.end === true,
    }
    case 'vid': return { t: 'vid', on: m.on === true }
    case 'gyro': {
      if (m.on !== true) return { t: 'gyro', on: false, h: 0, tilt: 0 }
      const h = num(m.h, -7, 7), tilt = num(m.tilt, -1.6, 1.6)
      return h === null || tilt === null ? null : { t: 'gyro', on: true, h, tilt }
    }
    case 'cmd': {
      if ((SIMPLE as readonly string[]).includes(m.name)) return { t: 'cmd', name: m.name }
      if (m.name === 'plane' || m.name === 'tool' || m.name === 'section' || m.name === 'mat') { const data = word(m.data); return data ? { t: 'cmd', name: m.name, data } : null }
      if (m.name === 'color') { const data = hex(m.data); return data ? { t: 'cmd', name: 'color', data } : null }
      if (m.name === 'size') { const data = num(m.data, 1, 40); return data === null ? null : { t: 'cmd', name: 'size', data: Math.round(data) } }
      if (m.name === 'zoom') { const data = num(m.data, 0.5, 2); return data === null ? null : { t: 'cmd', name: 'zoom', data } }
      if (m.name === 'wplane') return m.data === 'next' || (WPLANES as readonly string[]).includes(m.data) ? { t: 'cmd', name: 'wplane', data: m.data } : null
      if (m.name === 'sym') return (SYMS as readonly string[]).includes(m.data) ? { t: 'cmd', name: 'sym', data: m.data } : null
      if (m.name === 'symn') { const data = num(m.data, 2, 24); return data === null ? null : { t: 'cmd', name: 'symn', data: Math.round(data) } }
      if (m.name === 'view' || m.name === 'forget') { const data = num(m.data, 0, MAX_VIEWS - 1); return data === null ? null : { t: 'cmd', name: m.name, data: Math.round(data) } }
      if (m.name === 'depth') { const data = num(m.data, -5, 5); return data === null ? null : { t: 'cmd', name: 'depth', data: Math.round(data) } }
      if (m.name === 'depthto') { const data = num(m.data, -3, 3); return data === null ? null : { t: 'cmd', name: 'depthto', data: Math.round(data * 100) / 100 } }
      if (m.name === 'orbit' && Array.isArray(m.data)) { const a = num(m.data[0], -1.6, 1.6), b = num(m.data[1], -1.6, 1.6); return a === null || b === null ? null : { t: 'cmd', name: 'orbit', data: [a, b] } }
      return null
    }
  }
  return null
}

/** L'annonce du PC, lue côté télécommande. */
export function parseHello(raw: unknown): Hello | null {
  let m: any = raw
  if (typeof raw === 'string') { try { m = JSON.parse(raw) } catch { return null } }
  if (!m || m.t !== 'hello') return null
  const aspect = num(m.aspect, 0.2, 5); if (aspect === null) return null
  const tools = (Array.isArray(m.tools) ? m.tools : []).filter((t: any) => t && typeof t.id === 'string' && typeof t.icon === 'string' && typeof t.label === 'string').slice(0, 16)
    .map((t: any) => ({ id: t.id, icon: t.icon, label: t.label }))
  const choices = (a: unknown): Choice[] => (Array.isArray(a) ? a : []).filter((c: any) => c && word(c.id) && typeof c.label === 'string' && c.label.length <= 40).slice(0, 12).map((c: any) => ({ id: c.id, label: c.label }))
  return {
    t: 'hello', aspect, tool: typeof m.tool === 'string' ? m.tool : '', tools, sym: (SYMS as readonly string[]).includes(m.sym) ? m.sym : 'none', symN: Math.round(or(m.symN, 2, 24, 6)), views: Math.round(or(m.views, 0, MAX_VIEWS, 0)),
    color: hex(m.color) ?? '#00f0ff', size: Math.round(or(m.size, 1, 40, 8)), section: word(m.section) ?? 'round', mat: word(m.mat) ?? 'matte', sections: choices(m.sections), mats: choices(m.mats),
    swatches: (Array.isArray(m.swatches) ? m.swatches : []).map(hex).filter((c: string | null): c is string => !!c).slice(0, 12),
    depth: Math.round(or(m.depth, -12, 12, 0) * 100) / 100, sel: m.sel === true,
    wp: (WPLANES as readonly string[]).includes(m.wp) ? m.wp : 'screen', wax: Math.round(or(m.wax, 0, 3, 3)),   // un PC d'avant ce réglage dessine face à l'écran
  }
}

/** L'aperçu de la scène envoyé par le PC (`{ t: 'view', img }`) : une petite image JPEG en URL de données, ou `null`. */
export function parseView(raw: unknown): string | null {
  let m: any = raw
  if (typeof raw === 'string') { if (raw.length > 16_000 || !raw.includes('"view"')) return null; try { m = JSON.parse(raw) } catch { return null } }
  return m && m.t === 'view' && typeof m.img === 'string' && m.img.length <= 14_000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(m.img) ? m.img : null
}

export interface Rect { x: number; y: number; w: number; h: number }

/** Le cadre de la vue du PC inscrit dans la surface tactile, aux mêmes proportions : un cercle tracé reste un cercle. */
export function padRect(w: number, h: number, aspect: number): Rect {
  const rw = Math.min(w, h * aspect), rh = rw / aspect
  return { x: (w - rw) / 2, y: (h - rh) / 2, w: rw, h: rh }
}

/** Un point de la surface tactile, ramené dans la vue du PC (0..1). Hors du cadre : collé au bord. */
export const padToView = (px: number, py: number, r: Rect) => ({ x: clamp(0, 1, (px - r.x) / r.w), y: clamp(0, 1, (py - r.y) / r.h) })

/** Souris : le curseur avance comme le doigt, de la même distance en largeur et en hauteur sur l'écran du PC.
 *  `gain` : largeurs de vue parcourues pour une largeur de pavé. */
export function moveCursor(cur: { x: number; y: number }, dx: number, dy: number, padW: number, aspect: number, gain = 1.5) {
  const k = gain / Math.max(1, padW)
  return { x: clamp(0, 1, cur.x + dx * k), y: clamp(0, 1, cur.y + dy * k * aspect) }
}
