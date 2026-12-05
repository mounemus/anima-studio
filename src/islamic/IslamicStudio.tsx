/**
 * Atelier d'art islamique (`/islamic`) — concevoir et fabriquer : motifs géométriques (girih, zellige, claustras),
 * arabesques, calligraphie, muqarnas. Chaque dessin se voit à plat et en volume (ajouré, bas-relief, moule),
 * se mesure (pièces, longueurs, taux d'ouverture, surfaces, volumes) et s'exporte (PNG, SVG, DXF, GLB, STL).
 * L'assistant propose des réglages d'après une description ou une image ; toute la géométrie est calculée ici.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { girih, TILINGS, classicAngle, type Girih } from './girih'
import { arabesque, type Poly } from './arabesque'
import { muqarnas, type MuqMesh } from './muqarnas'
import { traceMask, outlines, reliefSolid, piercedSolid, crownMap, type Outline, type Solid } from './trace'
import { PALETTES, drawGirih, maskGirih, frame, svgGirih, svgOutlines, svgLines, dxf } from './draw'
import { FONTS, loadFont, importFont, calligraphy } from './script'
import { STATE_DEFAULTS, MODES, sanitiseState, localAssist, askAssist, type IslamicState, type Mode, type Rendu, type Composition, type KuficParams } from './assist'
import { compose, decode, encode, check, plot, between, straight, outline, flood, fromLuminance, shift, invert, resize, blank, readable, KUFIC_MAX, type Grid, type Sym, type Disposition } from './kufic'
import { knotField, knotRibbons, crown, type Profil } from './knot'
import { AtelierMenu } from '../ui/ateliers'

const ACCENT = '#e0b34a', KEY = 'digiart:islamic'
const MODE_LABEL: Record<Mode, string> = { motif: 'Géométrie', arabesque: 'Arabesque', calligraphie: 'Calligraphie', muqarnas: 'Muqarnas' }
const btn: React.CSSProperties = { width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.18)', background: 'rgba(255,255,255,0.06)', color: '#fff', fontSize: 12, fontWeight: 600, cursor: 'pointer', justifyContent: 'center' }
const hint: React.CSSProperties = { fontSize: 11, color: '#9a9aa5', lineHeight: 1.45, margin: '6px 0' }
const field: React.CSSProperties = { ...btn, fontWeight: 400, marginTop: 3, textAlign: 'left' }
const bar: React.CSSProperties = { position: 'absolute', display: 'flex', gap: 6, padding: 6, borderRadius: 12, background: 'rgba(10,10,15,0.88)', border: '1px solid rgba(255,255,255,0.15)', backdropFilter: 'blur(10px)' }

function Slider({ label, value, min, max, step = 1, unit = '', onChange }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <label style={{ display: 'block', fontSize: 11, color: '#aaa', margin: '8px 0 2px' }}>
      <span style={{ display: 'flex', justifyContent: 'space-between' }}><span>{label}</span><span style={{ color: '#fff' }}>{step < 1 ? value.toFixed(step < 0.1 ? 2 : 1) : Math.round(value)}{unit}</span></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} style={{ width: '100%', accentColor: ACCENT }} />
    </label>
  )
}
const Check = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) => (
  <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12, color: '#ccc', margin: '5px 0' }}>
    <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ accentColor: ACCENT }} /> {label}
  </label>
)
function Pick<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <label style={{ fontSize: 11, color: '#aaa', display: 'block', marginTop: 8 }}>{label}
      {/* Liste déroulée : fond et texte fixés, sinon le navigateur met le texte de la page (clair) sur son fond ou l'inverse. */}
      <select value={value} onChange={(e) => onChange(e.target.value as T)} style={{ ...field, colorScheme: 'dark' }}>{options.map(([v, l]) => <option key={v} value={v} style={{ color: '#f2f2f5', background: '#16171f' }}>{l}</option>)}</select>
    </label>
  )
}
const Section = ({ title, children, open = false }: { title: string; children: React.ReactNode; open?: boolean }) => (
  <details open={open} style={{ borderTop: '1px solid rgba(255,255,255,0.12)', padding: '8px 0' }}>
    <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600, color: '#fff' }}>{title}</summary>
    {children}
  </details>
)

/** Pièces de départ : des réglages partiels, passés par le même bornage que la réponse de l'assistant. */
const PRESETS: Record<Mode, [string, unknown][]> = {
  motif: [
    ['Étoiles à huit, Fès', { motif: { tiling: 'octogones', angle: 67.5, saut: 1, delta: 0, module: 60, bande: 9, style: 'entrelacs' }, panneau: { palette: 'fes' } }],
    ['Girih persan à dix', { motif: { tiling: 'decagones', angle: 54, saut: 1, delta: 0, module: 52, bande: 7, style: 'entrelacs' }, panneau: { palette: 'ispahan' } }],
    ['Douze branches tressées', { motif: { tiling: 'dodecagones', angle: 60, saut: 2, delta: 0, module: 48, bande: 6, style: 'entrelacs' }, panneau: { palette: 'nuit' } }],
    ['Zellige en couleurs', { motif: { tiling: 'octogones', angle: 60, saut: 2, delta: 0, module: 70, bande: 3, style: 'zellige' }, panneau: { palette: 'fes' } }],
    ['Claustra de bois', { motif: { tiling: 'hexagones', angle: 60, saut: 1, delta: 0, module: 55, bande: 10, style: 'lignes' }, panneau: { palette: 'bois', rendu: 'ajoure', epaisseur: 18 } }],
    ['Entrelacs sculpté', { motif: { tiling: 'hex-tri', angle: 58.5, saut: 3, delta: 0.19, module: 122, bande: 15.5, rotation: 30, style: 'entrelacs' }, panneau: { palette: 'nuit', largeur: 900, hauteur: 300, rendu: 'relief', profil: 'bombe', epaisseur: 10, adouci: 0.2, noeud: 0.6 } }],
    ['Bandes doublées', { motif: { tiling: 'dodec-hex-car', angle: 62, saut: 1, delta: 0.16, module: 44, bande: 4, style: 'entrelacs' }, panneau: { palette: 'alhambra' } }],
  ],
  arabesque: [
    ['Rosace à huit', { arabesque: { sym: 'rosace', n: 8, tours: 1.6, depth: 2, branches: 2, leaves: 3, flower: 5 }, panneau: { palette: 'nuit', rendu: 'relief' } }],
    ['Panneau en miroir', { arabesque: { sym: 'miroir', n: 3, tours: 1.9, depth: 3, branches: 2, leaves: 4, flower: 6 }, panneau: { palette: 'platre', rendu: 'relief' } }],
    ['Tapis de rinceaux', { arabesque: { sym: 'tapis', n: 2, tours: 1.4, depth: 2, branches: 2, leaves: 3, flower: 4 }, panneau: { palette: 'ispahan' } }],
    ['Frise', { arabesque: { sym: 'frise', n: 4, tours: 1.5, depth: 2, branches: 1, leaves: 4, flower: 5 }, panneau: { palette: 'alhambra', largeur: 900, hauteur: 300 } }],
  ],
  calligraphie: [
    ['Médaillon', { calligraphie: { composition: 'cercle', n: 4, taille: 0.86, mosaique: 0 }, panneau: { palette: 'nuit', largeur: 600, hauteur: 600 } }],
    ['Miroir (muthanna)', { calligraphie: { composition: 'miroir', taille: 0.9, mosaique: 0 }, panneau: { palette: 'platre', largeur: 900, hauteur: 400 } }],
    ['Rosace à quatre', { calligraphie: { composition: 'rosace', n: 4, taille: 0.9, mosaique: 0 }, panneau: { palette: 'ispahan', largeur: 600, hauteur: 600 } }],
    ['Coufique carré', { calligraphie: { composition: 'trame', taille: 0.9 }, kufic: { disposition: 'bloc', hampe: 6, dent: 2, espace: 1, cadre: true, manuel: false }, panneau: { palette: 'nuit', largeur: 600, hauteur: 600, cadre: 0, rendu: 'relief' } }],
    ['Coufique tournant', { calligraphie: { composition: 'trame', taille: 0.92 }, kufic: { disposition: 'tournant', hampe: 5, dent: 2, espace: 1, cadre: true, manuel: false }, panneau: { palette: 'ispahan', largeur: 600, hauteur: 600, cadre: 0, rendu: 'ajoure' } }],
    ['Mosaïque de briques', { calligraphie: { composition: 'ligne', taille: 0.9, mosaique: 44, police: 'Noto Kufi Arabic', graisse: 0.02 }, panneau: { palette: 'fes', largeur: 900, hauteur: 400, rendu: 'relief' } }],
  ],
  muqarnas: [
    ['Niche de mihrab', { muqarnas: { type: 'demi', cells: 12, tiers: 7, rayon: 900, hauteur: 1100, silhouette: 'sphere', onde: 'pointe', profil: 'quart', relief: 0.85, facette: 0.3 } }],
    ['Coupole persane', { muqarnas: { type: 'dome', cells: 32, tiers: 10, rayon: 1500, hauteur: 1600, silhouette: 'ogive', onde: 'arc', profil: 'ogive', relief: 0.9, facette: 0.25 }, panneau: { palette: 'ispahan' } }],
    ['Trompe d\'angle', { muqarnas: { type: 'trompe', cells: 4, tiers: 5, rayon: 700, hauteur: 800, silhouette: 'cone', onde: 'pointe', profil: 'quart', relief: 0.8, facette: 0.35 } }],
    ['Corniche maghrébine', { muqarnas: { type: 'corniche', cells: 16, tiers: 4, rayon: 260, hauteur: 420, longueur: 2400, silhouette: 'cone', onde: 'pointe', profil: 'facette', relief: 1, facette: 0.45 }, panneau: { palette: 'alhambra' } }],
  ],
}

type Design = { girih?: Girih; polys?: Poly[]; grille?: Grid }

/** Place de la trame du coufique dans le panneau (mm) : cases carrées, centrée, à l'intérieur de la bordure. */
function trameBox(st: IslamicState, g: Grid) {
  const pn = st.panneau, cell = Math.min(Math.max(1, pn.largeur - 2 * pn.cadre) / g.cols, Math.max(1, pn.hauteur - 2 * pn.cadre) / g.rows) * st.calligraphie.taille
  return { cell, x: (pn.largeur - g.cols * cell) / 2, y: (pn.hauteur - g.rows * cell) / 2 }
}

