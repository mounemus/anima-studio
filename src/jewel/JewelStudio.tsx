/**
 * UbJewel (`/jewel`) — de l'écriture au bijou. Un mot (ou un dessin importé, ou un trait au calame) est réduit à ses
 * traits par le moteur NŪR, composé, tressé, relié, monté en pendentif, bague, bracelet ou boucles, serti, puis
 * fondu en un seul métal mesuré : volume, masse par alliage, épaisseur traversée, pièces séparées, prix de revient.
 * Trois niveaux d'interface sur le même projet : Express, Designer, Joaillier.
 */
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { skeleton, inkOf, type Trait } from './strokes'
import { SOURCES, type Source } from './motifs'
import { RELIEFS, lireImage, type ModeRelief } from './relief'
import { BELIERES, BIJOUX, CADRES, COMPOS, COUTS0, DEFAUTS, FERMOIRS, FINIS, FONDS, MAIN0, METAUX, PONTS, SECTIONS, SERTIS, SUPPORTS, TRESSES, calame, masse, parseProjet, planifier, prix, sanitise, tailles, type Couts, type Main, type Params, type Plan, type Projet, type Touche } from './model'
import { GEMMES, TAILLES, carats, gemMesh } from './gems'
import type { Built } from './solid'
import { POLICES, askAssist, localAssist } from './assist'
import { TILINGS } from '../islamic/girih'
import { planche, type VueTech } from './drawing'

const Essayage = lazy(() => import('./Essayage'))
const AMBIANCES = { studio: 'Studio', softbox: 'Boîtes à lumière', couchant: 'Lumière chaude' } as const
import { AtelierMenu } from '../ui/ateliers'

const OR = '#d6b477', IVOIRE = '#f4efe6', GRIS = '#a6aeb8', OBS = '#101216', GRAPH = '#20252c', OK = '#168478', AMBRE = '#e9a23b', CORAIL = '#d65b55'
const KEY = 'digiart:jewel', KCOUTS = 'digiart:jewel:couts', KMODE = 'digiart:jewel:mode'
type Niveau = 'express' | 'designer' | 'joaillier'
type Onglet = 'ecriture' | 'forme' | 'bijou' | 'pierres' | 'matiere' | 'controle'
type Outil = 'choisir' | 'calame' | 'sculpter' | 'pierre'
const FINESSE = { apercu: 4e5, normale: 1.3e6, fine: 5e6 } as const
const RUG = { poli: 0.07, satine: 0.3, brosse: 0.42, sable: 0.62 }
const FONDS3D = { obsidienne: ['#101216', 1.15], ivoire: ['#efeae0', 0.95], velours: ['#2a0c18', 1.1], emeraude: ['#0b2a27', 1.1] } as const
const fmt = (v: number, d = 1) => v.toLocaleString('fr-CA', { minimumFractionDigits: d, maximumFractionDigits: d })

const btn: React.CSSProperties = { background: GRAPH, color: IVOIRE, border: '1px solid rgba(214,180,119,0.28)', borderRadius: 8, padding: '7px 10px', fontSize: 12, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, width: '100%' }
const champ: React.CSSProperties = { ...btn, cursor: 'text', justifyContent: 'flex-start', marginTop: 3, boxSizing: 'border-box' }
const barre: React.CSSProperties = { position: 'absolute', display: 'flex', gap: 6, padding: 6, borderRadius: 12, background: 'rgba(16,18,22,0.9)', border: '1px solid rgba(214,180,119,0.22)', backdropFilter: 'blur(10px)', zIndex: 3 }
const petit: React.CSSProperties = { fontSize: 11, color: GRIS, lineHeight: 1.45 }

function Curseur({ label, value, min, max, step = 1, unit = '', onChange }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <label style={{ display: 'block', fontSize: 11, color: GRIS, margin: '8px 0 2px' }}>
      <span style={{ display: 'flex', justifyContent: 'space-between' }}><span>{label}</span><span style={{ color: IVOIRE }}>{step < 1 ? value.toFixed(step < 0.1 ? 2 : 1) : Math.round(value)}{unit}</span></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} style={{ width: '100%', accentColor: OR }} />
    </label>
  )
}
const Case = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) => (
  <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12, color: IVOIRE, margin: '6px 0' }}><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ accentColor: OR }} /> {label}</label>
)
function Choix<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Record<string, string> | [string, string][]; onChange: (v: T) => void }) {
  const list = Array.isArray(options) ? options : Object.entries(options)
  return (
    <label style={{ fontSize: 11, color: GRIS, display: 'block', marginTop: 8 }}>{label}
      <select value={value} onChange={(e) => onChange(e.target.value as T)} style={{ ...champ, cursor: 'pointer', colorScheme: 'dark' }}>{list.map(([v, l]) => <option key={v} value={v} style={{ color: IVOIRE, background: '#16181d' }}>{l}</option>)}</select>
    </label>
  )
}
const Bloc = ({ titre, children, open = true }: { titre: string; children: React.ReactNode; open?: boolean }) => (
  <details open={open} style={{ borderTop: '1px solid rgba(214,180,119,0.16)', padding: '9px 0' }}><summary style={{ cursor: 'pointer', fontSize: 12.5, fontWeight: 600, color: OR, letterSpacing: 0.3 }}>{titre}</summary>{children}</details>
)

const MOTIF: Partial<Params> = { tresse: 'fusion', cadre: 'aucun', fond: 'ouvert', comp: 'ligne', section: 'ovale', contraste: 1, largeur: 1, etire: 1, chev: 0.25, points: false, paves: 0, fermoir: 'aucun', beliere: 'profil' }
const DEPARTS: [string, Partial<Params>][] = [
  ['Pendentif Nūr', { source: 'texte', bijou: 'pendentif', comp: 'ligne', cadre: 'aucun', fond: 'ouvert', taille: 34, section: 'bombe', tresse: 'tresse', beliere: 'profil' }],
  ['Médaillon', { source: 'texte', bijou: 'pendentif', comp: 'cercle', n: 3, chev: 0.1, cadre: 'cercle', fond: 'ouvert', taille: 32, cadreL: 1.4, section: 'ovale', remplissage: 1.03 }],
  ['Muthanna (miroir)', { source: 'texte', bijou: 'pendentif', comp: 'miroir', chev: 0.3, cadre: 'aucun', fond: 'ouvert', taille: 42, tresse: 'tresse', leve: 0.9 }],
  ['Rosace tressée', { source: 'texte', bijou: 'pendentif', comp: 'rosace', n: 5, chev: 0.5, cadre: 'aucun', fond: 'ouvert', taille: 38, section: 'ovale', tresse: 'tresse', leve: 0.9, contraste: 0.6 }],
  ['Médaillon moucharabieh', { source: 'texte', bijou: 'pendentif', comp: 'ligne', cadre: 'cercle', fond: 'girih', maille: 'octogones', module: 6, bande: 0.8, taille: 34, remplissage: 0.82, metal2: 'gris18' }],
  ['Bague prénom', { source: 'texte', bijou: 'bague', support: 'anneau', couvre: 120, corpsL: 8, corpsE: 1.5, cadreL: 1.6, repet: 1, ouverture: 0, section: 'bombe', epaisseur: 1.5 }],
  ['Alliance gravée', { source: 'texte', bijou: 'bague', support: 'grave', couvre: 340, repet: 3, corpsL: 6, corpsE: 1.7, ouverture: 0, epaisseur: 1.2 }],
  ['Chevalière en relief', { source: 'texte', bijou: 'bague', support: 'bandeau', couvre: 110, repet: 1, corpsL: 10, corpsE: 1.6, epaisseur: 1.4, section: 'bombe' }],
  ['Manchette ajourée', { source: 'texte', bijou: 'bracelet', support: 'ajoure', couvre: 300, repet: 4, corpsL: 20, corpsE: 1.8, cadreL: 2.2, ouverture: 28, ovale: 0.82, epaisseur: 1.8 }],
  ['Boucles pendantes', { source: 'texte', bijou: 'boucles', comp: 'ligne', cadre: 'aucun', fond: 'ouvert', taille: 22, epaisseur: 1.3, belD: 2 }],
  ['Collier en arc', { source: 'texte', bijou: 'collier', comp: 'arc', arc: 110, cadre: 'aucun', fond: 'ouvert', taille: 46, belD: 2 }],
  ['Pendentif cellulaire', { source: 'cellules', bijou: 'pendentif', taille: 36, densite: 0.4, desordre: 0.25, epaisseur: 1.6, adouci: 0.6, ...MOTIF }],
  ['Feuille à nervures', { source: 'veines', bijou: 'pendentif', taille: 40, densite: 0.5, desordre: 0.2, epaisseur: 1.4, ...MOTIF, etire: 1.4, cadre: 'ovale', cadreRatio: 1.35, cadreL: 1.3, remplissage: 1.0 }],
  ['Boucles corail', { source: 'corail', bijou: 'boucles', taille: 26, densite: 0.35, desordre: 0.5, epaisseur: 1.3, belD: 2, ...MOTIF }],
  ['Médaillon labyrinthe', { source: 'labyrinthe', bijou: 'pendentif', taille: 34, densite: 0.5, desordre: 0.4, epaisseur: 1.5, ...MOTIF, section: 'bombe' }],
  ['Rosace de spirales', { source: 'spirales', bijou: 'pendentif', taille: 36, densite: 0.4, desordre: 0.35, epaisseur: 1.5, ...MOTIF, tresse: 'tresse', leve: 0.8 }],
  ['Broche ondes', { source: 'ondes', bijou: 'broche', taille: 42, densite: 0.45, desordre: 0.3, epaisseur: 1.5, ...MOTIF, tresse: 'tresse', leve: 0.8 }],
  ['Bague cellulaire', { source: 'cellules', bijou: 'bague', support: 'ajoure', couvre: 340, repet: 1, corpsL: 9, corpsE: 1.5, cadreL: 1.4, ouverture: 0, densite: 0.3, desordre: 0.2, epaisseur: 1.5, ...MOTIF }],
  ['Manchette nervurée', { source: 'veines', bijou: 'bracelet', support: 'ajoure', couvre: 150, repet: 2, corpsL: 24, corpsE: 1.8, cadreL: 2, ouverture: 28, ovale: 0.82, densite: 0.5, desordre: 0.3, epaisseur: 1.8, ...MOTIF }],
  ['Boutons de manchette', { source: 'cellules', bijou: 'manchettes', taille: 17, densite: 0.05, desordre: 0.2, epaisseur: 1.6, ...MOTIF, cadre: 'cercle', cadreL: 1.4, fond: 'plein', fondE: 0.9, remplissage: 1.0 }],
  ['Peigne corail', { source: 'corail', bijou: 'peigne', taille: 48, densite: 0.45, desordre: 0.45, epaisseur: 1.7, ...MOTIF }],
]

// ───────────── de l'écriture à l'encre ─────────────
const repli = '"Arabic Typesetting", "Traditional Arabic", "Segoe UI", Tahoma, serif'
async function chargerPolice(css: string): Promise<boolean> {
  const f = POLICES.find((x) => x.css === css)
  if (f?.g && !document.querySelector(`link[data-bijou="${css}"]`)) {
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.crossOrigin = 'anonymous'; l.dataset.bijou = css; l.href = `https://fonts.googleapis.com/css2?family=${f.g}&display=swap`
    await new Promise<void>((res) => { l.onload = () => res(); l.onerror = () => res(); document.head.appendChild(l) })
  }
  try { await document.fonts.load(`400 64px "${css}"`, 'نور Nur') } catch { /* hors ligne : la police de repli sert */ }
  return document.fonts.check(`64px "${css}"`, 'نور')
}
/** Le texte mis en forme par le navigateur (liaisons, sens de lecture), puis réduit à ses traits. */
export function ecrire(texte: string, police: string, graisse: number): Trait[] {
  const lignes = texte.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 4)
  if (!lignes.length) return []
  const px = lignes.join('').length > 14 ? 150 : 230, font = `${px}px "${police.replace(/["\\]/g, '')}", ${repli}`, c = document.createElement('canvas'), g0 = c.getContext('2d')!
  const sens: CanvasDirection = /[\u0590-\u08ff]/.test(texte) ? 'rtl' : 'ltr'   // à redonner après le redimensionnement, qui remet le contexte à zéro
  g0.font = font; g0.direction = sens
  const ms = lignes.map((l) => g0.measureText(l)), pad = 12 + px * graisse, lh = px * 1.3, wide = Math.max(...ms.map((m) => m.actualBoundingBoxLeft + m.actualBoundingBoxRight))
  const top = ms[0].actualBoundingBoxAscent, bottom = ms[ms.length - 1].actualBoundingBoxDescent
  c.width = Math.ceil(wide + 2 * pad); c.height = Math.ceil(top + bottom + lh * (lignes.length - 1) + 2 * pad)
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.font = font; g.direction = sens; g.fillStyle = g.strokeStyle = '#fff'; g.lineJoin = 'round'; g.lineWidth = 2 * graisse * px
  lignes.forEach((l, i) => { const m = ms[i], x = pad + (wide - (m.actualBoundingBoxLeft + m.actualBoundingBoxRight)) / 2 + m.actualBoundingBoxLeft, y = pad + top + i * lh; g.fillText(l, x, y); if (graisse > 0) g.strokeText(l, x, y) })
  const d = g.getImageData(0, 0, c.width, c.height).data, f = new Float32Array(c.width * c.height)
  for (let i = 0; i < f.length; i++) f[i] = d[i * 4 + 3] / 255
  return skeleton(f, c.width, c.height)
}

// ───────────── calcul hors du fil d'affichage ─────────────
function calculer(plan: Plan, cases: number, seuil: number, onProgress?: (pc: number) => void): { promise: Promise<Built>; cancel: () => void } {
  const w = new Worker(new URL('./jewel.worker.ts', import.meta.url), { type: 'module' })
  const promise = new Promise<Built>((res, rej) => {
    w.onmessage = (e) => { const d = e.data; if (d.progress !== undefined) { onProgress?.(d.progress); return } w.terminate(); if (d.error) rej(new Error(d.error)); else res(d as Built) }
    w.onerror = (e) => { w.terminate(); rej(new Error(e.message || 'calcul interrompu')) }
    w.postMessage({ id: 1, plan, cases, seuil })
  })
  return { promise, cancel: () => w.terminate() }
}

