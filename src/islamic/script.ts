/**
 * Art islamique — calligraphie : le texte arabe est mis en forme par le navigateur (liaisons des lettres, sens
 * de lecture) avec une police choisie, puis composé en image : en ligne, en miroir (muthanna), autour d'un
 * cercle, en arche ou en rosace, et au besoin réduit en tesselles carrées (effet brique « banna'i »).
 * L'image (blanc sur transparent) sert à l'aperçu, puis au tracé des contours et au relief.
 * Ce n'est pas un moteur de coufique carré : les lettres restent celles de la police.
 */
import type { CalliParams } from './assist'
import { tesserae } from './trace'

export interface FontChoice { nom: string; css: string; google?: string }
/** Polices libres (SIL OFL) servies par Google Fonts à la demande, et celles de l'ordinateur. */
export const FONTS: FontChoice[] = [
  { nom: 'Amiri — naskh classique', css: 'Amiri', google: 'Amiri:wght@400;700' },
  { nom: 'Reem Kufi — coufique', css: 'Reem Kufi', google: 'Reem+Kufi:wght@400;700' },
  { nom: 'Noto Kufi Arabic — coufique gras', css: 'Noto Kufi Arabic', google: 'Noto+Kufi+Arabic:wght@400;800' },
  { nom: 'Aref Ruqaa — ruqʿa', css: 'Aref Ruqaa', google: 'Aref+Ruqaa:wght@400;700' },
  { nom: 'Noto Nastaliq Urdu — nastaliq', css: 'Noto Nastaliq Urdu', google: 'Noto+Nastaliq+Urdu' },
  { nom: 'Lateef — naskh ample', css: 'Lateef', google: 'Lateef' },
  { nom: 'Rakkas — affiche', css: 'Rakkas', google: 'Rakkas' },
  { nom: 'Police de l\'ordinateur', css: 'Arabic Typesetting' },
]
const FALLBACK = '"Arabic Typesetting", "Traditional Arabic", "Sakkal Majalla", "Segoe UI", Tahoma, serif'
export const family = (css: string) => `"${css.replace(/["\\]/g, '')}", ${FALLBACK}`

/** Charge une police (feuille Google Fonts au premier usage). Rend `false` si elle n'est pas disponible. */
export async function loadFont(css: string): Promise<boolean> {
  const f = FONTS.find((x) => x.css === css)
  if (f?.google && !document.querySelector(`link[data-police="${css}"]`)) {
    const l = document.createElement('link')
    l.rel = 'stylesheet'; l.crossOrigin = 'anonymous'; l.dataset.police = css
    l.href = `https://fonts.googleapis.com/css2?family=${f.google}&display=swap`
    await new Promise<void>((res) => { l.onload = () => res(); l.onerror = () => res(); document.head.appendChild(l) })
  }
  try { await document.fonts.load(`700 64px "${css}"`, 'السلام'); await document.fonts.load(`400 64px "${css}"`, 'السلام') } catch { /* hors ligne : la police de repli sert */ }
  return document.fonts.check(`64px "${css}"`, 'السلام')
}

/** Police tirée d'un fichier de l'utilisateur (.ttf, .otf, .woff2). Rend son nom d'usage. */
export async function importFont(file: File): Promise<string> {
  const name = `Import ${file.name.replace(/\.[^.]+$/, '').replace(/[^\w -]/g, '').slice(0, 40) || 'police'}`
  const face = new FontFace(name, await file.arrayBuffer())
  await face.load(); document.fonts.add(face)
  return name
}

const mk = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c }

/** Le texte (une ou plusieurs lignes) en blanc sur transparent, cadré au plus juste. */
function block(text: string, fam: string, px: number, graisse: number): HTMLCanvasElement {
  const probe = mk(1, 1).getContext('2d')!, font = `${px}px ${fam}`, pad = px * (0.08 + graisse)
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 5)
  if (!lines.length) lines.push(' ')
  probe.font = font; probe.direction = 'rtl'
  const ms = lines.map((l) => probe.measureText(l))
  const wide = Math.max(...ms.map((m) => m.actualBoundingBoxLeft + m.actualBoundingBoxRight)), lh = px * 1.25
  const top = ms[0].actualBoundingBoxAscent, bottom = ms.at(-1)!.actualBoundingBoxDescent
  const c = mk(wide + 2 * pad, top + bottom + lh * (lines.length - 1) + 2 * pad), g = c.getContext('2d')!
  g.font = font; g.direction = 'rtl'; g.fillStyle = g.strokeStyle = '#fff'; g.lineJoin = 'round'; g.lineWidth = 2 * graisse * px
  lines.forEach((l, i) => {
    const m = ms[i], x = pad + (wide - (m.actualBoundingBoxLeft + m.actualBoundingBoxRight)) / 2 + m.actualBoundingBoxLeft, y = pad + top + i * lh
    g.fillText(l, x, y); if (graisse > 0) g.strokeText(l, x, y)
  })
  return c
}