type Outil = 'crayon' | 'gomme' | 'ligne' | 'rect' | 'pot' | 'main'
const OUTILS: [Outil, string, string, string][] = [
  ['crayon', '✏️', 'Crayon', 'Remplit les cases (clic droit : les vide)'], ['gomme', '🧽', 'Gomme', 'Vide les cases'], ['ligne', '📏', 'Trait', 'Trait droit, horizontal ou vertical (clic droit : efface)'],
  ['rect', '⬜', 'Cadre', "Contour d'un rectangle, d'une case d'épaisseur"], ['pot', '🪣', 'Pot', 'Remplit une zone fermée, ou efface le trait touché'], ['main', '✋', 'Déplacer', 'Fait glisser tout le dessin sur la trame'],
]
interface Calque { img: HTMLImageElement; alpha: number }
/** Une image tenue tout entière dans un cadre w × h, centrée. */
const contain = (img: HTMLImageElement, w: number, h: number) => { const k = Math.min(w / img.naturalWidth, h / img.naturalHeight); return { x: (w - img.naturalWidth * k) / 2, y: (h - img.naturalHeight * k) / 2, w: img.naturalWidth * k, h: img.naturalHeight * k } }

/** Par-dessus l'aperçu : l'image de référence, le quadrillage (un trait fort toutes les cinq cases), la case visée et, sur demande, les endroits qui enfreignent « plein = vide = une case ». */
function trameOverlay(c: HTMLCanvasElement, st: IslamicState, gr: Grid, o: { rule: boolean; grid: boolean; hover: [number, number] | null; ref: Calque | null }) {
  const g = c.getContext('2d')!, s = c.width / st.panneau.largeur, b = trameBox(st, gr), W = gr.cols * b.cell, H = gr.rows * b.cell
  const px = c.width / Math.max(1, c.clientWidth || c.width) / s                 // un pixel d'écran, en millimètres du panneau
  g.setTransform(s, 0, 0, s, 0, 0)
  if (o.ref) { const r = contain(o.ref.img, W, H); g.globalAlpha = o.ref.alpha; g.drawImage(o.ref.img, b.x + r.x, b.y + r.y, r.w, r.h); g.globalAlpha = 1 }
  if (o.grid) for (const [step, width, col] of [[1, 1, 'rgba(125,125,125,0.55)'], [5, 1.8, 'rgba(125,125,125,0.95)']] as const) {
    g.lineWidth = width * px; g.strokeStyle = col; g.beginPath()
    for (let i = 0; i <= gr.cols; i++) if (i % step === 0 || i === gr.cols) { g.moveTo(b.x + i * b.cell, b.y); g.lineTo(b.x + i * b.cell, b.y + H) }
    for (let j = 0; j <= gr.rows; j++) if (j % step === 0 || j === gr.rows) { g.moveTo(b.x, b.y + j * b.cell); g.lineTo(b.x + W, b.y + j * b.cell) }
    g.stroke()
  }
  if (o.hover) { g.lineWidth = 2 * px; g.strokeStyle = ACCENT; g.strokeRect(b.x + o.hover[0] * b.cell, b.y + o.hover[1] * b.cell, b.cell, b.cell) }
  if (!o.rule) return
  const k = check(gr), dot = (i: number, col: string) => { g.fillStyle = col; g.beginPath(); g.arc(b.x + ((i % gr.cols) + 1) * b.cell, b.y + (Math.floor(i / gr.cols) + 1) * b.cell, b.cell * 0.24, 0, 7); g.fill() }
  for (const i of k.vides) dot(i, 'rgba(90,170,255,0.7)')
  for (const i of k.pleins) dot(i, '#ff4d4d')
}
type Vault = '' | 'dome' | 'niche' | 'coin'
const vaultOf = (st: IslamicState): Vault => (st.mode !== 'muqarnas' ? '' : st.muqarnas.type === 'dome' ? 'dome' : st.muqarnas.type === 'trompe' ? 'coin' : 'niche')

/** Dessine le panneau dans un canvas (toute sa surface = le panneau). `mask` : matière en blanc, vide en noir. */
function paint(c: HTMLCanvasElement, st: IslamicState, d: Design, mask: boolean): { tesselles: number; cases: number } {
  const g = c.getContext('2d')!, pn = st.panneau, W = pn.largeur, H = pn.hauteur, s = c.width / W, pal = PALETTES[pn.palette] ?? PALETTES.fes
  let tesselles = 0, cases = 0
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'
  g.fillStyle = mask ? '#000' : pal.fond; g.fillRect(0, 0, c.width, c.height)
  g.setTransform(s, 0, 0, s, 0, 0)
  if (st.mode === 'motif' && d.girih) {
    if (mask) maskGirih(g, d.girih, st.motif.bande); else drawGirih(g, d.girih, W, H, { bande: st.motif.bande, style: st.motif.style, pal })
  } else if (st.mode === 'arabesque' && d.polys) {
    g.fillStyle = mask ? '#fff' : pal.bande
    g.beginPath()
    for (const p of d.polys) { g.moveTo(p[0] + pn.cadre, p[1] + pn.cadre); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i] + pn.cadre, p[i + 1] + pn.cadre); g.closePath() }
    g.fill('nonzero')
  } else if (st.mode === 'calligraphie' && st.calligraphie.composition === 'trame') {
    const gr = d.grille
    if (gr) {
      // Chaque suite de cases pleines d'une rangée en un seul rectangle, à peine débordant : pas de filet entre deux cases.
      const b = trameBox(st, gr), o = 0.4 / s
      g.fillStyle = mask ? '#fff' : pal.bande
      for (let r = 0; r < gr.rows; r++) for (let c0 = 0; c0 < gr.cols; c0++) {
        if (!gr.on[r * gr.cols + c0]) continue
        let e = c0
        while (e + 1 < gr.cols && gr.on[r * gr.cols + e + 1]) e++
        g.fillRect(b.x + c0 * b.cell - o, b.y + r * b.cell - o, (e - c0 + 1) * b.cell + 2 * o, b.cell + 2 * o); tesselles += e - c0 + 1; c0 = e
      }
      cases = gr.cols * gr.rows
    }
  } else if (st.mode === 'calligraphie') {
    g.setTransform(1, 0, 0, 1, 0, 0)
    const pad = Math.round(pn.cadre * s), cal = calligraphy(c.width - 2 * pad, c.height - 2 * pad, st.calligraphie)
    tesselles = cal.tesselles; cases = cal.cases
    if (!mask) { const t = cal.canvas.getContext('2d')!; t.globalCompositeOperation = 'source-in'; t.fillStyle = pal.bande; t.fillRect(0, 0, cal.canvas.width, cal.canvas.height) }
    g.drawImage(cal.canvas, pad, pad)
    g.setTransform(s, 0, 0, s, 0, 0)
  }
  if (mask && pn.inverse) { g.globalCompositeOperation = 'difference'; g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.globalCompositeOperation = 'source-over' }
  frame(g, W, H, pn.cadre, mask ? '#fff' : pal.bande, mask ? undefined : pal.trait)
  return { tesselles, cases }
}

interface MaskInfo { f: Float32Array; w: number; h: number; k: number; out: Outline[]; ouverture: number; morceaux: number; tesselles: number; cases: number; canvas: HTMLCanvasElement }
function buildMask(st: IslamicState, d: Design): MaskInfo {
  const pn = st.panneau, big = Math.max(pn.largeur, pn.hauteur), c = document.createElement('canvas')
  c.width = Math.round((1024 * pn.largeur) / big); c.height = Math.round((1024 * pn.hauteur) / big)
  const t = paint(c, st, d, true), px = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data, f = new Float32Array(c.width * c.height)
  let sum = 0
  for (let i = 0; i < f.length; i++) { f[i] = px[i * 4] / 255; sum += f[i] }
  const out = outlines(traceMask(f, c.width, c.height, 0.5, 0.4))
  return { f, w: c.width, h: c.height, k: pn.largeur / c.width, out, ouverture: 1 - sum / f.length, morceaux: out.length, canvas: c, ...t }
}

/** Adoucit une carte de hauteurs (0 à 1) par le flou du canvas. */
function soften(h: Float32Array, nx: number, ny: number, blur: number): Float32Array {
  if (blur <= 0.01) return h
  const a = document.createElement('canvas'), b = document.createElement('canvas'), img = new ImageData(nx, ny)
  a.width = b.width = nx; a.height = b.height = ny
  for (let i = 0; i < h.length; i++) { img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = Math.round(h[i] * 255); img.data[i * 4 + 3] = 255 }
  a.getContext('2d')!.putImageData(img, 0, 0)
  const g = b.getContext('2d')!; g.filter = `blur(${blur.toFixed(2)}px)`; g.drawImage(a, 0, 0)
  const px = g.getImageData(0, 0, nx, ny).data
  return Float32Array.from({ length: h.length }, (_, i) => px[i * 4] / 255)
}

function panelGeometry(st: IslamicState, m: MaskInfo, d: Design): THREE.BufferGeometry {
  const pn = st.panneau
  // Entrelacs en volume : le motif géométrique connaît ses croisements.
  const knot = st.mode === 'motif' && d.girih && pn.noeud > 0 && !pn.inverse ? d.girih : null
  const solid = (s: Solid) => { const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(s.positions, 3)); geo.setIndex(new THREE.BufferAttribute(s.indices, 1)); geo.computeVertexNormals(); return geo }
  const crisp = (s: Solid) => toCreasedNormals(solid(s), 0.7)                   // arêtes vives aux flancs, dessus bombé lisse
  // Tressage réel : chaque brin est un ruban qui passe par-dessus ou par-dessous l'autre (plaque à jour, ou rubans posés sur une semelle).
  if (knot && pn.rendu !== 'moule') return crisp(knotRibbons({ segs: knot.segs, passes: knot.weave.passes, cont: knot.weave.cont }, { W: pn.largeur, H: pn.hauteur, bande: st.motif.bande, epaisseur: pn.epaisseur, amp: pn.noeud, cadre: pn.cadre, profil: pn.profil, socle: pn.rendu === 'relief' ? Math.max(1, pn.semelle) : 0 }))
  const shaped = !knot && pn.profil !== 'plat'                                 // dessus bombé ou biseauté d'une forme quelconque
  if (pn.rendu === 'ajoure' && !shaped) {
    const shapes = m.out.map((o) => {
      const path = (p: number[]) => { const v: THREE.Vector2[] = []; for (let i = 0; i < p.length; i += 2) v.push(new THREE.Vector2(p[i] * m.k, pn.hauteur - p[i + 1] * m.k)); return v }
      const s = new THREE.Shape(path(o.outer)); s.holes = o.holes.map((h) => new THREE.Path(path(h))); return s
    })
    return new THREE.ExtrudeGeometry(shapes, { depth: pn.epaisseur, bevelEnabled: false, curveSegments: 1 })
  }
  // Même nombre de points qu'un panneau carré de 420 de côté ; pour un dessus sculpté, répartis selon la forme du panneau (plus fin sur une frise).
  const nx = knot || shaped ? Math.max(8, Math.min(720, Math.round(Math.sqrt((200000 * pn.largeur) / pn.hauteur)))) : Math.min(420, m.w), ny = Math.max(2, Math.round((nx * m.h) / m.w))
  let h: Float32Array
  if (knot) {
    // Le moule ne peut pas avoir de contre-dépouille : il se tire d'une carte de hauteurs, le brin du dessous y plonge.
    h = soften(knotField({ segs: knot.segs, passes: knot.weave.passes, cont: knot.weave.cont }, { W: pn.largeur, H: pn.hauteur, nx, ny, bande: st.motif.bande, amp: pn.noeud, cadre: pn.cadre }).h, nx, ny, pn.adouci * 3.5)
  } else {
    // L'image réduite donne la matière ; adoucie, elle donne les hauteurs du bas-relief.
    const c = document.createElement('canvas'); c.width = nx; c.height = ny
    const g = c.getContext('2d')!; g.filter = !shaped && pn.adouci > 0.01 ? `blur(${(pn.adouci * 3.5).toFixed(2)}px)` : 'none'; g.drawImage(m.canvas, 0, 0, nx, ny)
    const px = g.getImageData(0, 0, nx, ny).data
    h = Float32Array.from({ length: nx * ny }, (_, i) => px[i * 4] / 255)
    if (shaped) {
      // Le dessus suit la distance au bord, sur les trois quarts de l'épaisseur.
      const z = crownMap(h, nx, ny, (0.75 * pn.epaisseur * (nx - 1)) / pn.largeur, (u) => crown(pn.profil, u))
      if (pn.rendu === 'ajoure') return crisp(piercedSolid(h, z, nx, ny, pn.largeur, pn.hauteur, pn.epaisseur))
      h = soften(h.map((v, i) => v * z[i]), nx, ny, pn.adouci * 2)
    }
  }
  if (pn.rendu === 'moule') h = h.map((v) => 1 - v)                    // le moule est le négatif du relief
  return solid(reliefSolid(h, nx, ny, pn.largeur, pn.hauteur, pn.epaisseur, Math.max(1, pn.semelle)))
}