// ───────────── scène ─────────────
interface Vue { controle: boolean; seuil: number; fond: keyof typeof FONDS3D; tourne: boolean; amb: keyof typeof AMBIANCES; sol: boolean }
function creerScene(mount: HTMLElement) {
  const renderer = new THREE.WebGLRenderer({ antialias: true }); renderer.setPixelRatio(Math.min(2, window.devicePixelRatio)); renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; mount.appendChild(renderer.domElement)
  const scene = new THREE.Scene(), pm = new THREE.PMREMGenerator(renderer), env = pm.fromScene(new RoomEnvironment(), 0.03).texture
  scene.environment = env
  // Ambiances : des environnements fabriqués sur place (panneaux lumineux), pas des fichiers HDRI.
  const envs: Partial<Record<keyof typeof AMBIANCES, THREE.Texture>> = { studio: env }
  const ambiance = (nom: keyof typeof AMBIANCES) => {
    if (!envs[nom]) {
      const sc = new THREE.Scene(); sc.background = new THREE.Color(nom === 'couchant' ? '#4a3226' : '#a9a9a9')   // un fond clair : sur fond noir un métal poli ne reflète que du noir
      const pan = (c: string, i: number, x: number, y: number, z: number, w: number, h: number) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(i), side: THREE.DoubleSide, toneMapped: false })); m.position.set(x, y, z); m.lookAt(0, 0, 0); sc.add(m) }
      if (nom === 'softbox') { pan('#ffffff', 7, 0, 9, 1, 10, 10); pan('#ffffff', 4, -9, 2, 5, 5, 9); pan('#dce8ff', 2.5, 9, 1, -3, 4, 9); pan('#ffffff', 1.2, 0, -1, 10, 14, 3) }
      else { pan('#ffb070', 9, -9, 1.5, 3, 8, 4); pan('#ffe2c4', 3, 0, 9, 0, 6, 6); pan('#5f7fff', 1.6, 9, 4, -3, 8, 8) }
      envs[nom] = pm.fromScene(sc, 0.02).texture
    }
    scene.environment = envs[nom]!
  }
  const sun = new THREE.DirectionalLight(0xffffff, 0); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.normalBias = 0.03; scene.add(sun, sun.target)
  const sol = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.32 })); sol.rotation.x = -Math.PI / 2; sol.receiveShadow = true; sol.visible = false; scene.add(sol)
  const camera = new THREE.PerspectiveCamera(32, 1, 0.5, 4000), controls = new OrbitControls(camera, renderer.domElement); controls.enableDamping = true
  const key = new THREE.DirectionalLight(0xffffff, 1.4); scene.add(key)
  const metal = new THREE.MeshPhysicalMaterial({ vertexColors: true, metalness: 1, roughness: 0.1, side: THREE.DoubleSide, envMapIntensity: 1.15 })
  const diag = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.1, roughness: 0.65, side: THREE.DoubleSide })
  const gemClair = new THREE.MeshPhysicalMaterial({ metalness: 0, roughness: 0, transmission: 0.9, thickness: 2, ior: 2.4, dispersion: 4, flatShading: true, envMapIntensity: 2.4, side: THREE.DoubleSide })
  const gemOpaque = new THREE.MeshStandardMaterial({ metalness: 0, roughness: 0.25, flatShading: false })
  const groupe = new THREE.Group(); scene.add(groupe)
  const corps = new THREE.Mesh<THREE.BufferGeometry, THREE.Material>(new THREE.BufferGeometry(), metal), gemmes = new THREE.Mesh<THREE.BufferGeometry, THREE.Material>(new THREE.BufferGeometry(), gemClair), paire = new THREE.Group()
  groupe.add(corps, gemmes, paire); corps.castShadow = true; gemmes.castShadow = true
  let rayon = 20, tourne = false
  const cadrer = (rond: boolean) => {
    corps.geometry.computeBoundingSphere(); const b = corps.geometry.boundingSphere
    if (!b || !(b.radius > 0)) return
    rayon = b.radius * (paire.children.length ? 2.1 : 1); const d = rayon / Math.sin((camera.fov * Math.PI) / 360) * 1.3, c = paire.children.length ? new THREE.Vector3(b.center.x + b.radius * 1.1, b.center.y, b.center.z) : b.center.clone()
    c.y -= rayon * 0.2 // la barre du bas et la galerie couvrent le bas de la vue : la pièce est remontée
    controls.target.copy(c)
    if (rond) camera.position.set(c.x + d * 0.3, c.y + d * 0.36, c.z + d * 0.88); else camera.position.set(c.x - d * 0.22, c.y - d * 0.1, c.z + d * 0.97)
    camera.near = rayon / 100; camera.far = rayon * 60; camera.updateProjectionMatrix()
    sun.position.set(b.center.x + rayon * 0.8, b.center.y + rayon * 3, b.center.z + rayon * 1.2); sun.target.position.copy(b.center)
    const sc = sun.shadow.camera; sc.left = sc.bottom = -rayon * 2.2; sc.right = sc.top = rayon * 2.2; sc.near = 0.1; sc.far = rayon * 9; sc.updateProjectionMatrix()
  }
  const montrer = (b: Built, plan: Plan, p: Params, v: Vue) => {
    const n = b.pos.length / 3, col = new Float32Array(n * 3), c0 = new THREE.Color(METAUX[p.metal].couleur), c1 = new THREE.Color(METAUX[p.metal2 || p.metal].couleur)
    const pal = { ok: new THREE.Color('#2aa58f'), j: new THREE.Color('#e7c948'), o: new THREE.Color('#e9862b'), r: new THREE.Color('#d6453f'), b: new THREE.Color('#3f7fe0'), v: new THREE.Color('#9a5fe0') }
    for (let i = 0; i < n; i++) {
      const c = !v.controle ? (b.own[i] === 1 ? c1 : c0) : b.piece[i] ? pal.b : b.ep[i] < v.seuil * 0.6 ? pal.r : b.ep[i] < v.seuil ? pal.o : b.ep[i] < v.seuil * 1.25 ? pal.j : b.own[i] === 2 ? pal.v : pal.ok
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(b.pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('normal', new THREE.BufferAttribute(b.nrm, 3)); g.setIndex(new THREE.BufferAttribute(b.idx, 1))
    corps.geometry.dispose(); corps.geometry = g; corps.material = v.controle ? diag : metal
    metal.roughness = RUG[p.fini] + METAUX[p.metal].rug
    const gm = GEMMES[p.gemme], tri: number[] = [], base = plan.pierres.length ? null : []
    for (const s of plan.pierres) { const m = gemMesh(p.pierre, s.d); for (let i = 0; i < m.length; i += 3) for (let k = 0; k < 3; k++) tri.push(s.o[k] + s.ax[k] * m[i] + s.ay[k] * m[i + 1] + s.az[k] * m[i + 2]) }
    void base
    const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(tri, 3)); gg.computeVertexNormals()
    gemmes.geometry.dispose(); gemmes.geometry = gg; gemmes.visible = tri.length > 0
    const clair = !gm.opaque && plan.pierres.length <= 16
    gemmes.material = clair ? gemClair : gemOpaque
    if (clair) { gemClair.color.set(gm.couleur); gemClair.ior = gm.ior; gemClair.thickness = 1.5 } else { gemOpaque.color.set(gm.couleur); gemOpaque.roughness = gm.opaque ? 0.28 : 0.02; gemOpaque.metalness = gm.opaque ? 0 : 0.85; gemOpaque.flatShading = !gm.opaque; gemOpaque.needsUpdate = true }
    paire.clear()
    if (plan.copies === 2) { g.computeBoundingBox(); const w = g.boundingBox!.max.x - g.boundingBox!.min.x; const a = new THREE.Mesh(g, corps.material), z = new THREE.Mesh(gg, gemmes.material); z.visible = gemmes.visible; paire.add(a, z); paire.scale.x = -1; paire.position.x = g.boundingBox!.max.x + g.boundingBox!.min.x + w + 8 }
    const [bg, ei] = FONDS3D[v.fond]; scene.background = new THREE.Color(bg); scene.environmentIntensity = ei; tourne = v.tourne
    ambiance(v.amb)
    g.computeBoundingBox(); const ombre = v.sol && !v.controle
    sol.visible = ombre; sun.intensity = ombre ? 0.9 : 0; sol.scale.setScalar(4000); sol.position.set(0, g.boundingBox!.min.y - 0.05, 0)
  }
  /** Une image hors écran, à la taille voulue, sans toucher à l'affichage. */
  const capture = (cam: THREE.Camera, w: number, h: number): string => {
    const pr = renderer.getPixelRatio(), sz = renderer.getSize(new THREE.Vector2())
    renderer.setPixelRatio(1); renderer.setSize(w, h, false); renderer.render(scene, cam)
    const url = renderer.domElement.toDataURL('image/png')
    renderer.setPixelRatio(pr); renderer.setSize(sz.x, sz.y, false); renderer.render(scene, camera)
    return url
  }
  const rendu = (W = 3840) => capture(camera, W, Math.round(W / camera.aspect))
  /** Face, côté, dessus : vues orthogonales ombrées, cadrées au plus juste, avec leurs dimensions en mm. */
  const vues = (): VueTech[] => {
    corps.geometry.computeBoundingBox()
    const b = corps.geometry.boundingBox!, c = b.getCenter(new THREE.Vector3()), s = b.getSize(new THREE.Vector3()), out: VueTech[] = []
    const clay = new THREE.MeshStandardMaterial({ color: '#cfcfcf', roughness: 0.85, metalness: 0, side: THREE.DoubleSide }), avant = { bg: scene.background, ei: scene.environmentIntensity, pv: paire.visible, sv: sol.visible, ry: groupe.rotation.y }
    scene.overrideMaterial = clay; scene.background = new THREE.Color('#ffffff'); scene.environmentIntensity = 0.7; paire.visible = false; sol.visible = false; groupe.rotation.y = 0; groupe.updateMatrixWorld(true)
    const une = (nom: string, dir: THREE.Vector3, up: THREE.Vector3, w: number, h: number) => {
      const k = Math.min(60, 1500 / Math.max(w, h)), cam = new THREE.OrthographicCamera(-w / 2, w / 2, h / 2, -h / 2, 0.1, 6000)
      cam.up.copy(up); cam.position.copy(c).addScaledVector(dir, 2000); cam.lookAt(c)
      out.push({ nom, url: capture(cam, Math.max(8, Math.round(w * k)), Math.max(8, Math.round(h * k))), w, h })
    }
    une('Face', new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), s.x, s.y)
    une('Côté', new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), s.z, s.y)
    une('Dessus', new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1), s.x, s.z)
    scene.overrideMaterial = null; scene.background = avant.bg; scene.environmentIntensity = avant.ei; paire.visible = avant.pv; sol.visible = avant.sv; groupe.rotation.y = avant.ry; clay.dispose()
    renderer.render(scene, camera)
    return out
  }
  const image = (w = 0): string => {
    renderer.render(scene, camera)
    if (!w) return renderer.domElement.toDataURL('image/png')
    const c = document.createElement('canvas'), s = renderer.domElement; c.width = w; c.height = Math.round((w * 0.72)); const k = Math.max(c.width / s.width, c.height / s.height)
    c.getContext('2d')!.drawImage(s, (c.width - s.width * k) / 2, (c.height - s.height * k) / 2, s.width * k, s.height * k)
    return c.toDataURL('image/jpeg', 0.8)
  }
  const taille = () => { const w = mount.clientWidth, h = mount.clientHeight; if (!w || !h) return; renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix() }
  const ro = new ResizeObserver(taille); ro.observe(mount); taille()
  let raf = 0
  const boucle = () => { raf = requestAnimationFrame(boucle); if (tourne) groupe.rotation.y += 0.004; else groupe.rotation.y = 0; controls.update(); key.position.copy(camera.position).add(new THREE.Vector3(rayon, rayon * 2, 0)); renderer.render(scene, camera) }
  boucle()
  return { montrer, cadrer, image, rendu, vues, groupe, dispose: () => { sol.geometry.dispose(); for (const k of ['softbox', 'couchant'] as const) envs[k]?.dispose(); cancelAnimationFrame(raf); ro.disconnect(); controls.dispose(); corps.geometry.dispose(); gemmes.geometry.dispose(); metal.dispose(); diag.dispose(); gemClair.dispose(); gemOpaque.dispose(); env.dispose(); pm.dispose(); renderer.dispose(); mount.removeChild(renderer.domElement) } }
}

