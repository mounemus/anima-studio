/**
 * Art islamique — dessin et fichiers : palettes, tracé d'un motif géométrique dans un canvas (couleur ou
 * masque « matière »), et les écritures SVG et DXF (millimètres) pour la découpe.
 */
import type { Girih } from './girih'
import type { Outline } from './trace'

export interface Palette { nom: string; fond: string; bande: string; trait: string; matiere: string; pieces: string[] }
export const PALETTES: Record<string, Palette> = {
  fes: { nom: 'Zellige de Fès', fond: '#16324f', bande: '#fbf6ea', trait: '#13202e', matiere: '#e9dfc9', pieces: ['#1f4e8c', '#2f7d5b', '#d9a441', '#f3ead7', '#0f1c2e', '#b5462f'] },
  alhambra: { nom: 'Alhambra', fond: '#6f2318', bande: '#f8f1dc', trait: '#2a1c14', matiere: '#eadcbc', pieces: ['#a8452c', '#1e4b7a', '#d6a534', '#2c2c2c', '#3d7a5f', '#efe6d0'] },
  ispahan: { nom: 'Ispahan', fond: '#0c1f4d', bande: '#fdfaf0', trait: '#081233', matiere: '#dfeaf0', pieces: ['#1aa3a3', '#1c3f94', '#f2c230', '#fdfaf0', '#56c2b8', '#0c1f4d'] },
  bois: { nom: 'Bois (moucharabieh)', fond: '#22140c', bande: '#b97a45', trait: '#2e1b0f', matiere: '#b97a45', pieces: ['#8a5a33', '#a66b3b', '#6e4526', '#c48a55', '#553318', '#9a6238'] },
  platre: { nom: 'Plâtre sculpté', fond: '#cfc7b8', bande: '#f7f3ea', trait: '#8f887a', matiere: '#f1ece1', pieces: ['#efe9dc', '#e2dbcc', '#f4efe4', '#d8d0c0', '#ebe4d6', '#dcd4c4'] },
  nuit: { nom: 'Or sur bleu nuit', fond: '#0b1430', bande: '#d9b24a', trait: '#05081a', matiere: '#d9b24a', pieces: ['#12224f', '#1b3270', '#0e1a3d', '#24418a', '#0a1330', '#162a5e'] },
}

type Ctx = CanvasRenderingContext2D
/** Tous les brins dans un chemin : chaque paire jumelle fait un coude (contact, coude, contact). */
function strands(g: Ctx, gi: Girih) {
  g.beginPath()
  gi.segs.forEach((s, i) => { if (i > s.mate) return; const m = gi.segs[s.mate]; g.moveTo(s.a[0], s.a[1]); g.lineTo(s.b[0], s.b[1]); g.lineTo(m.a[0], m.a[1]) })
}

/** Le motif en couleur. Le contexte est déjà à l'échelle (1 unité = 1 mm) et découpé au panneau. */
export function drawGirih(g: Ctx, gi: Girih, W: number, H: number, o: { bande: number; style: 'entrelacs' | 'lignes' | 'zellige'; pal: Palette }) {
  const { pal, bande: w } = o, e = Math.max(0.6, w * 0.12)
  g.lineJoin = 'miter'; g.miterLimit = 12; g.lineCap = 'butt'
  g.fillStyle = o.style === 'zellige' ? pal.bande : pal.fond; g.fillRect(0, 0, W, H)
  if (o.style === 'zellige') for (const f of gi.weave.faces) {
    g.beginPath(); f.pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath()
    g.fillStyle = pal.pieces[f.cls % pal.pieces.length]; g.fill()
  }
  if (o.style === 'entrelacs') { strands(g, gi); g.strokeStyle = pal.trait; g.lineWidth = w + 2 * e; g.stroke() }
  strands(g, gi); g.strokeStyle = pal.bande; g.lineWidth = w; g.stroke()
  if (o.style !== 'entrelacs') return
  // À chaque croisement, le brin du dessus est redessiné sur une courte longueur, avec ses deux lisières.
  const hl = w * 1.15 + e
  for (const [col, lw, len] of [[pal.trait, w + 2 * e, hl], [pal.bande, w, hl + e]] as const) {
    g.beginPath()
    for (const c of gi.weave.crosses) { g.moveTo(c.x - c.ox * len, c.y - c.oy * len); g.lineTo(c.x + c.ox * len, c.y + c.oy * len) }
    g.strokeStyle = col; g.lineWidth = lw; g.stroke()
  }
}

/** Le motif en masque : les bandes en blanc. */
export function maskGirih(g: Ctx, gi: Girih, bande: number) {
  g.lineJoin = 'miter'; g.miterLimit = 12; g.lineCap = 'butt'
  strands(g, gi); g.strokeStyle = '#fff'; g.lineWidth = bande; g.stroke()
}

/** Bordure pleine de largeur `c` autour du panneau. */
export function frame(g: Ctx, W: number, H: number, c: number, fill: string, line?: string) {
  if (c <= 0) return
  g.fillStyle = fill
  g.fillRect(0, 0, W, c); g.fillRect(0, H - c, W, c); g.fillRect(0, c, c, H - 2 * c); g.fillRect(W - c, c, c, H - 2 * c)
  if (line) { g.strokeStyle = line; g.lineWidth = Math.max(0.5, c * 0.06); g.strokeRect(c, c, W - 2 * c, H - 2 * c) }
}