/** Maillage d'affichage et d'export : y vers le haut. La corniche est tournée d'un demi-tour, pour avancer vers qui la regarde. */
function muqGeometry(m: MuqMesh, pieces: string[], matiere: string, flip: 1 | -1): THREE.BufferGeometry {
  const nt = m.tier.length, pos = new Float32Array(nt * 9), col = new Float32Array(nt * 9), c = new THREE.Color()
  for (let t = 0; t < nt; t++) {
    c.set(m.tier[t] === 65535 ? matiere : pieces[m.tier[t] % pieces.length])
    for (let v = 0; v < 3; v++) { const i = m.indices[t * 3 + v] * 3, o = t * 9 + v * 3; pos[o] = flip * m.positions[i]; pos[o + 1] = m.positions[i + 2]; pos[o + 2] = -flip * m.positions[i + 1]; col[o] = c.r; col[o + 1] = c.g; col[o + 2] = c.b }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.computeVertexNormals()
  return geo
}

/**
 * Le décor autour d'une voûte, pour qu'elle se lise en creux : mur percé et niche sous une demi-coupole,
 * deux murs d'angle sous une trompe, tambour sous une coupole, mur et plafond pour une corniche.
 * Affichage seulement : rien de cela n'est exporté.
 */
function muqContext(m: MuqMesh, p: IslamicState['muqarnas']): THREE.BufferGeometry[] {
  const R = p.rayon, top = m.stats.hauteurTotale, legs = Math.max(R, top) * 0.9, out: THREE.BufferGeometry[] = [], sec = m.section
  const v2 = (x: number, y: number) => new THREE.Vector2(x, y)
  if (p.type === 'dome') { const g = new THREE.CylinderGeometry(R, R, legs, 72, 1, true); g.translate(0, -legs / 2, 0); out.push(g) }
  else if (p.type === 'demi') {
    const hole = [v2(R, -legs)]
    for (let i = 0; i < sec.length; i += 2) hole.push(v2(sec[i], sec[i + 1]))
    for (let i = sec.length - 4; i >= 0; i -= 2) hole.push(v2(-sec[i], sec[i + 1]))
    hole.push(v2(-R, -legs))
    const wall = new THREE.Shape([v2(-1.7 * R, -legs), v2(1.7 * R, -legs), v2(1.7 * R, top + 0.4 * R), v2(-1.7 * R, top + 0.4 * R)]); wall.holes = [new THREE.Path(hole)]
    const niche = new THREE.CylinderGeometry(R, R, legs, 48, 1, true, Math.PI / 2, Math.PI); niche.translate(0, -legs / 2, 0)
    out.push(new THREE.ExtrudeGeometry(wall, { depth: 0.22 * R, bevelEnabled: false, curveSegments: 1 }), niche)   // mur épais : l'embrasure se voit
  } else if (p.type === 'trompe') {
    const pts = [v2(R, -legs), v2(1.7 * R, -legs), v2(1.7 * R, top + 0.4 * R), v2(0, top + 0.4 * R)]
    for (let i = sec.length - 2; i >= 0; i -= 2) pts.push(v2(sec[i], sec[i + 1]))
    const a = new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: 0.22 * R, bevelEnabled: false, curveSegments: 1 }), b = a.clone(); b.rotateY(Math.PI / 2); b.scale(-1, 1, 1)
    const niche = new THREE.CylinderGeometry(R, R, legs, 24, 1, true, Math.PI / 2, Math.PI / 2); niche.translate(0, -legs / 2, 0)
    out.push(a, b, niche)
  } else {
    const L = p.longueur, reach = Math.max(...sec.filter((_, i) => i % 2 === 0)), below = p.hauteur * 1.4
    const wall = new THREE.PlaneGeometry(L, below + top); wall.translate(-L / 2, (top - below) / 2, -0.004 * p.hauteur)
    const ceil = new THREE.PlaneGeometry(L, reach * 1.8); ceil.rotateX(Math.PI / 2); ceil.translate(-L / 2, top, reach * 0.9)
    out.push(wall, ceil)
  }
  return out
}

function save(data: BlobPart, name: string, type = 'application/octet-stream') {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}
const fmt = (v: number, d = 1) => v.toLocaleString('fr-FR', { maximumFractionDigits: d })
const load = (): IslamicState => { try { return sanitiseState(JSON.parse(localStorage.getItem(KEY) ?? '{}')) } catch { return STATE_DEFAULTS } }