// ───────────── dessin à plat ─────────────
interface Cadre2D { s: number; ox: number; oy: number }
function dessiner(c: HTMLCanvasElement, plan: Plan, p: Params, o: { sel: number | null; axes: boolean; touches: Touche[]; brouillon: { x: number; y: number }[] }): Cadre2D {
  const dpr = Math.min(2, window.devicePixelRatio), W = c.clientWidth, H = c.clientHeight
  if (c.width !== Math.round(W * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr) }
  const g = c.getContext('2d')!, b = plan.box, rond = plan.surf.rond, hy = rond ? Math.max(p.corpsL / 2 + 1, b.y1, -b.y0) : 0
  const x0 = rond ? -plan.surf.C / 2 : b.x0 - 3, x1 = rond ? plan.surf.C / 2 : b.x1 + 3, y0 = rond ? -hy - 2 : b.y0 - 3, y1 = rond ? hy + 2 : b.y1 + 6
  const s = Math.min((W - 40) / (x1 - x0), (H - 150) / (y1 - y0)), ox = W / 2 - ((x0 + x1) / 2) * s, oy = H / 2 + ((y0 + y1) / 2) * s
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = OBS; g.fillRect(0, 0, W, H)
  const X = (x: number) => ox + x * s, Y = (y: number) => oy - y * s
  // Quadrillage au millimètre, trait fort tous les 5.
  for (const [pas, a] of [[1, 0.05], [5, 0.12]] as const) { if (pas * s < 5) continue; g.strokeStyle = `rgba(166,174,184,${a})`; g.lineWidth = 1; g.beginPath(); for (let x = Math.ceil(x0 / pas) * pas; x <= x1; x += pas) { g.moveTo(X(x), Y(y0)); g.lineTo(X(x), Y(y1)) } for (let y = Math.ceil(y0 / pas) * pas; y <= y1; y += pas) { g.moveTo(X(x0), Y(y)); g.lineTo(X(x1), Y(y)) } g.stroke() }
  g.lineCap = g.lineJoin = 'round'
  if (rond) { g.strokeStyle = 'rgba(214,180,119,0.35)'; g.setLineDash([6, 5]); g.strokeRect(X(x0), Y(p.corpsL / 2), (x1 - x0) * s, p.corpsL * s); g.setLineDash([]); g.fillStyle = GRIS; g.font = '11px system-ui'; g.fillText(`Tour déplié : ${fmt(plan.surf.C)} mm — le bord gauche rejoint le bord droit`, X(x0) + 4, Y(y1) + 14) }
  if (plan.cadre) { const k = plan.cadre; g.strokeStyle = 'rgba(214,180,119,0.6)'; g.lineWidth = p.cadreL * s; g.beginPath(); for (let i = 0; i <= 120; i++) { const a = (2 * Math.PI * i) / 120, co = Math.cos(a), si = Math.sin(a), r = 1 / (Math.abs(co / k.a) ** k.e + Math.abs(si / k.b) ** k.e) ** (1 / k.e); g.lineTo(X(co * r), Y(si * r)) } g.stroke() }
  const trace = (t: Plan['lettres'][number], i0: number, i1: number, couleur: string, plus = 0) => {
    const n = t.p.length / 6
    g.strokeStyle = couleur
    for (let i = i0; i < i1; i++) { const a = ((i % n) + n) % n, bb = (a + 1) % n; if (!t.closed && (i < 0 || i >= n - 1)) continue; g.lineWidth = (t.p[a * 6 + 3] + t.p[bb * 6 + 3]) * s + plus; g.beginPath(); g.moveTo(X(t.p[a * 6]), Y(t.p[a * 6 + 1])); g.lineTo(X(t.p[bb * 6]), Y(t.p[bb * 6 + 1])); g.stroke() }
  }
  const teinte = (el: number) => (o.sel !== null && el === o.sel ? '#fff1cf' : el < 0 ? '#c9a55f' : OR)
  for (const t of plan.lettres) trace(t, 0, t.p.length / 6, teinte(t.el))
  for (const d of plan.points) { g.fillStyle = teinte(d.el); g.beginPath(); g.arc(X(d.x), Y(d.y), Math.max(2, d.r * p.largeur * s), 0, 7); g.fill() }
  plan.croix.forEach((cx) => { const k = cx.dessus ? cx.a : cx.b, sIdx = cx.dessus ? cx.sa : cx.sb, t = plan.lettres[k], n = Math.ceil((t.p[3] * 2 + 1.2) / 0.3); trace(t, Math.floor(sIdx) - n, Math.ceil(sIdx) + n, OBS, 4); trace(t, Math.floor(sIdx) - n - 1, Math.ceil(sIdx) + n + 1, teinte(t.el)) })
  if (o.axes) { g.strokeStyle = 'rgba(16,18,22,0.7)'; g.lineWidth = 1; for (const t of plan.lettres) { g.beginPath(); for (let i = 0; i < t.p.length; i += 6) g.lineTo(X(t.p[i]), Y(t.p[i + 1])); if (t.closed) g.closePath(); g.stroke() } }
  g.strokeStyle = OK; g.lineWidth = Math.max(2, p.pontD * s); for (const q of plan.ponts) { g.beginPath(); g.moveTo(X(q[0]), Y(q[1])); g.lineTo(X(q[q.length - 4]), Y(q[q.length - 3])); g.stroke() }
  for (const q of plan.pierres) { g.fillStyle = GEMMES[p.gemme].couleur; g.strokeStyle = '#9a5fe0'; g.lineWidth = 2; g.beginPath(); g.ellipse(X(q.x), Y(q.y), (q.d / 2) * s, (q.d / 2) * TAILLES[p.pierre].ratio * s, 0, 0, 7); g.fill(); g.stroke() }
  for (const q of plan.bel) { g.strokeStyle = OR; g.lineWidth = p.belF * s; g.beginPath(); g.arc(X(q[0]), Y(q[1]), (p.belD / 2 + p.belF / 2) * s, 0, 7); g.stroke() }
  for (const t of o.touches) { g.strokeStyle = 'rgba(233,162,59,0.7)'; g.setLineDash([4, 4]); g.lineWidth = 1.2; g.beginPath(); g.arc(X(t.x), Y(t.y), t.r * s, 0, 7); g.stroke(); g.setLineDash([]) }
  plan.croix.forEach((cx, i) => { g.fillStyle = cx.dessus ? OR : GRAPH; g.strokeStyle = OBS; g.lineWidth = 1.5; g.beginPath(); g.arc(X(cx.x), Y(cx.y), 9, 0, 7); g.fill(); g.stroke(); g.fillStyle = cx.dessus ? OBS : IVOIRE; g.font = '600 10px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(i + 1), X(cx.x), Y(cx.y) + 0.5) })
  g.textAlign = 'left'; g.textBaseline = 'alphabetic'
  if (o.brouillon.length > 1) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); for (const q of o.brouillon) g.lineTo(X(q.x), Y(q.y)); g.stroke() }
  return { s, ox, oy }
}

/** Contour d'un trait (bord gauche puis bord droit) : ce que l'on exporte en SVG et en DXF. */
function contour(t: Plan['lettres'][number]): number[] {
  const n = t.p.length / 6, L: number[] = [], R: number[] = []
  for (let i = 0; i < n; i++) { const a = t.closed ? (i + n - 1) % n : Math.max(0, i - 1), b = t.closed ? (i + 1) % n : Math.min(n - 1, i + 1), dx = t.p[b * 6] - t.p[a * 6], dy = t.p[b * 6 + 1] - t.p[a * 6 + 1], l = Math.hypot(dx, dy) || 1, w = t.p[i * 6 + 3]; L.push(t.p[i * 6] - (dy / l) * w, t.p[i * 6 + 1] + (dx / l) * w); R.unshift(t.p[i * 6] + (dy / l) * w, t.p[i * 6 + 1] - (dx / l) * w) }
  return [...L, ...R]
}
function stl(b: Built, miroir: number | null): ArrayBuffer {
  const nt = b.idx.length / 3, k = miroir === null ? 1 : 2, buf = new ArrayBuffer(84 + 50 * nt * k), v = new DataView(buf)
  new TextEncoder().encodeInto('UbJewel - millimetres', new Uint8Array(buf, 0, 80)); v.setUint32(80, nt * k, true)
  let o = 84
  for (let c = 0; c < k; c++) for (let t = 0; t < nt; t++) {
    const id = [b.idx[t * 3], b.idx[t * 3 + (c ? 2 : 1)], b.idx[t * 3 + (c ? 1 : 2)]], P = id.map((i) => [c ? miroir! - b.pos[i * 3] : b.pos[i * 3], b.pos[i * 3 + 1], b.pos[i * 3 + 2]])
    const ux = P[1][0] - P[0][0], uy = P[1][1] - P[0][1], uz = P[1][2] - P[0][2], vx = P[2][0] - P[0][0], vy = P[2][1] - P[0][1], vz = P[2][2] - P[0][2], nn = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], l = Math.hypot(...nn) || 1
    for (let i = 0; i < 3; i++) v.setFloat32(o + i * 4, nn[i] / l, true)
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) v.setFloat32(o + 12 + j * 12 + i * 4, P[j][i], true)
    o += 50
  }
  return buf
}
const enregistrer = (data: BlobPart, nom: string, type = 'application/octet-stream') => { const a = document.createElement('a'), u = URL.createObjectURL(new Blob([data], { type })); a.href = u; a.download = nom; a.click(); setTimeout(() => URL.revokeObjectURL(u), 4000) }
const lire = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d } catch { return d } }

interface Variante { pr: Projet; vignette: string; masse: number; nom: string }