const n2 = (v: number) => (Math.round(v * 100) / 100).toString()
const svgOpen = (W: number, H: number) => `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${n2(W)}mm" height="${n2(H)}mm" viewBox="0 0 ${n2(W)} ${n2(H)}">\n`

/** SVG exact d'un motif géométrique (brins, entrelacs, pièces), en millimètres. */
export function svgGirih(gi: Girih, W: number, H: number, o: { bande: number; style: 'entrelacs' | 'lignes' | 'zellige'; pal: Palette; cadre: number }): string {
  const { pal, bande: w } = o, e = Math.max(0.6, w * 0.12), hl = w * 1.15 + e
  let d = ''
  gi.segs.forEach((s, i) => { if (i > s.mate) return; const m = gi.segs[s.mate]; d += `M${n2(s.a[0])} ${n2(s.a[1])}L${n2(s.b[0])} ${n2(s.b[1])}L${n2(m.a[0])} ${n2(m.a[1])}` })
  const over = (len: number) => gi.weave.crosses.map((c) => `M${n2(c.x - c.ox * len)} ${n2(c.y - c.oy * len)}L${n2(c.x + c.ox * len)} ${n2(c.y + c.oy * len)}`).join('')
  const st = (col: string, lw: number) => `fill="none" stroke="${col}" stroke-width="${n2(lw)}" stroke-linejoin="miter" stroke-miterlimit="12"`
  let s = `${svgOpen(W, H)}<defs><clipPath id="panneau"><rect width="${n2(W)}" height="${n2(H)}"/></clipPath></defs>\n<g clip-path="url(#panneau)">\n<rect width="${n2(W)}" height="${n2(H)}" fill="${o.style === 'zellige' ? pal.bande : pal.fond}"/>\n`
  if (o.style === 'zellige') { s += '<g id="pieces">\n'; for (const f of gi.weave.faces) s += `<path d="M${f.pts.map((p) => `${n2(p[0])} ${n2(p[1])}`).join('L')}Z" fill="${pal.pieces[f.cls % pal.pieces.length]}"/>\n`; s += '</g>\n' }
  if (o.style === 'entrelacs') s += `<path id="lisieres" d="${d}" ${st(pal.trait, w + 2 * e)}/>\n`
  s += `<path id="bandes" d="${d}" ${st(pal.bande, w)}/>\n`
  if (o.style === 'entrelacs') s += `<path id="dessus-lisieres" d="${over(hl)}" ${st(pal.trait, w + 2 * e)}/>\n<path id="dessus" d="${over(hl + e)}" ${st(pal.bande, w)}/>\n`
  if (o.cadre > 0) s += `<path d="M0 0H${n2(W)}V${n2(H)}H0ZM${n2(o.cadre)} ${n2(o.cadre)}V${n2(H - o.cadre)}H${n2(W - o.cadre)}V${n2(o.cadre)}Z" fill="${pal.bande}" fill-rule="evenodd" stroke="${pal.trait}" stroke-width="${n2(Math.max(0.5, o.cadre * 0.06))}"/>\n`
  return `${s}</g>\n</svg>\n`
}

/** SVG de contours (pleins et trous) : ce que la machine découpe. `k` : millimètres par pixel du tracé. */
export function svgOutlines(out: Outline[], W: number, H: number, k: number, fill: string): string {
  const path = (p: number[]) => { let d = ''; for (let i = 0; i < p.length; i += 2) d += `${i ? 'L' : 'M'}${n2(p[i] * k)} ${n2(p[i + 1] * k)}`; return `${d}Z` }
  return `${svgOpen(W, H)}<path fill="${fill}" fill-rule="evenodd" stroke="none" d="${out.map((o) => path(o.outer) + o.holes.map(path).join('')).join('')}"/>\n</svg>\n`
}

/** SVG de simples polylignes (tracé en plan d'un muqarnas), recadré sur leur boîte. */
export function svgLines(lines: number[][], stroke = '#111'): string {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const l of lines) for (let i = 0; i < l.length; i += 2) { x0 = Math.min(x0, l[i]); x1 = Math.max(x1, l[i]); y0 = Math.min(y0, l[i + 1]); y1 = Math.max(y1, l[i + 1]) }
  const m = 10, W = x1 - x0 + 2 * m, H = y1 - y0 + 2 * m
  const d = lines.map((l) => { let s = ''; for (let i = 0; i < l.length; i += 2) s += `${i ? 'L' : 'M'}${n2(l[i] - x0 + m)} ${n2(y1 - l[i + 1] + m)}`; return s }).join('')
  return `${svgOpen(W, H)}<path fill="none" stroke="${stroke}" stroke-width="${n2(Math.max(0.3, W / 900))}" d="${d}"/>\n</svg>\n`
}

/** DXF (R12, millimètres, y vers le haut) de polylignes à plat [x0, y0, …] dont y descend ; `H` : hauteur pour retourner. */
export function dxf(lines: number[][], H: number, closed: boolean): string {
  let s = '0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n'
  for (const l of lines) {
    if (l.length < 4) continue
    s += `0\nPOLYLINE\n8\nDECOUPE\n66\n1\n70\n${closed ? 1 : 0}\n`
    for (let i = 0; i < l.length; i += 2) s += `0\nVERTEX\n8\nDECOUPE\n10\n${l[i].toFixed(3)}\n20\n${(H - l[i + 1]).toFixed(3)}\n`
    s += '0\nSEQEND\n'
  }
  return `${s}0\nENDSEC\n0\nEOF\n`
}