export function IslamicStudio() {
  const [st, setSt] = useState<IslamicState>(load)
  const [view, setView] = useState<'2d' | '3d'>('2d')
  const [panelOpen, setPanelOpen] = useState(() => window.innerWidth > 700)   // sur téléphone, le panneau couvrirait la scène
  const [fontTick, setFontTick] = useState(0)
  const [fontNote, setFontNote] = useState('')
  const [extraFonts, setExtraFonts] = useState<string[]>([])
  const [note, setNote] = useState('')
  const [mask, setMask] = useState<MaskInfo | null>(null)
  const [ai, setAi] = useState({ prompt: '', image: null as string | null, thumb: '', busy: false, msg: '', conseil: '' })
  const [regle, setRegle] = useState(false)
  const [outil, setOutil] = useState<Outil>('crayon')
  const [quadrillage, setQuadrillage] = useState(true)
  const [survol, setSurvol] = useState<[number, number] | null>(null)
  const [calque, setCalque] = useState<Calque | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null), mountRef = useRef<HTMLDivElement>(null), stageRef = useRef<HTMLDivElement>(null)
  const three = useRef<{ mesh: THREE.Mesh; fit: (vault?: Vault) => void; shot: () => string; plain: THREE.Material; tinted: THREE.Material; decor: THREE.Group; wallMat: THREE.Material } | null>(null)
  const fitKey = useRef('')
  const is3d = view === '3d'
  const pn = st.panneau, pal = PALETTES[pn.palette] ?? PALETTES.fes

  const set = <K extends keyof IslamicState>(k: K, patch: Partial<IslamicState[K]>) => setSt((s) => sanitiseState({ [k]: patch }, s))
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(st)) } catch { /* stockage plein ou interdit */ } }, [st])
  useEffect(() => { if (st.mode === 'muqarnas') setView('3d') }, [st.mode])
  useEffect(() => { window.dispatchEvent(new Event('resize')) }, [panelOpen])   // la vue 3D reprend la place libérée

  // ---------- police de la calligraphie ----------
  useEffect(() => {
    let alive = true
    loadFont(st.calligraphie.police).then((ok) => { if (!alive) return; setFontNote(ok ? '' : 'Police indisponible (hors ligne ?) : celle de l\'ordinateur la remplace.'); setFontTick((t) => t + 1) })
    return () => { alive = false }
  }, [st.calligraphie.police])

  // ---------- coufique carré : la trame suit le texte, jusqu'à ce qu'on la reprenne à la main ----------
  const kf = st.kufic, trame = st.mode === 'calligraphie' && st.calligraphie.composition === 'trame'
  const auto = useMemo(() => compose(st.calligraphie.texte, kf), [st.calligraphie.texte, kf.disposition, kf.hampe, kf.dent, kf.espace, kf.cadre])   // eslint-disable-line react-hooks/exhaustive-deps
  const grille = useMemo(() => (kf.manuel ? decode(kf.cols, kf.rows, kf.cells) : null) ?? auto, [kf.manuel, kf.cols, kf.rows, kf.cells, auto])
  const controle = useMemo(() => (trame ? check(grille) : null), [trame, grille])
  const hist = useRef<{ past: Grid[]; future: Grid[] }>({ past: [], future: [] })
  const pen = useRef<{ v: 0 | 1; c0: number; r0: number; c: number; r: number; base: Grid; g: Grid } | null>(null)
  useEffect(() => { if (trame) setView('2d') }, [trame])   // la trame se dessine à plat
  const keep = () => { const h = hist.current; h.past.push(grille); if (h.past.length > 80) h.past.shift(); h.future = [] }
  const put = (g: Grid, patch: Partial<KuficParams> = {}) => set('kufic', { ...patch, manuel: true, cols: g.cols, rows: g.rows, cells: encode(g) })
  const commit = (g: Grid) => { keep(); put(g) }
  /** Recompose depuis le texte (avec de nouveaux réglages). La trame en place reste dans l'historique. */
  const recompose = (patch: Partial<KuficParams>) => { if (kf.manuel) keep(); set('kufic', { ...patch, manuel: false }) }
  const undo = () => { const p = hist.current.past.pop(); if (p) { hist.current.future.push(grille); put(p) } }
  const redo = () => { const f = hist.current.future.pop(); if (f) { hist.current.past.push(grille); put(f) } }
  const cellAt = (e: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect(), b = trameBox(st, grille), mm = pn.largeur / r.width
    return [Math.floor(((e.clientX - r.left) * mm - b.x) / b.cell), Math.floor(((e.clientY - r.top) * mm - b.y) / b.cell)]
  }
  const penDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const [c, r] = cellAt(e), inside = c >= 0 && r >= 0 && c < grille.cols && r < grille.rows
    if ((e.button !== 0 && e.button !== 2) || (!inside && outil !== 'main')) return
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* pointeur sans capture */ }
    keep()
    if (outil === 'pot') { put(flood(grille, c, r)); return }
    const base: Grid = { cols: grille.cols, rows: grille.rows, on: grille.on.slice() }, v = outil === 'gomme' || e.button === 2 ? 0 : 1
    pen.current = { v, c0: c, r0: r, c, r, base, g: { cols: base.cols, rows: base.rows, on: base.on.slice() } }
    if (outil !== 'main') { plot(pen.current.g, [[c, r]], v, kf.sym); put(pen.current.g) }
  }
  const penMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const [c, r] = cellAt(e), p = pen.current
    if (!p) {
      const inside = c >= 0 && r >= 0 && c < grille.cols && r < grille.rows
      if (inside ? survol?.[0] !== c || survol?.[1] !== r : survol) setSurvol(inside ? [c, r] : null)
      return
    }
    if (c === p.c && r === p.r) return
    if (outil === 'main') { p.c = c; p.r = r; put(shift(p.base, c - p.c0, r - p.r0)); return }
    // Trait et cadre repartent de la trame d'avant le geste : on voit la forme suivre le pointeur.
    if (outil === 'ligne' || outil === 'rect') { p.g = { cols: p.base.cols, rows: p.base.rows, on: p.base.on.slice() }; plot(p.g, (outil === 'ligne' ? straight : outline)(p.c0, p.r0, c, r), p.v, kf.sym) }
    else plot(p.g, between(p.c, p.r, c, r), p.v, kf.sym)
    p.c = c; p.r = r; put(p.g)
  }
  const penUp = () => { pen.current = null }
  // ---------- image de référence sous la trame ----------
  const loadRef = (file: File) => { const img = new Image(); img.onload = () => setCalque({ img, alpha: 0.45 }); img.onerror = () => setNote('Image illisible.'); img.src = URL.createObjectURL(file) }
  /** Relève l'image sur la trame : mêmes colonnes, rangées aux proportions de l'image, une case pleine là où l'encre domine. */
  const traceRef = () => {
    if (!calque) return
    const k = 4, cols = grille.cols, rows = Math.max(4, Math.min(KUFIC_MAX, Math.round((cols * calque.img.naturalHeight) / calque.img.naturalWidth))), c = document.createElement('canvas')
    c.width = cols * k; c.height = rows * k
    const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(calque.img, 0, 0, c.width, c.height)
    const px = g.getImageData(0, 0, c.width, c.height).data, lum = new Float32Array(cols * rows)
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) { const i = (y * c.width + x) * 4; lum[Math.floor(y / k) * cols + Math.floor(x / k)] += (0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]) / (255 * k * k) }
    const out = fromLuminance(lum, cols, rows), n = check(out).cases
    if (!n) { setNote("Image trop unie : rien à relever."); return }
    commit(out); setNote(`Image relevée sur ${cols} × ${rows} cases (${n} pleines). Régler « Colonnes » pour que les cases tombent sur celles du modèle, puis relever à nouveau.`)
  }
  const fitPanel = () => {
    const t = st.calligraphie.taille, cell = Math.max(2, Math.round(Math.min((pn.largeur - 2 * pn.cadre) / grille.cols, (pn.hauteur - 2 * pn.cadre) / grille.rows) * t))
    set('panneau', { largeur: Math.round((grille.cols * cell) / t) + 2 * pn.cadre, hauteur: Math.round((grille.rows * cell) / t) + 2 * pn.cadre })
  }
  const undoRef = useRef({ undo, redo }); undoRef.current = { undo, redo }
  useEffect(() => {
    if (!trame) return
    const key = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
      if (!(e.ctrlKey || e.metaKey)) { const o = e.altKey ? undefined : OUTILS[Number(e.key) - 1]; if (o) setOutil(o[0]); return }
      const k = e.key.toLowerCase()
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); undoRef.current.undo() } else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); undoRef.current.redo() }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [trame])

  // ---------- le dessin (géométrie exacte) ----------
  const design = useMemo<Design>(() => {
    if (st.mode === 'motif') return { girih: girih(st.motif, pn.largeur, pn.hauteur) }
    if (st.mode === 'arabesque') return { polys: arabesque(st.arabesque, Math.max(10, pn.largeur - 2 * pn.cadre), Math.max(10, pn.hauteur - 2 * pn.cadre)) }
    return trame ? { grille } : {}
  }, [st.mode, st.motif, st.arabesque, pn.largeur, pn.hauteur, pn.cadre, trame, grille])
  const muq = useMemo(() => (st.mode === 'muqarnas' ? muqarnas(st.muqarnas) : null), [st.mode, st.muqarnas])

  // ---------- aperçu à plat ----------
  useEffect(() => {
    const c = canvasRef.current, stage = stageRef.current
    if (!c || !stage || is3d) return
    const draw = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1), big = window.innerWidth > 900, availW = stage.clientWidth - 48 - (panelOpen && big ? 320 : 0) - (trame && big ? 300 : 0), availH = stage.clientHeight - 120 - (trame && !big ? 150 : 0)   // la palette de la trame : à droite sur grand écran, en haut sinon
      if (st.mode === 'muqarnas' && muq) {
        // Tracé en plan : les bords des rangs et les arêtes entre cellules, vus du dessous.
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
        for (const l of muq.plan) for (let i = 0; i < l.length; i += 2) { x0 = Math.min(x0, l[i]); x1 = Math.max(x1, l[i]); y0 = Math.min(y0, l[i + 1]); y1 = Math.max(y1, l[i + 1]) }
        const k = Math.min(availW / (x1 - x0), availH / (y1 - y0)) * 0.94, w = (x1 - x0) * k + 40, h = (y1 - y0) * k + 40
        c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); c.style.width = `${w}px`; c.style.height = `${h}px`
        const g = c.getContext('2d')!; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = '#f6f1e6'; g.fillRect(0, 0, w, h); g.strokeStyle = '#1d2a3a'; g.lineWidth = 0.8; g.lineJoin = 'round'
        g.beginPath(); for (const l of muq.plan) for (let i = 0; i < l.length; i += 2) { const x = 20 + (l[i] - x0) * k, y = 20 + (y1 - l[i + 1]) * k; if (i) g.lineTo(x, y); else g.moveTo(x, y) } g.stroke()
        return
      }
      const k = Math.min(availW / pn.largeur, availH / pn.hauteur), w = Math.max(40, pn.largeur * k), h = Math.max(40, pn.hauteur * k)
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); c.style.width = `${w}px`; c.style.height = `${h}px`
      paint(c, st, design, false)
      if (trame && design.grille) trameOverlay(c, st, design.grille, { rule: regle, grid: quadrillage, hover: survol, ref: calque })
    }
    draw(); window.addEventListener('resize', draw)
    return () => window.removeEventListener('resize', draw)
  }, [st, design, muq, is3d, fontTick, pn.largeur, pn.hauteur, panelOpen, trame, regle, quadrillage, survol, calque])

  // ---------- masque « matière » : mesures de fabrication, contours, volume (calcul différé) ----------
  useEffect(() => {
    if (st.mode === 'muqarnas') { setMask(null); return }
    const id = setTimeout(() => { try { setMask(buildMask(st, design)) } catch (e) { setNote(`Calcul du masque impossible : ${String(e)}`) } }, 180)
    return () => clearTimeout(id)
  }, [st.mode, st.motif, st.arabesque, st.calligraphie, design, pn.largeur, pn.hauteur, pn.cadre, pn.inverse, fontTick])

  // ---------- scène 3D ----------
  useEffect(() => {
    const mount = mountRef.current!
    const renderer = new THREE.WebGLRenderer({ antialias: true }); renderer.setPixelRatio(Math.min(2, window.devicePixelRatio)); mount.appendChild(renderer.domElement)
    const scene = new THREE.Scene(); scene.background = new THREE.Color(0x0d0f16)
    const camera = new THREE.PerspectiveCamera(42, 1, 1, 200000), controls = new OrbitControls(camera, renderer.domElement); controls.enableDamping = true
    scene.add(new THREE.HemisphereLight(0xfff6e6, 0x30364a, 1.5))
    const sun = new THREE.DirectionalLight(0xffffff, 1.9); scene.add(sun)
    const fill = new THREE.PointLight(0xffe2b0, 1.2, 0, 0); scene.add(fill)
    const plain = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.72, metalness: 0.02, side: THREE.DoubleSide })
    const tinted = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, flatShading: true, side: THREE.DoubleSide })
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), plain); scene.add(mesh)
    const decor = new THREE.Group(); scene.add(decor)
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x5f594f, roughness: 0.95, side: THREE.DoubleSide })
    // Cadrage : un panneau se regarde de face ; une voûte se regarde d'en bas, comme depuis le sol.
    const fit = (vault: Vault = '') => {
      mesh.geometry.computeBoundingSphere(); const b = mesh.geometry.boundingSphere
      if (!b || !Number.isFinite(b.radius) || b.radius <= 0) return
      const d = b.radius * 2.6, c = b.center
      controls.target.copy(c)
      if (vault === 'dome') camera.position.set(c.x + d * 0.1, c.y - d * 1.05, c.z + d * 0.3)
      else if (vault === 'coin') camera.position.set(c.x - d * 0.62, c.y - d * 0.3, c.z + d * 0.62)   // dans l'angle : on regarde en biais
      else if (vault === 'niche') camera.position.set(c.x + d * 0.2, c.y - d * 0.34, c.z + d * 0.95)
      else camera.position.set(c.x + d * 0.3, c.y - d * 0.2, c.z + d * 0.92)
      camera.near = b.radius / 200; camera.far = b.radius * 60; camera.updateProjectionMatrix()
      if (vault) sun.position.set(c.x - b.radius, c.y - b.radius * 2, c.z + b.radius * 2); else sun.position.set(c.x - b.radius, c.y + b.radius * 2, c.z + b.radius * 2)
    }
    const shot = () => { renderer.render(scene, camera); return renderer.domElement.toDataURL('image/png') }
    three.current = { mesh, fit, shot, plain, tinted, decor, wallMat }
    const resize = () => { const w = mount.clientWidth, h = mount.clientHeight; renderer.setSize(w, h); camera.aspect = w / Math.max(1, h); camera.updateProjectionMatrix() }
    resize(); window.addEventListener('resize', resize)
    let raf = 0
    const loop = () => { raf = requestAnimationFrame(loop); controls.update(); fill.position.copy(camera.position); renderer.render(scene, camera) }
    loop()
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', resize); controls.dispose(); mesh.geometry.dispose(); plain.dispose(); tinted.dispose(); wallMat.dispose(); for (const o of decor.children) (o as THREE.Mesh).geometry.dispose(); renderer.dispose(); mount.removeChild(renderer.domElement); three.current = null }
  }, [])

  // ---------- le volume, refait quand le dessin ou ses réglages changent ----------
  useEffect(() => {
    const t = three.current
    if (!t || !is3d) return
    let geo: THREE.BufferGeometry | null = null
    try {
      for (const o of [...t.decor.children]) { (o as THREE.Mesh).geometry.dispose(); t.decor.remove(o) }
      if (st.mode === 'muqarnas' && muq) {
        geo = muqGeometry(muq, pal.pieces, pal.matiere, st.muqarnas.type === 'corniche' ? -1 : 1); t.mesh.material = t.tinted
        if (st.muqarnas.volume === 'coque') for (const g of muqContext(muq, st.muqarnas)) t.decor.add(new THREE.Mesh(g, t.wallMat))
      }
      else if (mask) { geo = panelGeometry(st, mask, design); t.mesh.material = t.plain; (t.plain as THREE.MeshStandardMaterial).color.set(pal.matiere) }
    } catch (e) { setNote(`Volume impossible : ${String(e)}`) }
    if (!geo) return
    t.mesh.geometry.dispose(); t.mesh.geometry = geo
    const vault = vaultOf(st)
    const key = `${st.mode}:${st.muqarnas.type}:${st.muqarnas.volume}:${pn.largeur}x${pn.hauteur}`
    if (fitKey.current !== key) { fitKey.current = key; t.fit(vault) }
  }, [is3d, muq, mask, st.mode, st.muqarnas.type, pn.rendu, pn.epaisseur, pn.semelle, pn.adouci, pn.palette, pn.largeur, pn.hauteur, pn.noeud, pn.profil])   // le masque suit le dessin : pas besoin de `design` ici

  // ---------- assistant ----------
  const measures = () => st.mode === 'muqarnas' && muq
    ? { ...muq.stats, cellulesParRang: muq.cellsPerTier }
    : { panneau_mm: [pn.largeur, pn.hauteur], tauxOuverture: mask ? Math.round(mask.ouverture * 100) / 100 : null, morceauxSepares: mask?.morceaux ?? null, bande_mm: st.mode === 'motif' ? st.motif.bande : null, epaisseur_mm: pn.epaisseur, trame: trame && controle ? { colonnes: grille.cols, rangees: grille.rows, casesPleines: controle.cases, traitsTropEpais: controle.pleins.length, blancsTropLarges: controle.vides.length, morceaux: controle.morceaux } : null, pieces: design.girih?.weave.classes.map((c) => ({ nom: c.nom, nombre: c.count, aire_cm2: Math.round(c.aire) / 100 })) ?? null }
  const ask = async () => {
    if (!ai.prompt.trim() && !ai.image) { setAi((a) => ({ ...a, msg: 'Décrire le décor voulu, ou joindre une image.' })); return }
    setAi((a) => ({ ...a, busy: true, msg: 'Le modèle réfléchit…', conseil: '' }))
    try {
      const r = await askAssist(ai.prompt, ai.image, st, measures())
      setSt(r.state); setAi((a) => ({ ...a, busy: false, msg: r.explication || 'Réglages proposés par le modèle.', conseil: r.conseil }))
    } catch (e) {
      const r = localAssist(ai.prompt, st)
      setSt(r.state); setAi((a) => ({ ...a, busy: false, msg: `Modèle injoignable (${e instanceof Error ? e.message : 'erreur'}). ${ai.image ? 'L\'image n\'a pas été lue. ' : ''}${r.explication}`, conseil: '' }))
    }
  }
  const attach = (file: File | undefined) => {
    if (!file) return
    const img = new Image(), url = URL.createObjectURL(file)
    img.onload = () => {
      const k = Math.min(1, 1024 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k)
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url)
      const data = c.toDataURL('image/jpeg', 0.85); setAi((a) => ({ ...a, image: data.split(',')[1] ?? null, thumb: data }))
    }
    img.onerror = () => { URL.revokeObjectURL(url); setAi((a) => ({ ...a, msg: 'Image illisible.' })) }
    img.src = url
  }
  const dice = () => {
    const r = Math.random, pickOf = <T,>(l: readonly T[]) => l[Math.floor(r() * l.length)]
    if (st.mode === 'motif') { const t = pickOf(TILINGS); set('motif', { tiling: t.id, angle: Math.round(classicAngle(t) + (r() - 0.5) * 24), saut: 1 + Math.floor(r() * 3), delta: r() < 0.3 ? 0.1 + r() * 0.15 : 0, style: pickOf(['entrelacs', 'entrelacs', 'zellige', 'lignes'] as const) }) }
    else if (st.mode === 'arabesque') set('arabesque', { seed: Math.floor(r() * 1e6), tours: 1.1 + r() * 1.1, depth: 1 + Math.floor(r() * 3), branches: 1 + Math.floor(r() * 3), leaves: 1 + Math.floor(r() * 5), flower: r() < 0.25 ? 0 : 3 + Math.floor(r() * 5) })
    else if (st.mode === 'calligraphie') set('calligraphie', { composition: pickOf(['ligne', 'miroir', 'cercle', 'arc', 'rosace'] as const), n: 2 + Math.floor(r() * 6), police: pickOf(FONTS).css })
    else set('muqarnas', { cells: pickOf([8, 12, 16, 24, 32]), tiers: 4 + Math.floor(r() * 7), silhouette: pickOf(['sphere', 'ogive', 'cone', 'cloche'] as const), onde: pickOf(['pointe', 'arc', 'lobe'] as const), profil: pickOf(['quart', 'ogive', 'facette', 'gradin'] as const), relief: 0.5 + r() * 0.5, facette: r() * 0.5 })
  }

  // ---------- exports ----------
  const stamp = () => { const d = new Date(), p = (n: number) => String(n).padStart(2, '0'); return `art-islamique-${st.mode}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}` }
  const exportFile = (kind: 'png' | 'svg' | 'dxf' | 'glb' | 'stl') => {
    const t = three.current
    try {
      if (kind === 'png') {
        if (is3d && t) { fetch(t.shot()).then((r) => r.blob()).then((b) => save(b, `${stamp()}.png`, 'image/png')); return }
        if (st.mode === 'muqarnas') { canvasRef.current?.toBlob((b) => b && save(b, `${stamp()}-plan.png`, 'image/png')); return }
        const c = document.createElement('canvas'); c.width = 2400; c.height = Math.round((2400 * pn.hauteur) / pn.largeur); paint(c, st, design, false)
        c.toBlob((b) => b && save(b, `${stamp()}.png`, 'image/png')); return
      }
      if (kind === 'svg' || kind === 'dxf') {
        if (st.mode === 'muqarnas' && muq) {
          // Tracé en plan, y vers le haut : retourné pour le DXF, qui attend des y descendants.
          save(kind === 'svg' ? svgLines(muq.plan) : dxf(muq.plan.map((l) => l.map((v, i) => (i % 2 ? -v : v))), 0, false), `${stamp()}-plan.${kind}`, kind === 'svg' ? 'image/svg+xml' : 'application/dxf'); return
        }
        if (st.mode === 'motif' && design.girih && kind === 'svg') { save(svgGirih(design.girih, pn.largeur, pn.hauteur, { bande: st.motif.bande, style: st.motif.style, pal, cadre: pn.cadre }), `${stamp()}.svg`, 'image/svg+xml'); return }
        if (st.mode === 'motif' && design.girih && st.motif.style === 'zellige') { save(dxf(design.girih.weave.faces.map((f) => f.pts.flat()), pn.hauteur, true), `${stamp()}-pieces.dxf`, 'application/dxf'); setNote(`DXF : ${design.girih.weave.faces.length} pièces de zellige, contours exacts.`); return }
        if (!mask) { setNote('Contours pas encore calculés : réessayer dans un instant.'); return }
        if (kind === 'svg') save(svgOutlines(mask.out, pn.largeur, pn.hauteur, mask.k, '#111'), `${stamp()}-decoupe.svg`, 'image/svg+xml')
        else save(dxf(mask.out.flatMap((o) => [o.outer, ...o.holes]).map((l) => l.map((v) => v * mask.k)), pn.hauteur, true), `${stamp()}-decoupe.dxf`, 'application/dxf')
        setNote(`Contours de découpe : ${mask.out.length} morceau${mask.out.length > 1 ? 'x' : ''}, précision d'environ ${fmt(mask.k, 2)} mm.`); return
      }
      if (!t || !t.mesh.geometry.getAttribute('position')) { setNote('Ouvrir la vue 3D d\'abord : le volume est calculé à ce moment-là.'); return }
      const geo = t.mesh.geometry.clone()
      if (kind === 'stl') { save((new STLExporter().parse(new THREE.Mesh(geo), { binary: true }) as DataView).buffer as ArrayBuffer, `${stamp()}.stl`); setNote('STL en millimètres.') }
      else { geo.scale(0.001, 0.001, 0.001); new GLTFExporter().parse(new THREE.Mesh(geo, t.mesh.material), (res) => save(res as ArrayBuffer, `${stamp()}.glb`), (e) => setNote(`Export refusé : ${e}`), { binary: true }); setNote('GLB en mètres.') }
    } catch (e) { setNote(`Export impossible : ${String(e)}`) }
  }

  const gw = design.girih?.weave
  const tab = (on: boolean): React.CSSProperties => ({ ...btn, width: 'auto', flex: 1, padding: '7px 4px', background: on ? ACCENT : btn.background, color: on ? '#000' : '#fff' })
  const tool = (on: boolean): React.CSSProperties => ({ ...btn, width: 'auto', padding: '7px 9px', whiteSpace: 'nowrap', justifyContent: 'flex-start', gap: 6, background: on ? ACCENT : '#1b1c26', color: on ? '#000' : '#fff' })
  const wide = window.innerWidth > 900
  const mq = st.muqarnas, round = mq.type !== 'corniche'

  return (
    <div ref={stageRef} style={{ position: 'fixed', inset: 0, background: '#0d0f16', overflow: 'hidden', fontFamily: 'system-ui, sans-serif' }}>
      <div ref={mountRef} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: panelOpen && window.innerWidth > 900 ? 332 : 0, visibility: is3d ? 'visible' : 'hidden' }} />
      {!is3d && <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', paddingLeft: panelOpen && wide ? 320 : 0, paddingTop: trame && !wide ? 150 : 0 }}>
        <canvas ref={canvasRef} aria-label={trame ? 'Trame du coufique : dessiner avec l\'outil choisi dans la barre du haut' : 'Aperçu du dessin'} onPointerDown={trame ? penDown : undefined} onPointerMove={trame ? penMove : undefined} onPointerUp={penUp} onPointerCancel={penUp}
          onPointerLeave={() => setSurvol(null)} onContextMenu={trame ? (e) => e.preventDefault() : undefined}
          style={{ boxShadow: '0 12px 60px rgba(0,0,0,0.6)', borderRadius: 2, cursor: trame ? (outil === 'main' ? 'grab' : 'crosshair') : 'default', touchAction: trame ? 'none' : 'auto' }} />
      </div>}

      {trame && <div role="toolbar" aria-label="Outils de la trame du coufique" style={wide ? { ...bar, top: 84, right: 16, flexDirection: 'column', alignItems: 'stretch', width: is3d ? 'auto' : 132 } : { ...bar, top: 64, left: 8, right: 8, flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center' }}>
        {is3d ? <button onClick={() => setView('2d')} style={tool(true)}>✏️ Dessiner sur la trame</button> : <>
          {OUTILS.map(([id, ico, nom, aide], i) => <button key={id} onClick={() => setOutil(id)} aria-pressed={outil === id} title={`${aide} · touche ${i + 1}`} style={tool(outil === id)}>{ico} {nom}</button>)}
          <select value={kf.sym} onChange={(e) => set('kufic', { sym: e.target.value as Sym })} aria-label="Symétrie du dessin" title="Symétrie : chaque geste est répété" style={{ ...tool(kf.sym !== 'aucune'), colorScheme: 'dark' }}>
            {([['aucune', 'Sans symétrie'], ['h', 'Miroir ↔'], ['v', 'Miroir ↕'], ['hv', 'Quatre quarts'], ['demi', 'Demi-tour'], ['quart', 'Quart de tour']] as [Sym, string][]).map(([v, l]) => <option key={v} value={v} style={{ color: '#f2f2f5', background: '#16171f' }}>{l}</option>)}
          </select>
          <button onClick={undo} disabled={!hist.current.past.length} aria-label="Annuler" title="Annuler · Ctrl + Z" style={{ ...tool(false), opacity: hist.current.past.length ? 1 : 0.4 }}>↶ Annuler</button>
          <button onClick={redo} disabled={!hist.current.future.length} aria-label="Rétablir" title="Rétablir · Ctrl + Y" style={{ ...tool(false), opacity: hist.current.future.length ? 1 : 0.4 }}>↷ Rétablir</button>
          <button onClick={() => setQuadrillage((v) => !v)} aria-pressed={quadrillage} title="Montrer le quadrillage" style={tool(quadrillage)}>▦ Grille</button>
          <button onClick={() => setRegle((v) => !v)} aria-pressed={regle} title="Règle « plein = vide = une case » : point rouge, trait trop épais ; point bleu, blanc trop large" style={tool(regle)}>Règle</button>
          <label style={{ ...tool(!!calque), display: 'flex' }} title="Image de référence posée sur la trame (un modèle à relever)">🖼 Image
            <input type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; if (f) loadRef(f); e.target.value = '' }} />
          </label>
          {calque && <>
            <input type="range" min={0.1} max={0.9} step={0.05} value={calque.alpha} onChange={(e) => setCalque({ ...calque, alpha: Number(e.target.value) })} aria-label="Opacité de l'image de référence" title="Opacité de l'image" style={{ width: wide ? '100%' : 70, accentColor: ACCENT }} />
            <button onClick={traceRef} title="Remplit les cases d'après l'image ; la trame prend ses proportions" style={tool(false)}>Relever</button>
            <button onClick={() => setCalque(null)} aria-label="Retirer l'image de référence" title="Retirer l'image" style={tool(false)}>✕</button>
          </>}
          <span style={{ fontSize: 11, color: '#9a9aa5', minWidth: 78, textAlign: 'center' }}>{survol ? `col. ${survol[0] + 1} · rg ${survol[1] + 1}` : `${grille.cols} × ${grille.rows} cases`}</span>
        </>}
      </div>}

      <div style={{ ...bar, top: 16, right: 16 }}>
        <button onClick={() => setView('2d')} aria-pressed={!is3d} style={tab(!is3d)}>{st.mode === 'muqarnas' ? 'Plan' : 'À plat'}</button>
        <button onClick={() => setView('3d')} aria-pressed={is3d} style={tab(is3d)}>Volume 3D</button>
        {is3d && <button onClick={() => three.current?.fit(vaultOf(st))} style={{ ...btn, width: 'auto' }}>Recadrer</button>}
      </div>

      <div style={{ ...bar, bottom: 16, left: '50%', transform: 'translateX(-50%)', flexWrap: 'wrap', justifyContent: 'center', maxWidth: 'calc(100vw - 32px)' }}>
        <button onClick={() => exportFile('png')} style={{ ...btn, width: 'auto' }} title="Image de ce qui est affiché">PNG</button>
        <button onClick={() => exportFile('svg')} style={{ ...btn, width: 'auto' }} title="Dessin vectoriel en millimètres">SVG</button>
        <button onClick={() => exportFile('dxf')} style={{ ...btn, width: 'auto' }} title="Contours pour la découpe laser ou CNC, en millimètres">DXF</button>
        <button onClick={() => exportFile('glb')} style={{ ...btn, width: 'auto' }} title="Volume 3D avec ses couleurs, en mètres">GLB</button>
        <button onClick={() => exportFile('stl')} style={{ ...btn, width: 'auto' }} title="Volume 3D pour l'impression, en millimètres">STL</button>
      </div>

      {!panelOpen && <button onClick={() => setPanelOpen(true)} aria-label="Ouvrir le panneau" style={{ ...btn, position: 'absolute', top: 16, left: 16, width: 'auto' }}>» Art islamique</button>}
      {panelOpen && (
        <div style={{ position: 'absolute', top: 16, left: 16, width: 300, maxWidth: 'calc(100vw - 32px)', boxSizing: 'border-box', background: 'rgba(10,10,15,0.9)', padding: 16, borderRadius: 16, backdropFilter: 'blur(10px)', border: '1px solid rgba(255,255,255,0.15)', maxHeight: 'calc(100vh - 32px)', overflowY: 'auto', color: '#ccc' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <strong style={{ color: '#fff', fontSize: 15 }}>Art islamique</strong>
            <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}><AtelierMenu /><button onClick={() => setPanelOpen(false)} aria-label="Replier le panneau" style={{ background: 'transparent', border: 'none', color: '#aaa', cursor: 'pointer', fontSize: 16 }}>«</button></span>
          </div>
          <div role="tablist" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginBottom: 10 }}>
            {MODES.map((m) => <button key={m} role="tab" aria-selected={st.mode === m} onClick={() => setSt((s) => ({ ...s, mode: m }))} style={tab(st.mode === m)}>{MODE_LABEL[m]}</button>)}
          </div>
          {note && <div role="status" style={{ ...hint, color: '#ffd200' }}>{note}</div>}

          <Section title="Assistant IA" open>
            <textarea value={ai.prompt} onChange={(e) => setAi((a) => ({ ...a, prompt: e.target.value }))} rows={3} placeholder="Ex. : un claustra de bois à étoiles à dix branches, bandes fines · une niche de mihrab à neuf rangs festonnés · « نور » en médaillon"
              style={{ ...field, resize: 'vertical', fontFamily: 'inherit', lineHeight: 1.4 }} />
            <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
              <button onClick={ask} disabled={ai.busy} style={{ ...btn, background: ACCENT, color: '#000' }}>{ai.busy ? 'Un instant…' : 'Proposer des réglages'}</button>
              <button onClick={dice} title="Tirer des réglages au hasard (sans modèle)" style={{ ...btn, width: 44 }}>🎲</button>
            </div>
            <label style={{ ...hint, display: 'flex', gap: 8, alignItems: 'center', cursor: 'pointer' }}>
              {ai.thumb ? <img src={ai.thumb} alt="Image de référence" style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 6 }} /> : <span style={{ fontSize: 18 }}>🖼</span>}
              <span>{ai.thumb ? 'Image jointe (changer)' : 'Joindre une image de référence'}</span>
              <input type="file" accept="image/*" onChange={(e) => attach(e.target.files?.[0])} style={{ display: 'none' }} />
              {ai.thumb && <button onClick={(e) => { e.preventDefault(); setAi((a) => ({ ...a, image: null, thumb: '' })) }} style={{ ...btn, width: 'auto', padding: '2px 8px' }}>retirer</button>}
            </label>
            {ai.msg && <div role="status" style={{ ...hint, color: '#cfe8ff' }}>{ai.msg}</div>}
            {ai.conseil && <div style={{ ...hint, color: '#ffe2a6' }}>Fabrication : {ai.conseil}</div>}
            <p style={hint}>Le modèle choisit le mode et les réglages et tient compte de ceux en place ; les formes, les pièces et les volumes sont calculés par l'atelier.</p>
          </Section>

          <Section title="Pièces de départ">
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 8 }}>
              {PRESETS[st.mode].map(([name, p]) => <button key={name} onClick={() => setSt((s) => sanitiseState(p, s))} style={{ ...btn, fontWeight: 500 }}>{name}</button>)}
            </div>
          </Section>

          {st.mode === 'motif' && <Section title="Motif géométrique" open>
            <Pick label="Pavage de départ" value={st.motif.tiling} options={TILINGS.map((t) => [t.id, `${t.nom} — étoiles à ${t.ordre}`] as [string, string])} onChange={(v) => set('motif', { tiling: v, angle: classicAngle(TILINGS.find((t) => t.id === v)!) })} />
            <Slider label="Angle de contact" value={st.motif.angle} min={20} max={80} step={0.5} unit="°" onChange={(v) => set('motif', { angle: v })} />
            <Slider label="Saut d'arêtes (brins croisés)" value={st.motif.saut} min={1} max={4} onChange={(v) => set('motif', { saut: v })} />
            <Slider label="Écart des deux points de contact" value={st.motif.delta} min={0} max={0.4} step={0.01} onChange={(v) => set('motif', { delta: v })} />
            <Slider label="Module (arête du pavage)" value={st.motif.module} min={10} max={300} unit=" mm" onChange={(v) => set('motif', { module: v })} />
            <Slider label="Largeur de bande" value={st.motif.bande} min={1} max={40} step={0.5} unit=" mm" onChange={(v) => set('motif', { bande: v })} />
            <Slider label="Rotation" value={st.motif.rotation} min={-90} max={90} unit="°" onChange={(v) => set('motif', { rotation: v })} />
            <Pick label="Rendu à plat" value={st.motif.style} options={[['entrelacs', 'Entrelacs (dessus-dessous)'], ['lignes', 'Lignes'], ['zellige', 'Zellige (pièces colorées)']]} onChange={(v) => set('motif', { style: v })} />
            <p style={hint}>Méthode des polygones en contact : deux rayons quittent chaque arête du pavage à l'angle choisi et s'arrêtent où ils se rencontrent.</p>
          </Section>}

          {st.mode === 'arabesque' && <Section title="Arabesque (rinceaux)" open>
            <Pick label="Composition" value={st.arabesque.sym} options={[['rosace', 'Rosace'], ['miroir', 'Panneau en miroir'], ['tapis', 'Tapis (carreau répété)'], ['frise', 'Frise']]} onChange={(v) => set('arabesque', { sym: v })} />
            <Slider label={st.arabesque.sym === 'rosace' ? 'Secteurs' : 'Répétitions sur la largeur'} value={st.arabesque.n} min={st.arabesque.sym === 'rosace' ? 4 : 1} max={st.arabesque.sym === 'rosace' ? 16 : 6} onChange={(v) => set('arabesque', { n: v })} />
            <Slider label="Tours des volutes" value={st.arabesque.tours} min={0.8} max={2.5} step={0.05} onChange={(v) => set('arabesque', { tours: v })} />
            <Slider label="Niveaux de ramification" value={st.arabesque.depth} min={1} max={3} onChange={(v) => set('arabesque', { depth: v })} />
            <Slider label="Volutes filles" value={st.arabesque.branches} min={1} max={3} onChange={(v) => set('arabesque', { branches: v })} />
            <Slider label="Feuilles par volute" value={st.arabesque.leaves} min={0} max={8} onChange={(v) => set('arabesque', { leaves: v })} />
            <Slider label="Taille des feuilles" value={st.arabesque.leafSize} min={0.2} max={1} step={0.05} onChange={(v) => set('arabesque', { leafSize: v })} />
            <Slider label="Épaisseur de la tige" value={st.arabesque.stem} min={0.03} max={0.14} step={0.005} onChange={(v) => set('arabesque', { stem: v })} />
            <Slider label="Pétales du fleuron (0 : aucun)" value={st.arabesque.flower} min={0} max={8} onChange={(v) => set('arabesque', { flower: v })} />
            <button onClick={() => set('arabesque', { seed: Math.floor(Math.random() * 1e6) })} style={{ ...btn, marginTop: 8 }}>Autre tirage</button>
          </Section>}

          {st.mode === 'calligraphie' && <Section title="Calligraphie" open>
            <textarea value={st.calligraphie.texte} onChange={(e) => set('calligraphie', { texte: e.target.value })} dir="rtl" lang="ar" rows={2} aria-label="Texte arabe" style={{ ...field, fontSize: 20, fontFamily: `"${st.calligraphie.police}", serif`, resize: 'vertical', textAlign: 'right' }} />
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6 }}>
              {[['السلام', 'la paix'], ['نور', 'lumière'], ['جمال', 'beauté'], ['علم', 'savoir'], ['حب', 'amour'], ['الصبر مفتاح الفرج', 'la patience est la clé de la délivrance']].map(([ar, fr]) =>
                <button key={ar} onClick={() => set('calligraphie', { texte: ar })} title={fr} lang="ar" style={{ ...btn, width: 'auto', padding: '3px 8px', fontWeight: 400, fontSize: 14 }}>{ar}</button>)}
            </div>
            {!trame && <><Pick label="Police" value={st.calligraphie.police} options={[...FONTS.map((f) => [f.css, f.nom] as [string, string]), ...extraFonts.map((f) => [f, f] as [string, string])]} onChange={(v) => set('calligraphie', { police: v })} />
            <label style={{ ...hint, display: 'block', cursor: 'pointer', textDecoration: 'underline' }}>Importer une police (.ttf, .otf, .woff2)
              <input type="file" accept=".ttf,.otf,.woff,.woff2" style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; if (f) importFont(f).then((name) => { setExtraFonts((l) => [...l, name]); set('calligraphie', { police: name }) }).catch(() => setFontNote('Fichier de police illisible.')) }} />
            </label>
            {fontNote && <div role="status" style={{ ...hint, color: '#ffb86b' }}>{fontNote}</div>}</>}
            <Pick<Composition> label="Composition" value={st.calligraphie.composition} options={[['ligne', 'En ligne'], ['miroir', 'En miroir (muthanna)'], ['cercle', 'Autour d\'un cercle'], ['arc', 'En arche'], ['rosace', 'En rosace'], ['trame', 'Coufique carré (sur trame)']]} onChange={(v) => set('calligraphie', { composition: v })} />
            {(st.calligraphie.composition === 'cercle' || st.calligraphie.composition === 'rosace') && <Slider label={st.calligraphie.composition === 'cercle' ? 'Répétitions autour du cercle' : 'Copies'} value={st.calligraphie.n} min={1} max={12} onChange={(v) => set('calligraphie', { n: v })} />}
            <Slider label="Taille dans le panneau" value={st.calligraphie.taille} min={0.3} max={1} step={0.01} onChange={(v) => set('calligraphie', { taille: v })} />
            {!trame && <><Slider label="Graisse ajoutée" value={st.calligraphie.graisse} min={0} max={0.06} step={0.002} onChange={(v) => set('calligraphie', { graisse: v })} />
            <Slider label="Mosaïque : tesselles sur la largeur (0 : lettres pleines)" value={st.calligraphie.mosaique} min={0} max={96} step={4} onChange={(v) => set('calligraphie', { mosaique: v })} />
            <p style={hint}>Les lettres sont celles de la police, liées par le navigateur. La mosaïque les réduit en briques carrées (effet banna'i) ; pour un coufique carré dessiné case par case, choisir la composition « Coufique carré ». Les polices de la liste viennent de Google Fonts au premier usage.</p></>}
            {trame && <>
              <Pick<Disposition> label="Composition automatique" value={kf.disposition} options={[['bloc', 'Bloc justifié (vers le carré)'], ['ligne', 'Bandeau, sur une ligne'], ['tournant', 'Tournant, sur les quatre côtés']]} onChange={(v) => recompose({ disposition: v })} />
              <Slider label="Hampes : cases au-dessus de la ligne" value={kf.hampe} min={4} max={14} onChange={(v) => recompose({ hampe: v })} />
              <Slider label="Hauteur des dents (plus haut : plus dense)" value={kf.dent} min={1} max={kf.hampe} onChange={(v) => recompose({ dent: v })} />
              <Slider label="Cases vides entre deux mots" value={kf.espace} min={1} max={4} onChange={(v) => recompose({ espace: v })} />
              <Check label="Filet d'une case autour" checked={kf.cadre} onChange={(v) => recompose({ cadre: v })} />
              <div role="status" style={{ ...hint, color: kf.manuel ? '#ffe2a6' : '#9a9aa5' }}>{kf.manuel ? 'Trame reprise à la main : le texte ne la change plus. Un réglage ci-dessus la recompose (Annuler la rend).' : 'La trame suit le texte. Le premier coup de crayon la reprend à la main.'}</div>
              {kf.manuel && <button onClick={() => recompose({})} style={btn}>Recomposer depuis le texte</button>}
              <div style={{ fontSize: 12, fontWeight: 600, color: '#fff', marginTop: 10 }}>Trame</div>
              <p style={hint}>Les outils de dessin (crayon, gomme, trait, cadre, pot, déplacer, symétrie, image de référence) sont dans la barre au-dessus de la trame, en vue « À plat ».</p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 8 }}>
                <button onClick={() => commit(invert(grille))} style={btn}>Inverser</button>
                <button onClick={() => commit(blank(grille.cols, grille.rows))} style={btn}>Trame vide</button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6, marginTop: 6 }}>
                {([['←', -1, 0, 'vers la gauche'], ['↑', 0, -1, 'vers le haut'], ['↓', 0, 1, 'vers le bas'], ['→', 1, 0, 'vers la droite']] as const).map(([a, dx, dy, l]) =>
                  <button key={a} onClick={() => commit(shift(grille, dx, dy))} aria-label={`Décaler le dessin d'une case ${l}`} title={`Décaler d'une case ${l}`} style={btn}>{a}</button>)}
              </div>
              <Slider label="Colonnes" value={grille.cols} min={4} max={KUFIC_MAX} onChange={(v) => commit(resize(grille, v, grille.rows))} />
              <Slider label="Rangées" value={grille.rows} min={4} max={KUFIC_MAX} onChange={(v) => commit(resize(grille, grille.cols, v))} />
              <button onClick={fitPanel} style={{ ...btn, marginTop: 6 }}>Ajuster le panneau à la trame</button>
              <p style={hint}>Alphabet de l'atelier : le squelette des lettres, sans points, comme le coufique ancien (ba, ta et noun y ont la même dent). La composition automatique donne un texte lisible à serrer ensuite à la main ; elle ne remplace pas le dessin d'un calligraphe.</p>
            </>}
          </Section>}

          {st.mode === 'muqarnas' && <Section title="Muqarnas" open>
            <Pick label="Emploi" value={mq.type} options={[['demi', 'Demi-coupole (niche, mihrab, iwan)'], ['dome', 'Coupole entière'], ['trompe', 'Trompe d\'angle (quart)'], ['corniche', 'Corniche droite']]} onChange={(v) => set('muqarnas', { type: v })} />
            <Slider label="Cellules du premier rang" value={mq.cells} min={1} max={48} onChange={(v) => set('muqarnas', { cells: v })} />
            <Slider label="Rangs" value={mq.tiers} min={1} max={14} onChange={(v) => set('muqarnas', { tiers: v })} />
            <Slider label={round ? 'Rayon à la naissance' : 'Saillie totale'} value={mq.rayon} min={50} max={round ? 4000 : 1200} step={10} unit=" mm" onChange={(v) => set('muqarnas', { rayon: v })} />
            <Slider label="Hauteur" value={mq.hauteur} min={50} max={5000} step={10} unit=" mm" onChange={(v) => set('muqarnas', { hauteur: v })} />
            {!round && <Slider label="Longueur" value={mq.longueur} min={200} max={8000} step={50} unit=" mm" onChange={(v) => set('muqarnas', { longueur: v })} />}
            <Pick label="Silhouette" value={mq.silhouette} options={[['sphere', 'Sphérique'], ['ogive', 'En ogive'], ['cone', 'Conique (saillie régulière)'], ['cloche', 'En cloche']]} onChange={(v) => set('muqarnas', { silhouette: v })} />
            <Pick label="Bord des cellules, en plan" value={mq.onde} options={[['pointe', 'En pointe (prismes)'], ['arc', 'Festonné (niches en arc)'], ['lobe', 'Lobé']]} onChange={(v) => set('muqarnas', { onde: v })} />
            <Pick label="Coupe d'une cellule" value={mq.profil} options={[['quart', 'Quart de rond'], ['ogive', 'Ogive'], ['facette', 'Facette droite'], ['gradin', 'Gradin']]} onChange={(v) => set('muqarnas', { profil: v })} />
            <Slider label="Profondeur des cellules" value={mq.relief} min={0} max={1} step={0.01} onChange={(v) => set('muqarnas', { relief: v })} />
            <Slider label="Part verticale de chaque rang" value={mq.facette} min={0} max={0.7} step={0.01} onChange={(v) => set('muqarnas', { facette: v })} />
            <Check label="Rangs décalés d'une demi-cellule" checked={mq.alterne} onChange={(v) => set('muqarnas', { alterne: v })} />
            {round && <Check label="Moins de cellules vers le sommet" checked={mq.reduction} onChange={(v) => set('muqarnas', { reduction: v })} />}
            <Pick label="Volume" value={mq.volume} options={[['coque', 'Coque (la surface seule)'], ['bloc', 'Bloc plein (à tailler, imprimer)'], ['noyau', 'Noyau (le vide : contre-moule)']]} onChange={(v) => set('muqarnas', { volume: v })} />
            {mq.volume !== 'coque' && <Slider label="Matière autour" value={mq.paroi} min={5} max={300} step={5} unit=" mm" onChange={(v) => set('muqarnas', { paroi: v })} />}
            <Pick label="Couleurs des rangs" value={pn.palette} options={Object.entries(PALETTES).map(([k, p]) => [k, p.nom] as [string, string])} onChange={(v) => set('panneau', { palette: v })} />
            <p style={hint}>Modèle paramétrique : chaque rang surplombe le précédent, sans jamais reculer. Il ne reconstitue pas le plan d'une voûte historique cellule par cellule.</p>
          </Section>}

          {st.mode !== 'muqarnas' && <Section title="Panneau et volume">
            <Slider label="Largeur" value={pn.largeur} min={50} max={3000} step={10} unit=" mm" onChange={(v) => set('panneau', { largeur: v })} />
            <Slider label="Hauteur" value={pn.hauteur} min={50} max={3000} step={10} unit=" mm" onChange={(v) => set('panneau', { hauteur: v })} />
            <Slider label="Bordure pleine" value={pn.cadre} min={0} max={120} unit=" mm" onChange={(v) => set('panneau', { cadre: v })} />
            <Pick label="Palette" value={pn.palette} options={Object.entries(PALETTES).map(([k, p]) => [k, p.nom] as [string, string])} onChange={(v) => set('panneau', { palette: v })} />
            <Pick<Rendu> label="Volume 3D" value={pn.rendu} options={[['ajoure', 'Ajouré (claustra, découpe à jour)'], ['relief', 'Bas-relief (stuc, impression)'], ['moule', 'Moule (négatif du relief)']]} onChange={(v) => set('panneau', { rendu: v })} />
            <Slider label={pn.rendu === 'ajoure' ? 'Épaisseur de la plaque' : 'Hauteur du relief'} value={pn.epaisseur} min={1} max={80} step={0.5} unit=" mm" onChange={(v) => set('panneau', { epaisseur: v })} />
            {st.mode === 'motif' && <Slider label="Tressage : écart entre le brin du dessus et celui du dessous (0 : bandes plates)" value={pn.noeud} min={0} max={0.8} step={0.05} onChange={(v) => set('panneau', { noeud: v })} />}
            {st.mode === 'motif' && pn.noeud > 0 && pn.inverse && <p style={hint}>Matière et vide inversés : il n'y a plus de brins, donc plus d'entrelacs en volume.</p>}
            <Pick<Profil> label={st.mode === 'motif' ? 'Dessus des brins' : 'Dessus des formes'} value={pn.profil} options={[['plat', 'Plat, arêtes vives'], ['bombe', 'Bombé (en coussin)'], ['biseau', 'Biseauté']]} onChange={(v) => set('panneau', { profil: v })} />
            {st.mode === 'motif' && pn.noeud > 0 && !pn.inverse && pn.rendu === 'moule' && <p style={hint}>Un moule ne peut pas avoir de contre-dépouille : le tressage y devient un relief où le brin du dessous plonge, sans passer sous l'autre.</p>}
            {pn.rendu !== 'ajoure' && <>
              <Slider label="Semelle" value={pn.semelle} min={1} max={60} step={0.5} unit=" mm" onChange={(v) => set('panneau', { semelle: v })} />
              <Slider label="Arêtes adoucies" value={pn.adouci} min={0} max={1} step={0.05} onChange={(v) => set('panneau', { adouci: v })} />
            </>}
            <Check label="Inverser matière et vide" checked={pn.inverse} onChange={(v) => set('panneau', { inverse: v })} />
          </Section>}

          <Section title="Mesures et fabrication" open>
            {st.mode === 'muqarnas' && muq && <div style={{ ...hint, color: '#d8d8e0' }}>
              <div>{muq.stats.cellules} cellules en {mq.tiers} rangs ({muq.cellsPerTier.join(' · ')})</div>
              <div>Hauteur d'un rang : {fmt(muq.stats.hauteurRang)} mm · largeur d'une cellule à la base : {fmt(muq.stats.largeurCellule)} mm</div>
              <div style={{ color: Math.abs(muq.stats.hauteurRang / muq.stats.largeurCellule - 1) < 0.35 ? '#7ddc9a' : '#ffb86b' }}>Rapport hauteur / module : {fmt(muq.stats.hauteurRang / muq.stats.largeurCellule, 2)} (repère d'al-Kashi : proche de 1)</div>
              <div>Hauteur totale : {fmt(muq.stats.hauteurTotale)} mm · surface à décorer : {fmt(muq.stats.surface / 1e6, 2)} m²</div>
              {muq.stats.ferme ? <div>Volume de matière : {fmt(muq.stats.volume / 1e6)} L, soit environ {fmt((muq.stats.volume / 1e6) * 1.2)} kg de plâtre pris · maillage fermé, {muq.stats.triangles.toLocaleString('fr-FR')} triangles</div> : <div>Coque ouverte ({muq.stats.triangles.toLocaleString('fr-FR')} triangles) : choisir « Bloc » ou « Noyau » pour un volume imprimable.</div>}
              <div>Gabarits de cellule différents : {new Set(muq.cellsPerTier.map((c, i) => `${c}:${i}`)).size} (un par rang, répété {muq.cellsPerTier[0]} fois au premier rang).</div>
            </div>}
            {st.mode === 'motif' && gw && <div style={{ ...hint, color: '#d8d8e0' }}>
              <div>{gw.faces.length} pièces de {gw.classes.length} formes · {gw.crosses.filter((c) => c.x >= 0 && c.x <= pn.largeur && c.y >= 0 && c.y <= pn.hauteur).length} croisements · {fmt(design.girih!.longueur / 1000, 2)} m de bande</div>
              {gw.conflicts > 0 && <div style={{ color: '#ffb86b' }}>Entrelacs irrégulier en {gw.conflicts} endroits (brins interrompus) : changer l'angle ou le saut.</div>}
              <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 6, fontSize: 11 }}><tbody>
                {gw.classes.slice(0, 8).map((c, i) => <tr key={i}>
                  <td style={{ width: 14 }}><span style={{ display: 'inline-block', width: 10, height: 10, background: pal.pieces[i % pal.pieces.length], border: '1px solid rgba(255,255,255,0.3)' }} /></td>
                  <td>{c.nom}</td><td style={{ textAlign: 'right' }}>× {c.count}</td><td style={{ textAlign: 'right' }}>{fmt(c.aire / 100)} cm²</td>
                </tr>)}
              </tbody></table>
              {gw.classes.length > 8 && <div>… et {gw.classes.length - 8} autres formes.</div>}
            </div>}
            {st.mode === 'motif' && gw && pn.noeud > 0 && !pn.inverse && pn.rendu !== 'moule' && <div style={{ ...hint, color: '#d8d8e0' }}>Tressage : des rubans de {fmt(pn.epaisseur / (1 + pn.noeud))} mm d'épaisseur ; celui du dessus passe {fmt(pn.epaisseur - pn.epaisseur / (1 + pn.noeud))} mm plus haut que l'autre et le recouvre de {fmt((pn.epaisseur * (1 - pn.noeud)) / (1 + pn.noeud))} mm au croisement (une seule pièce à l'impression). Chaque ruban est un volume fermé ; ils se pénètrent aux croisements, ce que les trancheurs réunissent.</div>}
            {trame && controle && <div style={{ ...hint, color: '#d8d8e0' }}>
              <div>Trame de {grille.cols} × {grille.rows} cases de {fmt(trameBox(st, grille).cell)} mm · {controle.cases.toLocaleString('fr-FR')} pleines ({fmt((100 * controle.cases) / (grille.cols * grille.rows), 0)} %) · {controle.morceaux} morceau{controle.morceaux > 1 ? 'x' : ''}</div>
              <div style={{ color: controle.pleins.length ? '#ffb86b' : '#7ddc9a' }}>{controle.pleins.length ? `${controle.pleins.length} endroit${controle.pleins.length > 1 ? 's' : ''} où le trait dépasse une case d'épaisseur.` : 'Aucun trait plus épais qu\'une case.'}</div>
              <div>{controle.vides.length ? `${controle.vides.length} blanc${controle.vides.length > 1 ? 's' : ''} plus large${controle.vides.length > 1 ? 's' : ''} qu'une case : à combler pour un coufique serré.` : 'Aucun blanc plus large qu\'une case : la règle est tenue partout.'}</div>
              {!kf.manuel && readable(st.calligraphie.texte) === 0 && <div style={{ color: '#ffb86b' }}>Aucune lettre arabe reconnue dans le texte : la trame est vide.</div>}
            </div>}
            {st.mode === 'arabesque' && design.polys && <div style={{ ...hint, color: '#d8d8e0' }}>{design.polys.length.toLocaleString('fr-FR')} éléments (tiges, feuilles, fleurons).</div>}
            {st.mode !== 'muqarnas' && mask && <div style={{ ...hint, color: '#d8d8e0' }}>
              {st.mode === 'calligraphie' && !trame && mask.cases > 0 && <div>Mosaïque : {mask.tesselles.toLocaleString('fr-FR')} tesselles posées sur {mask.cases.toLocaleString('fr-FR')} cases, de {fmt((pn.largeur - 2 * pn.cadre) / st.calligraphie.mosaique)} mm de côté.</div>}
              <div>Matière : {fmt((1 - mask.ouverture) * 100, 0)} % · vide : {fmt(mask.ouverture * 100, 0)} % du panneau ({fmt((pn.largeur * pn.hauteur * (1 - mask.ouverture)) / 100, 0)} cm² de matière)</div>
              {pn.rendu === 'ajoure' && <>
                <div>Volume de la plaque ajourée : {fmt((pn.largeur * pn.hauteur * (1 - mask.ouverture) * pn.epaisseur) / 1000, 0)} cm³</div>
                <div style={{ color: mask.morceaux > 1 ? '#ffb86b' : '#7ddc9a' }}>{mask.morceaux > 1 ? `${mask.morceaux} morceaux séparés : découpés à jour, ils ne tiendront pas ensemble. Ajouter une bordure, épaissir, inverser, ou choisir le bas-relief.` : 'Une seule pièce : la découpe à jour tient d\'un bloc.'}</div>
                {st.mode === 'motif' && st.motif.bande < pn.epaisseur * 0.5 && <div style={{ color: '#ffb86b' }}>Bande de {fmt(st.motif.bande)} mm pour une plaque de {fmt(pn.epaisseur)} mm : fragile à la découpe (viser une bande au moins égale à la moitié de l'épaisseur).</div>}
              </>}
              <div>Contours tracés à environ {fmt(mask.k, 2)} mm près.</div>
            </div>}
          </Section>
        </div>
      )}
    </div>
  )
}