export function JewelStudio() {
  const [pr, setPr] = useState<Projet>(() => parseProjet(lire<unknown>(KEY, null)) ?? { p: DEFAUTS, m: MAIN0 })
  const [niveau, setNiveau] = useState<Niveau>(() => { const v = lire<string>(KMODE, 'designer'); return v === 'express' || v === 'joaillier' ? v : 'designer' })
  const [onglet, setOnglet] = useState<Onglet>('ecriture')
  const [vue, setVue] = useState<'3d' | 'dessin'>('3d')
  const [outil, setOutil] = useState<Outil>('choisir')
  const [sel, setSel] = useState<number | null>(null)
  const [src, setSrc] = useState<Trait[]>([]), [grave, setGrave] = useState<Trait[]>([])
  const [note, setNote] = useState(''), [policeOk, setPoliceOk] = useState(true)
  const [built, setBuilt] = useState<Built | null>(null), [pc, setPc] = useState(-1)
  const [finesse, setFinesse] = useState<keyof typeof FINESSE>('normale')
  const [look, setLook] = useState<Vue>({ controle: false, seuil: 0.8, fond: 'obsidienne', tourne: false, amb: 'studio', sol: false })
  const [essai, setEssai] = useState(false)
  const [axes, setAxes] = useState(true)
  const [couts, setCouts] = useState<Couts>(() => ({ ...COUTS0, ...lire<Partial<Couts>>(KCOUTS, {}) }))
  const [plume, setPlume] = useState({ largeur: 1.6, angle: 35, contraste: 0.7, lissage: 0.5, effile: 0.6 })
  const [geste, setGeste] = useState<{ op: Touche['op']; r: number; f: number }>({ op: 'gonfler', r: 4, f: 0.5 })
  const [variantes, setVariantes] = useState<Variante[]>(() => {
    try { const l = JSON.parse(localStorage.getItem('digiart:jewel:galerie') || '[]'); return (Array.isArray(l) ? l : []).flatMap((v) => { const q = parseProjet({ format: 'nur', version: 1, ...v?.pr }); return q && typeof v.vignette === 'string' && v.vignette.startsWith('data:image/') ? [{ pr: q, vignette: v.vignette, masse: Number(v.masse) || 0, nom: String(v.nom ?? '').slice(0, 40) }] : [] }).slice(0, 12) } catch { return [] }
  })
  useEffect(() => { try { localStorage.setItem('digiart:jewel:galerie', JSON.stringify(variantes)) } catch { /* stockage plein : la galerie reste en mémoire */ } }, [variantes])
  const [ai, setAi] = useState<{ prompt: string; image: string | null; thumb: string; busy: boolean; msg: string; conseil: string }>({ prompt: '', image: null, thumb: '', busy: false, msg: '', conseil: '' })
  const [ouvert, setOuvert] = useState(() => window.innerWidth > 760)
  const [large, setLarge] = useState(() => window.innerWidth > 760)
  const mount = useRef<HTMLDivElement>(null), plat = useRef<HTMLCanvasElement>(null), scene = useRef<ReturnType<typeof creerScene> | null>(null), cadre2d = useRef<Cadre2D>({ s: 1, ox: 0, oy: 0 })
  const hist = useRef<{ past: Projet[]; future: Projet[] }>({ past: [], future: [] }), trait = useRef<{ x: number; y: number; f: number }[] | null>(null), [brouillon, setBrouillon] = useState<{ x: number; y: number }[]>([])
  const cle = useRef(''), tirer = useRef<{ x: number; y: number } | null>(null)
  const { p, m } = pr, rond = p.bijou === 'bague' || p.bijou === 'bracelet'

  /** Toute modification passe par ici : une étape d'historique par geste (les curseurs regroupent leurs pas). */
  const dernier = useRef({ t: 0, k: '' })
  const changer = (next: Projet, k = '') => { const now = Date.now(); if (k && k === dernier.current.k && now - dernier.current.t < 900) { /* même curseur : pas de nouvelle étape */ } else { hist.current.past.push(pr); if (hist.current.past.length > 60) hist.current.past.shift(); hist.current.future = [] } dernier.current = { t: now, k }; setPr(next) }
  const set = (o: Partial<Params>) => changer({ p: sanitise(o, p), m }, Object.keys(o).join())
  const setM = (o: Partial<Main>, k = '') => changer({ p, m: { ...m, ...o } }, k)
  const annuler = () => { const q = hist.current.past.pop(); if (q) { hist.current.future.push(pr); setPr(q) } }
  const refaire = () => { const q = hist.current.future.pop(); if (q) { hist.current.past.push(pr); setPr(q) } }
  useEffect(() => { const k = (e: KeyboardEvent) => { if ((e.target as HTMLElement).closest?.('input[type=text], textarea')) return; if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) refaire(); else annuler() } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); refaire() } }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) })
  useEffect(() => { const r = () => setLarge(window.innerWidth > 760); window.addEventListener('resize', r); return () => window.removeEventListener('resize', r) }, [])
  useEffect(() => { const id = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify({ format: 'nur', p, m: m.source && JSON.stringify(m.source).length > 6e5 ? { ...m, source: null } : m })) } catch { /* stockage plein : le projet reste en mémoire */ } }, 400); return () => clearTimeout(id) }, [pr])
  useEffect(() => { try { localStorage.setItem(KCOUTS, JSON.stringify(couts)); localStorage.setItem(KMODE, JSON.stringify(niveau)) } catch { /* sans stockage */ } }, [couts, niveau])

  // ── l'écriture devient des traits ──
  useEffect(() => {
    let vivant = true
    chargerPolice(p.police).then((ok) => { if (!vivant) return; setPoliceOk(ok); try { setSrc(ecrire(p.texte, p.police, p.graisse)) } catch (e) { setNote(`Écriture illisible : ${String(e)}`) } })
    return () => { vivant = false }
  }, [p.texte, p.police, p.graisse])
  useEffect(() => { let vivant = true; if (!p.gravure.trim()) { setGrave([]); return } chargerPolice(p.police).then(() => { if (vivant) setGrave(ecrire(p.gravure, p.police, 0)) }); return () => { vivant = false } }, [p.gravure, p.police])

  const plan = useMemo(() => { try { return planifier(pr, src, grave) } catch (e) { console.error(e); return planifier({ p: DEFAUTS, m: MAIN0 }, [], []) } }, [pr, src, grave])
  const nomPiece = m.source ? m.source.nom : p.source === 'texte' ? p.texte : p.source === 'image' && m.relief ? m.relief.nom : SOURCES[p.source]
  const elements = useMemo(() => [...new Set((m.source?.traits ?? src).map((t) => t.el))].sort((a, b) => a - b), [src, m.source])

  // ── le métal ──
  useEffect(() => { const s = creerScene(mount.current!); scene.current = s; return () => { s.dispose(); scene.current = null } }, [])
  useEffect(() => {
    if (!plan.ops.length) { setBuilt(null); setPc(-1); return }
    let job: ReturnType<typeof calculer> | null = null
    // Deux temps : un aperçu grossier tout de suite, puis la finesse demandée si rien n'a changé entre-temps.
    const rate = (e: Error) => { setPc(-1); setNote(`Calcul impossible : ${e.message}`) }
    const fin = () => { job = calculer(plan, FINESSE[finesse], look.seuil, setPc); job.promise.then((b) => { setBuilt(b); setPc(-1) }, rate) }
    const id = setTimeout(() => { setPc(0); if (FINESSE[finesse] <= 3e5 * 1.5) { fin(); return } job = calculer(plan, 3e5, look.seuil); job.promise.then((b) => { setBuilt(b); fin() }, rate) }, 260)
    return () => { clearTimeout(id); job?.cancel() }
  }, [plan, finesse])
  useEffect(() => {
    const s = scene.current
    if (!s || !built) return
    s.montrer(built, plan, p, look)
    const k = `${p.bijou}:${plan.copies}:${built.stats.box.map((v) => Math.round(v / 4)).join()}`
    if (cle.current !== k) { cle.current = k; s.cadrer(rond) }
  }, [built, look, p.metal, p.metal2, p.fini, p.gemme])
  useEffect(() => { if (vue === 'dessin' && plat.current) cadre2d.current = dessiner(plat.current, plan, p, { sel, axes, touches: m.touches, brouillon }) }, [vue, plan, sel, axes, brouillon, ouvert, large])
  useEffect(() => { if (import.meta.env.DEV) (window as unknown as { __jewel: unknown }).__jewel = { pr, plan, built, set, setM, src, image: (w?: number) => scene.current?.image(w) } })

  // ── mesures ──
  const st = built?.stats
  const gLettres = st ? masse(st.parts[0] + st.parts[2], p.metal) : 0, gSupport = st ? masse(st.parts[1], p.metal2 || p.metal) : 0, grammes = (gLettres + gSupport) * plan.copies
  const nbPierres = plan.pierres.length * plan.copies, ct = plan.pierres.reduce((a, q) => a + carats(p.pierre, q.d, p.gemme), 0) * plan.copies
  const cout = prix(couts, p.metal2 ? gLettres * plan.copies : grammes, p.metal2 ? gSupport * plan.copies : 0, nbPierres)
  const alertes = useMemo(() => {
    const a: [string, string][] = plan.alertes.map((t) => [AMBRE, t])
    if (!plan.ops.length) a.push([GRIS, 'Rien à fabriquer : écrire un mot, importer un dessin ou tracer au calame.'])
    if (st) {
      if (st.pieces > plan.attendu) a.unshift([CORAIL, `${st.pieces} pièces séparées${plan.attendu > 1 ? ` pour ${plan.attendu} attendues` : ''} : le bijou ne tient pas d’un bloc (en bleu dans la vue Contrôle). Activer les ponts ou rapprocher les éléments.`])
      else if (st.pieces < plan.attendu) a.unshift([AMBRE, `${st.pieces} pièce au lieu de ${plan.attendu} : à cette finesse le jeu de la charnière ou du fermoir se referme. Passer en finesse « Fine » avant d’exporter.`])
      if (!st.fermes) a.unshift([CORAIL, 'Maillage non fermé : monter la finesse.'])
      if (st.sousSeuil > 0.01) a.push([st.mince < look.seuil * 0.6 ? CORAIL : AMBRE, `${fmt(st.sousSeuil * 100, 0)} % de la surface sous ${fmt(look.seuil)} mm d’épaisseur ; au plus fin : ${fmt(st.mince, 2)} mm.`])
      if (st.voxel > p.plancher / 2.2) a.push([AMBRE, `Maille de calcul de ${fmt(st.voxel, 2)} mm : trop grosse pour des sections de ${fmt(p.plancher)} mm. Passer en finesse « Fine » avant d’exporter.`])
    }
    if (plan.conflits) a.push([AMBRE, `Tressage : ${plan.conflits} passage${plan.conflits > 1 ? 's' : ''} ne peu${plan.conflits > 1 ? 'vent' : 't'} pas alterner. Inverser un croisement à la main dans la vue Dessin.`])
    if (plan.croix.length && p.leve >= p.epaisseur && !rond) a.push([AMBRE, 'La levée dépasse l’épaisseur : les brins se séparent aux croisements.'])
    if (!policeOk) a.push([GRIS, `Police « ${p.police} » indisponible (hors ligne ?) : une police de l’ordinateur la remplace.`])
    return a
  }, [plan, st, look.seuil, policeOk, p.leve, p.epaisseur, p.plancher])
  const pire = alertes.some((a) => a[0] === CORAIL) ? CORAIL : alertes.some((a) => a[0] === AMBRE) ? AMBRE : OK
  const mesures = () => ({ dimensions_mm: st?.box.map((v) => Math.round(v * 10) / 10), volume_mm3: st ? Math.round(st.volume) : null, masse_g: Math.round(grammes * 100) / 100, metal: METAUX[p.metal].nom, piecesSeparees: st?.pieces, epaisseurLaPlusFine_mm: st ? Math.round(st.mince * 100) / 100 : null, croisements: plan.croix.length, ponts: plan.ponts.length, pierres: nbPierres })

  // ── vue Dessin : choisir, inverser un croisement, tracer, sculpter, poser une pierre ──
  const versMm = (e: React.PointerEvent) => { const r = plat.current!.getBoundingClientRect(), k = cadre2d.current; return { x: (e.clientX - r.left - k.ox) / k.s, y: -(e.clientY - r.top - k.oy) / k.s } }
  const bas = (e: React.PointerEvent) => {
    const q = versMm(e), k = cadre2d.current
    const i = plan.croix.findIndex((c) => Math.hypot(c.x - q.x, c.y - q.y) * k.s < 12)
    if (i >= 0 && outil !== 'calame') { setM({ inverses: m.inverses.includes(i) ? m.inverses.filter((v) => v !== i) : [...m.inverses, i] }); return }
    if (outil === 'calame') { (e.target as HTMLElement).setPointerCapture(e.pointerId); trait.current = [{ ...q, f: e.pointerType === 'pen' ? e.pressure : 0.5 }]; return }
    if (outil === 'pierre') { setM({ pierres: [...m.pierres, q] }); return }
    if (outil === 'sculpter') { if (geste.op === 'tirer') { (e.target as HTMLElement).setPointerCapture(e.pointerId); tirer.current = q } else setM({ touches: [...m.touches, { ...geste, ...q }] }); return }
    let best = Infinity, el: number | null = null
    for (const t of plan.lettres) for (let j = 0; j < t.p.length; j += 6) { const d = Math.hypot(t.p[j] - q.x, t.p[j + 1] - q.y) - t.p[j + 3]; if (d < best) { best = d; el = t.el } }
    for (const d of plan.points) { const dd = Math.hypot(d.x - q.x, d.y - q.y) - d.r; if (dd < best) { best = dd; el = d.el } }
    setSel(best * k.s < 10 && el !== null && el >= 0 ? el : null)
  }
  const bouge = (e: React.PointerEvent) => { if (!trait.current) return; const q = versMm(e); trait.current.push({ ...q, f: e.pointerType === 'pen' ? e.pressure : 0.5 }); setBrouillon(trait.current.map((v) => ({ x: v.x, y: v.y }))) }
  const haut = (e: React.PointerEvent) => {
    if (tirer.current) { const a = tirer.current, q = versMm(e); tirer.current = null; if (Math.hypot(q.x - a.x, q.y - a.y) > 0.3) setM({ touches: [...m.touches, { op: 'tirer', x: a.x, y: a.y, r: geste.r, f: 1, dx: q.x - a.x, dy: q.y - a.y }] }); return }
    const pts = trait.current; trait.current = null; setBrouillon([])
    if (!pts) return
    const t = calame(pts, plume)
    if (t) setM({ libres: [...m.libres, t] }); else setNote('Trait trop court.')
  }
  const editer = (o: Partial<{ dx: number; dy: number; rot: number; s: number; off: boolean }>) => { if (sel === null) return; const e = m.edits[sel] ?? { dx: 0, dy: 0, rot: 0, s: 1 }; setM({ edits: { ...m.edits, [sel]: { ...e, ...o } } }, `el${sel}${Object.keys(o)}`) }
  const ed = sel !== null ? (m.edits[sel] ?? { dx: 0, dy: 0, rot: 0, s: 1 }) : null

  // ── import, export ──
  // ── image → bas-relief : l'image reste en mémoire pour refaire le relief quand un réglage change ──
  const imgRef = useRef<File | null>(null)
  const [rel, setRel] = useState<{ mode: ModeRelief; seuil: number; lisse: number; detail: number; inverse: boolean; busy: boolean }>({ mode: 'ia', seuil: 0.3, lisse: 0.12, detail: 0.5, inverse: false, busy: false })
  const relever = (f: File | null, o = rel) => {
    if (!f) return
    imgRef.current = f; setRel({ ...o, busy: true }); setNote(o.mode === 'ia' ? 'Lecture de l’image… (le modèle de profondeur, 27 à 50 Mo, est téléchargé la première fois)' : 'Lecture de l’image…')
    lireImage(f, f.name, o.mode, o).then((r) => {
      if (!r) { setNote('Sujet introuvable : il faut un sujet net sur un fond uni (ou une image détourée). Régler le seuil de détourage, ou recadrer l’image.'); return }
      changer({ p: sanitise({ source: 'image', ...(rond ? { bijou: 'pendentif' } : {}) }, p), m: { ...MAIN0, relief: r.relief } })
      setNote(`« ${f.name} » : silhouette de ${r.relief.w} × ${r.relief.h} cases, ${r.note}.`)
    }).catch((e) => setNote(`Image illisible : ${String(e?.message ?? e).slice(0, 120)}`)).finally(() => setRel((x) => ({ ...x, busy: false })))
  }
  /** Changer de dessin de départ : rien de l'ancien ne reste (retouches, traits au calame, pierres posées, composition). Ctrl+Z le rend. */
  const changerSource = (v: Source) => {
    const reste = m.libres.length + m.touches.length + m.pierres.length + Object.keys(m.edits).length + (m.source ? 1 : 0)
    changer({ p: sanitise({ source: v, comp: 'ligne', chev: DEFAUTS.chev, etire: 1, repet: 1, contraste: 1, largeur: 1, paves: 0, points: v === 'texte', tresse: v === 'texte' || v === 'spirales' || v === 'ondes' ? 'tresse' : 'fusion', ...(v === 'image' && rond ? { bijou: 'pendentif' } : {}) }, p), m: { ...MAIN0, relief: m.relief } })
    setSel(null); if (reste) setNote('Dessin changé : les retouches de l’ancien (calame, sculpture, pierres posées, lettres déplacées) sont retirées. Ctrl+Z pour les retrouver.')
  }
  const regler = (o: Partial<typeof rel>) => { const n = { ...rel, ...o }; setRel(n); if (imgRef.current) relever(imgRef.current, n) }
  const importer = (f: File | undefined) => {
    if (!f) return
    if (/\.(nur|json)$/i.test(f.name)) { f.text().then((t) => { const q = parseProjet(JSON.parse(t)); if (q) { changer(q); setNote(`Projet « ${f.name} » ouvert.`) } else setNote('Ce fichier n’est pas un projet UbJewel (.nur).') }).catch(() => setNote('Fichier illisible.')); return }
    const img = new Image(), u = URL.createObjectURL(f)
    img.onload = () => {
      const k = Math.min(1, 900 / Math.max(img.naturalWidth || 600, img.naturalHeight || 600)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round((img.naturalWidth || 600) * k)); c.height = Math.max(1, Math.round((img.naturalHeight || 600) * k))
      const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u)
      const t = skeleton(inkOf(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height), c.width, c.height)
      if (!t.length) { setNote('Aucun trait trouvé dans cette image : il faut un dessin net, sombre sur clair ou clair sur sombre.'); return }
      if (t.length > 250) { setNote(`Image trop chargée (${t.length} traits) : recadrer sur le dessin, ou le simplifier.`); return }
      setM({ source: { nom: f.name, traits: t }, edits: {}, inverses: [] }); setSel(null); setNote(`« ${f.name} » : ${t.filter((x) => !x.point).length} traits et ${t.filter((x) => x.point).length} points relevés. Vérifier les jonctions dans la vue Dessin.`)
    }
    img.onerror = () => { URL.revokeObjectURL(u); setNote('Image illisible (PNG, JPEG ou SVG attendus).') }
    img.src = u
  }
  const tampon = () => { const d = new Date(), z = (n: number) => String(n).padStart(2, '0'); return `ubjewel-${p.bijou}-${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}` }
  const exporter = (k: 'stl' | 'glb' | 'png' | 'svg' | 'dxf' | 'nur' | 'csv' | 'plan' | '4k') => {
    try {
      if (k === 'nur') { enregistrer(JSON.stringify({ format: 'nur', version: 1, p, m }), `${tampon()}.nur`, 'application/json'); setNote('Projet enregistré : il rouvre avec tous ses réglages.'); return }
      if (k === '4k') { const s = scene.current; if (s) fetch(s.rendu()).then((r) => r.blob()).then((b) => { enregistrer(b, `${tampon()}-4k.png`, 'image/png'); setNote('Rendu 3840 px de la vue actuelle, avec son ambiance et son fond.') }); return }
      if (k === 'plan') {
        const s = scene.current
        if (!s || !built || !st) { setNote('Le métal n’est pas encore calculé.'); return }
        const vv = s.vues(), cotes: [string, string][] = [['Encombrement du métal', `${fmt(vv[0].w)} × ${fmt(vv[0].h)} × ${fmt(vv[1].w)}`], ['Épaisseur au plus fin', fmt(st.mince, 2)], ['Volume de métal (mm³)', fmt(st.volume * plan.copies, 0)], ['Masse (g)', fmt(grammes, 2)]]
        if (p.bijou === 'bague') cotes.push(['Ø intérieur', fmt(p.doigt)], ['Tour de doigt', fmt(tailles(p.doigt).eu)])
        if (p.bijou === 'bracelet') cotes.push(['Tour de poignet intérieur', fmt(p.poignet, 0)])
        if (rond) cotes.push(['Largeur × épaisseur du corps', `${fmt(p.corpsL)} × ${fmt(p.corpsE)}`])
        if (plan.pierres.length) cotes.push(['Pierres (Ø ou longueur)', [...new Set(plan.pierres.map((q) => fmt(q.d)))].join(' · ')])
        const nomen: string[][] = [['1', `${BIJOUX[p.bijou]} « ${nomPiece.slice(0, 18)} »`, METAUX[p.metal].nom, String(plan.copies)]]
        if (p.metal2) nomen.push(['1b', 'Supports (cadre, fond, corps)', METAUX[p.metal2].nom, String(plan.copies)])
        if (plan.pierres.length) nomen.push([String(nomen.length + 1), `${TAILLES[p.pierre].nom}, serti ${SERTIS[p.serti].toLowerCase()}`, `${GEMMES[p.gemme].nom} · ${fmt(ct, 2)} ct`, String(nbPierres)])
        if (plan.attendu > 1) nomen.push([String(nomen.length + 1), FERMOIRS[p.fermoir], METAUX[p.metal2 || p.metal].nom, p.fermoir === 'charniere' ? '2 charnières' : String(plan.attendu - 1)])
        if (p.fermoir === 'charniere' && plan.attendu > 1) nomen.push([String(nomen.length + 1), 'Goupille Ø 0,9 (fil dur)', 'à fournir', '2'])
        enregistrer(planche({ titre: `${BIJOUX[p.bijou]} ${nomPiece.slice(0, 20)}`, sous: `${METAUX[p.metal].nom} · ${FINIS[p.fini]}`, date: new Date().toLocaleDateString('fr-CA'), vues: vv, cotes, nomenclature: nomen }), `${tampon()}-plan.svg`, 'image/svg+xml')
        setNote('Mise en plan A4 (SVG) : trois vues à l’échelle, cotes et nomenclature. S’imprime en PDF depuis le navigateur.'); return
      }
      if (k === 'png') { const s = scene.current; if (vue === 'dessin') plat.current?.toBlob((b) => b && enregistrer(b, `${tampon()}-dessin.png`, 'image/png')); else if (s) fetch(s.image()).then((r) => r.blob()).then((b) => enregistrer(b, `${tampon()}.png`, 'image/png')); return }
      if (k === 'svg' || k === 'dxf') {
        const cs = plan.lettres.map(contour), b = plan.box, W = b.x1 - b.x0 + 4, H = b.y1 - b.y0 + 4, X = (x: number) => x - b.x0 + 2, Y = (y: number) => b.y1 + 2 - y, n = (v: number) => (Math.round(v * 1000) / 1000).toString()
        if (k === 'dxf') { let s = '0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n'; const poly = (l: number[], calque: string, ferme: boolean) => { s += `0\nPOLYLINE\n8\n${calque}\n66\n1\n70\n${ferme ? 1 : 0}\n`; for (let i = 0; i < l.length; i += 2) s += `0\nVERTEX\n8\n${calque}\n10\n${l[i].toFixed(3)}\n20\n${l[i + 1].toFixed(3)}\n`; s += '0\nSEQEND\n' }; cs.forEach((c) => poly(c, 'CONTOURS', true)); plan.lettres.forEach((t) => poly(t.p.flatMap((v, i) => (i % 6 < 2 ? [v] : [])), 'AXES', t.closed)); plan.pierres.forEach((q) => { s += `0\nCIRCLE\n8\nPIERRES\n10\n${q.x.toFixed(3)}\n20\n${q.y.toFixed(3)}\n40\n${(q.d / 2).toFixed(3)}\n` }); enregistrer(`${s}0\nENDSEC\n0\nEOF\n`, `${tampon()}.dxf`, 'application/dxf'); setNote('DXF en millimètres : calques CONTOURS, AXES et PIERRES. Les contours des traits se chevauchent aux croisements.'); return }
        const path = (c: number[]) => { let d = ''; for (let i = 0; i < c.length; i += 2) d += `${i ? 'L' : 'M'}${n(X(c[i]))} ${n(Y(c[i + 1]))}`; return `${d}Z` }
        enregistrer(`<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${n(W)}mm" height="${n(H)}mm" viewBox="0 0 ${n(W)} ${n(H)}">\n<g id="traits" fill="#111">${cs.map((c) => `<path d="${path(c)}"/>`).join('')}${plan.points.map((d) => `<circle cx="${n(X(d.x))}" cy="${n(Y(d.y))}" r="${n(d.r * p.largeur)}"/>`).join('')}</g>\n<g id="pierres" fill="none" stroke="#9a5fe0" stroke-width="0.1">${plan.pierres.map((q) => `<circle cx="${n(X(q.x))}" cy="${n(Y(q.y))}" r="${n(q.d / 2)}"/>`).join('')}</g>\n</svg>\n`, `${tampon()}.svg`, 'image/svg+xml'); setNote('SVG du dessin à plat, en millimètres.'); return
      }
      if (k === 'csv') {
        const L: (string | number)[][] = [['UbJewel — fiche de pièce', new Date().toLocaleDateString('fr-CA')], ['Bijou', BIJOUX[p.bijou]], ['Dessin', nomPiece], ['Dimensions (mm)', st ? st.box.map((v) => fmt(v)).join(' × ') : ''], ['Volume métal (mm³)', st ? fmt(st.volume * plan.copies, 0) : ''], ['Métal', METAUX[p.metal].nom, `${fmt(p.metal2 ? gLettres * plan.copies : grammes, 2)} g`], ...(p.metal2 ? [['Second métal', METAUX[p.metal2].nom, `${fmt(gSupport * plan.copies, 2)} g`]] : []), ['Fini', FINIS[p.fini]], ['Pierres', nbPierres, `${GEMMES[p.gemme].nom}, ${TAILLES[p.pierre].nom}, serti ${SERTIS[p.serti].toLowerCase()}`, `${fmt(ct, 2)} ct estimés`], ...plan.pierres.map((q, i) => [`Pierre ${i + 1}`, `${fmt(q.d, 2)} mm`]), ['Épaisseur la plus fine mesurée (mm)', st ? fmt(st.mince, 2) : ''], ['Pièces séparées', st?.pieces ?? ''], ['Croisements tressés', plan.croix.length], ['Ponts', plan.ponts.length], ['Coût métal', fmt(cout.metal, 2)], ['Coût pierres et sertissage', fmt(cout.gemmes, 2)], ['Coût atelier', fmt(cout.atelier, 2)], ['Prix de revient', fmt(cout.revient, 2)], ['Prix de vente', fmt(cout.vente, 2)], ['Avertissement', 'Étude : masses indicatives, épaisseurs et sertis à valider par l’atelier avant fonte.']]
        enregistrer('\ufeff' + L.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\r\n'), `${tampon()}-fiche.csv`, 'text/csv'); return
      }
      if (!built) { setNote('Le métal n’est pas encore calculé.'); return }
      if (k === 'stl') { let x0 = Infinity, x1 = -Infinity; for (let i = 0; i < built.pos.length; i += 3) { x0 = Math.min(x0, built.pos[i]); x1 = Math.max(x1, built.pos[i]) } enregistrer(stl(built, plan.copies === 2 ? x0 + x1 + (x1 - x0) + 8 : null), `${tampon()}.stl`); setNote(`STL du métal seul, en millimètres, ${fmt(built.stats.tris * plan.copies, 0)} triangles (maille de ${fmt(built.stats.voxel, 2)} mm).${finesse !== 'fine' ? ' Pour la fabrication, exporter en finesse « Fine ».' : ''}`); return }
      const s = scene.current!; const g = s.groupe.clone(true); g.rotation.set(0, 0, 0); g.scale.setScalar(0.001)
      new GLTFExporter().parse(g, (res) => { enregistrer(res as ArrayBuffer, `${tampon()}.glb`); setNote('GLB (métal et pierres, couleurs comprises), en mètres.') }, (e) => setNote(`Export refusé : ${String(e)}`), { binary: true })
    } catch (e) { setNote(`Export impossible : ${String(e)}`) }
  }

  // ── variantes ──
  const garder = (nom = '') => { const s = scene.current; if (!s || !built) return; setVariantes((v) => [{ pr, vignette: s.image(220), masse: grammes, nom: nom || `${BIJOUX[p.bijou]} ${v.length + 1}` }, ...v].slice(0, 12)) }
  const [explore, setExplore] = useState(false)
  const explorer = async () => {
    const s = scene.current
    if (!s || explore || !built) return
    setExplore(true)
    const r = Math.random, de = <T,>(l: readonly T[]) => l[Math.floor(r() * l.length)], out: Variante[] = []
    try {
      for (let i = 0; i < 4; i++) {
        const o: Partial<Params> = rond
          ? { support: de(['anneau', 'ajoure', 'bandeau', 'grave'] as const), repet: de([1, 1, 2, 3]), couvre: de([110, 150, 220, 320]), section: de(['bombe', 'ovale', 'plat'] as const), contraste: 0.4 + r() * 0.9, largeur: 0.8 + r() * 0.5 }
          : { comp: de(['ligne', 'ligne', 'miroir', 'arc', 'cercle', 'rosace', 'spirale'] as const), n: 3 + Math.floor(r() * 4), chev: 0.15 + r() * 0.45, section: de(['bombe', 'ovale', 'plat', 'arete', 'fil'] as const), tresse: de(['tresse', 'tresse', 'fusion'] as const), leve: 0.5 + r() * 0.6, contraste: 0.3 + r() * 1.1, largeur: 0.8 + r() * 0.5, cadre: de(['aucun', 'aucun', 'cercle', 'coussin'] as const), torsion: r() < 0.25 ? 25 : 0 }
        const q = { p: sanitise(o, p), m }, pl = planifier(q, src, grave)
        if (!pl.ops.length) continue
        const b = await calculer(pl, 5e5, look.seuil).promise
        s.montrer(b, pl, q.p, { ...look, controle: false, tourne: false }); s.cadrer(rond)
        out.push({ pr: q, vignette: s.image(220), masse: (masse(b.stats.parts[0] + b.stats.parts[2], q.p.metal) + masse(b.stats.parts[1], q.p.metal2 || q.p.metal)) * pl.copies, nom: rond ? SUPPORTS[q.p.support] : COMPOS[q.p.comp] })
      }
    } catch (e) { setNote(`Exploration interrompue : ${String(e)}`) }
    s.montrer(built, plan, p, look); s.cadrer(rond)
    setVariantes((v) => [...out, ...v].slice(0, 12)); setExplore(false)
  }

  // ── assistant ──
  const demander = async () => {
    if (!ai.prompt.trim() && !ai.image) { setAi((a) => ({ ...a, msg: 'Décrire le bijou voulu, ou joindre une image.' })); return }
    setAi((a) => ({ ...a, busy: true, msg: 'Le modèle réfléchit…', conseil: '' }))
    try { const r = await askAssist(ai.prompt, ai.image, p, mesures()); changer({ p: r.p, m }); setAi((a) => ({ ...a, busy: false, msg: r.explication || 'Réglages proposés par le modèle.', conseil: r.conseil })) }
    catch (e) { const r = localAssist(ai.prompt, p); changer({ p: r.p, m }); setAi((a) => ({ ...a, busy: false, msg: `Modèle injoignable (${e instanceof Error ? e.message : 'erreur'}). ${ai.image ? 'L’image n’a pas été lue. ' : ''}${r.explication}`, conseil: '' })) }
  }
  const joindre = (f: File | undefined) => {
    if (!f) return
    const img = new Image(), u = URL.createObjectURL(f)
    img.onload = () => { const k = Math.min(1, 1024 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u); const d = c.toDataURL('image/jpeg', 0.85); setAi((a) => ({ ...a, image: d.split(',')[1] ?? null, thumb: d })) }
    img.onerror = () => { URL.revokeObjectURL(u); setAi((a) => ({ ...a, msg: 'Image illisible.' })) }
    img.src = u
  }

  // ── panneaux ──
  const tab = (on: boolean): React.CSSProperties => ({ ...btn, width: 'auto', flex: 1, padding: '6px 4px', fontSize: 11.5, background: on ? OR : GRAPH, color: on ? OBS : IVOIRE, fontWeight: on ? 700 : 400 })
  const mini: React.CSSProperties = { ...btn, width: 'auto', padding: '6px 9px' }
  const polices: [string, string][] = [...POLICES.map((f) => [f.css, f.nom] as [string, string]), ...(POLICES.some((f) => f.css === p.police) ? [] : [[p.police, `${p.police} (ordinateur ou importée)`] as [string, string]])]
  const texteEtStyle = <>
    <Choix label="Dessin de départ" value={p.source} options={SOURCES} onChange={changerSource} />
    {p.source !== 'texte' && p.source !== 'image' && !m.source && <>
      <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end' }}><div style={{ flex: 1 }}><Curseur label="Graine (un tirage par valeur)" value={p.graine} min={0} max={9999} onChange={(v) => set({ graine: v })} /></div><button style={{ ...mini, marginBottom: 6 }} title="Autre tirage" onClick={() => set({ graine: Math.floor(Math.random() * 10000) })}>🎲</button></div>
      <Curseur label="Densité du motif" value={p.densite} min={0} max={1} step={0.01} onChange={(v) => set({ densite: v })} />
      <Curseur label={p.source === 'spirales' ? 'Enroulement' : p.source === 'ondes' ? 'Amplitude des lobes' : 'Désordre'} value={p.desordre} min={0} max={1} step={0.01} onChange={(v) => set({ desordre: v })} />
      <p style={petit}>Motif calculé à partir de la graine : même graine, même pièce. Largeur des brins, épaisseur, cadre, pierres et monture se règlent comme pour une écriture.</p>
    </>}
    {p.source === 'image' && <>
      <label style={{ ...btn, marginTop: 6, background: OR, color: OBS, fontWeight: 700, opacity: rel.busy ? 0.6 : 1 }} title="Photo d’un ornement, dessin, logo : PNG, JPEG ou WebP, sujet net sur fond uni">{rel.busy ? 'Lecture…' : m.relief ? `🖼 Changer d’image (${m.relief.nom.slice(0, 22)})` : '🖼 Importer une image'}<input type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => { relever(e.target.files?.[0] ?? null); e.target.value = '' }} /></label>
      <Choix label="Relief tiré de" value={rel.mode} options={RELIEFS} onChange={(v: ModeRelief) => regler({ mode: v })} />
      <Curseur label="Seuil de détourage (fond uni)" value={rel.seuil} min={0} max={1} step={0.01} onChange={(v) => regler({ seuil: v })} />
      <Curseur label="Finesse des détails (mèches, nervures, arêtes)" value={rel.detail} min={0} max={1} step={0.01} onChange={(v) => regler({ detail: v })} />
      <Curseur label="Lissage du relief" value={rel.lisse} min={0} max={1} step={0.01} onChange={(v) => regler({ lisse: v })} />
      <label style={{ fontSize: 12, display: 'flex', gap: 6, alignItems: 'center', margin: '4px 0' }}><input type="checkbox" checked={rel.inverse} onChange={(e) => regler({ inverse: e.target.checked })} />Inverser le relief (creux ↔ bosses)</label>
      <Curseur label="Hauteur du relief" value={p.relief} min={0} max={8} step={0.1} unit=" mm" onChange={(v) => set({ relief: v })} />
      <Curseur label="Arrondi du bord" value={p.reliefBord} min={0} max={3} step={0.05} unit=" mm" onChange={(v) => set({ reliefBord: v })} />
      <p style={petit}>{!imgRef.current && m.relief ? 'Pour changer détourage, lissage ou source du relief, réimporter l’image (elle n’est pas gardée dans le projet). ' : ''}Le dos est plat ; son épaisseur est celle de l’onglet Volume. La profondeur par IA est une estimation calculée sur cet appareil : l’image n’est envoyée nulle part.</p>
    </>}
    {p.source === 'texte' && <>
    <label style={{ fontSize: 11, color: GRIS, display: 'block' }}>Texte (arabe, ou tout autre alphabet)
      <textarea dir="auto" value={p.texte} onChange={(e) => set({ texte: e.target.value })} rows={2} style={{ ...champ, fontSize: 22, fontFamily: `"${p.police}", ${repli}`, resize: 'vertical', lineHeight: 1.5 }} /></label>
    <Choix label="Style d’écriture" value={p.police} options={polices} onChange={(v) => set({ police: v })} />
    </>}
    {m.source && <p style={{ ...petit, color: AMBRE }}>Dessin importé « {m.source.nom} » : il remplace le texte. <button onClick={() => setM({ source: null, edits: {}, inverses: [] })} style={{ ...mini, display: 'inline-flex', padding: '2px 8px' }}>Revenir au texte</button></p>}
  </>
  const assistant = <Bloc titre="✨ Assistant" open={niveau === 'express'}>
    <textarea value={ai.prompt} onChange={(e) => setAi((a) => ({ ...a, prompt: e.target.value }))} rows={3} placeholder="Ex. : un pendentif autour du prénom جود, rubans en or jaune tressés, un diamant sur le point du ج" style={{ ...champ, resize: 'vertical' }} />
    <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
      <button onClick={demander} disabled={ai.busy} style={{ ...btn, background: OR, color: OBS, fontWeight: 700, opacity: ai.busy ? 0.6 : 1 }}>{ai.busy ? '…' : 'Proposer'}</button>
      <label style={{ ...mini, flexShrink: 0 }} title="Image de référence (bijou, croquis)">🖼<input type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => { joindre(e.target.files?.[0]); e.target.value = '' }} /></label>
    </div>
    {ai.thumb && <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 6 }}><img src={ai.thumb} alt="Image de référence jointe" style={{ height: 44, borderRadius: 6 }} /><button onClick={() => setAi((a) => ({ ...a, image: null, thumb: '' }))} style={mini}>Retirer</button></div>}
    {ai.msg && <p style={{ ...petit, color: IVOIRE }}>{ai.msg}</p>}{ai.conseil && <p style={{ ...petit, color: AMBRE }}>Conseil : {ai.conseil}</p>}
    <p style={petit}>L’assistant choisit des réglages ; la géométrie et les mesures sont calculées par l’atelier.</p>
  </Bloc>
  const departs = <Bloc titre="Pièces de départ" open={niveau === 'express'}><div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 6 }}>{DEPARTS.map(([nom, o]) => <button key={nom} onClick={() => { changer({ p: sanitise(o, { ...DEFAUTS, texte: p.texte, police: p.police, graisse: p.graisse, metal: p.metal, fini: p.fini, gemme: p.gemme, doigt: p.doigt, poignet: p.poignet, graine: p.graine, relief: p.relief, reliefBord: p.reliefBord }), m: { ...MAIN0, relief: m.relief } }); setSel(null) }} style={{ ...mini, fontSize: 11.5 }}>{nom}</button>)}</div></Bloc>
  const tailleBijou = rond
    ? p.bijou === 'bague'
      ? <><Curseur label={`Doigt : Ø intérieur (taille ${fmt(tailles(p.doigt).eu, 0)} · US ${fmt(tailles(p.doigt).us)})`} value={p.doigt} min={14} max={23} step={0.1} unit=" mm" onChange={(v) => set({ doigt: v })} /></>
      : <Curseur label="Tour de poignet (intérieur)" value={p.poignet} min={130} max={220} step={1} unit=" mm" onChange={(v) => set({ poignet: v })} />
    : <Curseur label="Taille (plus grande dimension)" value={p.taille} min={10} max={90} step={0.5} unit=" mm" onChange={(v) => set({ taille: v })} />
  const metalBloc = <>
    <Choix label="Métal" value={p.metal} options={Object.entries(METAUX).map(([k, v]) => [k, v.nom] as [string, string])} onChange={(v) => set({ metal: v })} />
    <div style={{ display: 'flex', gap: 5, marginTop: 6 }}>{Object.entries(METAUX).slice(0, 8).map(([k, v]) => <button key={k} onClick={() => set({ metal: k })} title={v.nom} aria-label={v.nom} aria-pressed={p.metal === k} style={{ width: 26, height: 26, borderRadius: 13, background: `radial-gradient(circle at 30% 30%, #fff, ${v.couleur} 45%, #0008 130%)`, border: p.metal === k ? `2px solid ${IVOIRE}` : '2px solid transparent', cursor: 'pointer' }} />)}</div>
  </>
  const contenu = () => {
    if (niveau === 'express') return <>
      {texteEtStyle}
      <Choix label="Bijou" value={p.bijou} options={BIJOUX} onChange={(v) => set({ bijou: v })} />
      {tailleBijou}{metalBloc}
      <Case label="Une pierre sur chaque point de l’écriture" checked={p.points} onChange={(v) => set({ points: v })} />
      {p.points && <Choix label="Pierre" value={p.gemme} options={Object.entries(GEMMES).map(([k, v]) => [k, v.nom] as [string, string])} onChange={(v) => set({ gemme: v })} />}
      {departs}{assistant}
    </>
    if (onglet === 'ecriture') return <>
      {texteEtStyle}
      <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
        <label style={btn} title="Fichier .ttf, .otf ou .woff2">Importer une police<input type="file" accept=".ttf,.otf,.woff,.woff2" style={{ display: 'none' }} onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; try { const nom = `Import ${f.name.replace(/\.[^.]+$/, '').replace(/[^\w -]/g, '').slice(0, 40) || 'police'}`, face = new FontFace(nom, await f.arrayBuffer()); await face.load(); document.fonts.add(face); set({ police: nom }) } catch { setNote('Police illisible.') } }} /></label>
        <button style={btn} onClick={() => { const n = prompt('Nom exact d’une police installée sur cet ordinateur (ex. : Andalus, Diwani Letter, Arabic Typesetting)', p.police); if (n) set({ police: n }) }}>Police de l’ordinateur</button>
      </div>
      <p style={petit}>Les styles proposés sont des interprétations par des polices libres. Pour un vrai diwani ou un thuluth, importer la police d’un calligraphe ou son dessin.</p>
      <Curseur label="Graisse ajoutée" value={p.graisse} min={0} max={0.06} step={0.005} onChange={(v) => set({ graisse: v })} />
      <label style={{ ...btn, marginTop: 8 }} title="Calligraphie photographiée, signature, logo : PNG, JPEG ou SVG">📥 Importer un dessin ou une signature<input type="file" accept="image/*,.svg" style={{ display: 'none' }} onChange={(e) => { importer(e.target.files?.[0]); e.target.value = '' }} /></label>
      <Bloc titre="Composition">
        {!rond && <Choix label="Disposition" value={p.comp} options={COMPOS} onChange={(v) => set({ comp: v })} />}
        {rond && <Case label="En miroir (muthanna)" checked={p.comp === 'miroir'} onChange={(v) => set({ comp: v ? 'miroir' : 'ligne' })} />}
        {!rond && (p.comp === 'cercle' || p.comp === 'rosace') && <Curseur label="Répétitions" value={p.n} min={2} max={12} onChange={(v) => set({ n: v })} />}
        {(p.comp !== 'ligne' && p.comp !== 'arc') && <Curseur label="Chevauchement (crée les croisements)" value={p.chev} min={0} max={0.9} step={0.01} onChange={(v) => set({ chev: v })} />}
        {!rond && p.comp === 'arc' && <Curseur label="Ouverture de l’arc" value={p.arc} min={30} max={330} unit="°" onChange={(v) => set({ arc: v })} />}
        <Curseur label="Étirement vertical des lettres" value={p.etire} min={0.5} max={2} step={0.01} onChange={(v) => set({ etire: v })} />
      </Bloc>
      <Bloc titre={`Lettres et points (${elements.length})`} open={sel !== null}>
        <p style={petit}>Choisir un élément ici ou dans la vue Dessin, puis le déplacer, le tourner, l’agrandir ou le retirer.</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>{elements.map((e) => <button key={e} onClick={() => setSel(sel === e ? null : e)} aria-pressed={sel === e} style={{ ...mini, minWidth: 30, background: sel === e ? OR : GRAPH, color: sel === e ? OBS : m.edits[e]?.off ? GRIS : IVOIRE, textDecoration: m.edits[e]?.off ? 'line-through' : 'none' }}>{e + 1}</button>)}</div>
        {ed && <>
          <Curseur label="Décaler ↔" value={ed.dx} min={-1.5} max={1.5} step={0.01} onChange={(v) => editer({ dx: v })} /><Curseur label="Décaler ↕" value={ed.dy} min={-1.5} max={1.5} step={0.01} onChange={(v) => editer({ dy: v })} />
          <Curseur label="Tourner" value={ed.rot} min={-180} max={180} unit="°" onChange={(v) => editer({ rot: v })} /><Curseur label="Échelle" value={ed.s} min={0.3} max={3} step={0.01} onChange={(v) => editer({ s: v })} />
          <Case label="Retirer cet élément" checked={!!ed.off} onChange={(v) => editer({ off: v })} />
        </>}
        {Object.keys(m.edits).length > 0 && <button style={{ ...btn, marginTop: 6 }} onClick={() => { setM({ edits: {} }); setSel(null) }}>Remettre toutes les lettres en place</button>}
      </Bloc>
      <Bloc titre={`Calame : traits à la main (${m.libres.length})`} open={outil === 'calame'}>
        <button onClick={() => { setVue('dessin'); setOutil('calame') }} style={{ ...btn, background: outil === 'calame' && vue === 'dessin' ? OR : GRAPH, color: outil === 'calame' && vue === 'dessin' ? OBS : IVOIRE }}>✒️ Tracer dans la vue Dessin</button>
        <Curseur label="Largeur de la plume" value={plume.largeur} min={0.6} max={5} step={0.1} unit=" mm" onChange={(v) => setPlume({ ...plume, largeur: v })} /><Curseur label="Angle de la plume" value={plume.angle} min={0} max={180} unit="°" onChange={(v) => setPlume({ ...plume, angle: v })} />
        <Curseur label="Pleins et déliés" value={plume.contraste} min={0} max={0.95} step={0.01} onChange={(v) => setPlume({ ...plume, contraste: v })} /><Curseur label="Lissage du geste" value={plume.lissage} min={0} max={1} step={0.01} onChange={(v) => setPlume({ ...plume, lissage: v })} /><Curseur label="Effilement des bouts" value={plume.effile} min={0} max={0.95} step={0.01} onChange={(v) => setPlume({ ...plume, effile: v })} />
        {m.libres.length > 0 && <div style={{ display: 'flex', gap: 6 }}><button style={btn} onClick={() => setM({ libres: m.libres.slice(0, -1) })}>Ôter le dernier</button><button style={btn} onClick={() => setM({ libres: [] })}>Tout ôter</button></div>}
        <p style={petit}>Au stylet, la pression élargit le trait. Les traits au calame se tressent et se relient comme les lettres.</p>
      </Bloc>
      {departs}{assistant}
    </>
    if (onglet === 'forme') return <>
      <Choix label="Section du ruban" value={p.section} options={SECTIONS} onChange={(v) => set({ section: v })} />
      <Curseur label="Largeur (1 = celle de l’écriture)" value={p.largeur} min={0.4} max={2} step={0.01} onChange={(v) => set({ largeur: v })} />
      <Curseur label="Pleins et déliés" value={p.contraste} min={0} max={1.6} step={0.01} onChange={(v) => set({ contraste: v })} />
      {p.section !== 'fil' && <><Curseur label="Épaisseur" value={p.epaisseur} min={0.6} max={5} step={0.05} unit=" mm" onChange={(v) => set({ epaisseur: v })} />
        <Curseur label="Modelé (l’épaisseur suit la largeur)" value={p.modele} min={0} max={1} step={0.01} onChange={(v) => set({ modele: v })} /></>}
      <Curseur label="Plancher : plus fine section admise" value={p.plancher} min={0.4} max={2} step={0.05} unit=" mm" onChange={(v) => set({ plancher: v })} />
      <Curseur label="Torsion des rubans" value={p.torsion} min={-90} max={90} unit="°" onChange={(v) => set({ torsion: v })} />
      <Curseur label="Congés aux jonctions" value={p.adouci} min={0} max={1} step={0.01} onChange={(v) => set({ adouci: v })} />
      {!rond && <Curseur label="Galbe (bombé de la pièce)" value={p.galbe} min={0} max={8} step={0.1} unit=" mm" onChange={(v) => set({ galbe: v })} />}
      <Bloc titre={`Tressage (${plan.croix.length} croisement${plan.croix.length > 1 ? 's' : ''})`}>
        <Choix label="Aux croisements" value={p.tresse} options={TRESSES} onChange={(v) => set({ tresse: v })} />
        {p.tresse !== 'fusion' && <><Curseur label="Levée du passage" value={p.leve} min={0} max={3} step={0.05} unit=" mm" onChange={(v) => set({ leve: v })} /><Curseur label="Longueur de transition" value={p.trans} min={1} max={10} step={0.1} unit=" mm" onChange={(v) => set({ trans: v })} /></>}
        <p style={petit}>{plan.croix.length ? 'Dans la vue Dessin, toucher une pastille numérotée inverse ce passage (dorée : le trait passe dessus).' : 'Aucun croisement dans ce dessin : en créer avec une composition en miroir, en rosace ou en cercle et du chevauchement, ou avec un trait au calame.'}</p>
        {m.inverses.length > 0 && <button style={btn} onClick={() => setM({ inverses: [] })}>Revenir à l’alternance calculée</button>}
      </Bloc>
      <Bloc titre={`Ponts (${plan.ponts.length})`}>
        <Choix label="Liaison des parties détachées" value={p.pont} options={PONTS} onChange={(v) => set({ pont: v })} />
        {p.pont !== 'aucun' && <Curseur label="Diamètre des ponts" value={p.pontD} min={0.5} max={3} step={0.05} unit=" mm" onChange={(v) => set({ pontD: v })} />}
        <p style={petit}>Les ponts prennent le plus court chemin entre les morceaux ; ils ne tiennent pas compte du sens de lecture. Les vérifier dans la vue Dessin (en vert).</p>
      </Bloc>
      <Bloc titre={`Sculpter (${m.touches.length} touche${m.touches.length > 1 ? 's' : ''})`} open={outil === 'sculpter'}>
        <button onClick={() => { setVue('dessin'); setOutil('sculpter') }} style={{ ...btn, background: outil === 'sculpter' && vue === 'dessin' ? OR : GRAPH, color: outil === 'sculpter' && vue === 'dessin' ? OBS : IVOIRE }}>🖐 Sculpter dans la vue Dessin</button>
        <Choix label="Geste" value={geste.op} options={{ gonfler: 'Gonfler', pincer: 'Pincer', aplatir: 'Aplatir', tordre: 'Tordre', soulever: 'Soulever (relief)', tirer: 'Tirer (glisser)' }} onChange={(v) => setGeste({ ...geste, op: v })} />
        <Curseur label="Rayon d’influence" value={geste.r} min={1} max={25} step={0.5} unit=" mm" onChange={(v) => setGeste({ ...geste, r: v })} />
        {geste.op !== 'tirer' && <Curseur label="Intensité (négative : l’inverse)" value={geste.f} min={-1.5} max={1.5} step={0.05} onChange={(v) => setGeste({ ...geste, f: v })} />}
        {m.touches.length > 0 && <div style={{ display: 'flex', gap: 6 }}><button style={btn} onClick={() => setM({ touches: m.touches.slice(0, -1) })}>Ôter la dernière</button><button style={btn} onClick={() => setM({ touches: [] })}>Tout ôter</button></div>}
      </Bloc>
    </>
    if (onglet === 'bijou') return <>
      <Choix label="Bijou" value={p.bijou} options={BIJOUX} onChange={(v) => set({ bijou: v })} />
      {tailleBijou}
      {!rond ? <>
        <Bloc titre="Cadre et fond">
          <Choix label="Cadre" value={p.cadre} options={CADRES} onChange={(v) => set({ cadre: v })} />
          {p.cadre !== 'aucun' && <><Curseur label="Largeur du cadre" value={p.cadreL} min={0.8} max={5} step={0.05} unit=" mm" onChange={(v) => set({ cadreL: v })} />
            {p.cadre !== 'cercle' && <Curseur label="Proportion (haut / large)" value={p.cadreRatio} min={0.5} max={2} step={0.01} onChange={(v) => set({ cadreRatio: v })} />}
            <Curseur label="Remplissage (au-delà de 1, l’écriture touche le cadre)" value={p.remplissage} min={0.5} max={1.15} step={0.01} onChange={(v) => set({ remplissage: v })} /></>}
          <Choix label="Fond" value={p.fond} options={FONDS} onChange={(v) => set({ fond: v })} />
          {p.fond !== 'ouvert' && <Curseur label="Épaisseur du fond" value={p.fondE} min={0.5} max={3} step={0.05} unit=" mm" onChange={(v) => set({ fondE: v })} />}
          {(p.fond === 'girih' || p.fond === 'moucharabieh') && <>{p.fond === 'girih' && <Choix label="Motif" value={p.maille} options={TILINGS.map((t) => [t.id, t.nom] as [string, string])} onChange={(v) => set({ maille: v })} />}<Curseur label="Module du motif" value={p.module} min={3} max={30} step={0.1} unit=" mm" onChange={(v) => set({ module: v })} /><Curseur label="Largeur des brins" value={p.bande} min={0.5} max={3} step={0.05} unit=" mm" onChange={(v) => set({ bande: v })} /></>}
        </Bloc>
        <Bloc titre="Bélière">
          <Choix label="Attache" value={p.beliere} options={BELIERES} onChange={(v) => set({ beliere: v })} />
          <Choix label="Fermoir (pièce à part, fondue avec le bijou)" value={p.fermoir === 'charniere' ? 'aucun' : p.fermoir} options={{ aucun: FERMOIRS.aucun, baton: FERMOIRS.baton, crochet: FERMOIRS.crochet }} onChange={(v) => set({ fermoir: v })} />
          {p.beliere !== 'aucune' && <><Curseur label="Passage de la chaîne" value={p.belD} min={1.2} max={12} step={0.1} unit=" mm" onChange={(v) => set({ belD: v })} /><Curseur label="Fil de la bélière" value={p.belF} min={0.7} max={3} step={0.05} unit=" mm" onChange={(v) => set({ belF: v })} />
            {p.bijou !== 'collier' && <Curseur label="Décalage (0 : à l’aplomb du centre de gravité)" value={p.belX} min={-1} max={1} step={0.01} onChange={(v) => set({ belX: v })} />}</>}
          <p style={petit}>{p.bijou === 'collier' ? 'Deux attaches, une à chaque bout.' : p.bijou === 'boucles' ? 'La paire est en miroir ; le crochet d’oreille est une apprêt à rapporter.' : 'La bélière se pose à l’aplomb du centre de gravité des lettres, pour que le pendentif pende droit.'}</p>
        </Bloc>
      </> : <>
        <Choix label="Construction" value={p.support} options={SUPPORTS} onChange={(v) => set({ support: v })} />
        {p.bijou === 'bracelet' && <Curseur label="Ovale du poignet (1 : rond)" value={p.ovale} min={0.7} max={1} step={0.01} onChange={(v) => set({ ovale: v })} />}
        <Curseur label={p.support === 'anneau' ? 'Hauteur du mot' : 'Hauteur du corps'} value={p.corpsL} min={2} max={p.bijou === 'bague' ? 18 : 40} step={0.1} unit=" mm" onChange={(v) => set({ corpsL: v })} />
        <Curseur label="Épaisseur du corps" value={p.corpsE} min={0.8} max={4} step={0.05} unit=" mm" onChange={(v) => set({ corpsE: v })} />
        {(p.support === 'anneau' || p.support === 'ajoure') && <Curseur label="Largeur des joncs" value={p.cadreL} min={0.8} max={5} step={0.05} unit=" mm" onChange={(v) => set({ cadreL: v })} />}
        <Curseur label="Part du tour couverte par le texte" value={p.couvre} min={30} max={340} unit="°" onChange={(v) => set({ couvre: v })} />
        <Curseur label="Répétitions autour" value={p.repet} min={1} max={12} onChange={(v) => set({ repet: v })} />
        <Curseur label="Ouverture (0 : fermé)" value={p.ouverture} min={0} max={p.bijou === 'bague' ? 12 : 60} step={0.5} unit=" mm" onChange={(v) => set({ ouverture: v })} />
        <label style={{ fontSize: 11, color: GRIS, display: 'block', marginTop: 8 }}>Gravure intérieure (bandeau)
          <input type="text" dir="auto" value={p.gravure} onChange={(e) => set({ gravure: e.target.value })} placeholder="date, prénom…" style={champ} /></label>
        {p.bijou === 'bracelet' && <Case label="Bracelet fermé à charnière et goupille" checked={p.fermoir === 'charniere'} onChange={(v) => set({ fermoir: v ? 'charniere' : 'aucun', ...(v ? { ouverture: 0 } : {}) })} />}
        <p style={petit}>{p.fermoir === 'charniere' && p.bijou === 'bracelet' ? 'Deux moitiés, trois charnons de chaque côté : une goupille rivée fait charnière, l’autre se retire pour ouvrir. Jeu et perçage sont à reprendre à l’atelier ; exporter en finesse « Fine ».' : 'Un bracelet ouvert s’enfile par son ouverture. Le confort intérieur (bombé) est à reprendre à l’atelier.'}</p>
      </>}
    </>
    if (onglet === 'pierres') return <>
      <Case label="Chaque point de l’écriture devient une pierre" checked={p.points} onChange={(v) => set({ points: v })} />
      <Choix label="Taille" value={p.pierre} options={Object.entries(TAILLES).map(([k, v]) => [k, v.nom] as [string, string])} onChange={(v) => set({ pierre: v })} />
      <Choix label="Pierre" value={p.gemme} options={Object.entries(GEMMES).map(([k, v]) => [k, v.nom] as [string, string])} onChange={(v) => set({ gemme: v })} />
      <Choix label="Sertissage" value={p.serti} options={SERTIS} onChange={(v) => set({ serti: v })} />
      <Curseur label="Diamètre (0 : d’après la taille du point)" value={p.pierreD} min={0} max={10} step={0.1} unit=" mm" onChange={(v) => set({ pierreD: v })} />
      <Bloc titre="Pavage">
        <Curseur label="Pierres le long du plus long trait" value={p.paves} min={0} max={40} onChange={(v) => set({ paves: v })} />
        {p.paves > 0 && <Curseur label="Diamètre des pierres du pavage" value={p.paveD} min={0.8} max={4} step={0.05} unit=" mm" onChange={(v) => set({ paveD: v })} />}
        <p style={petit}>Sur un bandeau sans texte, le pavage fait le tour (réglage « part du tour » de l’onglet Bijou).</p>
      </Bloc>
      <Bloc titre={`Pierres posées à la main (${m.pierres.length})`}>
        <button onClick={() => { setVue('dessin'); setOutil('pierre') }} style={{ ...btn, background: outil === 'pierre' && vue === 'dessin' ? OR : GRAPH, color: outil === 'pierre' && vue === 'dessin' ? OBS : IVOIRE }}>💎 Poser dans la vue Dessin</button>
        {m.pierres.length > 0 && <div style={{ display: 'flex', gap: 6, marginTop: 6 }}><button style={btn} onClick={() => setM({ pierres: m.pierres.slice(0, -1) })}>Ôter la dernière</button><button style={btn} onClick={() => setM({ pierres: [] })}>Tout ôter</button></div>}
      </Bloc>
      <p style={petit}>{nbPierres} pierre{nbPierres > 1 ? 's' : ''}, environ {fmt(ct, 2)} ct. Sièges coniques percés à jour, jeu de 0,05 mm : des portées d’étude. Dimensions réelles des pierres, profondeur et rabattu sont l’affaire du sertisseur.</p>
    </>
    if (onglet === 'matiere') return <>
      {metalBloc}
      <Choix label="Second métal (cadre, fond, corps de bague)" value={p.metal2} options={[['', 'Le même'], ...Object.entries(METAUX).map(([k, v]) => [k, v.nom] as [string, string])]} onChange={(v) => set({ metal2: v })} />
      <Choix label="Fini" value={p.fini} options={FINIS} onChange={(v) => set({ fini: v })} />
      <Choix label="Fond de présentation" value={look.fond} options={{ obsidienne: 'Obsidienne', ivoire: 'Ivoire', velours: 'Velours', emeraude: 'Émeraude' }} onChange={(v) => setLook({ ...look, fond: v })} />
      <Choix label="Ambiance lumineuse" value={look.amb} options={AMBIANCES} onChange={(v) => setLook({ ...look, amb: v })} />
      <Case label="Ombre portée au sol" checked={look.sol} onChange={(v) => setLook({ ...look, sol: v })} />
      <Case label="Rotation lente" checked={look.tourne} onChange={(v) => setLook({ ...look, tourne: v })} />
      <Bloc titre="Masse par alliage">
        {st ? <table style={{ width: '100%', fontSize: 11.5, color: IVOIRE, borderCollapse: 'collapse' }}><tbody>{['or18', 'or14', 'gris18', 'rose18', 'argent', 'platine', 'laiton'].map((k) => <tr key={k} style={{ color: k === p.metal ? OR : IVOIRE }}><td style={{ padding: '2px 0' }}>{METAUX[k].nom}</td><td style={{ textAlign: 'right' }}>{fmt(masse(st.volume, k) * plan.copies, 2)} g</td></tr>)}</tbody></table> : <p style={petit}>Calcul en cours…</p>}
        <p style={petit}>Volume du métal : {st ? fmt(st.volume * plan.copies, 0) : '…'} mm³{plan.copies === 2 ? ' (la paire)' : ''}. Masse = volume × densité ; les densités varient un peu selon l’alliage du fondeur.</p>
      </Bloc>
      {niveau === 'joaillier' && <Bloc titre="Prix de revient">
        <p style={petit}>Saisir les coûts de ton atelier (dans ta monnaie) : rien n’est supposé.</p>
        {([['gramme', `${METAUX[p.metal].nom}, par gramme`], ...(p.metal2 ? [['gramme2', `${METAUX[p.metal2].nom}, par gramme`]] : []), ['pertes', 'Pertes de fabrication (%)'], ['pierre', 'Prix d’une pierre'], ['sertissage', 'Sertissage, par pierre'], ['impression', 'Impression 3D (cire)'], ['fonte', 'Fonte'], ['polissage', 'Polissage et finition'], ['heures', 'Main-d’œuvre (heures)'], ['taux', 'Taux horaire'], ['emballage', 'Écrin et emballage'], ['frais', 'Frais généraux (%)'], ['marge', 'Marge (%)']] as [keyof Couts, string][]).map(([k, l]) => <label key={k} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 11.5, color: GRIS, marginTop: 4 }}>{l}<input type="number" min={0} step="any" value={couts[k] || ''} placeholder="0" onChange={(e) => setCouts({ ...couts, [k]: Math.max(0, Number(e.target.value) || 0) })} style={{ ...champ, width: 84, marginTop: 0, textAlign: 'right' }} /></label>)}
        <table style={{ width: '100%', fontSize: 12, color: IVOIRE, marginTop: 8 }}><tbody>
          <tr><td>Métal ({fmt(grammes, 2)} g, pertes comprises)</td><td style={{ textAlign: 'right' }}>{fmt(cout.metal, 2)}</td></tr><tr><td>Pierres et sertissage ({nbPierres})</td><td style={{ textAlign: 'right' }}>{fmt(cout.gemmes, 2)}</td></tr><tr><td>Atelier</td><td style={{ textAlign: 'right' }}>{fmt(cout.atelier, 2)}</td></tr>
          <tr style={{ color: OR, fontWeight: 700 }}><td>Prix de revient</td><td style={{ textAlign: 'right' }}>{fmt(cout.revient, 2)}</td></tr><tr style={{ fontWeight: 700 }}><td>Prix de vente</td><td style={{ textAlign: 'right' }}>{fmt(cout.vente, 2)}</td></tr></tbody></table>
        <button style={{ ...btn, marginTop: 8 }} onClick={() => exporter('csv')}>Fiche de pièce (CSV)</button>
      </Bloc>}
    </>
    return <>
      <Case label="Vue Contrôle (couleurs par épaisseur)" checked={look.controle} onChange={(v) => { setLook({ ...look, controle: v }); if (v) setVue('3d') }} />
      <Choix label="Procédé visé (repère d’épaisseur, à régler avec ton atelier)" value={String(look.seuil)} options={[['0.8', 'Fonte à cire perdue — 0,8 mm'], ['0.5', 'Impression métal — 0,5 mm'], ['1', 'Usinage — 1,0 mm'], ['1.2', 'Argent massif porté tous les jours — 1,2 mm']]} onChange={(v) => setLook({ ...look, seuil: Number(v) })} />
      <Curseur label="Seuil d’épaisseur" value={look.seuil} min={0.3} max={2} step={0.05} unit=" mm" onChange={(v) => setLook({ ...look, seuil: v })} />
      <div style={{ fontSize: 11.5, color: IVOIRE, lineHeight: 1.9 }}>{([['#2aa58f', 'au-dessus du seuil'], ['#e7c948', 'à moins de 25 % du seuil'], ['#e9862b', 'sous le seuil'], ['#d6453f', 'sous 60 % du seuil'], ['#3f7fe0', 'pièce détachée du reste'], ['#9a5fe0', 'sertissage']] as const).map(([c, l]) => <div key={c}><span style={{ display: 'inline-block', width: 11, height: 11, borderRadius: 6, background: c, marginRight: 7 }} />{l}</div>)}</div>
      <Choix label="Finesse du calcul" value={finesse} options={{ apercu: 'Aperçu (rapide)', normale: 'Normale', fine: 'Fine (fabrication)' }} onChange={(v) => setFinesse(v)} />
      <Bloc titre="Mesures">
        {st ? <table style={{ width: '100%', fontSize: 11.5, color: IVOIRE }}><tbody>
          {([['Encombrement', `${st.box.map((v) => fmt(v)).join(' × ')} mm`], ['Volume', `${fmt(st.volume, 0)} mm³`], ['Pièces', String(st.pieces)], ['Épaisseur au plus fin (2ᵉ centile)', `${fmt(st.mince, 2)} mm`], ['Surface sous le seuil', `${fmt(st.sousSeuil * 100, 1)} %`], ['Croisements tressés', String(plan.croix.length)], ['Ponts', String(plan.ponts.length)], ['Pierres', String(nbPierres)], ['Triangles', fmt(st.tris, 0)], ['Maille de calcul', `${fmt(st.voxel, 2)} mm`], ['Durée du calcul', `${fmt(st.ms / 1000)} s`]] as const).map(([a, b]) => <tr key={a}><td style={{ color: GRIS }}>{a}</td><td style={{ textAlign: 'right' }}>{b}</td></tr>)}</tbody></table> : <p style={petit}>Calcul en cours…</p>}
        <p style={petit}>L’épaisseur est mesurée sur le métal calculé : depuis chaque point de la surface, droit vers l’intérieur, jusqu’à ressortir. Les arêtes vives et les congés comptent comme fins : lire la carte, pas seulement le chiffre.</p>
      </Bloc>
      {alertes.map(([c, t], i) => <p key={i} style={{ ...petit, color: IVOIRE, borderLeft: `3px solid ${c}`, paddingLeft: 8 }}>{t}</p>)}
      <p style={petit}>Une étude, pas un fichier certifié pour la fonte : unions, attaches, tiges de coulée et tolérances restent à valider avec l’atelier.</p>
    </>
  }
  const onglets: [Onglet, string][] = [['ecriture', 'Dessin'], ['forme', 'Volume'], ['bijou', 'Bijou'], ['pierres', 'Pierres'], ['matiere', 'Matière'], ...(niveau === 'joaillier' ? [['controle', 'Contrôle'] as [Onglet, string]] : [])]
  const L = ouvert && large ? 340 : 0

  return (
    <div style={{ position: 'fixed', inset: 0, background: OBS, overflow: 'hidden', fontFamily: 'system-ui, sans-serif', color: IVOIRE }}>
      <div ref={mount} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: L, visibility: vue === '3d' ? 'visible' : 'hidden' }} />
      {vue === 'dessin' && <canvas ref={plat} onPointerDown={bas} onPointerMove={bouge} onPointerUp={haut} onPointerCancel={haut} aria-label="Dessin à plat du bijou" style={{ position: 'absolute', top: 0, left: L, width: `calc(100% - ${L}px)`, height: '100%', touchAction: 'none', cursor: outil === 'choisir' ? 'pointer' : 'crosshair' }} />}

      {ouvert ? <div style={{ position: 'absolute', top: 0, left: 0, bottom: 0, width: large ? 340 : '100%', maxWidth: '100%', background: 'rgba(22,25,30,0.97)', borderRight: '1px solid rgba(214,180,119,0.2)', zIndex: 4, display: 'flex', flexDirection: 'column' }}>
        <div style={{ padding: '12px 14px 8px', borderBottom: '1px solid rgba(214,180,119,0.16)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AtelierMenu label={false} />
            <div style={{ flex: 1 }}><div style={{ fontSize: 17, fontWeight: 700, letterSpacing: 1, color: OR }}>UbJewel</div><div style={{ fontSize: 10.5, color: GRIS }}>moteur calligraphique NŪR · de l’écriture au bijou</div></div>
            <button onClick={annuler} disabled={!hist.current.past.length} aria-label="Annuler" title="Annuler · Ctrl + Z" style={{ ...mini, opacity: hist.current.past.length ? 1 : 0.35 }}>↶</button>
            <button onClick={refaire} disabled={!hist.current.future.length} aria-label="Rétablir" title="Rétablir · Ctrl + Y" style={{ ...mini, opacity: hist.current.future.length ? 1 : 0.35 }}>↷</button>
            <button onClick={() => setOuvert(false)} aria-label="Replier le panneau" style={mini}>◂</button>
          </div>
          <div style={{ display: 'flex', gap: 4, marginTop: 9 }} role="tablist" aria-label="Niveau de l’interface">{(['express', 'designer', 'joaillier'] as Niveau[]).map((n) => <button key={n} role="tab" aria-selected={niveau === n} onClick={() => { setNiveau(n); if (n !== 'joaillier' && onglet === 'controle') setOnglet('matiere') }} style={tab(niveau === n)}>{n === 'express' ? 'Express' : n === 'designer' ? 'Designer' : 'Joaillier'}</button>)}</div>
          {niveau !== 'express' && <div style={{ display: 'flex', gap: 3, marginTop: 5, flexWrap: 'wrap' }} role="tablist" aria-label="Espace de travail">{onglets.map(([k, l]) => <button key={k} role="tab" aria-selected={onglet === k} onClick={() => setOnglet(k)} style={{ ...tab(onglet === k), background: onglet === k ? 'rgba(214,180,119,0.2)' : 'transparent', color: onglet === k ? OR : GRIS, border: 'none', borderBottom: `2px solid ${onglet === k ? OR : 'transparent'}`, borderRadius: 0 }}>{l}</button>)}</div>}
        </div>
        <div style={{ flex: 1, overflowY: 'auto', padding: '10px 14px 18px' }}>{contenu()}</div>
      </div> : <button onClick={() => setOuvert(true)} aria-label="Ouvrir le panneau des réglages" style={{ ...barre, top: 12, left: 12, cursor: 'pointer', color: OR, fontWeight: 700 }}>☰ UbJewel</button>}

      <div style={{ ...barre, top: 12, right: 12 }}>
        <button onClick={() => setVue('3d')} aria-pressed={vue === '3d'} style={{ ...tab(vue === '3d'), padding: '6px 12px' }}>Bijou 3D</button>
        <button onClick={() => setVue('dessin')} aria-pressed={vue === 'dessin'} style={{ ...tab(vue === 'dessin'), padding: '6px 12px' }}>Dessin</button>
        {vue === '3d' ? <><button onClick={() => scene.current?.cadrer(rond)} style={mini} title="Recadrer la vue">⌖</button><button onClick={() => (built ? setEssai(true) : setNote('Le métal n’est pas encore calculé.'))} style={mini} title="Essayer le bijou à la caméra : bague et bracelet sur la main, pendentif et boucles sur le visage">🪞 Essayer</button>{niveau === 'joaillier' && <button onClick={() => setLook({ ...look, controle: !look.controle })} aria-pressed={look.controle} style={{ ...mini, background: look.controle ? OK : GRAPH }}>Contrôle</button>}</> : <button onClick={() => setAxes(!axes)} aria-pressed={axes} style={{ ...mini, background: axes ? 'rgba(214,180,119,0.25)' : GRAPH }}>Axes</button>}
      </div>
      {vue === 'dessin' && <div role="toolbar" aria-label="Outils du dessin" style={{ ...barre, top: 62, right: 12, flexDirection: large ? 'column' : 'row' }}>
        {([['choisir', '☝ Choisir'], ['calame', '✒️ Calame'], ['sculpter', '🖐 Sculpter'], ['pierre', '💎 Pierre']] as [Outil, string][]).map(([k, l]) => <button key={k} onClick={() => setOutil(k)} aria-pressed={outil === k} style={{ ...mini, justifyContent: 'flex-start', background: outil === k ? OR : GRAPH, color: outil === k ? OBS : IVOIRE }}>{l}</button>)}
      </div>}

      {(variantes.length > 0 || explore) && <div style={{ position: 'absolute', left: L + 12, right: 12, bottom: 74, display: 'flex', gap: 8, overflowX: 'auto', zIndex: 2, paddingBottom: 4 }}>
        {explore && <div style={{ ...petit, alignSelf: 'center', color: OR }}>Exploration de 4 variantes…</div>}
        {variantes.map((v, i) => <div key={i} style={{ flexShrink: 0, width: 132, background: 'rgba(22,25,30,0.94)', border: '1px solid rgba(214,180,119,0.25)', borderRadius: 10, overflow: 'hidden' }}>
          <button onClick={() => changer(v.pr)} title="Reprendre cette variante" style={{ border: 'none', padding: 0, cursor: 'pointer', display: 'block', background: 'none' }}><img src={v.vignette} alt={`Variante ${v.nom}`} style={{ width: 132, height: 95, objectFit: 'cover', display: 'block' }} /></button>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '3px 6px', fontSize: 10.5, color: GRIS }}><span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{v.nom} · {fmt(v.masse)} g</span><button onClick={() => setVariantes((l) => l.filter((_, j) => j !== i))} aria-label={`Retirer la variante ${v.nom}`} style={{ background: 'none', border: 'none', color: GRIS, cursor: 'pointer' }}>✕</button></div>
        </div>)}
      </div>}

      <div style={{ ...barre, left: L + 12, right: 12, bottom: 12, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', rowGap: 6 }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', fontSize: 12, padding: '0 6px' }}>
          <span title={alertes.map((a) => a[1]).join('\n') || 'Aucune alerte'} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><span style={{ width: 10, height: 10, borderRadius: 5, background: pc >= 0 ? GRIS : pire }} />{pc >= 0 ? `Calcul ${pc} %` : alertes.length ? `${alertes.length} point${alertes.length > 1 ? 's' : ''} à voir` : 'Contrôles passés'}</span>
          {st && <><span>{st.box.map((v) => fmt(v)).join(' × ')} mm</span><span style={{ color: OR, fontWeight: 700 }}>{fmt(grammes, 2)} g <span style={{ color: GRIS, fontWeight: 400 }}>{METAUX[p.metal].nom}{p.metal2 ? ` + ${METAUX[p.metal2].nom}` : ''}</span></span></>}
          {nbPierres > 0 && <span>{nbPierres} pierre{nbPierres > 1 ? 's' : ''} · {fmt(ct, 2)} ct</span>}
          {cout.revient > 0 && <span>revient {fmt(cout.revient, 2)} · vente {fmt(cout.vente, 2)}</span>}
        </div>
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
          <button onClick={() => garder()} style={mini} title="Garder l’état actuel dans la galerie">＋ Garder</button>
          <button onClick={explorer} disabled={explore || !built} style={{ ...mini, opacity: explore || !built ? 0.5 : 1 }} title="Quatre variantes tirées autour du projet">✨ Variantes</button>
          <label style={mini} title="Ouvrir un projet .nur">Ouvrir<input type="file" accept=".nur,.json" style={{ display: 'none' }} onChange={(e) => { importer(e.target.files?.[0]); e.target.value = '' }} /></label>
          {([['nur', '.nur', 'Projet : tous les réglages, à rouvrir'], ['png', 'PNG', 'Image de la vue'], ['svg', 'SVG', 'Dessin à plat, en millimètres'], ['dxf', 'DXF', 'Contours et axes pour la découpe'], ['plan', 'Plan', 'Mise en plan A4 : trois vues, cotes, nomenclature'], ['4k', '4K', 'Rendu haute définition de la vue'], ['glb', 'GLB', 'Métal et pierres, pour le web et la réalité augmentée'], ['stl', 'STL', 'Métal seul, en millimètres : impression en résine calcinable']] as const).map(([k, l, t]) => <button key={k} onClick={() => exporter(k)} style={{ ...mini, ...(k === 'stl' ? { background: OR, color: OBS, fontWeight: 700 } : {}) }} title={t}>{l}</button>)}
        </div>
        {(note || alertes[0]) && <div style={{ flexBasis: '100%', fontSize: 11.5, color: note ? IVOIRE : alertes[0][0] === GRIS ? GRIS : IVOIRE, padding: '0 6px', display: 'flex', justifyContent: 'space-between', gap: 8 }}><span>{note || alertes[0][1]}</span>{note && <button onClick={() => setNote('')} aria-label="Fermer le message" style={{ background: 'none', border: 'none', color: GRIS, cursor: 'pointer' }}>✕</button>}</div>}
      </div>
      {essai && built && <Suspense fallback={null}><Essayage built={built} plan={plan} p={p} onClose={() => setEssai(false)} /></Suspense>}
    </div>
  )
}
