/**
 * UbJewel — mise en plan : une planche A4 paysage en SVG (millimètres) avec les vues de face, de côté et de dessus
 * à une même échelle normalisée, leurs cotes d'encombrement, les cotes utiles, la nomenclature et le cartouche.
 * Calcul pur : les vues sont des images fournies par la scène, avec leurs dimensions réelles.
 */
export interface VueTech { nom: string; url: string; w: number; h: number }      // w, h : dimensions réelles en mm
export interface Planche { titre: string; sous: string; date: string; vues: VueTech[]; cotes: [string, string][]; nomenclature: string[][] }

const ECHELLES = [10, 5, 4, 3, 2, 1.5, 1, 0.5, 0.25]
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const n = (v: number) => (Math.round(v * 100) / 100).toString()
const fr = (v: number) => (Math.round(v * 10) / 10).toFixed(1).replace('.', ',')

/** La plus grande échelle normalisée qui loge les vues côte à côte dans la zone de dessin. */
export function echelle(vues: { w: number; h: number }[], large = 250, haut = 88, marge = 26): number {
  for (const k of ECHELLES) if (vues.reduce((a, v) => a + v.w * k + marge, 0) <= large && Math.max(...vues.map((v) => v.h * k)) <= haut) return k
  return ECHELLES[ECHELLES.length - 1]
}

export function planche(o: Planche): string {
  const k = echelle(o.vues), W = 297, H = 210, parts: string[] = []
  const t = (x: number, y: number, s: string, size = 3, anchor = 'start', bold = false) => `<text x="${n(x)}" y="${n(y)}" font-size="${size}" text-anchor="${anchor}"${bold ? ' font-weight="700"' : ''}>${esc(s)}</text>`
  const fleche = (x1: number, y1: number, x2: number, y2: number) => `<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" marker-start="url(#f)" marker-end="url(#f)"/>`
  parts.push(`<rect x="8" y="8" width="${W - 16}" height="${H - 16}" fill="none" stroke-width="0.5"/>`)
  // Vues, alignées sur une même ligne de base
  const tot = o.vues.reduce((a, v) => a + v.w * k, 0), gap = (W - 40 - tot) / (o.vues.length + 1), base = 118
  let x = 20 + gap
  for (const v of o.vues) {
    const w = v.w * k, h = v.h * k, y = base - h
    parts.push(`<image href="${v.url}" x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" preserveAspectRatio="none"/>`)
    parts.push(t(x + w / 2, y - 9, v.nom, 3.2, 'middle', true))
    // cote horizontale dessous, cote verticale à gauche
    parts.push(`<g stroke-width="0.18"><line x1="${n(x)}" y1="${n(base + 1)}" x2="${n(x)}" y2="${n(base + 8)}"/><line x1="${n(x + w)}" y1="${n(base + 1)}" x2="${n(x + w)}" y2="${n(base + 8)}"/>${fleche(x, base + 6.5, x + w, base + 6.5)}<line x1="${n(x - 1)}" y1="${n(y)}" x2="${n(x - 8)}" y2="${n(y)}"/><line x1="${n(x - 1)}" y1="${n(base)}" x2="${n(x - 8)}" y2="${n(base)}"/>${fleche(x - 6.5, y, x - 6.5, base)}</g>`)
    parts.push(t(x + w / 2, base + 5.6, fr(v.w), 2.8, 'middle'))
    parts.push(`<text x="${n(x - 7.4)}" y="${n(y + h / 2)}" font-size="2.8" text-anchor="middle" transform="rotate(-90 ${n(x - 7.4)} ${n(y + h / 2)})">${fr(v.h)}</text>`)
    x += w + gap
  }
  // Cotes utiles
  parts.push(t(14, 140, 'Cotes (mm)', 3.2, 'start', true))
  o.cotes.slice(0, 9).forEach(([a, b], i) => { parts.push(t(14, 146 + i * 5.2, a, 2.7)); parts.push(t(92, 146 + i * 5.2, b, 2.7, 'end')) })
  // Nomenclature
  const nx = 102, col = [0, 13, 64, 104, 113], nl = o.nomenclature.slice(0, 8)
  parts.push(t(nx, 140, 'Nomenclature', 3.2, 'start', true))
  parts.push(`<g stroke-width="0.25" fill="none"><rect x="${nx}" y="142.5" width="78" height="${n(5.2 * (nl.length + 1))}"/>${nl.map((_, i) => `<line x1="${nx}" y1="${n(147.7 + i * 5.2)}" x2="${nx + 78}" y2="${n(147.7 + i * 5.2)}"/>`).join('')}</g>`)
  ;[['Rep.', 'Désignation', 'Matière', 'Qté'], ...nl].forEach((row, i) => row.slice(0, 4).forEach((c, j) => parts.push(t(nx + 1.5 + col[j] * 0.6, 146.3 + i * 5.2, String(c).slice(0, j === 1 ? 34 : 22), 2.5, 'start', i === 0))))
  // Cartouche
  const cx = 189, cy = 170
  parts.push(`<g stroke-width="0.35" fill="none"><rect x="${cx}" y="${cy}" width="100" height="32"/><line x1="${cx}" y1="${cy + 12}" x2="${cx + 100}" y2="${cy + 12}"/><line x1="${cx}" y1="${cy + 22}" x2="${cx + 100}" y2="${cy + 22}"/><line x1="${cx + 50}" y1="${cy + 12}" x2="${cx + 50}" y2="${cy + 32}"/></g>`)
  parts.push(t(cx + 3, cy + 5.5, o.titre, 4.2, 'start', true), t(cx + 3, cy + 10, o.sous, 2.7))
  parts.push(t(cx + 3, cy + 18.5, `Échelle ${k >= 1 ? `${k}:1` : `1:${1 / k}`}`, 3), t(cx + 53, cy + 18.5, 'Format A4 · cotes en mm', 3))
  parts.push(t(cx + 3, cy + 28.5, o.date, 3), t(cx + 53, cy + 28.5, 'UbJewel · moteur NŪR', 3))
  parts.push(t(14, 199, 'Vues ombrées à l’échelle. Cotes d’encombrement et de contrôle, tolérances générales à convenir avec l’atelier.', 2.4))
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}" font-family="Helvetica, Arial, sans-serif" fill="#111" stroke="#111">\n<defs><marker id="f" viewBox="0 0 6 6" refX="5.5" refY="3" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0.8 L6 3 L0 5.2 Z" stroke="none"/></marker></defs>\n<rect width="${W}" height="${H}" fill="#fff" stroke="none"/>\n<g stroke="none">${parts.filter((s) => s.startsWith('<text') || s.startsWith('<image')).join('')}</g>\n${parts.filter((s) => !s.startsWith('<text') && !s.startsWith('<image')).join('\n')}\n</svg>`
}