/** Enroule une bande (texte) sur une couronne : haut des lettres vers l'extérieur, sur `span` radians centrés en haut. */
function wrap(strip: HTMLCanvasElement, W: number, H: number, cx: number, cy: number, Ro: number, th: number, span: number): HTMLCanvasElement {
  const out = mk(W, H), g = out.getContext('2d')!, img = g.createImageData(out.width, out.height)
  const src = strip.getContext('2d')!.getImageData(0, 0, strip.width, strip.height).data, sw = strip.width, sh = strip.height, Ri = Ro - th, full = span >= 2 * Math.PI - 1e-6
  const a = (x: number, y: number) => (x < 0 || y < 0 || x >= sw || y >= sh ? 0 : src[(y * sw + x) * 4 + 3])
  for (let y = Math.max(0, Math.floor(cy - Ro)); y < Math.min(out.height, Math.ceil(cy + Ro)); y++) for (let x = Math.max(0, Math.floor(cx - Ro)); x < Math.min(out.width, Math.ceil(cx + Ro)); x++) {
    const dx = x + 0.5 - cx, dy = y + 0.5 - cy, r = Math.hypot(dx, dy)
    if (r > Ro || r < Ri) continue
    let u = Math.atan2(dx, -dy) / span + 0.5              // 0 à 1 sur l'ouverture, dans le sens des aiguilles
    if (full) u -= Math.floor(u); else if (u < 0 || u > 1) continue
    const fx = u * sw - 0.5, fy = ((Ro - r) / th) * sh - 0.5, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0
    const wrapX = (v: number) => (full ? ((v % sw) + sw) % sw : v)
    const v = (a(wrapX(x0), y0) * (1 - tx) + a(wrapX(x0 + 1), y0) * tx) * (1 - ty) + (a(wrapX(x0), y0 + 1) * (1 - tx) + a(wrapX(x0 + 1), y0 + 1) * tx) * ty
    if (v > 0) { const o = (y * out.width + x) * 4; img.data[o] = img.data[o + 1] = img.data[o + 2] = 255; img.data[o + 3] = v }
  }
  g.putImageData(img, 0, 0)
  return out
}

export interface Calli { canvas: HTMLCanvasElement; tesselles: number; cases: number }

/** La composition, W × H pixels, blanc sur transparent. */
export function calligraphy(W: number, H: number, p: CalliParams): Calli {
  const out = mk(W, H), g = out.getContext('2d')!, fam = family(p.police), m = Math.min(out.width, out.height), cx = out.width / 2, cy = out.height / 2
  const b = block(p.texte, fam, Math.max(24, Math.min(360, m * 0.3)), p.graisse), t = Math.max(0.3, Math.min(1, p.taille))
  const put = (c: HTMLCanvasElement, x: number, y: number, s: number, rot = 0, flip = false) => { g.save(); g.translate(x, y); g.rotate(rot); g.scale(flip ? -s : s, s); g.drawImage(c, -c.width / 2, -c.height / 2); g.restore() }
  if (p.composition === 'ligne') put(b, cx, cy, Math.min((out.width * t) / b.width, (out.height * t) / b.height))
  else if (p.composition === 'miroir') {
    const s = Math.min((out.width * t) / 2 / b.width, (out.height * t) / b.height)
    put(b, cx + (b.width * s) / 2, cy, s); put(b, cx - (b.width * s) / 2, cy, s, 0, true)
  } else if (p.composition === 'rosace') {
    const n = Math.max(1, Math.round(p.n)), R = (t * m) / 2, k = n >= 3 ? Math.tan(Math.PI / n) * 0.94 : 4
    const s = Math.min((2 * R * k) / (b.width + 2 * b.height * k), (0.55 * R) / b.height)
    for (let i = 0; i < n; i++) { const a = (2 * Math.PI * i) / n, d = R - (b.height * s) / 2; put(b, cx + Math.sin(a) * d, cy - Math.cos(a) * d, s, a) }
  } else {
    // Cercle : le texte répété n fois, séparé d'un blanc ; arche : une seule fois sur 150°.
    const circle = p.composition === 'cercle', n = circle ? Math.max(1, Math.round(p.n)) : 1, gap = circle ? b.height * 0.45 : 0
    const strip = mk((b.width + gap) * n, b.height), sg = strip.getContext('2d')!
    for (let i = 0; i < n; i++) sg.drawImage(b, i * (b.width + gap) + gap / 2, 0)
    const A = strip.width / strip.height, span = circle ? 2 * Math.PI : (150 * Math.PI) / 180
    const Ro = circle ? (t * m) / 2 : Math.min((t * out.width) / (2 * Math.sin(span / 2)), t * out.height * 0.95)
    const th = Math.min((span * Ro) / (A + span / 2), (circle ? 0.62 : 0.5) * Ro)
    const y0 = circle ? cy : cy + (Ro + (Ro - th) * Math.cos(span / 2)) / 2
    g.drawImage(wrap(strip, out.width, out.height, cx, y0, Ro, th, span), 0, 0)
  }
  let tesselles = 0, cases = 0
  if (p.mosaique > 0) {
    const d = g.getImageData(0, 0, out.width, out.height).data, f = new Float32Array(out.width * out.height)
    for (let i = 0; i < f.length; i++) f[i] = d[i * 4 + 3] / 255
    const cell = out.width / p.mosaique, ts = tesserae(f, out.width, out.height, cell), gapPx = cell * 0.12
    g.clearRect(0, 0, out.width, out.height); g.fillStyle = '#fff'
    for (let r = 0; r < ts.rows; r++) for (let c = 0; c < ts.cols; c++) if (ts.on[r * ts.cols + c]) g.fillRect(c * cell + gapPx / 2, r * cell + gapPx / 2, cell - gapPx, cell - gapPx)
    tesselles = ts.count; cases = ts.cols * ts.rows
  }
  return { canvas: out, tesselles, cases }
}
