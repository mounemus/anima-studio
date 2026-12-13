/**
 * Studio de Sculpture — pâte à modeler virtuelle + métamorphose (webcam + MediaPipe).
 *
 * DEUX TEMPS.
 * 1) SCULPTER : une boule de pâte déformable (icosphère). Les doigts sont des outils qui
 *    déforment directement le maillage — Étirer (tirer la matière), Pousser (creuser),
 *    Pincer (crête/pointe), Gonfler, Lisser. Pince pouce+index = presser ; symétrie
 *    bilatérale optionnelle. C'est du vrai modelage : on tire des pointes, on creuse, on lisse.
 * 2) MÉTAMORPHOSER : la forme sculptée devient le "holon" d'un système de métamorphoses
 *    itérées façon XenoDream — symétrie radiale N, miroir, torsion, réplication fractale —
 *    piloté aux mains (écartement/hauteur/inclinaison/pince) ou aux curseurs.
 *
 * Export .glb/.stl (impression 3D), PNG, vidéo WebM.
 * Studio autonome. Route /sculpt, protégée par FrontGate.
 */
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import * as THREE from 'three'
import { pollHands, handClock, autoConnectLeap } from '../senses/Leap'
import { LeapToggle } from '../ui/LeapToggle'
import { FilesetResolver, GestureRecognizer } from '@mediapipe/tasks-vision'
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { ORG_DEFAULTS, ORG_FORMS, ORG_PORES, ORG_RELIEFS, ORG_PRESETS, MATH_FORMS, isMathForm, mathIsWall, twistLabel, reliefCount, isScattered, profileRadius, type OrganicParams, type OrgForm, type OrgPore, type OrgRelief } from './organic'
import { plasterMix, type MoldSpec, type Box } from './mold'
import { textToOrganic, sanitiseOrganic, sanitiseLook, organicApiError, ORG_AI_HINTS, PALETTES, type OrgLook } from './organicAI'
import { paletteColors } from './shade'
import { importFile, geomToData, dataToGeom, IMPORT_ACCEPT, type MeshData } from '../morpho/imports'
import { takeScan } from '../kinect/handoff'
import { type FinishStats } from './finish'
import { makeProject, saveProject, loadProject, listProjects, deleteProject, projectToBlob, projectFromFile, type SculptProject, type ProjectMeta } from './project'
import { AtelierMenu } from '../ui/ateliers'

const WASM_BASE = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm'
const GESTURE_MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task'
const TIP_THUMB = 4, TIP_INDEX = 8, MID_MCP = 9, WRIST = 0
const FINGER_CHAINS = [[0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [0, 9, 10, 11, 12], [0, 13, 14, 15, 16], [0, 17, 18, 19, 20]]
const clamp = (a: number, b: number, v: number) => Math.max(a, Math.min(b, v))
const SUBDIV = 14         // icosphere detail → ~2300 welded verts (sculptable)
const MCAP = 800          // metamorphose instance cap
const MORPH_TRIS = 5_000_000   // triangles affichés au plus : un objet lourd a moins de copies

type Tool = 'grab' | 'push' | 'pinch' | 'inflate' | 'smooth' | 'stipple' | 'cells' | 'groove'
const FORM_TOOLS: Tool[] = ['grab', 'push', 'pinch', 'inflate', 'smooth']
const TEX_TOOLS: Tool[] = ['stipple', 'cells', 'groove']
const isTex = (t: Tool) => TEX_TOOLS.includes(t)
const TOOLS: { kind: Tool; label: string; hint: string }[] = [
  { kind: 'grab', label: '✊ Étirer', hint: 'Attrape et tire la matière avec le doigt (fais des pointes, des bras).' },
  { kind: 'push', label: '👇 Pousser', hint: 'Enfonce la surface vers l\'intérieur (creuse, aplatit).' },
  { kind: 'pinch', label: '🤏 Pincer', hint: 'Ramène la matière vers un point (crêtes, pointes fines).' },
  { kind: 'inflate', label: '🎈 Gonfler', hint: 'Repousse la surface vers l\'extérieur (bosses, renflements).' },
  { kind: 'smooth', label: '🧽 Lisser', hint: 'Adoucit et égalise la surface.' },
  { kind: 'stipple', label: '⋮⋮ Pointiller', hint: 'Grave une pluie de petits points dans la surface (texture pointillée).' },
  { kind: 'cells', label: '🪨 Cellules', hint: 'Creuse des alvéoles organiques (comme des galets/cellules).' },
  { kind: 'groove', label: '〰 Strier', hint: 'Grave des rainures/lignes en suivant le doigt.' },
]
type MorphStyle = 'fractal' | 'grid' | 'radial' | 'spiral'
const MORPH_STYLES: { kind: MorphStyle; label: string }[] = [
  { kind: 'fractal', label: '🧬 Fractal (itéré)' }, { kind: 'grid', label: '🧱 Grille / blocs 3D' },
  { kind: 'radial', label: '🌸 Radial (couronne)' }, { kind: 'spiral', label: '🌀 Spirale' },
]
/** Hash → 0..1 for the procedural noises. */
function h01(i: number, j: number, k: number): number { let h = (i * 374761393 + j * 668265263 + k * 1274126177) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967296 }
/** Trilinear 3D value noise → [-1,1]. */
function noise3(x: number, y: number, z: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), xf = x - xi, yf = y - yi, zf = z - zi
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf)
  const lp = (a: number, b: number, t: number) => a + (b - a) * t, c = (dx: number, dy: number, dz: number) => h01(xi + dx, yi + dy, zi + dz) * 2 - 1
  const x00 = lp(c(0, 0, 0), c(1, 0, 0), u), x10 = lp(c(0, 1, 0), c(1, 1, 0), u), x01 = lp(c(0, 0, 1), c(1, 0, 1), u), x11 = lp(c(0, 1, 1), c(1, 1, 1), u)
  return lp(lp(x00, x10, v), lp(x01, x11, v), w)
}
/** Cellular / Worley F1 distance → 0..1 (voronoi bumps). */
function cellular3(x: number, y: number, z: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z); let md = 9
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
    const cx = xi + dx, cy = yi + dy, cz = zi + dz
    const fx = cx + h01(cx, cy, cz), fy = cy + h01(cy, cz, cx), fz = cz + h01(cz, cx, cy)
    const ex = fx - x, ey = fy - y, ez = fz - z, d = ex * ex + ey * ey + ez * ez; if (d < md) md = d
  }
  return Math.min(1, Math.sqrt(md))
}
type NoiseType = 'value' | 'fbm' | 'ridged' | 'turbulence' | 'cellular'
const NOISE_TYPES: { kind: NoiseType; label: string }[] = [
  { kind: 'value', label: '🌫 Doux (value)' }, { kind: 'fbm', label: '🏔 Fractal (fBm)' }, { kind: 'ridged', label: '⛰ Crêtes (ridged)' },
  { kind: 'turbulence', label: '🌊 Turbulence' }, { kind: 'cellular', label: '🪨 Cellulaire (voronoï)' },
]
/** Generative noise field → [-1,1], selectable type. */
function noiseField(type: NoiseType, x: number, y: number, z: number): number {
  if (type === 'fbm') { let a = 0.5, f = 1, s = 0; for (let i = 0; i < 4; i++) { s += a * noise3(x * f, y * f, z * f); f *= 2; a *= 0.5 } return Math.max(-1, Math.min(1, s * 1.3)) }
  if (type === 'ridged') { let a = 0.5, f = 1, s = 0; for (let i = 0; i < 4; i++) { s += a * (1 - 2 * Math.abs(noise3(x * f, y * f, z * f))); f *= 2; a *= 0.5 } return Math.max(-1, Math.min(1, s)) }
  if (type === 'turbulence') { let a = 0.5, f = 1, s = 0; for (let i = 0; i < 4; i++) { s += a * Math.abs(noise3(x * f, y * f, z * f)); f *= 2; a *= 0.5 } return Math.max(-1, Math.min(1, s * 2 - 0.6)) }
  if (type === 'cellular') return Math.max(-1, Math.min(1, cellular3(x, y, z) * 2 - 1))
  return noise3(x, y, z)
}
type SurfPattern = 'none' | 'cells' | 'stipple' | 'scales' | 'ridges'
const SURF_PATTERNS: { kind: SurfPattern; label: string }[] = [
  { kind: 'none', label: 'Aucune (lisse)' }, { kind: 'cells', label: '🪨 Cellules (voronoï)' }, { kind: 'stipple', label: '⋮⋮ Pointillé' },
  { kind: 'scales', label: '🐟 Écailles' }, { kind: 'ridges', label: '〰 Stries' },
]
type OrgTab = 'idee' | 'forme' | 'surface' | 'matiere' | 'finition' | 'atelier'
type MatKind = 'clay' | 'chrome' | 'bio' | 'matte' | 'email' | 'porcelaine'
const MATERIALS: { kind: MatKind; label: string; metal: number; rough: number }[] = [
  { kind: 'email', label: '🏺 Émail brillant', metal: 0.0, rough: 0.2 }, { kind: 'porcelaine', label: '🤍 Porcelaine / biscuit', metal: 0.0, rough: 0.52 },
  { kind: 'clay', label: '🟫 Pâte / terre', metal: 0.0, rough: 0.85 }, { kind: 'chrome', label: '🪞 Chrome', metal: 0.95, rough: 0.15 },
  { kind: 'bio', label: '🫧 Bio-plastique', metal: 0.3, rough: 0.35 }, { kind: 'matte', label: '⚪ Mat', metal: 0.05, rough: 0.6 },
]

/** Reference image for the AI assistant : shrunk to 1024 px and re-encoded as JPEG in the
 *  page, so what leaves the browser is a few hundred kB whatever the file was. */
async function shrinkImage(f: Blob): Promise<{ media: string; data: string; url: string }> {
  const bmp = await createImageBitmap(f)
  const k = Math.min(1, 1024 / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k))
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
  const url = c.toDataURL('image/jpeg', 0.82)
  return { media: 'image/jpeg', data: url.slice(url.indexOf(',') + 1), url }
}
const FIRST = ORG_PRESETS[0]
/** Profils tout faits du corps « profil » : rayons du pied au bord. */
const PROFILES: { name: string; r: number[] }[] = [
  { name: 'Vase', r: [0.3, 0.5, 0.52, 0.34, 0.22, 0.28] }, { name: 'Bol', r: [0.22, 0.4, 0.5, 0.56, 0.6, 0.62] }, { name: 'Bouteille', r: [0.36, 0.4, 0.4, 0.3, 0.1, 0.1] },
  { name: 'Tulipe', r: [0.18, 0.42, 0.46, 0.38, 0.42, 0.54] }, { name: 'Sablier', r: [0.45, 0.3, 0.16, 0.16, 0.3, 0.45] }, { name: 'Gobelet', r: [0.32, 0.34, 0.36, 0.38, 0.4, 0.42] },
]
/** Masse volumique (g/cm³) pour estimer un poids. */
const DENSITIES: { name: string; d: number }[] = [{ name: 'Terre crue (pâte)', d: 1.9 }, { name: 'Grès / porcelaine cuits', d: 2.3 }, { name: 'PLA', d: 1.24 }, { name: 'Résine', d: 1.15 }, { name: 'Plâtre', d: 1.1 }, { name: 'Bronze', d: 8.7 }]
const FOOTED_FORMS: OrgForm[] = ['ovoide', 'colonne', 'lyre', 'goutte', 'gourde', 'dome', 'profil', 'mesh']
interface Fab { realH: number; shrink: number; density: number; parts: 1 | 2; wallMm: number; key: MoldSpec['key']; keySize: number; tolMm: number }
const FAB_KEY = 'digiart:sculpt:atelier'
const FAB_DEFAULT: Fab = { realH: 180, shrink: 0, density: 1.9, parts: 2, wallMm: 25, key: 'sphere', keySize: 0.6, tolMm: 0.3 }
function loadFab(): Fab {
  try {
    const o = JSON.parse(localStorage.getItem(FAB_KEY) ?? '{}') as Partial<Fab>, n = (v: unknown, a: number, b: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(a, Math.min(b, v)) : d)
    return { realH: n(o.realH, 10, 3000, 180), shrink: n(o.shrink, 0, 25, 0), density: n(o.density, 0.5, 20, 1.9), parts: o.parts === 1 ? 1 : 2, wallMm: n(o.wallMm, 8, 80, 25), key: o.key === 'cone' ? 'cone' : 'sphere', keySize: n(o.keySize, 0, 1, 0.6), tolMm: n(o.tolMm, 0, 1.5, 0.3) }
  } catch { return FAB_DEFAULT }
}
interface MoldInfo { n: 1 | 2; parts: { volume: number; watertight: boolean }[]; undercut: number; block: Box; scale: number }

/** IFS growth of the metamorph transform tree. */
function grow(maps: THREE.Matrix4[], depth: number, maxNodes: number): { mat: THREE.Matrix4; d: number }[] {
  let cur = [{ mat: new THREE.Matrix4(), d: 0 }]
  const all = [...cur]
  for (let d = 0; d < depth; d++) {
    const next: { mat: THREE.Matrix4; d: number }[] = []
    for (const node of cur) { for (const map of maps) { next.push({ mat: new THREE.Matrix4().multiplyMatrices(node.mat, map), d: d + 1 }); if (all.length + next.length >= maxNodes) break } if (all.length + next.length >= maxNodes) break }
    all.push(...next); cur = next
    if (all.length >= maxNodes || !next.length) break
  }
  return all
}

export function SculptStudio() {
  const videoRef = useRef<HTMLVideoElement>(null)
  const mountRef = useRef<HTMLDivElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)

  // L'atelier s'ouvre sur la sculpture générative, avec une pièce déjà posée.
  const [mode, setMode] = useState<'sculpt' | 'morph' | 'organic'>('organic')
  const [org, setOrg] = useState<OrganicParams>({ ...ORG_DEFAULTS, ...FIRST.params })
  const [orgSmooth, setOrgSmooth] = useState(1)
  const [orgTris, setOrgTris] = useState(0)
  const [orgBusy, setOrgBusy] = useState(false)
  const [orgProgress, setOrgProgress] = useState(0)
  const [mainOnly, setMainOnly] = useState(false)          // ne garder que la plus grosse pièce
  const [orgStats, setOrgStats] = useState<FinishStats | null>(null)
  // ── Atelier : mesures réelles et moule ──
  const [measure, setMeasure] = useState<{ volume: number; capacity: number[] | null; size: [number, number, number] } | null>(null)
  const [fab, setFabState] = useState<Fab>(loadFab)
  const setFab = (o: Partial<Fab>) => setFabState((f) => { const n = { ...f, ...o }; try { localStorage.setItem(FAB_KEY, JSON.stringify(n)) } catch { /* stockage indisponible */ } return n })
  const [fill, setFill] = useState(1)
  const [moldInfo, setMoldInfo] = useState<MoldInfo | null>(null)
  const [moldBusy, setMoldBusy] = useState(false)
  const [moldProgress, setMoldProgress] = useState(0)
  const [moldGap, setMoldGap] = useState(0.35)
  const [moldMsg, setMoldMsg] = useState('')
  const moldJobRef = useRef(0)                                   // numéros négatifs : jamais confondus avec ceux de la pièce
  const moldGeoRef = useRef<THREE.BufferGeometry[]>([])
  const moldDirtyRef = useRef(false)
  // millimètres par unité de la scène, pièce finie, puis à façonner (retrait compensé)
  const mmUnit = measure && measure.size[1] > 1e-6 ? fab.realH / measure.size[1] : 100
  const wet = 1 / (1 - Math.min(25, Math.max(0, fab.shrink)) / 100)
  const fabRef = useRef({ scale: 1, gap: 0.35 })
  fabRef.current = { scale: mmUnit * wet, gap: moldGap }
  const castMold = () => {
    const w = orgWorkerRef.current
    if (!w || orgBusy) return
    const scale = mmUnit * wet
    const spec: MoldSpec = { parts: fab.parts, wall: fab.wallMm / scale, key: fab.key, keySize: fab.keySize, tol: fab.tolMm / scale }
    setMoldBusy(true); setMoldProgress(0); setMoldMsg('')
    moldScaleRef.current = scale
    w.postMessage({ id: --moldJobRef.current, kind: 'mold', mold: spec, params: org, smooth: 0, source: org.form === 'mesh' ? orgSourceRef.current : null })
  }
  const moldScaleRef = useRef(1)
  const dropMold = () => { moldJobRef.current--; moldGeoRef.current = []; moldDirtyRef.current = true; setMoldInfo(null); setMoldBusy(false) }
  const exportMoldPart = (i: number) => {
    const g = moldGeoRef.current[i]; if (!g || !moldInfo) return
    const c = g.clone().scale(moldInfo.scale, moldInfo.scale, moldInfo.scale)
    const stl = new STLExporter().parse(new THREE.Mesh(c, new THREE.MeshStandardMaterial()), { binary: true }) as unknown as DataView
    downloadBlob(new Blob([stl.buffer as ArrayBuffer], { type: 'model/stl' }), `moule-${moldInfo.n === 1 ? 'une-partie' : i === 0 ? 'A-cles' : 'B-logements'}-${Date.now()}.stl`); c.dispose()
  }
  const [projName, setProjName] = useState('')
  const [projList, setProjList] = useState<ProjectMeta[]>([])
  const [projMsg, setProjMsg] = useState('')
  const refreshProjects = () => setProjList(listProjects())
  useEffect(() => { refreshProjects() }, [])
  const [handsPaused, setHandsPaused] = useState(false)   // fige le pilotage/sculpture aux mains
  const [aiPrompt, setAiPrompt] = useState('')
  const [aiBusy, setAiBusy] = useState(false)
  const [aiNote, setAiNote] = useState('')
  const [aiImage, setAiImage] = useState<{ media: string; data: string; url: string } | null>(null)
  const onAiImage = async (f: Blob | null | undefined) => { if (!f) return; try { setAiImage(await shrinkImage(f)) } catch { setAiNote('⚙ Image illisible.') } }
  const adoptRef = useRef(false)                          // « Sculpter cette forme » : adopte le maillage généré
  // Corps source pour le mode « Ma forme » : maillage sculpté capturé ou fichier importé.
  const orgSourceRef = useRef<MeshData | null>(null)
  const captureRef = useRef(false)                        // capture la pâte courante comme corps source
  const [orgSourceName, setOrgSourceName] = useState('')
  const [orgSourceVer, setOrgSourceVer] = useState(0)     // change ⇒ régénère
  // Objet importé qui remplace la pâte : il se sculpte et se réplique (Métamorphoser).
  const clayImportRef = useRef<{ data: MeshData; name: string } | null>(null)
  const [clayName, setClayName] = useState('')           // '' = la boule de pâte

  const doSaveProject = () => {
    const p = makeProject(projName, { org, orgSmooth, mainOnly, material, colorA, colorB, colorC, lamp, sourceName: orgSourceName || undefined, source: orgSourceRef.current })
    const err = saveProject(p)
    setProjMsg(err ?? `✓ « ${p.name} » enregistré.`)
    if (!err) { setProjName(p.name); refreshProjects() }
  }
  const doLoadProject = (name: string) => {
    const p = loadProject(name)
    if (!p) { setProjMsg('Projet illisible.'); return }
    applyProject(p)
    setProjMsg(`✓ « ${p.name} » chargé.`)
  }
  const applyProject = (p: SculptProject) => {
    setOrg(p.org); setOrgSmooth(p.orgSmooth); setMainOnly(p.mainOnly)
    setMaterial(p.material as MatKind); setColorA(p.colorA); setColorB(p.colorB ?? p.colorA); setColorC(p.colorC ?? p.colorA); setLamp(p.lamp === true)
    setProjName(p.name)
    if (p.source) { orgSourceRef.current = p.source; setOrgSourceName(p.sourceName ?? 'source du projet') }
    setOrgSourceVer((v) => v + 1)
    setMode('organic')
  }
  const onLoadProjectFile = async (f: File | null) => {
    if (!f) return
    try { applyProject(await projectFromFile(f)); setProjMsg(`✓ « ${f.name} » importé.`) }
    catch (e) { setProjMsg(`Import impossible : ${(e as Error).message}`) }
  }

  const onImport = async (f: File | null) => {
    if (!f) return
    setStatus(`Import de ${f.name}…`)
    try {
      const { data, name, tris } = await importFile(f)
      // Sculpter / Métamorphoser : l'objet prend la place de la pâte. Générative : il devient le corps.
      if (mode !== 'organic') { clayImportRef.current = { data, name: `${name} · ${tris.toLocaleString('fr-FR')} tri` }; return }
      orgSourceRef.current = data
      setOrgSourceName(`${name} · ${tris.toLocaleString('fr-FR')} tri`)
      setOrgSourceVer((v) => v + 1)
      setOrg((o) => ({ ...o, form: 'mesh' })); setMode('organic')
      setStatus(`${name} importé — traité en organique paramétrique.`)
    } catch (e) { setStatus(`Import impossible : ${(e as Error).message}`) }
  }
  // Un scan envoyé par l'atelier Kinect (« Ouvrir dans Sculpture ») : on l'importe à l'ouverture, comme un fichier choisi.
  useEffect(() => { const f = takeScan(); if (f) void onImport(f) }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  const setOrgP = <K extends keyof OrganicParams>(k: K, v: OrganicParams[K]) => setOrg((o) => ({ ...o, [k]: v }))
  /** Une forme mathématique arrive avec ses réglages de départ : les cinq curseurs partagés n'ont pas le même sens d'une forme à l'autre. */
  const pickForm = (f: OrgForm) => setOrg((o) => (isMathForm(f) ? { ...o, form: f, ...MATH_FORMS[f].init, mirror: false } : { ...o, form: f }))
  if (import.meta.env.DEV) (window as unknown as { __sculpt: unknown }).__sculpt = { org, setOrg, orgStats, orgTris, orgBusy }

  const applyLook = (l: OrgLook) => {
    if (l.material) setMaterial(l.material as MatKind)
    if (l.colorA) setColorA(l.colorA)
    if (l.colorB) setColorB(l.colorB)
    if (l.colorC) setColorC(l.colorC)
    if (typeof l.lamp === 'boolean') setLamp(l.lamp)
  }
  const applyPreset = (pr: typeof FIRST) => { setOrg((o) => ({ ...o, ...pr.params })); applyLook({ lamp: false, ...pr.look }) }
  /** Tirage local, sans réseau : une variation cohérente (forme + émail). */
  const surprise = () => {
    const r = textToOrganic('', (Date.now() & 0xffff) || 1)
    setOrg({ ...ORG_DEFAULTS, res: 110, ...r.params }); applyLook({ lamp: false, ...r.look })
    setAiNote('🎲 Variation tirée au hasard (calcul local, sans IA).')
  }

  /** Décrire (et / ou montrer une image) → paramètres. `refine` : la demande modifie la forme
   *  actuelle au lieu d'en créer une autre. Tente le vrai modèle, retombe sur l'interprète
   *  local (toujours disponible : pas de clé, pas de réseau) pour que le bouton ne soit
   *  jamais mort — mais l'interprète local ne lit que le texte, et on le dit. */
  const runAI = async (prompt: string, refine: boolean) => {
    if (!prompt.trim() && !aiImage) { setAiNote('Écris une description ou joins une image de référence.'); return }
    setAiBusy(true); setAiNote('')
    const apply = (params: Partial<OrganicParams>, look: OrgLook) => {
      // affinage : par-dessus la forme actuelle ; sinon une pièce neuve, sans restes de la précédente
      setOrg((o) => (refine ? { ...o, ...params } : { ...ORG_DEFAULTS, relief: 'aucun', mirror: false, res: 110, ...params }))
      applyLook(refine ? look : { lamp: false, ...look })
    }
    let why = 'réseau injoignable'
    try {
      const current = refine ? { params: { ...org, res: undefined, seed: undefined }, look: { material, colorA, colorB, colorC, lamp } } : undefined
      const r = await fetch('/api/organic', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt, image: aiImage ? { media: aiImage.media, data: aiImage.data } : undefined, current }) })
      if (!r.ok) {
        const body = await r.json().catch(() => ({})) as { error?: string }
        why = organicApiError(r.status, body.error)
        throw new Error(why)
      }
      const d = await r.json() as { explain?: string; params?: unknown; look?: unknown }
      const p = sanitiseOrganic(d.params as Partial<OrganicParams>), l = sanitiseLook(d.look)
      if (!Object.keys(p).length && !Object.keys(l).length) { why = 'réponse du modèle inexploitable'; throw new Error(why) }
      apply(p, l)
      setAiNote(`✨ ${d.explain || 'Forme proposée par l\'IA.'}`)
    } catch {
      const local = textToOrganic(prompt, (Date.now() & 0xffff) || 1)
      const blind = aiImage ? ' L\'image n\'a pas été regardée : seul le modèle distant sait le faire.' : ''
      // Distinguer « j'ai compris ta description » de « je n'ai rien reconnu » : présenter du
      // hasard comme une interprétation serait mensonger. Sans mot reconnu on ne touche à rien.
      if (local.matched) { apply(local.params, local.look); setAiNote(`⚙ IA distante indisponible (${why}) — interprété localement : ${local.explain}.${blind}`) }
      else setAiNote(`⚙ IA distante indisponible (${why}), et aucun mot reconnu localement : rien n'a été changé.${blind} Mots compris : ${ORG_AI_HINTS}`)
    } finally { setAiBusy(false) }
  }
  const [tool, setTool] = useState<Tool>('grab')
  const [brushSize, setBrushSize] = useState(0.35)
  const [strength, setStrength] = useState(0.6)
  const [symX, setSymX] = useState(true)
  const [surfPattern, setSurfPattern] = useState<SurfPattern>('none')
  const [texScale, setTexScale] = useState(0.5)
  const [texDepth, setTexDepth] = useState(0.5)
  // metamorphose params
  const [morphStyle, setMorphStyle] = useState<MorphStyle>('fractal')
  const [depth, setDepth] = useState(1)
  const [radial, setRadial] = useState(5)
  const [gridN, setGridN] = useState(2)
  const [turns, setTurns] = useState(2)
  const [mirror, setMirror] = useState(true)
  const [twist, setTwist] = useState(0.6)
  const [spread, setSpread] = useState(0.5)
  const [childScale, setChildScale] = useState(0.55)
  // generative deformers (applied to the replicated geometry)
  const [defTwist, setDefTwist] = useState(0)
  const [defTaper, setDefTaper] = useState(0)
  const [defNoise, setDefNoise] = useState(0)
  const [noiseScale, setNoiseScale] = useState(3)
  const [noiseType, setNoiseType] = useState<NoiseType>('value')
  const [handDrive, setHandDrive] = useState(true)
  // render
  const [colorA, setColorA] = useState(FIRST.look.colorA)
  const [colorB, setColorB] = useState(FIRST.look.colorB)   // métamorphose : 2e couleur ; organique : le relief
  const [colorC, setColorC] = useState(FIRST.look.colorC)   // organique : les creux et l'intérieur
  const [lamp, setLamp] = useState(false)                   // lumière chaude à l'intérieur de la pièce
  const [spin, setSpin] = useState(false)                   // la pièce tourne lentement (présentation, vidéo)
  const [material, setMaterial] = useState<MatKind>(FIRST.look.material as MatKind)
  const [showSkeleton, setShowSkeleton] = useState(true)
  const [bgMode, setBgMode] = useState<'webcam' | 'black' | 'studio'>('studio')
  const [panelOpen, setPanelOpen] = useState(() => window.innerWidth > 700)   // sur téléphone, le panneau couvrirait la scène
  const [tab, setTab] = useState<OrgTab>('idee')                 // onglet du mode Générative
  const [pop, setPop] = useState<null | 'proj' | 'leap'>(null)   // fenêtre volante ouverte
  const [vw, setVw] = useState(() => window.innerWidth)
  useEffect(() => { const f = () => setVw(window.innerWidth); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f) }, [])
  const [recording, setRecording] = useState(false)
  const [status, setStatus] = useState('Initialisation de la caméra et du modèle…')
  const [error, setError] = useState<string | null>(null)

  const paramsRef = useRef({ handsPaused, mode, tool, brushSize, strength, symX, surfPattern, texScale, texDepth, morphStyle, depth, radial, gridN, turns, mirror, twist, spread, childScale, defTwist, defTaper, defNoise, noiseScale, noiseType, handDrive, colorA, colorB, colorC, lamp, spin, material, showSkeleton, bgMode })
  paramsRef.current = { handsPaused, mode, tool, brushSize, strength, symX, surfPattern, texScale, texDepth, morphStyle, depth, radial, gridN, turns, mirror, twist, spread, childScale, defTwist, defTaper, defNoise, noiseScale, noiseType, handDrive, colorA, colorB, colorC, lamp, spin, material, showSkeleton, bgMode }
  const clearTexRef = useRef(false)
  const resetRef = useRef(false), undoRef = useRef(false), redoRef = useRef(false)
  const exportRef = useRef<null | 'stl' | 'glb'>(null)
  const orgGeoRef = useRef<THREE.BufferGeometry | null>(null)   // dernier maillage organique reçu du worker
  const orgShadeRef = useRef<Float32Array | null>(null)          // [hauteur de relief, occlusion] par sommet
  const orgDirtyRef = useRef(false)                              // → à brancher sur le mesh dans la boucle
  const recCtl = useRef<{ start: () => void; stop: () => void } | null>(null)

  // ── Organic module : the field is polygonised in a worker (res 64 ≈ 0.5 s, res 128 ≈ 3.4 s
  //    — inline it would stall the render loop). Jobs are numbered so a superseded result
  //    from a slower, older job can never overwrite a newer mesh. ──
  const orgWorkerRef = useRef<Worker | null>(null)
  const orgJobRef = useRef(0)
  useEffect(() => {
    let w: Worker | null = null
    try { w = new Worker(new URL('./organic.worker.ts', import.meta.url), { type: 'module' }) } catch { w = null }
    orgWorkerRef.current = w
    if (w) w.onmessage = (e: MessageEvent<{ id: number; position?: Float32Array; normal?: Float32Array | null; index?: Uint32Array | null; shade?: Float32Array; tris?: number; stats?: FinishStats; empty?: boolean; error?: string; progress?: number; measure?: { volume: number; capacity: number[] | null }; parts?: { position: Float32Array; normal: Float32Array; index: Uint32Array; volume: number; watertight: boolean }[]; undercut?: number; block?: Box }>) => {
      const d = e.data
      if (d.id < 0) {                                           // le moule
        if (d.id !== moldJobRef.current) return
        if (typeof d.progress === 'number') { setMoldProgress(d.progress); return }
        setMoldBusy(false)
        if (d.error || !d.parts || !d.block) { setMoldMsg(d.error ?? 'Le moule n\'a pas pu être calculé.'); return }
        moldGeoRef.current = d.parts.map((q) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(q.position, 3)); g.setAttribute('normal', new THREE.BufferAttribute(q.normal, 3)); g.setIndex(new THREE.BufferAttribute(q.index, 1)); return g })
        moldDirtyRef.current = true
        setMoldInfo({ n: d.parts.length === 1 ? 1 : 2, parts: d.parts.map((q) => ({ volume: q.volume, watertight: q.watertight })), undercut: d.undercut ?? 0, block: d.block, scale: moldScaleRef.current })
        return
      }
      if (d.id !== orgJobRef.current) return                    // périmé : un job plus récent l'a remplacé
      if (typeof d.progress === 'number') { setOrgProgress(d.progress); return }
      setOrgBusy(false); setOrgProgress(100)
      if (d.error) { setStatus(`Génération organique : ${d.error}`); return }
      if (d.empty || !d.position) { setStatus('Forme vide — réduis les perforations ou l\'épaisseur de coque.'); return }
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.BufferAttribute(d.position, 3))
      if (d.normal) g.setAttribute('normal', new THREE.BufferAttribute(d.normal, 3))
      if (d.index) g.setIndex(new THREE.BufferAttribute(d.index, 1))
      if (!d.normal) g.computeVertexNormals()
      orgGeoRef.current = g; orgShadeRef.current = d.shade ?? null; orgDirtyRef.current = true
      g.computeBoundingBox(); const bb = g.boundingBox!
      setMeasure(d.measure ? { ...d.measure, size: [bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z] } : null)
      setOrgTris(d.tris ?? 0); if (d.stats) setOrgStats(d.stats)
      setStatus(`Forme organique générée — ${(d.tris ?? 0).toLocaleString('fr-FR')} triangles.`)
    }
    return () => { w?.terminate(); orgWorkerRef.current = null }
  }, [])
  useEffect(() => {
    if (mode !== 'organic') return
    const w = orgWorkerRef.current
    if (!w) { setStatus('Worker indisponible — génération organique impossible.'); return }
    setOrgBusy(true); setOrgProgress(0)
    dropMold()                                                  // un moule ne vaut que pour la pièce qu'il entoure
    const t = setTimeout(() => { const id = ++orgJobRef.current; w.postMessage({ id, params: org, smooth: orgSmooth, mainOnly, source: org.form === 'mesh' ? orgSourceRef.current : null }) }, 200)
    return () => clearTimeout(t)
  }, [org, orgSmooth, mode, orgSourceVer, mainOnly])

  useEffect(() => {
    const video = videoRef.current!, mount = mountRef.current!, overlay = overlayRef.current!
    const octx = overlay.getContext('2d')!
    let landmarker: GestureRecognizer | null = null, stream: MediaStream | null = null
    let rafId = 0, running = true
    const clock = handClock(); autoConnectLeap()

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(50, 1, 0.01, 100)
    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true })
    renderer.setClearColor(0x000000, 0); renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap
    mount.appendChild(renderer.domElement); renderer.domElement.style.cssText = 'position:absolute;inset:0;width:100vw;height:100vh;'
    const hemiL = new THREE.HemisphereLight(0xffffff, 0x223044, 0.85); scene.add(hemiL)
    const keyL = new THREE.DirectionalLight(0xffffff, 1.15); keyL.position.set(2, 3, 2.5); scene.add(keyL)
    // Ombres portées : c'est ce qui creuse les perforations et détache chaque élément du corps.
    keyL.castShadow = true; keyL.shadow.mapSize.set(2048, 2048); keyL.shadow.bias = -0.0004; keyL.shadow.normalBias = 0.02
    { const c = keyL.shadow.camera; c.left = -1.7; c.right = 1.7; c.top = 1.7; c.bottom = -1.7; c.near = 0.5; c.far = 12; c.updateProjectionMatrix() }
    // Lumière intérieure (mode « lampe ») : placée au cœur, elle n'éclaire que les parois
    // tournées vers elle — l'intérieur, vu à travers les ouvertures.
    // Elle porte des ombres : sans elles, elle traverserait la paroi et éclairerait aussi
    // les faces extérieures tournées vers le centre (le dessous d'un col évasé).
    const lampL = new THREE.PointLight(0xffc27a, 0, 5, 1.4); lampL.castShadow = true; lampL.shadow.mapSize.set(512, 512); lampL.shadow.bias = -0.004; lampL.shadow.camera.near = 0.02; lampL.visible = false; scene.add(lampL)
    const rimL = new THREE.DirectionalLight(0x88bbff, 0.5); rimL.position.set(-2, 1, -2); scene.add(rimL)

    // ── Deformable clay blob : icosphere WELDED into an indexed geometry (shared vertices)
    // so deforming a vertex moves the whole surface continuously (no cracks). ──
    // The sculptable geometry is SWAPPABLE : it starts as an icosphere, but a form generated
    // by the organic module can be adopted in its place (« Sculpter cette forme »), so the
    // hand/mouse tools work on generated shapes too. installSculptGeo() rebuilds everything
    // that is indexed by vertex (rest pose, UVs, adjacency) for whatever mesh it is handed.
    let geo!: THREE.BufferGeometry, posAttr!: THREE.BufferAttribute, V = 0
    let rest!: Float32Array, adj: number[][] = []
    const installSculptGeo = (src: THREE.BufferGeometry) => {
      const g = src.getIndex() ? src : mergeVertices(src)
      g.computeVertexNormals()
      geo = g
      posAttr = g.getAttribute('position') as THREE.BufferAttribute
      V = posAttr.count
      rest = new Float32Array(posAttr.array as Float32Array)   // pose de repos (pour « remise à zéro »)
      // Equirectangular UV from the rest directions (fixed → the texture sticks to the
      // surface as it's sculpted). Drives the bump map for carved surface texture.
      const uv = new Float32Array(V * 2)
      for (let i = 0; i < V; i++) { const x = rest[i * 3], y = rest[i * 3 + 1], z = rest[i * 3 + 2], l = Math.max(1e-4, Math.hypot(x, y, z)); uv[i * 2] = Math.atan2(z, x) / (Math.PI * 2) + 0.5; uv[i * 2 + 1] = 1 - Math.acos(clamp(-1, 1, y / l)) / Math.PI }
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
      // adjacency for the smooth tool
      adj = Array.from({ length: V }, () => [] as number[])
      const idx = g.getIndex()
      if (idx) { const a = idx.array as ArrayLike<number>; for (let i = 0; i < a.length; i += 3) { const t = [a[i], a[i + 1], a[i + 2]]; for (let j = 0; j < 3; j++) { const x = t[j], y = t[(j + 1) % 3]; if (!adj[x].includes(y)) adj[x].push(y) } } }
    }
    installSculptGeo(mergeVertices(new THREE.IcosahedronGeometry(1, SUBDIV)))
    // Bump canvas : the carved-relief height map (grey 128 = flat, darker = recessed).
    // Filled procedurally by the global surface finish AND painted locally by the hand tools.
    const BW = 2048, BH = 1024
    const bumpCanvas = document.createElement('canvas'); bumpCanvas.width = BW; bumpCanvas.height = BH
    const bctx = bumpCanvas.getContext('2d')!; bctx.fillStyle = '#808080'; bctx.fillRect(0, 0, BW, BH)
    const bumpTex = new THREE.CanvasTexture(bumpCanvas); bumpTex.wrapS = THREE.RepeatWrapping; bumpTex.wrapT = THREE.ClampToEdgeWrapping
    const clayMat = new THREE.MeshStandardMaterial({ color: new THREE.Color('#c8794a'), roughness: 0.85, metalness: 0, flatShading: false, bumpMap: bumpTex, bumpScale: 1, displacementMap: bumpTex, displacementScale: 0, displacementBias: 0 })
    const blob = new THREE.Mesh(geo, clayMat); blob.frustumCulled = false; scene.add(blob)

    // ── Organic-parametric mesh (mode « organique ») : geometry arrives from the worker.
    // Gets its own PMREM environment so glossy glaze / chrome actually reflect something. ──
    const pmrem = new THREE.PMREMGenerator(renderer); let envTex: THREE.Texture | null = null
    try { envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture } catch { envTex = null }
    // La pâte et les copies reflètent le même décor : sans lui un chrome est noir.
    clayMat.envMap = envTex; clayMat.envMapIntensity = 0.3
    const orgMat = new THREE.MeshPhysicalMaterial({ color: new THREE.Color('#ffffff'), vertexColors: true, roughness: 0.3, metalness: 0.1, clearcoat: 0.8, clearcoatRoughness: 0.16, side: THREE.DoubleSide, envMap: envTex, envMapIntensity: 1.1 })
    const orgMesh = new THREE.Mesh(new THREE.BufferGeometry(), orgMat); orgMesh.frustumCulled = false; orgMesh.visible = false; scene.add(orgMesh)
    orgMesh.castShadow = true; orgMesh.receiveShadow = true
    // Sol invisible qui ne montre que l'ombre : la pièce est posée, pas flottante.
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), new THREE.ShadowMaterial({ opacity: 0.26 }))
    ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; ground.visible = false; scene.add(ground)
    const cPal = [new THREE.Color(), new THREE.Color(), new THREE.Color()]
    // Le moule : ses parties suivent la pièce (rotation, visibilité) et s'en écartent pour la montrer.
    const moldGroup = new THREE.Group(); orgMesh.add(moldGroup)
    const moldMat = new THREE.MeshStandardMaterial({ color: new THREE.Color('#f6f2ea'), roughness: 0.9, metalness: 0, side: THREE.DoubleSide, envMap: envTex, envMapIntensity: 0.9 })
    let palSig = ''

    // ── Surface texture painting (bump canvas) ──
    const mkRng = (seed: number) => { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 } }
    const paintGlobal = (pattern: SurfPattern, scaleN: number) => {
      bctx.fillStyle = '#808080'; bctx.fillRect(0, 0, BW, BH)
      if (pattern === 'none') { bumpTex.needsUpdate = true; return }
      const rng = mkRng(1337)
      const density = 0.4 + scaleN * 1.6   // feature frequency
      if (pattern === 'cells') {
        const nx = Math.round(14 * density), ny = Math.round(7 * density)
        for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
          const cx = (i + 0.5 + (rng() - 0.5) * 0.6) / nx * BW, cy = (j + 0.5 + (rng() - 0.5) * 0.6) / ny * BH
          const rx = BW / nx * (0.34 + rng() * 0.12), ry = BH / ny * (0.34 + rng() * 0.12)
          bctx.save(); bctx.translate(cx, cy); bctx.rotate(rng() * Math.PI)
          const g = bctx.createRadialGradient(0, 0, 0, 0, 0, Math.max(rx, ry)); g.addColorStop(0, '#a8a8a8'); g.addColorStop(0.75, '#8a8a8a'); g.addColorStop(1, '#4a4a4a')
          bctx.fillStyle = g; bctx.beginPath(); bctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2); bctx.fill(); bctx.restore()
        }
      } else if (pattern === 'stipple') {
        const n = Math.round(9000 * density)
        for (let k = 0; k < n; k++) { const x = rng() * BW, y = rng() * BH, r = 1.5 + rng() * 2.5; bctx.fillStyle = 'rgba(40,40,40,0.7)'; bctx.beginPath(); bctx.arc(x, y, r, 0, Math.PI * 2); bctx.fill() }
      } else if (pattern === 'scales') {
        const cols = Math.round(20 * density), rows = Math.round(14 * density), sw = BW / cols, sh = BH / rows
        for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) { const cx = i * sw + (j % 2 ? sw / 2 : 0), cy = j * sh; bctx.strokeStyle = '#5a5a5a'; bctx.lineWidth = 3; bctx.beginPath(); bctx.arc(cx, cy, sw * 0.55, 0.15 * Math.PI, 0.85 * Math.PI); bctx.stroke(); bctx.strokeStyle = '#a0a0a0'; bctx.lineWidth = 2; bctx.beginPath(); bctx.arc(cx, cy - 2, sw * 0.5, 0.2 * Math.PI, 0.8 * Math.PI); bctx.stroke() }
      } else if (pattern === 'ridges') {
        const lines = Math.round(28 * density)
        for (let j = 0; j < lines; j++) { const y0 = (j / lines) * BH; bctx.strokeStyle = j % 2 ? '#5a5a5a' : '#a0a0a0'; bctx.lineWidth = BH / lines * 0.4; bctx.beginPath(); for (let x = 0; x <= BW; x += 12) { const yy = y0 + Math.sin(x / BW * Math.PI * 6 + j) * (BH / lines * 0.3); x === 0 ? bctx.moveTo(x, yy) : bctx.lineTo(x, yy) } bctx.stroke() }
      }
      bumpTex.needsUpdate = true
    }
    // Stamp a hand texture-tool mark at a UV location.
    let stampSeed = 1
    const stampTexture = (u: number, vv: number, tool: Tool, sizeN: number, dir: { x: number; y: number } | null) => {
      const px = ((u % 1) + 1) % 1 * BW, py = clamp(0, 1, 1 - vv) * BH
      const rad = 8 + sizeN * 90
      const rng = mkRng(stampSeed++)
      if (tool === 'stipple') { const n = 6 + Math.floor(sizeN * 40); for (let k = 0; k < n; k++) { const a = rng() * Math.PI * 2, r = rng() * rad, x = px + Math.cos(a) * r, y = py + Math.sin(a) * r, dr = 1.5 + rng() * 2.5; bctx.fillStyle = 'rgba(30,30,30,0.85)'; bctx.beginPath(); bctx.arc(x, y, dr, 0, Math.PI * 2); bctx.fill() } }
      else if (tool === 'cells') { bctx.save(); bctx.translate(px, py); const g = bctx.createRadialGradient(0, 0, 0, 0, 0, rad); g.addColorStop(0, 'rgba(60,60,60,0.9)'); g.addColorStop(0.7, 'rgba(90,90,90,0.6)'); g.addColorStop(1, 'rgba(128,128,128,0)'); bctx.fillStyle = g; bctx.beginPath(); bctx.ellipse(0, 0, rad, rad * (0.7 + rng() * 0.5), rng() * Math.PI, 0, Math.PI * 2); bctx.fill(); bctx.restore() }
      else if (tool === 'groove') { bctx.strokeStyle = 'rgba(40,40,40,0.8)'; bctx.lineWidth = Math.max(3, rad * 0.35); bctx.lineCap = 'round'; const dx = (dir?.x ?? 1), dy = (dir?.y ?? 0), dl = Math.max(1e-3, Math.hypot(dx, dy)); bctx.beginPath(); bctx.moveTo(px - dx / dl * rad, py - dy / dl * rad); bctx.lineTo(px + dx / dl * rad, py + dy / dl * rad); bctx.stroke() }
      bumpTex.needsUpdate = true
    }

    // Metamorphose instances (share the blob geometry so they reflect the sculpt live).
    // Pas de vertexColors : la géométrie n'a pas d'attribut de couleur, il vaudrait zéro et tout
    // serait noir. La couleur de chaque copie vient de instanceColor, qui s'applique sans lui.
    const instMat = new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.2, side: THREE.DoubleSide, envMap: envTex, envMapIntensity: 0.3, bumpMap: bumpTex, bumpScale: 0.6, displacementMap: bumpTex, displacementScale: 0, displacementBias: 0 })
    // Une copie en miroir a ses faces retournées : le shader la prenait pour une face arrière
    // et inversait sa normale, elle s'affichait presque noire. On lui dit que c'est un miroir.
    instMat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vMir;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n#ifdef USE_INSTANCING\nvMir = determinant( mat3( instanceMatrix ) ) < 0.0 ? - 1.0 : 1.0;\n#else\nvMir = 1.0;\n#endif')
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vMir;')
        .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '( gl_FrontFacing ? 1.0 : - 1.0 ) * vMir'))
    }
    // warpGeo : a deformed copy of the sculpted blob (generative deformers applied) used for
    // the metamorphose instances — keeps the editable blob geometry untouched.
    let warpGeo = geo.clone()
    const inst = new THREE.InstancedMesh(warpGeo, instMat, MCAP)
    inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage); inst.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MCAP * 3), 3)
    inst.count = 0; inst.frustumCulled = false; inst.visible = false; scene.add(inst)

    // Camera orbit
    const target = new THREE.Vector3(0, 0, 0)
    let camDist = 3.4, camAz = 0.3, camPolar = 1.25
    const applyCam = () => { const sp = Math.sin(camPolar), cp = Math.cos(camPolar); camera.position.set(target.x + camDist * sp * Math.sin(camAz), target.y + camDist * cp, target.z + camDist * sp * Math.cos(camAz)); camera.lookAt(target) }
    applyCam()
    const resize = () => { const w = window.innerWidth, h = window.innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); overlay.width = w; overlay.height = h }
    resize(); window.addEventListener('resize', resize)
    // Souris + tactile — sculpter SANS webcam. 1 doigt / clic gauche = sculpter (le pointeur
    // est injecté comme « main » d'index 2 dans le loop) ; clic droit / 2 doigts = orbite +
    // pinch-zoom. Molette = zoom.
    let ptrDown = false; const ptrNDC = { x: 0, y: 0 }
    const el = renderer.domElement
    const ptrs = new Map<number, { x: number; y: number }>()
    let orbitDrag = false, lastX = 0, lastY = 0, pinchD = 0
    const toNDC = (e: PointerEvent) => { ptrNDC.x = (e.clientX / window.innerWidth) * 2 - 1; ptrNDC.y = -((e.clientY / window.innerHeight) * 2 - 1) }
    const onDown = (e: PointerEvent) => { el.setPointerCapture?.(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (ptrs.size === 2) { const q = [...ptrs.values()]; pinchD = Math.hypot(q[0].x - q[1].x, q[0].y - q[1].y); lastX = (q[0].x + q[1].x) / 2; lastY = (q[0].y + q[1].y) / 2; ptrDown = false; orbitDrag = false; return }
      if ((e.pointerType === 'mouse' && e.button === 2) || paramsRef.current.mode !== 'sculpt') { orbitDrag = true; lastX = e.clientX; lastY = e.clientY } else { toNDC(e); ptrDown = true } }
    const onMove = (e: PointerEvent) => { if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (ptrs.size >= 2) { const q = [...ptrs.values()]; const d = Math.hypot(q[0].x - q[1].x, q[0].y - q[1].y); const mx = (q[0].x + q[1].x) / 2, my = (q[0].y + q[1].y) / 2; if (pinchD > 0) camDist = clamp(2, 9, camDist * (pinchD / Math.max(1, d))); camAz -= (mx - lastX) * 0.006; camPolar = clamp(0.2, 1.6, camPolar - (my - lastY) * 0.006); pinchD = d; lastX = mx; lastY = my; return }
      if (orbitDrag) { camAz -= (e.clientX - lastX) * 0.006; camPolar = clamp(0.2, 1.6, camPolar - (e.clientY - lastY) * 0.006); lastX = e.clientX; lastY = e.clientY } else if (ptrDown) toNDC(e) }
    const onUp = (e: PointerEvent) => { ptrs.delete(e.pointerId); if (ptrs.size < 2) pinchD = 0; if (ptrs.size === 0) { orbitDrag = false; ptrDown = false } }
    const onWheel = (e: WheelEvent) => { camDist = clamp(2, 9, camDist + e.deltaY * 0.003) }
    el.addEventListener('pointerdown', onDown); el.addEventListener('pointermove', onMove); el.addEventListener('pointerup', onUp); el.addEventListener('pointercancel', onUp); el.addEventListener('wheel', onWheel, { passive: true }); el.addEventListener('contextmenu', (ev) => ev.preventDefault())

    const raycaster = new THREE.Raycaster()
    const v2 = new THREE.Vector2(), tmp = new THREE.Vector3(), fwd = new THREE.Vector3()
    const rayToMesh = (nx: number, ny: number) => { v2.set(nx, ny); raycaster.setFromCamera(v2, camera); const h = raycaster.intersectObject(blob, false); return h[0] ?? null }
    const _plane = new THREE.Plane()
    const rayToPlane = (nx: number, ny: number, pl: THREE.Plane) => { v2.set(nx, ny); raycaster.setFromCamera(v2, camera); return raycaster.ray.intersectPlane(pl, new THREE.Vector3()) }

    let skelHands: { x: number; y: number }[][] = []

    // ── Undo / redo (position snapshots) ──
    let past: Float32Array[] = [], future: Float32Array[] = []
    const pushHistory = () => { past.push(new Float32Array(posAttr.array as Float32Array)); if (past.length > 30) past.shift(); future = [] }
    const restore = (s: Float32Array) => { (posAttr.array as Float32Array).set(s); posAttr.needsUpdate = true; geo.computeVertexNormals() }

    // Apply a brush at a world point. `delta` used by grab (drag). Returns nothing.
    const grabSets = new Map<number, { i: number; f: number }[]>()   // per-hand sticky grab set
    const grabPlane = new Map<number, THREE.Plane>(), grabLast = new Map<number, THREE.Vector3>()
    const applyBrush = (center: THREE.Vector3, hand: number, tool: Tool, radius: number, str: number, deltaV: THREE.Vector3 | null, mirrorX: boolean) => {
      const arr = posAttr.array as Float32Array
      const nrm = geo.getAttribute('normal').array as Float32Array
      const doOne = (cx: number, cy: number, cz: number, dx: number, dy: number, dz: number, gset: { i: number; f: number }[] | null) => {
        if (tool === 'grab' && gset) { for (const g of gset) { arr[g.i * 3] += dx * g.f; arr[g.i * 3 + 1] += dy * g.f; arr[g.i * 3 + 2] += dz * g.f }; return }
        const r2 = radius * radius
        for (let i = 0; i < V; i++) {
          const px = arr[i * 3], py = arr[i * 3 + 1], pz = arr[i * 3 + 2]
          const ex = px - cx, ey = py - cy, ez = pz - cz, d2 = ex * ex + ey * ey + ez * ez
          if (d2 > r2) continue
          const t = Math.sqrt(d2) / radius, f = (1 - t) * (1 - t) * str
          if (tool === 'push') { arr[i * 3] -= nrm[i * 3] * radius * 0.6 * f; arr[i * 3 + 1] -= nrm[i * 3 + 1] * radius * 0.6 * f; arr[i * 3 + 2] -= nrm[i * 3 + 2] * radius * 0.6 * f }
          else if (tool === 'inflate') { arr[i * 3] += nrm[i * 3] * radius * 0.6 * f; arr[i * 3 + 1] += nrm[i * 3 + 1] * radius * 0.6 * f; arr[i * 3 + 2] += nrm[i * 3 + 2] * radius * 0.6 * f }
          else if (tool === 'pinch') { arr[i * 3] += (cx - px) * 0.5 * f; arr[i * 3 + 1] += (cy - py) * 0.5 * f; arr[i * 3 + 2] += (cz - pz) * 0.5 * f }
          else if (tool === 'smooth') { const nb = adj[i]; if (nb.length) { let ax = 0, ay = 0, az = 0; for (const j of nb) { ax += arr[j * 3]; ay += arr[j * 3 + 1]; az += arr[j * 3 + 2] } ax /= nb.length; ay /= nb.length; az /= nb.length; arr[i * 3] += (ax - px) * f; arr[i * 3 + 1] += (ay - py) * f; arr[i * 3 + 2] += (az - pz) * f } }
        }
      }
      const gset = tool === 'grab' ? (grabSets.get(hand) ?? null) : null
      const dx = deltaV?.x ?? 0, dy = deltaV?.y ?? 0, dz = deltaV?.z ?? 0
      doOne(center.x, center.y, center.z, dx, dy, dz, gset)
      if (mirrorX) { const gm = tool === 'grab' ? (grabSets.get(hand + 100) ?? null) : null; doOne(-center.x, center.y, center.z, -dx, dy, dz, gm) }
    }

    // ── Metamorphose : replicate + deform the sculpted blob ──
    const cA = new THREE.Color(), cB = new THREE.Color(), cTmp = new THREE.Color()
    const _rk = new THREE.Matrix4(), _mir = new THREE.Matrix4().makeScale(-1, 1, 1)
    let lastSig = '', capNote = ''
    // La pâte change de maillage (objet importé, pièce générée adoptée, boule neuve) : tout ce
    // qui est rangé par sommet repart de zéro — l'historique, et la copie déformée que les
    // instances de la métamorphose affichent (elle gardait sinon l'ancienne topologie).
    let foreign = false
    const swapClay = (src: THREE.BufferGeometry, isForeign: boolean) => {
      const old = blob.geometry
      installSculptGeo(src)
      blob.geometry = geo
      if (old !== geo) old.dispose()
      past.length = 0; future = []
      warpGeo.dispose(); warpGeo = geo.clone(); inst.geometry = warpGeo
      lastSig = ''; foreign = isForeign
    }
    // Generative deformers baked into warpGeo (twist around Y, taper, 3D-noise displacement).
    const buildWarp = (dTwist: number, dTaper: number, dNoise: number, nScale: number, nType: NoiseType) => {
      const src = geo.getAttribute('position').array as Float32Array
      const nrm = geo.getAttribute('normal').array as Float32Array
      const dst = warpGeo.getAttribute('position').array as Float32Array
      for (let i = 0; i < V; i++) {
        let x = src[i * 3], y = src[i * 3 + 1], z = src[i * 3 + 2]
        if (dTwist) { const a = dTwist * y, c = Math.cos(a), s = Math.sin(a), xr = x * c - z * s, zr = x * s + z * c; x = xr; z = zr }
        if (dTaper) { const tf = clamp(0.05, 2, 1 - dTaper * (y * 0.5)); x *= tf; z *= tf }
        if (dNoise) { const n = dNoise * noiseField(nType, x * nScale + 11, y * nScale + 3, z * nScale + 7); x += nrm[i * 3] * n; y += nrm[i * 3 + 1] * n; z += nrm[i * 3 + 2] * n }
        dst[i * 3] = x; dst[i * 3 + 1] = y; dst[i * 3 + 2] = z
      }
      warpGeo.getAttribute('position').needsUpdate = true; warpGeo.computeVertexNormals(); warpGeo.computeBoundingSphere()
    }
    // Placement of the copies : the "style" arranges instances (fractal / grid / radial / spiral).
    const placement = (p: typeof paramsRef.current, tw: number, sp: number, cs: number): { mat: THREE.Matrix4; d: number }[] => {
      const out: { mat: THREE.Matrix4; d: number }[] = []
      if (p.morphStyle === 'grid') {
        const n = clamp(0, 4, Math.round(p.gridN)), step = 1.4 + sp * 1.6
        for (let ix = -n; ix <= n; ix++) for (let iy = -n; iy <= n; iy++) for (let iz = -n; iz <= n; iz++) {
          if (out.length >= MCAP) break
          const jitter = 0.12 * sp
          const mm = new THREE.Matrix4().makeTranslation(ix * step + noise3(ix, iy, iz) * jitter, iy * step, iz * step + noise3(iz, ix, iy) * jitter)
          mm.multiply(new THREE.Matrix4().makeRotationY(tw * (ix + iz))); mm.multiply(new THREE.Matrix4().makeScale(cs + 0.35, cs + 0.35, cs + 0.35))
          out.push({ mat: mm, d: (Math.abs(ix) + Math.abs(iy) + Math.abs(iz)) / (3 * (n + 0.5)) * 4 })
        }
      } else if (p.morphStyle === 'radial') {
        const N = Math.max(1, Math.round(p.radial)), rings = clamp(1, 4, Math.round(p.depth)), rad = 1 + sp * 2
        for (let r = 0; r < rings; r++) for (let k = 0; k < N; k++) {
          if (out.length >= MCAP) break
          const a = (k / N) * Math.PI * 2 + r * 0.4, rr = rad * (1 - r * 0.18)
          const mm = new THREE.Matrix4().makeTranslation(Math.cos(a) * rr, r * (0.6 + sp) - rings * 0.3, Math.sin(a) * rr)
          mm.multiply(new THREE.Matrix4().makeRotationY(-a + tw)); mm.multiply(new THREE.Matrix4().makeScale(cs + 0.3, cs + 0.3, cs + 0.3))
          out.push({ mat: mm, d: r / rings * 4 })
        }
      } else if (p.morphStyle === 'spiral') {
        const total = clamp(6, MCAP, Math.round(p.radial * 12)), tn = clamp(0.5, 6, p.turns), rad = 1 + sp * 1.5
        for (let i = 0; i < total; i++) {
          const t = i / total, a = t * tn * Math.PI * 2, rr = rad * (0.2 + t * 0.8)
          const mm = new THREE.Matrix4().makeTranslation(Math.cos(a) * rr, (t - 0.5) * (2 + sp * 2), Math.sin(a) * rr)
          mm.multiply(new THREE.Matrix4().makeRotationY(-a + tw)); mm.multiply(new THREE.Matrix4().makeScale((cs + 0.3) * (1 - t * 0.4), (cs + 0.3) * (1 - t * 0.4), (cs + 0.3) * (1 - t * 0.4)))
          out.push({ mat: mm, d: t * 4 })
        }
      } else {
        // fractal (IFS)
        const N = Math.max(1, Math.round(p.radial)), symCopies = N * (p.mirror ? 2 : 1), maxNodes = Math.max(2, Math.floor(MCAP / symCopies))
        const maps: THREE.Matrix4[] = []
        for (let m = 0; m < 2; m++) { const a = m * Math.PI + tw; const mm = new THREE.Matrix4(); mm.multiply(new THREE.Matrix4().makeTranslation(Math.cos(a) * sp, sp * 0.6, Math.sin(a) * sp)).multiply(new THREE.Matrix4().makeRotationY(tw + a)).multiply(new THREE.Matrix4().makeScale(cs, cs, cs)); maps.push(mm) }
        const nodes = grow(maps, clamp(1, 4, Math.round(p.depth)), maxNodes)
        for (const node of nodes) for (let k = 0; k < N; k++) { _rk.makeRotationY((k / N) * Math.PI * 2); out.push({ mat: new THREE.Matrix4().multiplyMatrices(_rk, node.mat), d: node.d }); if (out.length >= MCAP) return out }
      }
      return out
    }
    const regenMorph = (p: typeof paramsRef.current, tw: number, sp: number, cs: number) => {
      buildWarp(p.defTwist, p.defTaper, p.defNoise, p.noiseScale, p.noiseType)
      const nodes = placement(p, tw, sp, cs)
      cA.set(p.colorA); cB.set(p.colorB)
      const bb = new THREE.Box3(), pv = new THREE.Vector3(), maxD = Math.max(1, p.morphStyle === 'fractal' ? p.depth : 4)
      // Un objet importé peut peser 30 000 triangles : 800 copies ne s'afficheraient plus.
      const tris = (warpGeo.getIndex()?.count ?? warpGeo.getAttribute('position').count) / 3
      const cap = Math.max(12, Math.min(MCAP, Math.floor(MORPH_TRIS / Math.max(1, tris))))
      const wanted = nodes.length * (p.mirror && p.morphStyle !== 'grid' ? 2 : 1)
      const note = wanted > cap && cap < MCAP ? `Objet lourd (${Math.round(tris).toLocaleString('fr-FR')} triangles) : ${cap} copies affichées sur ${wanted}.` : ''
      if (note !== capNote) { capNote = note; if (note) setStatus(note) }
      let idx = 0
      for (const node of nodes) {
        const variants = p.mirror && p.morphStyle !== 'grid' ? [node.mat, new THREE.Matrix4().multiplyMatrices(_mir, node.mat)] : [node.mat]
        for (const mm of variants) { if (idx >= cap) break; inst.setMatrixAt(idx, mm); cTmp.copy(cA).lerp(cB, clamp(0, 1, node.d / maxD)); inst.setColorAt(idx, cTmp); pv.setFromMatrixPosition(mm); bb.expandByPoint(pv); idx++ }
        if (idx >= cap) break
      }
      inst.count = idx; inst.instanceMatrix.needsUpdate = true; if (inst.instanceColor) inst.instanceColor.needsUpdate = true
      if (idx > 0) { const c = bb.getCenter(new THREE.Vector3()), sz = bb.getSize(new THREE.Vector3()); const ext = Math.max(sz.x, sz.y, sz.z, 1); const sc = 3.4 / (ext + 1.6); inst.scale.setScalar(sc); inst.position.set(-c.x * sc, -c.y * sc, -c.z * sc) }
    }

    const doExport = (fmt: 'stl' | 'glb') => {
      const p = paramsRef.current
      let merged: THREE.BufferGeometry | null
      if (p.mode === 'organic') { const og = orgMesh.geometry; merged = og.getAttribute('position')?.count ? og.clone() : null; if (!merged) { setStatus('Rien à exporter — génère d\'abord une forme.'); return } }
      else if (p.mode === 'morph' && inst.count > 0) { const geoms: THREE.BufferGeometry[] = []; const m4 = new THREE.Matrix4(); const wt = (warpGeo.getIndex()?.count ?? warpGeo.getAttribute('position').count) / 3; const n = Math.min(inst.count, 400, Math.max(1, Math.floor(3_000_000 / Math.max(1, wt)))); for (let i = 0; i < n; i++) { inst.getMatrixAt(i, m4); const g = warpGeo.clone().applyMatrix4(m4); geoms.push(g) } merged = mergeGeometries(geoms, false); geoms.forEach((g) => g.dispose()) }
      else merged = geo.clone()
      if (!merged) { setStatus('Export impossible.'); return }
      // Pièce générée : le fichier sort en millimètres, à la taille à façonner (retrait compensé).
      if (fmt === 'stl' && p.mode === 'organic') { const k = fabRef.current.scale; merged.scale(k, k, k) }
      if (fmt === 'stl') { const stl = new STLExporter().parse(new THREE.Mesh(merged, new THREE.MeshStandardMaterial()), { binary: false }); downloadBlob(new Blob([stl], { type: 'model/stl' }), `sculpt-${Date.now()}.stl`); merged.dispose(); setStatus('Export STL.') }
      else { const g = new THREE.Group(); const glazed = p.mode === 'organic' && !!merged.getAttribute('color'); g.add(new THREE.Mesh(merged, new THREE.MeshStandardMaterial({ color: new THREE.Color(glazed ? '#ffffff' : p.colorA), vertexColors: glazed, roughness: 0.8, side: THREE.DoubleSide }))); new GLTFExporter().parse(g, (res) => { downloadBlob(new Blob([res as ArrayBuffer], { type: 'model/gltf-binary' }), `sculpt-${Date.now()}.glb`); merged!.dispose() }, () => setStatus('Échec GLB.'), { binary: true }); setStatus('Export GLB.') }
    }

    // ── Recording ──
    let recCanvas: HTMLCanvasElement | null = null, recCtx: CanvasRenderingContext2D | null = null
    let recorder: MediaRecorder | null = null, recChunks: Blob[] = [], recActive = false
    const startRec = () => {
      if (recActive) return
      recCanvas = document.createElement('canvas'); recCanvas.width = overlay.width; recCanvas.height = overlay.height; recCtx = recCanvas.getContext('2d')
      const st = recCanvas.captureStream(30); const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm'
      recChunks = []; recorder = new MediaRecorder(st, { mimeType: mime, videoBitsPerSecond: 12_000_000 })
      recorder.ondataavailable = (e) => { if (e.data.size) recChunks.push(e.data) }
      recorder.onstop = () => { downloadBlob(new Blob(recChunks, { type: 'video/webm' }), `sculpt-${Date.now()}.webm`); recChunks = []; setStatus('Vidéo enregistrée (WebM).') }
      recorder.start(); recActive = true; setRecording(true); setStatus('● Enregistrement…')
    }
    const stopRec = () => { if (recActive && recorder) { recorder.stop(); recActive = false; setRecording(false) } }
    recCtl.current = { start: startRec, stop: stopRec }

    // per-hand engagement state (for grab & stroke undo)
    const engaged = [false, false]; const texLast: ({ x: number; y: number } | null)[] = [null, null]; let anySculpt = false, wasSculpt = false
    let lastT = performance.now(), spinT = 0, geoDirty = false, lastTexSig = ''
    const smx = { tw: twist, sp: spread, cs: childScale }
    const loop = () => {
      if (!running) return
      const p = paramsRef.current
      const nowT = performance.now(), dt = clamp(0.001, 0.05, (nowT - lastT) / 1000); lastT = nowT
      if (exportRef.current) { doExport(exportRef.current); exportRef.current = null }
      if (resetRef.current) { resetRef.current = false; if (foreign) { swapClay(mergeVertices(new THREE.IcosahedronGeometry(1, SUBDIV)), false); setClayName(''); setStatus('Boule de pâte neuve.') } else { pushHistory(); (posAttr.array as Float32Array).set(rest); posAttr.needsUpdate = true; geo.computeVertexNormals(); setStatus('Boule de pâte réinitialisée.') } }
      if (undoRef.current) { undoRef.current = false; if (past.length) { future.push(new Float32Array(posAttr.array as Float32Array)); restore(past.pop()!); setStatus('↶ Annulé.') } else setStatus('Rien à annuler.') }
      if (redoRef.current) { redoRef.current = false; if (future.length) { past.push(new Float32Array(posAttr.array as Float32Array)); restore(future.pop()!); setStatus('↷ Refait.') } else setStatus('Rien à refaire.') }
      { const m = MATERIALS.find((x) => x.kind === p.material)!; clayMat.metalness = m.metal; clayMat.roughness = m.rough; clayMat.color.set(p.colorA); clayMat.envMapIntensity = m.metal > 0.2 ? 1.1 : 0.3 }
      // Reinforced texture : stronger bump (fine shading) + real geometry displacement
      // (silhouette relief), both driven by the depth slider. displacementBias centres the
      // grey (128) canvas so flat areas don't inflate.
      const disp = p.surfPattern === 'none' ? 0 : p.texDepth * 0.35
      clayMat.bumpScale = p.texDepth * 3.0; clayMat.displacementScale = disp; clayMat.displacementBias = -disp * 0.5
      instMat.bumpScale = p.texDepth * 1.8; instMat.displacementScale = disp * 0.7; instMat.displacementBias = -disp * 0.35
      if (clearTexRef.current) { clearTexRef.current = false; bctx.fillStyle = '#808080'; bctx.fillRect(0, 0, BW, BH); bumpTex.needsUpdate = true; lastTexSig = 'cleared'; setStatus('Texture effacée.') }
      { const tsig = `${p.surfPattern}|${p.texScale.toFixed(2)}`; if (tsig !== lastTexSig) { paintGlobal(p.surfPattern, p.texScale); lastTexSig = tsig } }
      blob.visible = p.mode === 'sculpt'; inst.visible = p.mode === 'morph'; orgMesh.visible = p.mode === 'organic'
      // Pick up a freshly generated organic mesh (built off-thread) and drive its finish.
      if (orgDirtyRef.current && orgGeoRef.current) {
        orgDirtyRef.current = false
        const old = orgMesh.geometry; orgMesh.geometry = orgGeoRef.current; old.dispose()
        orgMesh.geometry.computeBoundingBox()
        const bb = orgMesh.geometry.boundingBox!
        ground.position.y = bb.min.y - 0.004; lampL.position.set(0, (bb.min.y + bb.max.y) / 2, 0)
        palSig = ''
      }
      if (moldDirtyRef.current) {
        moldDirtyRef.current = false
        for (const c of [...moldGroup.children]) { moldGroup.remove(c); (c as THREE.Mesh).geometry.dispose() }
        for (const g of moldGeoRef.current) { const m = new THREE.Mesh(g, moldMat); m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; moldGroup.add(m) }
      }
      { const gap = fabRef.current.gap, n = moldGroup.children.length
        if (n === 1) moldGroup.children[0].position.set(0, -gap * 1.6, 0)
        else moldGroup.children.forEach((c, i) => c.position.set((i === 0 ? -1 : 1) * gap, 0, 0)) }
      // « Utiliser ma forme sculptée » : snapshot the current clay as the organic body.
      if (captureRef.current) {
        captureRef.current = false
        orgSourceRef.current = geomToData(geo)
        setOrgSourceName(`forme sculptée · ${V.toLocaleString('fr-FR')} sommets`)
        setOrgSourceVer((v) => v + 1)
        setOrg((o) => ({ ...o, form: 'mesh' }))   // sinon le bouton paraît sans effet
        setMode('organic')
        setStatus('Forme sculptée capturée — elle sert maintenant de corps organique.')
      }
      // « Sculpter cette forme » : the generated mesh becomes the sculptable blob. Topology
      // changes completely, so the undo history (indexed by vertex) has to be dropped.
      if (adoptRef.current) {
        adoptRef.current = false
        const src = orgMesh.geometry
        if (src.getAttribute('position')?.count) {
          swapClay(src.clone(), true)
          setClayName(`pièce générée · ${V.toLocaleString('fr-FR')} sommets`)
          setStatus(`Forme adoptée — ${V.toLocaleString('fr-FR')} sommets. ${p.mode === 'morph' ? 'Elle est répliquée et déformée.' : 'Travaille-la à la main ou à la souris.'}`)
        } else setStatus('Génère d\'abord une forme avant de la reprendre.')
      }
      // Objet importé : il devient la pâte, donc la forme que Métamorphoser réplique.
      if (clayImportRef.current) {
        const { data, name } = clayImportRef.current
        clayImportRef.current = null
        try {
          swapClay(dataToGeom(data), true)
          setClayName(name)
          setStatus(`${name} importé — ${p.mode === 'morph' ? 'répliqué et déformé par la métamorphose' : 'il se sculpte comme la pâte'}.`)
        } catch (e) { setStatus(`Import impossible : ${(e as Error).message}`) }
      }
      if (p.mode === 'organic') {
        const m = MATERIALS.find((x) => x.kind === p.material)!
        orgMat.metalness = m.metal; orgMat.roughness = m.rough
        // Émail : la couleur de chaque sommet vient de sa hauteur de relief et de son
        // occlusion (calculées avec la forme) ; changer de palette ne régénère rien.
        const sh = orgShadeRef.current, g = orgMesh.geometry
        const sig = `${p.colorA}|${p.colorB}|${p.colorC}`
        if (sh && g.getAttribute('position') && sh.length === g.getAttribute('position').count * 2) {
          if (sig !== palSig) { palSig = sig; cPal[0].set(p.colorA); cPal[1].set(p.colorB); cPal[2].set(p.colorC); g.setAttribute('color', new THREE.BufferAttribute(paletteColors(sh, cPal[0], cPal[1], cPal[2]), 3)) }
          orgMat.vertexColors = true; orgMat.color.set('#ffffff')
        } else { orgMat.vertexColors = false; orgMat.color.set(p.colorA) }
        orgMat.needsUpdate = orgMat.vertexColors !== (orgMat.userData.vc ?? null); orgMat.userData.vc = orgMat.vertexColors
        // « bio » = émail irisé façon raku/nacre ; chrome = clearcoat pur, sans irisation.
        orgMat.iridescence = p.material === 'bio' ? 0.85 : 0
        orgMat.iridescenceIOR = 1.5
        orgMat.clearcoat = p.material === 'matte' || p.material === 'clay' ? 0 : p.material === 'porcelaine' ? 0.35 : 0.85
      }
      { // lampe : la lumière intérieure prend le dessus, le reste de l'éclairage baisse
        const on = p.mode === 'organic' && p.lamp, k = on ? 0.32 : 1
        const org = p.mode === 'organic', shiny = p.material === 'chrome' || p.material === 'bio'
        lampL.visible = on; lampL.intensity = on ? 7 : 0; hemiL.intensity = (org ? 0.5 : 0.85) * k; keyL.intensity = (org ? 1.9 : 1.15) * k; rimL.intensity = 0.5 * k; orgMat.envMapIntensity = on ? 0.2 : shiny ? 1.1 : 0.45
        ground.visible = p.mode === 'organic' && p.bgMode !== 'webcam'
        if (p.mode === 'organic' && p.spin) orgMesh.rotation.y += dt * 0.35
      }

      anySculpt = false
      let hpar = { sp: p.spread, tw: p.twist, cs: p.childScale, driving: false }
      if (p.handsPaused) skelHands = []      // pause : les mains n'agissent plus (souris toujours active)
      const res = p.handsPaused ? null : pollHands(video, landmarker, clock)   // Leap Motion s'il est connecté, sinon caméra
      if (res) {
        const hands = res.landmarks ?? []
        skelHands = hands.slice(0, 2).map((lm) => lm.map((k: { x: number; y: number }) => ({ x: (1 - k.x) * overlay.width, y: k.y * overlay.height })))
        if (!hands.length) skelHands = []
        blob.updateMatrixWorld()
        for (let i = 0; i < Math.min(2, hands.length); i++) {
          const lm = hands[i]
          const hs = Math.max(0.02, Math.hypot(lm[WRIST].x - lm[MID_MCP].x, lm[WRIST].y - lm[MID_MCP].y))
          const pinch = Math.hypot(lm[TIP_THUMB].x - lm[TIP_INDEX].x, lm[TIP_THUMB].y - lm[TIP_INDEX].y) / hs
          const press = clamp(0, 1, (0.7 - pinch) / 0.45)
          const nx = (1 - lm[TIP_INDEX].x) * 2 - 1, ny = -(lm[TIP_INDEX].y * 2 - 1)
          if (p.mode === 'sculpt') {
            if (press > 0.2) {
              anySculpt = true
              const radius = p.brushSize, str = clamp(0, 1, p.strength) * clamp(0, 1, (press - 0.2) / 0.6) * Math.min(1, dt * 12)
              if (isTex(p.tool)) {
                // TEXTURE tools : carve into the bump canvas at the touched UV (fine detail).
                const hit = rayToMesh(nx, ny)
                if (hit && hit.uv) {
                  engaged[i] = true
                  const lu = texLast[i]; const dir = lu ? { x: hit.uv.x - lu.x, y: -(hit.uv.y - lu.y) } : null
                  stampTexture(hit.uv.x, hit.uv.y, p.tool, radius, dir)
                  if (p.symX) { const mp = hit.point, l = Math.max(1e-4, Math.hypot(-mp.x, mp.y, mp.z)); const mu = Math.atan2(mp.z, -mp.x) / (Math.PI * 2) + 0.5, mv = 1 - Math.acos(clamp(-1, 1, mp.y / l)) / Math.PI; stampTexture(mu, mv, p.tool, radius, dir ? { x: -dir.x, y: dir.y } : null) }
                  texLast[i] = { x: hit.uv.x, y: hit.uv.y }
                }
              } else {
                if (!engaged[i]) {
                  const hit = rayToMesh(nx, ny)
                  if (hit) {
                    engaged[i] = true
                    if (p.tool === 'grab') {
                      const build = (cx: number, cy: number, cz: number, key: number) => { const arr = posAttr.array as Float32Array; const set: { i: number; f: number }[] = []; const r2 = radius * radius; for (let q = 0; q < V; q++) { const ex = arr[q * 3] - cx, ey = arr[q * 3 + 1] - cy, ez = arr[q * 3 + 2] - cz, d2 = ex * ex + ey * ey + ez * ez; if (d2 <= r2) { const t = Math.sqrt(d2) / radius; set.push({ i: q, f: (1 - t) * (1 - t) }) } } grabSets.set(key, set) }
                      build(hit.point.x, hit.point.y, hit.point.z, i); if (p.symX) build(-hit.point.x, hit.point.y, hit.point.z, i + 100)
                      camera.getWorldDirection(fwd); _plane.setFromNormalAndCoplanarPoint(fwd, hit.point); grabPlane.set(i, _plane.clone()); grabLast.set(i, hit.point.clone())
                    }
                  }
                }
                if (engaged[i]) {
                  if (p.tool === 'grab') { const pl = grabPlane.get(i)!; const cur = rayToPlane(nx, ny, pl); if (cur) { const last = grabLast.get(i)!; tmp.subVectors(cur, last).multiplyScalar(clamp(0, 1.2, str * 3)); applyBrush(last, i, 'grab', radius, str, tmp, p.symX); grabLast.set(i, cur) } }
                  else { const hit = rayToMesh(nx, ny); if (hit) applyBrush(hit.point, i, p.tool, radius, str, null, p.symX) }
                  geoDirty = true
                }
              }
            } else { engaged[i] = false; grabSets.delete(i); grabSets.delete(i + 100); texLast[i] = null }
          }
        }
        // Metamorphose driven by hands (écartement/hauteur/inclinaison/pince)
        if (p.mode === 'morph' && p.handDrive && hands.length) {
          hpar.driving = true
          const H = hands.map((lm) => ({ x: lm[MID_MCP].x, y: lm[MID_MCP].y }))
          if (H.length >= 2) { const sep = Math.hypot(H[0].x - H[1].x, H[0].y - H[1].y); hpar.sp = clamp(0.15, 1.4, sep * 2); hpar.tw = clamp(-2.5, 2.5, (0.5 - (H[0].y + H[1].y) / 2) * 5); hpar.cs = clamp(0.35, 0.72, 0.4 + (1 - Math.abs(H[0].y - H[1].y)) * 0.3) }
          else { hpar.sp = clamp(0.15, 1.4, (1 - H[0].y) * 1.4); hpar.tw = clamp(-2.5, 2.5, (0.5 - H[0].y) * 5) }
        }
      }
      // Souris / tactile (index de « main » 2) — même logique de sculpture que les mains,
      // pilotée par le pointeur, sans webcam. Réutilise engaged/grabSets/grabPlane/grabLast.
      if (p.mode === 'sculpt' && ptrDown) {
        const nx = ptrNDC.x, ny = ptrNDC.y
        anySculpt = true
        const radius = p.brushSize, str = clamp(0, 1, p.strength) * Math.min(1, dt * 12)
        if (isTex(p.tool)) {
          const hit = rayToMesh(nx, ny)
          if (hit && hit.uv) { const lu = texLast[2]; const dir = lu ? { x: hit.uv.x - lu.x, y: -(hit.uv.y - lu.y) } : null; stampTexture(hit.uv.x, hit.uv.y, p.tool, radius, dir); if (p.symX) { const mp = hit.point, l = Math.max(1e-4, Math.hypot(-mp.x, mp.y, mp.z)); const mu = Math.atan2(mp.z, -mp.x) / (Math.PI * 2) + 0.5, mv = 1 - Math.acos(clamp(-1, 1, mp.y / l)) / Math.PI; stampTexture(mu, mv, p.tool, radius, dir ? { x: -dir.x, y: dir.y } : null) } texLast[2] = { x: hit.uv.x, y: hit.uv.y } }
        } else {
          if (!engaged[2]) {
            const hit = rayToMesh(nx, ny)
            if (hit) { engaged[2] = true; if (p.tool === 'grab') { const build = (cx: number, cy: number, cz: number, key: number) => { const arr = posAttr.array as Float32Array; const set: { i: number; f: number }[] = []; const r2 = radius * radius; for (let q = 0; q < V; q++) { const ex = arr[q * 3] - cx, ey = arr[q * 3 + 1] - cy, ez = arr[q * 3 + 2] - cz, d2 = ex * ex + ey * ey + ez * ez; if (d2 <= r2) { const t = Math.sqrt(d2) / radius; set.push({ i: q, f: (1 - t) * (1 - t) }) } } grabSets.set(key, set) }; build(hit.point.x, hit.point.y, hit.point.z, 2); if (p.symX) build(-hit.point.x, hit.point.y, hit.point.z, 102); camera.getWorldDirection(fwd); _plane.setFromNormalAndCoplanarPoint(fwd, hit.point); grabPlane.set(2, _plane.clone()); grabLast.set(2, hit.point.clone()) } }
          }
          if (engaged[2]) {
            if (p.tool === 'grab') { const pl = grabPlane.get(2); if (pl) { const cur = rayToPlane(nx, ny, pl); if (cur) { const last = grabLast.get(2)!; tmp.subVectors(cur, last).multiplyScalar(clamp(0, 1.2, str * 3)); applyBrush(last, 2, 'grab', radius, str, tmp, p.symX); grabLast.set(2, cur) } } }
            else { const hit = rayToMesh(nx, ny); if (hit) applyBrush(hit.point, 2, p.tool, radius, str, null, p.symX) }
            geoDirty = true
          }
        }
      } else if (engaged[2]) { engaged[2] = false; grabSets.delete(2); grabSets.delete(102); texLast[2] = null }

      if (p.mode === 'sculpt' && geoDirty) { posAttr.needsUpdate = true; geo.computeVertexNormals(); geo.computeBoundingSphere(); geoDirty = false }
      // stroke-based undo snapshot (before a new stroke)
      if (p.mode === 'sculpt') { if (anySculpt && !wasSculpt) pushHistory(); wasSculpt = anySculpt }

      if (p.mode === 'morph') {
        let tw = hpar.tw, sp = hpar.sp, cs = hpar.cs
        if (hpar.driving) { tw = smx.tw += (tw - smx.tw) * 0.15; sp = smx.sp += (sp - smx.sp) * 0.15; cs = smx.cs += (cs - smx.cs) * 0.15 } else { smx.tw = tw; smx.sp = sp; smx.cs = cs }
        const sig = `${p.morphStyle}|${p.depth}|${p.radial}|${p.gridN}|${p.turns}|${p.mirror}|${p.colorA}|${p.colorB}|${p.defTwist}|${p.defTaper}|${p.defNoise}|${p.noiseScale}|${p.noiseType}|${tw.toFixed(3)}|${sp.toFixed(3)}|${cs.toFixed(3)}|${geo.attributes.position.version}`
        if (sig !== lastSig) { regenMorph(p, tw, sp, cs); lastSig = sig }
      }

      if (p.mode === 'sculpt') { blob.rotation.y = 0 } else { spinT += dt * 0.3; inst.rotation.y = spinT }
      applyCam(); renderer.render(scene, camera)

      // Overlay
      octx.clearRect(0, 0, overlay.width, overlay.height)
      if (p.showSkeleton) { octx.lineWidth = 2; octx.strokeStyle = 'rgba(255,255,255,0.4)'; for (const hnd of skelHands) { for (const chain of FINGER_CHAINS) { octx.beginPath(); chain.forEach((ci, k) => { const pt = hnd[ci]; if (!pt) return; if (k === 0) octx.moveTo(pt.x, pt.y); else octx.lineTo(pt.x, pt.y) }); octx.stroke() } for (const pt of hnd) { octx.beginPath(); octx.arc(pt.x, pt.y, 2.5, 0, Math.PI * 2); octx.fillStyle = 'rgba(255,140,60,0.6)'; octx.fill() } } }
      // fingertip tool markers
      for (let i = 0; i < skelHands.length; i++) { const tip = skelHands[i][TIP_INDEX]; if (!tip) continue; const on = engaged[i]; octx.beginPath(); octx.arc(tip.x, tip.y, on ? 13 : 8, 0, Math.PI * 2); octx.fillStyle = on ? 'rgba(255,140,60,0.6)' : 'rgba(255,255,255,0.35)'; octx.globalAlpha = 0.9; octx.fill(); octx.globalAlpha = 1; octx.lineWidth = 2.5; octx.strokeStyle = '#ff8c3c'; octx.stroke() }
      if (recActive && recCtx && recCanvas) { const w = recCanvas.width, h = recCanvas.height; if (p.bgMode === 'webcam' && video.readyState >= 2) { recCtx.save(); recCtx.translate(w, 0); recCtx.scale(-1, 1); recCtx.drawImage(video, 0, 0, w, h); recCtx.restore() } else { recCtx.fillStyle = p.bgMode === 'studio' ? '#bdb9b1' : '#0a0806'; recCtx.fillRect(0, 0, w, h) } recCtx.drawImage(renderer.domElement, 0, 0, w, h); recCtx.drawImage(overlay, 0, 0, w, h) }
      rafId = requestAnimationFrame(loop)
    }

    const init = async () => {
      loop()
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }, audio: false }).catch(() => navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false }))
        video.srcObject = stream; await new Promise<void>((res) => { video.onloadedmetadata = () => res() }); await video.play()
        const files = await FilesetResolver.forVisionTasks(WASM_BASE)
        landmarker = await GestureRecognizer.createFromOptions(files, { baseOptions: { modelAssetPath: GESTURE_MODEL_URL, delegate: 'GPU' }, runningMode: 'VIDEO', numHands: 2, minHandDetectionConfidence: 0.45, minHandPresenceConfidence: 0.3, minTrackingConfidence: 0.3 })
        setStatus('Prêt — pince pour toucher la pâte, tire/pousse avec le doigt ✦')
      } catch (e: any) { setError(`Caméra ou modèle indisponible : ${e?.message ?? e}`) }
    }
    init()

    return () => {
      running = false; if (rafId) cancelAnimationFrame(rafId)
      window.removeEventListener('resize', resize)
      el.removeEventListener('pointerdown', onDown); el.removeEventListener('pointermove', onMove); el.removeEventListener('pointerup', onUp); el.removeEventListener('pointercancel', onUp); el.removeEventListener('wheel', onWheel)
      try { landmarker?.close() } catch { /* noop */ }
      if (stream) stream.getTracks().forEach((t) => t.stop()); video.srcObject = null
      try { if (recActive && recorder) recorder.stop() } catch { /* noop */ }
      geo.dispose(); warpGeo.dispose(); clayMat.dispose(); instMat.dispose(); inst.dispose(); bumpTex.dispose()
      orgMesh.geometry.dispose(); orgMat.dispose(); ground.geometry.dispose(); (ground.material as THREE.Material).dispose(); envTex?.dispose(); pmrem.dispose()
      renderer.dispose(); if (renderer.domElement.parentElement === mount) mount.removeChild(renderer.domElement)
    }
  }, [])

  const exportPng = () => {
    const three = mountRef.current?.querySelector('canvas') as HTMLCanvasElement | null; if (!three) return
    const out = document.createElement('canvas'); out.width = three.width; out.height = three.height; const c = out.getContext('2d')!
    if (bgMode === 'webcam' && videoRef.current && videoRef.current.readyState >= 2) { c.save(); c.translate(out.width, 0); c.scale(-1, 1); c.drawImage(videoRef.current, 0, 0, out.width, out.height); c.restore() } else { c.fillStyle = bgMode === 'studio' ? '#bdb9b1' : '#0a0806'; c.fillRect(0, 0, out.width, out.height) }
    c.drawImage(three, 0, 0, out.width, out.height); out.toBlob((b) => { if (b) downloadBlob(b, `sculpt-${Date.now()}.png`) }, 'image/png')
  }

  const toolHint = TOOLS.find((t) => t.kind === tool)?.hint ?? ''

  // ── Trois zones : à gauche CRÉER (modes, puis réglages par onglets), en haut à droite VOIR
  //    (vue, mains, capteur), en bas FICHIER (importer, projets, exports). Ce qui sert tout le
  //    temps ne se trouve plus au bout d'un long panneau. ──
  const narrow = vw < 760
  const MODES: { kind: typeof mode; icon: string; label: string; title: string }[] = [
    { kind: 'organic', icon: '🪸', label: 'Générative', title: "Composer une pièce par réglages : corps, relief, ajours, déformations. Avec l'assistant IA." },
    { kind: 'sculpt', icon: '🖐️', label: 'Sculpter', title: 'Modeler la pâte, ou un objet importé, à la main ou à la souris.' },
    { kind: 'morph', icon: '🧬', label: 'Métamorphoser', title: 'Répliquer et déformer la forme : fractale, grille, couronne, spirale.' },
  ]
  const ORG_TABS: { kind: OrgTab; icon: string; label: string; title: string; on?: boolean }[] = [
    { kind: 'idee', icon: '✨', label: 'Idée', title: "Assistant IA et pièces de départ" },
    { kind: 'forme', icon: '🏺', label: 'Forme', title: 'Le corps, son ouverture, ses volants, les déformations', on: !!(org.twist || org.taper || org.bend || org.noiseAmp || org.ruffle) },
    { kind: 'surface', icon: '🕸', label: 'Surface', title: "Relief (ce qui s'ajoute), perforation (ce qui s'enlève), paroi", on: org.relief !== 'aucun' || org.pore !== 'aucun' },
    { kind: 'matiere', icon: '🎨', label: 'Matière', title: 'Matériau, émail à trois couleurs, lumière intérieure', on: lamp },
    { kind: 'finition', icon: '⚙️', label: 'Finition', title: 'Résolution, lissage, état du maillage, retouche à la main' },
    { kind: 'atelier', icon: '📐', label: 'Atelier', title: 'Mesures réelles (taille, retrait, volume, poids, contenance) et moule en plâtre', on: !!moldInfo },
  ]
  const tabBtn = (on: boolean, teal: boolean): React.CSSProperties => ({ ...selStyle, padding: '6px 2px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1, lineHeight: 1.15, background: on ? (teal ? 'rgba(120,220,200,0.28)' : 'rgba(255,140,60,0.3)') : 'rgba(255,255,255,0.06)', borderColor: on ? (teal ? 'rgba(120,220,200,0.6)' : 'rgba(255,140,60,0.6)') : 'rgba(255,255,255,0.14)' })
  const barBtn = (on = false, tint = '255,140,60'): React.CSSProperties => ({ ...selStyle, width: 'auto', padding: narrow ? '8px 9px' : '8px 11px', fontSize: 12, whiteSpace: 'nowrap', background: on ? `rgba(${tint},0.3)` : 'rgba(255,255,255,0.08)', borderColor: on ? `rgba(${tint},0.65)` : 'rgba(255,255,255,0.18)' })
  const fileLeft = panelOpen && !narrow ? 'calc(50% + 158px)' : '50%'
  const cells = <>
    <Field label={`Gouttière entre les cases — ${Math.round(org.cellGutter * 100)} %`}><input type="range" min={0.05} max={0.6} step={0.01} value={org.cellGutter} onChange={(e) => setOrgP('cellGutter', +e.target.value)} style={rngStyle} /></Field>
    <Field label={`Coins — ${org.cellCorner < 0.05 ? 'vifs (carreaux)' : org.cellCorner > 0.95 ? 'ronds (pastilles)' : Math.round(org.cellCorner * 100) + ' %'}`}><input type="range" min={0} max={1} step={0.05} value={org.cellCorner} onChange={(e) => setOrgP('cellCorner', +e.target.value)} style={rngStyle} /></Field>
    <Field label={`Rotation des cases — ${org.cellRot}°${org.cellRot === 45 ? ' (losanges)' : ''}`}><input type="range" min={0} max={90} step={5} value={org.cellRot} onChange={(e) => setOrgP('cellRot', +e.target.value)} style={rngStyle} /></Field>
    <Field label={`Dégradé de taille — ${Math.abs(org.cellGrade) < 0.03 ? 'aucun' : `${org.cellGrade > 0 ? 'plus petites vers le haut' : 'plus petites vers le pied'} (${Math.round(Math.abs(org.cellGrade) * 100)} %)`}`}><input type="range" min={-1} max={1} step={0.05} value={org.cellGrade} onChange={(e) => setOrgP('cellGrade', +e.target.value)} style={rngStyle} /></Field>
    <label style={chkRow} title="Un rang sur deux glisse d'une demi-case, comme un appareil de briques."><input type="checkbox" checked={org.cellStagger} onChange={(e) => setOrgP('cellStagger', e.target.checked)} style={{ accentColor: '#6fe0c8' }} /> 🧱 Un rang sur deux décalé</label>
  </>
  const nf = (v: number, d = 0) => v.toLocaleString('fr-FR', { maximumFractionDigits: d })
  const cm3 = (u3: number) => (u3 * mmUnit ** 3) / 1000            // pièce finie
  const holds = !!measure?.capacity && org.pore === 'aucun' && org.relief !== 'polypes'
  const numStyle: React.CSSProperties = { width: 64, background: 'rgba(255,255,255,0.1)', border: '1px solid rgba(255,255,255,0.2)', color: 'white', padding: '4px 6px', borderRadius: 6, fontSize: 12, fontFamily: 'inherit' }
  const matiere = <>
          <Field label="Matériau"><select value={material} onChange={(e) => setMaterial(e.target.value as MatKind)} style={selStyle}>{MATERIALS.map((m) => <option key={m.kind} value={m.kind}>{m.label}</option>)}</select></Field>
          <Field label={mode === 'morph' ? 'Couleurs (dégradé par profondeur)' : mode === 'organic' ? 'Émail — corps · relief · creux' : 'Couleur'}><div style={{ display: 'flex', gap: 10, alignItems: 'center' }}><input type="color" value={colorA} onChange={(e) => setColorA(e.target.value)} title="Le corps" style={{ width: 40, height: 30, border: 'none', background: 'none', cursor: 'pointer' }} />{mode !== 'sculpt' && <input type="color" value={colorB} onChange={(e) => setColorB(e.target.value)} title="Ce qui est en relief" style={{ width: 40, height: 30, border: 'none', background: 'none', cursor: 'pointer' }} />}{mode === 'organic' && <input type="color" value={colorC} onChange={(e) => setColorC(e.target.value)} title="Les creux et l'intérieur" style={{ width: 40, height: 30, border: 'none', background: 'none', cursor: 'pointer' }} />}</div>
            {mode === 'organic' && <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 8 }}>{PALETTES.map((q) => (
                <button key={q.name} onClick={() => { setColorA(q.a); setColorB(q.b); setColorC(q.c) }} title={q.name} style={{ display: 'flex', alignItems: 'center', gap: 4, background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.18)', borderRadius: 12, padding: '3px 7px 3px 4px', color: '#ece2d8', fontSize: 10, cursor: 'pointer' }}>
                  <span style={{ display: 'inline-flex', borderRadius: 8, overflow: 'hidden' }}>{[q.a, q.b, q.c].map((c) => <i key={c} style={{ width: 9, height: 14, background: c, display: 'block' }} />)}</span>{q.name}</button>
              ))}</div>
              <p style={{ color: '#7a6a58', fontSize: 10, margin: '6px 0 0', lineHeight: 1.35 }}>La couleur suit la matière : ce qui dépasse du corps prend la 2ᵉ, ce qui est creusé la 3ᵉ, et les recoins s'assombrissent. Elle part dans le fichier .glb.</p>
            </>}
          </Field>
  </>

  return (
    <div style={{ position: 'fixed', inset: 0, background: bgMode === 'studio' ? 'radial-gradient(ellipse at 55% 42%, #dcd9d3 0%, #bdb9b1 55%, #8f8b84 100%)' : '#0a0806', overflow: 'hidden', userSelect: 'none', fontFamily: 'system-ui' }}>
      <video ref={videoRef} autoPlay playsInline muted style={{ position: 'absolute', inset: 0, width: '100vw', height: '100vh', objectFit: 'cover', transform: 'scaleX(-1)', zIndex: 1, opacity: bgMode === 'webcam' ? 1 : 0 }} />
      <div ref={mountRef} style={{ position: 'absolute', inset: 0, zIndex: 3 }} />
      <canvas ref={overlayRef} style={{ position: 'absolute', inset: 0, width: '100vw', height: '100vh', zIndex: 4, pointerEvents: 'none' }} />
      {!panelOpen && <button onClick={() => setPanelOpen(true)} title="Ouvrir les réglages" style={{ position: 'absolute', top: 16, left: 16, zIndex: 11, ...selStyle, width: 'auto', padding: '8px 12px' }}>☰</button>}
      {panelOpen && (
        <div style={{ position: 'absolute', top: narrow ? 66 : 16, left: 16, zIndex: 10, width: 'min(300px, calc(100vw - 32px))', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', background: 'rgba(12,9,8,0.9)', borderRadius: 16, backdropFilter: 'blur(10px)', border: '1px solid rgba(255,140,60,0.22)', boxShadow: '0 10px 30px rgba(0,0,0,0.5)', maxHeight: narrow ? 'calc(100vh - 66px - 78px)' : 'calc(100vh - 32px)', color: '#ece2d8' }}>
          {/* en-tête fixe : titre, état, modes, onglets */}
          <div style={{ padding: '14px 16px 0' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <strong style={{ color: '#ff8c3c', textTransform: 'uppercase', letterSpacing: 1, fontSize: 14 }}>🗿 Sculpture</strong>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><AtelierMenu /><button onClick={() => setPanelOpen(false)} title="Replier les réglages" style={{ background: 'transparent', border: 'none', color: '#aaa', cursor: 'pointer', fontSize: 16 }}>«</button></div>
            </div>
            <div role="status" style={{ color: error ? '#ff6b6b' : '#9a8a78', fontSize: 11, marginBottom: 6, lineHeight: 1.3 }}>{error ?? status}</div>
            {mode === 'organic' && <>
              <div style={{ height: 6, borderRadius: 3, background: 'rgba(255,255,255,0.1)', overflow: 'hidden', margin: '6px 0 4px' }}>
                <div style={{ height: '100%', width: `${orgBusy ? orgProgress : 100}%`, background: orgBusy ? 'linear-gradient(90deg,#6fe0c8,#a078ff)' : 'rgba(120,220,200,0.5)', transition: 'width 120ms linear' }} />
              </div>
              <p style={{ color: orgBusy ? '#ffcf9a' : '#7a6a58', fontSize: 10, margin: '0 0 6px', lineHeight: 1.35 }}>{orgBusy ? `⏳ Génération — ${orgProgress} %` : `✓ ${orgTris.toLocaleString('fr-FR')} triangles · exportable en STL/GLB`}</p>
            </>}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5, marginBottom: 8 }}>{MODES.map((m) => (
              <button key={m.kind} onClick={() => setMode(m.kind)} title={m.title} aria-pressed={mode === m.kind} style={tabBtn(mode === m.kind, m.kind === 'organic')}><span style={{ fontSize: 16 }}>{m.icon}</span><span style={{ fontSize: 11 }}>{m.label}</span></button>
            ))}</div>
            {mode === 'organic' && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 2, marginBottom: 8 }}>{ORG_TABS.map((t) => (
              <button key={t.kind} onClick={() => setTab(t.kind)} title={t.title} aria-pressed={tab === t.kind} style={{ ...tabBtn(tab === t.kind, true), fontWeight: 500 }}><span style={{ fontSize: 14 }}>{t.icon}</span><span style={{ fontSize: 9.5, whiteSpace: 'nowrap' }}>{t.label}{t.on ? '●' : ''}</span></button>
            ))}</div>}
          </div>
          {/* corps : seul lui défile */}
          <div style={{ padding: '6px 16px 16px', overflowY: 'auto', minHeight: 0, flex: 1 }}>
          {mode === 'sculpt' && <>
            <div style={{ fontSize: 10, color: '#ffcf9a', marginBottom: 10, lineHeight: 1.35, background: 'rgba(255,140,0,0.08)', padding: 7, borderRadius: 6 }}>☝️ <b>Pince</b> pouce+index pour toucher la pâte, puis <b>bouge le doigt</b> pour la travailler. Deux mains = deux outils.<br />🖱️/👆 <b>Sans caméra</b> : 1 doigt / clic gauche = <b>sculpter</b> · clic droit ou 2 doigts = <b>tourner + zoom</b>.</div>
            <Field label="Outil de modelage">
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>{TOOLS.map((t) => (<button key={t.kind} onClick={() => setTool(t.kind)} style={{ ...selStyle, fontSize: 12, padding: 7, background: tool === t.kind ? 'rgba(255,140,60,0.28)' : 'rgba(255,255,255,0.08)', borderColor: tool === t.kind ? 'rgba(255,140,60,0.6)' : 'rgba(255,255,255,0.18)' }}>{t.label}</button>))}</div>
              <p style={{ color: '#9a8a78', fontSize: 10, margin: '6px 0 0', lineHeight: 1.35 }}>{toolHint}</p>
            </Field>
            <Field label={`Taille de l'outil — ${Math.round(brushSize * 100)}`}><input type="range" min={0.12} max={0.8} step={0.02} value={brushSize} onChange={(e) => setBrushSize(+e.target.value)} style={rngStyle} /></Field>
            <Field label={`Force — ${Math.round(strength * 100)}%`}><input type="range" min={0.1} max={1} step={0.05} value={strength} onChange={(e) => setStrength(+e.target.value)} style={rngStyle} /></Field>
            <label style={chkRow}><input type="checkbox" checked={symX} onChange={(e) => setSymX(e.target.checked)} style={{ accentColor: '#ff8c3c' }} /> 🦋 Symétrie gauche/droite</label>
            <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
              <button onClick={() => { undoRef.current = true }} style={{ ...selStyle, flex: 1, fontSize: 12 }}>↶ Annuler</button>
              <button onClick={() => { redoRef.current = true }} style={{ ...selStyle, flex: 1, fontSize: 12 }}>↷ Refaire</button>
              <button onClick={() => { resetRef.current = true }} style={{ ...selStyle, flex: 1, fontSize: 12, background: 'rgba(255,80,80,0.2)', borderColor: 'rgba(255,80,80,0.45)' }}>⟲ Boule</button>
            </div>
            <details style={sect}><summary style={sum}>Texture de surface{surfPattern !== 'none' ? ' ●' : ''}</summary>
          <Field label="Finition globale (tout d'un coup)"><select value={surfPattern} onChange={(e) => setSurfPattern(e.target.value as SurfPattern)} style={selStyle}>{SURF_PATTERNS.map((s) => <option key={s.kind} value={s.kind}>{s.label}</option>)}</select></Field>
          <Field label={`Échelle du motif — ${Math.round(texScale * 100)}%`}><input type="range" min={0.1} max={1} step={0.05} value={texScale} onChange={(e) => setTexScale(+e.target.value)} style={rngStyle} /></Field>
          <Field label={`Profondeur du relief — ${Math.round(texDepth * 100)}%`}><input type="range" min={0} max={1} step={0.05} value={texDepth} onChange={(e) => setTexDepth(+e.target.value)} style={rngStyle} /></Field>
          <button onClick={() => { clearTexRef.current = true }} style={{ ...selStyle, marginBottom: 4, fontSize: 12 }}>🧽 Effacer la texture</button>
          <p style={{ color: '#7a6a58', fontSize: 10, margin: '4px 0 0', lineHeight: 1.35 }}>Astuce : choisis un outil ⋮⋮/🪨/〰 ci-dessus pour graver le motif <b>à la main</b> localement.</p>
            </details>
            <details style={sect}><summary style={sum}>Matière</summary>{matiere}</details>
          </>}

          {mode === 'morph' && <>
            <div style={{ fontSize: 10, color: '#ffcf9a', marginBottom: 10, lineHeight: 1.35, background: 'rgba(255,140,0,0.08)', padding: 7, borderRadius: 6 }}>✋ La forme (pâte sculptée, objet importé ou pièce générée) est répliquée + déformée. <b>Écarte</b> les mains = déploie · <b>hauteur</b> = torsion. Ou règle aux curseurs.</div>
            <Field label="Forme à répliquer">
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
                <button onClick={() => { adoptRef.current = true }} disabled={orgTris === 0} style={{ ...selStyle, fontSize: 11, padding: 7, opacity: orgTris === 0 ? 0.5 : 1 }} title="Prend la dernière pièce du mode Générative comme forme à répliquer.">🪸 Pièce générée</button>
                <button onClick={() => { resetRef.current = true }} style={{ ...selStyle, fontSize: 11, padding: 7 }} title="Revient à la boule de pâte.">⚪ Boule de pâte</button>
              </div>
              <p style={{ ...hint, color: '#a8f0e0', marginTop: 6 }}>Forme actuelle : {clayName || 'boule de pâte (sculpte-la dans « Sculpter »)'}. Pour un fichier : « Importer un objet 3D » ci-dessus.</p>
            </Field>
            <Field label="Style de placement"><select value={morphStyle} onChange={(e) => setMorphStyle(e.target.value as MorphStyle)} style={selStyle}>{MORPH_STYLES.map((s) => <option key={s.kind} value={s.kind}>{s.label}</option>)}</select></Field>
            <label style={chkRow}><input type="checkbox" checked={handDrive} onChange={(e) => setHandDrive(e.target.checked)} style={{ accentColor: '#ff8c3c' }} /> ✋ Piloter aux mains</label>
            {morphStyle === 'grid' && <Field label={`Taille de la grille — ${gridN * 2 + 1}³`}><input type="range" min={0} max={4} step={1} value={gridN} onChange={(e) => setGridN(+e.target.value)} style={rngStyle} /></Field>}
            {(morphStyle === 'fractal' || morphStyle === 'radial') && <Field label={`${morphStyle === 'radial' ? 'Anneaux' : 'Itérations'} — ${depth}`}><input type="range" min={1} max={4} step={1} value={depth} onChange={(e) => setDepth(+e.target.value)} style={rngStyle} /></Field>}
            {(morphStyle === 'fractal' || morphStyle === 'radial' || morphStyle === 'spiral') && <Field label={`${morphStyle === 'spiral' ? 'Densité' : 'Symétrie radiale'} — ${radial}`}><input type="range" min={1} max={8} step={1} value={radial} onChange={(e) => setRadial(+e.target.value)} style={rngStyle} /></Field>}
            {morphStyle === 'spiral' && <Field label={`Tours — ${turns}`}><input type="range" min={0.5} max={6} step={0.5} value={turns} onChange={(e) => setTurns(+e.target.value)} style={rngStyle} /></Field>}
            {morphStyle !== 'grid' && <label style={chkRow}><input type="checkbox" checked={mirror} onChange={(e) => setMirror(e.target.checked)} style={{ accentColor: '#ff8c3c' }} /> 🦋 Miroir bilatéral</label>}
            <Field label={`Rotation — ${twist.toFixed(2)}`}><input type="range" min={-2.5} max={2.5} step={0.02} value={twist} onChange={(e) => setTwist(+e.target.value)} style={rngStyle} /></Field>
            <Field label={`Déploiement — ${spread.toFixed(2)}`}><input type="range" min={0.15} max={1.4} step={0.02} value={spread} onChange={(e) => setSpread(+e.target.value)} style={rngStyle} /></Field>
            <Field label={`Échelle des copies — ${childScale.toFixed(2)}`}><input type="range" min={0.35} max={0.72} step={0.01} value={childScale} onChange={(e) => setChildScale(+e.target.value)} style={rngStyle} /></Field>
            <div style={{ fontSize: 10, color: '#ff8c3c', textTransform: 'uppercase', letterSpacing: 1, margin: '10px 0 6px' }}>Déformateurs génératifs</div>
            <Field label={`Torsion — ${defTwist.toFixed(2)}`}><input type="range" min={-3} max={3} step={0.05} value={defTwist} onChange={(e) => setDefTwist(+e.target.value)} style={rngStyle} /></Field>
            <Field label={`Effilé — ${defTaper.toFixed(2)}`}><input type="range" min={-1} max={1} step={0.02} value={defTaper} onChange={(e) => setDefTaper(+e.target.value)} style={rngStyle} /></Field>
            <Field label={`Bruit organique — ${defNoise.toFixed(2)}`}><input type="range" min={0} max={0.6} step={0.01} value={defNoise} onChange={(e) => setDefNoise(+e.target.value)} style={rngStyle} /></Field>
            {defNoise > 0 && <>
              <Field label="Type de bruit"><select value={noiseType} onChange={(e) => setNoiseType(e.target.value as NoiseType)} style={selStyle}>{NOISE_TYPES.map((n) => <option key={n.kind} value={n.kind}>{n.label}</option>)}</select></Field>
              <Field label={`Grain du bruit — ${noiseScale.toFixed(1)}`}><input type="range" min={0.5} max={10} step={0.5} value={noiseScale} onChange={(e) => setNoiseScale(+e.target.value)} style={rngStyle} /></Field>
            </>}
            <details style={sect}><summary style={sum}>Texture de surface{surfPattern !== 'none' ? ' ●' : ''}</summary>
          <Field label="Finition globale (tout d'un coup)"><select value={surfPattern} onChange={(e) => setSurfPattern(e.target.value as SurfPattern)} style={selStyle}>{SURF_PATTERNS.map((s) => <option key={s.kind} value={s.kind}>{s.label}</option>)}</select></Field>
          <Field label={`Échelle du motif — ${Math.round(texScale * 100)}%`}><input type="range" min={0.1} max={1} step={0.05} value={texScale} onChange={(e) => setTexScale(+e.target.value)} style={rngStyle} /></Field>
          <Field label={`Profondeur du relief — ${Math.round(texDepth * 100)}%`}><input type="range" min={0} max={1} step={0.05} value={texDepth} onChange={(e) => setTexDepth(+e.target.value)} style={rngStyle} /></Field>
          <button onClick={() => { clearTexRef.current = true }} style={{ ...selStyle, marginBottom: 4, fontSize: 12 }}>🧽 Effacer la texture</button>
          <p style={{ color: '#7a6a58', fontSize: 10, margin: '4px 0 0', lineHeight: 1.35 }}>Astuce : choisis un outil ⋮⋮/🪨/〰 ci-dessus pour graver le motif <b>à la main</b> localement.</p>
            </details>
            <details style={sect}><summary style={sum}>Matière</summary>{matiere}</details>
          </>}

          {mode === 'organic' && tab === 'idee' && <>
            <Field label="✨ Assistant IA — décris, ou montre une image">
              <textarea value={aiPrompt} onChange={(e) => setAiPrompt(e.target.value)} rows={2} placeholder="ex. « une goutte de récif couverte d'anémones, émail turquoise ». Tu peux aussi coller une image ici."
                onPaste={(e) => { const f = Array.from(e.clipboardData.files).find((x) => x.type.startsWith('image/')); if (f) { e.preventDefault(); onAiImage(f) } }}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!aiBusy) runAI(aiPrompt, false) } }}
                style={{ width: '100%', background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.2)', color: 'white', padding: 8, borderRadius: 6, fontSize: 12, resize: 'vertical', fontFamily: 'inherit', boxSizing: 'border-box' }} />
              {aiImage && <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6 }}>
                <img src={aiImage.url} alt="Image de référence" style={{ width: 54, height: 54, objectFit: 'cover', borderRadius: 6, border: '1px solid rgba(255,255,255,0.25)' }} />
                <span style={{ fontSize: 10, color: '#c9b6ff', flex: 1, lineHeight: 1.3 }}>Image de référence jointe ({Math.round(aiImage.data.length / 1366)} ko). Le modèle la regarde pour choisir le corps, le motif et les couleurs.</span>
                <button onClick={() => setAiImage(null)} style={{ ...selStyle, width: 30, padding: 4 }} title="Retirer l'image">✕</button>
              </div>}
              <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                <button disabled={aiBusy} onClick={() => runAI(aiPrompt, false)} style={{ ...selStyle, flex: 3, fontSize: 12, opacity: aiBusy ? 0.6 : 1, background: 'rgba(160,120,255,0.24)', borderColor: 'rgba(160,120,255,0.55)' }} title="Une pièce neuve d'après la description et l'image.">{aiBusy ? '⏳…' : '✨ Générer'}</button>
                <button disabled={aiBusy || !aiPrompt.trim()} onClick={() => runAI(aiPrompt, true)} style={{ ...selStyle, flex: 3, fontSize: 12, opacity: aiBusy || !aiPrompt.trim() ? 0.5 : 1 }} title="Modifie la pièce actuelle selon ta phrase (« plus dense », « plus fin », « ouvre le haut », « en porcelaine »…) au lieu de repartir de zéro.">🔧 Affiner</button>
                <label style={{ ...selStyle, flex: 1, fontSize: 13, textAlign: 'center', padding: 7 }} title="Joindre une image de référence (photo, croquis, capture)">🖼<input type="file" accept="image/*" onChange={(e) => { onAiImage(e.target.files?.[0]); e.currentTarget.value = '' }} style={{ display: 'none' }} /></label>
                <button disabled={aiBusy} onClick={surprise} style={{ ...selStyle, flex: 1, fontSize: 13, padding: 7 }} title="Surprends-moi : une variation tirée au hasard, calculée ici, sans IA.">🎲</button>
              </div>
              {aiNote && <p style={{ color: aiNote.startsWith('✨') ? '#c9b6ff' : '#ffcf9a', fontSize: 10, margin: '6px 0 0', lineHeight: 1.35 }}>{aiNote}</p>}
              {aiNote.includes('/admin') && <p style={{ fontSize: 10, margin: '4px 0 0' }}><Link to="/admin" style={{ color: '#8fd0ff' }}>→ Ouvrir /admin pour se connecter</Link></p>}
              <p style={{ color: '#7a6a58', fontSize: 10, margin: '6px 0 0', lineHeight: 1.35 }}>L'IA choisit des réglages du générateur, elle ne modèle pas elle-même : tout reste modifiable aux curseurs. Elle est réservée à l'admin connecté (appel payant) ; sans elle, un interprète local lit les mots-clés du texte.</p>
            </Field>
            <Field label="Pièces de départ">
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>{ORG_PRESETS.map((pr) => (
                <button key={pr.name} onClick={() => applyPreset(pr)} style={{ ...selStyle, fontSize: 11, padding: '7px 6px', textAlign: 'left', fontWeight: 500, lineHeight: 1.2 }} title={pr.desc}>{pr.name}</button>
              ))}</div>
            </Field>
          </>}
          {mode === 'organic' && tab === 'forme' && <>
            <details open style={sect}><summary style={sum}>Corps</summary>
              <Field label="Forme"><select value={org.form} onChange={(e) => pickForm(e.target.value as OrgForm)} style={selStyle}>
                <optgroup label="Silhouettes">{ORG_FORMS.filter((f) => !isMathForm(f.kind)).map((f) => <option key={f.kind} value={f.kind}>{f.label}</option>)}</optgroup>
                <optgroup label="Formes mathématiques">{ORG_FORMS.filter((f) => isMathForm(f.kind)).map((f) => <option key={f.kind} value={f.kind}>{f.label}</option>)}</optgroup>
              </select></Field>
              {isMathForm(org.form) && (() => { const sp = MATH_FORMS[org.form]; return <>
                {sp.n && <Field label={`${sp.n.label} — ${sp.n.names ? sp.n.names[org.mathN - sp.n.min] ?? org.mathN : org.mathN}`}><input type="range" min={sp.n.min} max={sp.n.max} step={1} value={org.mathN} onChange={(e) => setOrgP('mathN', +e.target.value)} style={rngStyle} /></Field>}
                {sp.m && <Field label={`${sp.m.label} — ${sp.m.names ? sp.m.names[org.mathM - sp.m.min] ?? org.mathM : org.mathM}`}><input type="range" min={sp.m.min} max={sp.m.max} step={1} value={org.mathM} onChange={(e) => setOrgP('mathM', +e.target.value)} style={rngStyle} /></Field>}
                {sp.twist && <Field label={`${sp.twist.label} — ${twistLabel(org.form, org)}`}><input type="range" min={sp.twist.min} max={sp.twist.max} step={1} value={org.mathTwist} onChange={(e) => setOrgP('mathTwist', +e.target.value)} style={rngStyle} /></Field>}
                {sp.width && <Field label={`${sp.width} — ${Math.round(org.mathWidth * 100)} %`}><input type="range" min={0} max={1} step={0.02} value={org.mathWidth} onChange={(e) => setOrgP('mathWidth', +e.target.value)} style={rngStyle} /></Field>}
                {sp.thick && !(org.form === 'mobius' && org.mathM > 2) && <Field label={`${sp.thick} — ${Math.round(org.mathThick * 100)} %`}><input type="range" min={0} max={1} step={0.02} value={org.mathThick} onChange={(e) => setOrgP('mathThick', +e.target.value)} style={rngStyle} /></Field>}
                <p style={hint}>{sp.hint}{mathIsWall(org.form, org) ? ' Les voiles sont fins : résolution 120 et plus pour des bords nets.' : ''}</p>
              </> })()}
              {org.form === 'profil' && <>
                <ProfileEditor value={org.profile} onChange={(v) => setOrgP('profile', v)} />
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, margin: '6px 0 4px' }}>{PROFILES.map((q) => <button key={q.name} onClick={() => setOrgP('profile', q.r)} style={{ ...selStyle, width: 'auto', fontSize: 11, padding: '5px 8px', fontWeight: 500 }}>{q.name}</button>)}</div>
                <p style={hint}>Tire les poignées : chacune règle le rayon à sa hauteur, du pied (en bas) au bord (en haut). Le profil est ensuite tourné autour de l'axe.</p>
              </>}
              {org.form === 'fleur' && <>
                <Field label={`Pétales — ${org.petals}`}><input type="range" min={3} max={16} step={1} value={org.petals} onChange={(e) => setOrgP('petals', +e.target.value)} style={rngStyle} /></Field>
                <Field label={`Enroulement des rubans — ${org.curl.toFixed(2)}`}><input type="range" min={0} max={1.5} step={0.05} value={org.curl} onChange={(e) => setOrgP('curl', +e.target.value)} style={rngStyle} /></Field>
                <Field label={`Étamines — ${org.stamens}`}><input type="range" min={0} max={40} step={1} value={org.stamens} onChange={(e) => setOrgP('stamens', +e.target.value)} style={rngStyle} /></Field>
                <p style={hint}>Couleurs : pétales = corps, étamines = relief, roue dentée = creux. Les rubans sont fins : monte la résolution (120 et plus) pour des bords nets.</p>
              </>}
              {org.form !== 'fleur' && <Field label={`Ouverture du haut — ${org.open === 0 ? 'fermé' : Math.round(org.open * 100) + ' %'}`}><input type="range" min={0} max={0.7} step={0.01} value={org.open} onChange={(e) => setOrgP('open', +e.target.value)} style={rngStyle} /></Field>}
              {org.form !== 'fleur' && !isMathForm(org.form) && <>
                <Field label={`Volants du bord — ${org.ruffle === 0 ? 'aucun' : org.ruffle.toFixed(3)}`}><input type="range" min={0} max={0.2} step={0.005} value={org.ruffle} onChange={(e) => setOrgP('ruffle', +e.target.value)} style={rngStyle} /></Field>
                {org.ruffle > 0 && <>
                  <Field label={`Lobes — ${org.ruffleCount}`}><input type="range" min={3} max={16} step={1} value={org.ruffleCount} onChange={(e) => setOrgP('ruffleCount', +e.target.value)} style={rngStyle} /></Field>
                  <p style={hint}>La paroi part en lobes de la mi-hauteur jusqu'au bord{org.form === 'anneau' ? ' (sur toute la bande pour un anneau)' : ''}. {org.open === 0 && org.form !== 'anneau' ? 'Ouvre le haut pour voir le bord onduler.' : ''}</p>
                </>}
              </>}
              {FOOTED_FORMS.includes(org.form) && <>
                <Field label={`Pied annulaire — ${org.foot === 0 ? 'aucun' : org.foot.toFixed(3)}`}><input type="range" min={0} max={0.12} step={0.005} value={org.foot} onChange={(e) => setOrgP('foot', +e.target.value)} style={rngStyle} /></Field>
                {org.foot > 0 && <Field label={`Diamètre du pied — ${Math.round(org.footSize * 100)} % de la base`}><input type="range" min={0.3} max={1} step={0.02} value={org.footSize} onChange={(e) => setOrgP('footSize', +e.target.value)} style={rngStyle} /></Field>}
              </>}
              {/* Ces deux actions basculent elles-mêmes le corps sur « Ma forme ». */}
              <Field label="Partir de MA forme (sculptée ou importée)">
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
                  <button onClick={() => { captureRef.current = true }} style={{ ...selStyle, fontSize: 11, padding: 7, background: 'rgba(255,140,60,0.18)', borderColor: 'rgba(255,140,60,0.45)' }} title="Prend la pâte actuellement sculptée comme corps : elle reçoit relief, coque, perforations et déformations.">🖐️ Ma pâte</button>
                  <label style={{ ...selStyle, fontSize: 11, padding: 7, display: 'block', textAlign: 'center', background: 'rgba(120,220,200,0.18)', borderColor: 'rgba(120,220,200,0.45)', boxSizing: 'border-box' }} title="STL, OBJ, GLB, PLY, 3MF ou SVG. Le modèle est recentré, mis à l'échelle, puis converti en champ de distance signée (grille 56³).">
                    📥 Importer
                    <input type="file" accept={IMPORT_ACCEPT} onChange={(e) => { onImport(e.target.files?.[0] ?? null); e.currentTarget.value = '' }} style={{ display: 'none' }} />
                  </label>
                </div>
                {orgSourceName && <p style={{ ...hint, color: '#a8f0e0' }}>✓ Source : {orgSourceName}{org.form === 'mesh' ? '' : ' (choisis « Ma forme » comme corps pour l\'utiliser)'}</p>}
                {org.form === 'mesh' && !orgSourceName && <p style={{ ...hint, color: '#ffcf9a' }}>⚠ Corps « Ma forme » sélectionné mais aucune source : capture ta pâte ou importe un fichier.</p>}
              </Field>
            </details>
            <details open style={sect}><summary style={sum}>Déformateurs{org.twist || org.taper || org.bend || org.noiseAmp ? ' ●' : ''}</summary>
              <Field label={`Torsion — ${org.twist.toFixed(2)}`}><input type="range" min={-3.5} max={3.5} step={0.05} value={org.twist} onChange={(e) => setOrgP('twist', +e.target.value)} style={rngStyle} /></Field>
              <Field label={`Effilé — ${org.taper.toFixed(2)}`}><input type="range" min={-0.8} max={0.8} step={0.02} value={org.taper} onChange={(e) => setOrgP('taper', +e.target.value)} style={rngStyle} /></Field>
              <Field label={`Courbure — ${org.bend.toFixed(2)}`}><input type="range" min={-1.2} max={1.2} step={0.02} value={org.bend} onChange={(e) => setOrgP('bend', +e.target.value)} style={rngStyle} /></Field>
              <Field label={`Grain de matière — ${org.noiseAmp.toFixed(3)}`}><input type="range" min={0} max={0.09} step={0.001} value={org.noiseAmp} onChange={(e) => setOrgP('noiseAmp', +e.target.value)} style={rngStyle} /></Field>
              {org.noiseAmp > 0 && <>
                <Field label="Type de grain"><select value={org.noiseType} onChange={(e) => setOrgP('noiseType', e.target.value as OrganicParams['noiseType'])} style={selStyle}>{[['fbm', '🌫 Fractal'], ['ridged', '⛰ Crêtes'], ['turbulence', '🌀 Turbulence'], ['worley', '🫧 Cellulaire'], ['value', '▫ Simple']].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
                <Field label={`Échelle — ${org.noiseFreq.toFixed(1)}`}><input type="range" min={0.5} max={8} step={0.5} value={org.noiseFreq} onChange={(e) => setOrgP('noiseFreq', +e.target.value)} style={rngStyle} /></Field>
              </>}
            </details>
          </>}
          {mode === 'organic' && tab === 'surface' && <>
            <details open style={sect}><summary style={sum}>Relief — ce qui s'ajoute{org.relief !== 'aucun' ? ' ●' : ''}</summary>
              <Field label="Ornement"><select value={org.relief} onChange={(e) => setOrgP('relief', e.target.value as OrgRelief)} style={selStyle}>{ORG_RELIEFS.map((f) => <option key={f.kind} value={f.kind}>{f.label}</option>)}</select></Field>
              {org.relief !== 'aucun' && <>
                <Field label={`${isScattered(org.relief) ? 'Éléments' : org.relief === 'cannelures' ? 'Côtes' : org.relief === 'ecailles' || org.relief === 'trame' ? 'Colonnes' : 'Finesse'} — ${reliefCount(org)}`}><input type="range" min={0} max={1} step={0.01} value={org.reliefDensity} onChange={(e) => setOrgP('reliefDensity', +e.target.value)} style={rngStyle} /></Field>
                <Field label={`Hauteur — ${org.reliefHeight.toFixed(3)}`}><input type="range" min={0.005} max={0.3} step={0.005} value={org.reliefHeight} onChange={(e) => setOrgP('reliefHeight', +e.target.value)} style={rngStyle} /></Field>
                <Field label={`${org.relief === 'meandres' ? 'Part de relief' : org.relief === 'trame' ? 'Méplat (0 = pointe de diamant)' : 'Largeur'} — ${Math.round(org.reliefSize * 100)} %`}><input type="range" min={0} max={1} step={0.01} value={org.reliefSize} onChange={(e) => setOrgP('reliefSize', +e.target.value)} style={rngStyle} /></Field>
                {org.relief === 'trame' && cells}
                {org.relief === 'trame' && <p style={hint}>Une trame déplace la peau : ses flancs restent inclinés, jamais verticaux, et sa hauteur est plafonnée à 0,12. Une coque plus épaisse ou une résolution plus haute autorisent des flancs plus raides.</p>}
                {!isScattered(org.relief) && <label style={chkRow} title="Le même relief est retiré au lieu d'être ajouté : une gravure, un estampage. Les creux prennent la troisième couleur de l'émail."><input type="checkbox" checked={org.reliefSunk} onChange={(e) => setOrgP('reliefSunk', e.target.checked)} style={{ accentColor: '#6fe0c8' }} /> ⛏ En creux (gravé, estampé)</label>}
                {isScattered(org.relief) && <>
                  <button onClick={() => setOrgP('seed', (org.seed * 7 + 13) % 9973)} style={{ ...selStyle, fontSize: 11, padding: 7, marginBottom: 6 }} title="Les éléments sont semés à intervalles réguliers sur la surface réelle ; ce bouton en change la répartition.">🎲 Autre répartition (tirage {org.seed})</button>
                  <p style={hint}>Les éléments sont plantés sur la surface réelle, le long de sa normale : cela marche aussi sur ta pâte sculptée ou un objet importé. {org.relief === 'polypes' ? 'Avec une coque, les tubes traversent la paroi.' : ''}</p>
                </>}
              </>}
            </details>
            <details open style={sect}><summary style={sum}>Perforation — ce qui s'enlève{org.pore !== 'aucun' ? ' ●' : ''}</summary>
              {mathIsWall(org.form, org) && <p style={{ ...hint, color: '#ffcf9a' }}>Ce corps est déjà une paroi (voile, ruban, tube ou cage) : ni ajour ni coque ne s'y appliquent. Les reliefs, eux, s'y posent.</p>}
              <Field label="Ajour"><select value={org.pore} onChange={(e) => setOrgP('pore', e.target.value as OrgPore)} style={selStyle}>{ORG_PORES.map((f) => <option key={f.kind} value={f.kind}>{f.label}</option>)}</select></Field>
              {org.pore !== 'aucun' && org.pore !== 'lattice' && org.pore !== 'cellules' && <>
                {(() => { const surf = org.pore === 'grille' || org.pore === 'alveoles' || org.pore === 'resille' || org.pore === 'trame'; return <>
                  <Field label={`${surf ? 'Colonnes autour' : 'Symétrie radiale (par anneau)'} — ${surf ? org.poreCount * 2 : org.poreCount}`}><input type="range" min={2} max={12} step={1} value={org.poreCount} onChange={(e) => setOrgP('poreCount', +e.target.value)} style={rngStyle} /></Field>
                  <Field label={`${surf ? 'Rangs en hauteur' : 'Anneaux (hauteur)'} — ${surf ? org.poreRows * 2 : org.poreRows}`}><input type="range" min={1} max={8} step={1} value={org.poreRows} onChange={(e) => setOrgP('poreRows', +e.target.value)} style={rngStyle} /></Field>
                </> })()}
                {org.pore === 'trame' && cells}
                {org.pore !== 'trame' && <Field label={`Taille des ouvertures — ${org.poreSize.toFixed(2)}`}><input type="range" min={0.04} max={0.32} step={0.01} value={org.poreSize} onChange={(e) => setOrgP('poreSize', +e.target.value)} style={rngStyle} /></Field>}
                {org.pore === 'alveoles' && <Field label={`Désordre — ${org.poreJitter < 0.15 ? 'nid d\'abeille' : org.poreJitter > 0.75 ? 'veines' : 'cellules'} (${Math.round(org.poreJitter * 100)} %)`}><input type="range" min={0} max={1} step={0.01} value={org.poreJitter} onChange={(e) => setOrgP('poreJitter', +e.target.value)} style={rngStyle} /></Field>}
                {(org.pore === 'pores' || org.pore === 'boucles') && <Field label={`Écartement à l'axe — ${org.poreRadius.toFixed(2)}`}><input type="range" min={0.1} max={0.8} step={0.02} value={org.poreRadius} onChange={(e) => setOrgP('poreRadius', +e.target.value)} style={rngStyle} /></Field>}
              </>}
              {(org.pore === 'lattice' || org.pore === 'cellules') && <Field label={`Densité du réseau — ${org.latticeFreq.toFixed(1)}`}><input type="range" min={2} max={14} step={0.5} value={org.latticeFreq} onChange={(e) => setOrgP('latticeFreq', +e.target.value)} style={rngStyle} /></Field>}
              {org.pore !== 'aucun' && <>
                {org.pore === 'alveoles' && <Field label={`Subdivision des cellules — ${Math.abs(org.poreGrade) < 0.03 ? 'aucune' : `${org.poreGrade > 0 ? 'vers le haut' : 'vers le pied'} (${Math.round(Math.abs(org.poreGrade) * 100)} %)`}`}><input type="range" min={-1} max={1} step={0.05} value={org.poreGrade} onChange={(e) => setOrgP('poreGrade', +e.target.value)} style={rngStyle} /></Field>}
                <Field label={`Bord plein (lisière) — ${org.rim === 0 ? 'aucun' : org.rim.toFixed(3)}`}><input type="range" min={0} max={0.2} step={0.005} value={org.rim} onChange={(e) => setOrgP('rim', +e.target.value)} style={rngStyle} /></Field>
                <label style={chkRow} title="Une seconde paroi ajourée à l'intérieur de la première, réunies par leurs lisières. Il faut une coque."><input type="checkbox" checked={org.layers >= 2} onChange={(e) => setOrgP('layers', e.target.checked ? 2 : 1)} style={{ accentColor: '#6fe0c8' }} /> 🧅 Deux parois emboîtées</label>
                {org.layers >= 2 && <>
                  <Field label={`Glissement de la paroi intérieure — ${org.layerTwist.toFixed(2)}`}><input type="range" min={-2} max={2} step={0.05} value={org.layerTwist} onChange={(e) => setOrgP('layerTwist', +e.target.value)} style={rngStyle} /></Field>
                  <p style={{ ...hint, color: org.shell === 0 && org.form !== 'anneau' ? '#ffcf9a' : hint.color }}>{org.shell === 0 && org.form !== 'anneau' ? '⚠ Il faut une coque (épaisseur ci-dessous) : sur un corps plein, il n\'y a qu\'une paroi.' : 'La paroi intérieure prend la couleur des creux. Les deux tiennent par un bord plein en haut et au pied (0,06 au moins).'}</p>
                </>}
              </>}
              {(org.pore === 'grille' || org.pore === 'alveoles' || org.pore === 'resille' || org.pore === 'trame') && <p style={hint}>Motif tracé sur la surface et percé droit à travers la paroi : bords nets, une seule pièce quel que soit le réglage. Il lui faut une coque (épaisseur ci-dessous).</p>}
            </details>
            <details open style={sect}><summary style={sum}>Paroi et symétrie</summary>
              <Field label={`Épaisseur de coque — ${org.shell === 0 ? 'plein' : org.shell.toFixed(3)}`}><input type="range" min={0} max={0.16} step={0.005} value={org.shell} onChange={(e) => setOrgP('shell', +e.target.value)} style={rngStyle} /></Field>
              <Field label={`Fondu des jonctions — ${org.blend.toFixed(3)}`}><input type="range" min={0} max={0.22} step={0.005} value={org.blend} onChange={(e) => setOrgP('blend', +e.target.value)} style={rngStyle} /></Field>
              <label style={chkRow}><input type="checkbox" checked={org.mirror} onChange={(e) => setOrgP('mirror', e.target.checked)} style={{ accentColor: '#6fe0c8' }} /> 🦋 Miroir bilatéral</label>
            </details>
          </>}
          {mode === 'organic' && tab === 'matiere' && <>
            {matiere}
            <label style={chkRow} title="Une lumière chaude au cœur de la pièce : elle se voit à travers les ouvertures. Il faut une coque percée."><input type="checkbox" checked={lamp} onChange={(e) => setLamp(e.target.checked)} style={{ accentColor: '#ffc27a' }} /> 💡 Lumière intérieure (lampe)</label>
          </>}
          {mode === 'organic' && tab === 'finition' && <>
            <details open style={sect}><summary style={sum}>Définition et qualité</summary>
              <Field label={`Résolution — ${org.res}${org.res >= 130 ? ' (lent)' : ''}`}><input type="range" min={40} max={160} step={4} value={org.res} onChange={(e) => setOrgP('res', +e.target.value)} style={rngStyle} /></Field>
              <Field label={`Lissage — ${orgSmooth}`}><input type="range" min={0} max={6} step={1} value={orgSmooth} onChange={(e) => setOrgSmooth(+e.target.value)} style={rngStyle} /></Field>
              <label style={chkRow} title="Ne conserve que la plus grosse pièce : la garantie d'un solide unique et imprimable."><input type="checkbox" checked={mainOnly} onChange={(e) => setMainOnly(e.target.checked)} style={{ accentColor: '#6fe0c8' }} /> 🧩 Garder seulement la pièce principale</label>
              {orgStats && <p style={hint}>
                Maillage : {orgStats.removed > 0 ? `${orgStats.removed} fragment(s) retiré(s) · ` : ''}
                bords ouverts <b style={{ color: orgStats.boundary === 0 ? '#a8f0e0' : '#ffcf9a' }}>{orgStats.boundary}</b>
                {' · '}arêtes non-manifold <b style={{ color: orgStats.nonManifold === 0 ? '#a8f0e0' : '#ffcf9a' }}>{orgStats.nonManifold}</b>
                {orgStats.watertight ? ' · fermé, prêt à imprimer' : ''}
                {orgStats.removed > 3 && <> — des détails plus fins que la maille se sont détachés : monte la <b>résolution</b>.</>}
              </p>}
            </details>
            <button onClick={() => { adoptRef.current = true; setMode('sculpt') }} disabled={orgBusy || orgTris === 0} style={{ ...selStyle, marginBottom: 4, fontSize: 12, opacity: orgBusy || orgTris === 0 ? 0.5 : 1, background: 'rgba(255,140,60,0.22)', borderColor: 'rgba(255,140,60,0.55)' }} title="Bascule cette forme générée dans le mode Sculpter : tu peux ensuite l'étirer, la pincer, la lisser à la main ou à la souris. L'historique repart à zéro (la topologie change).">🖐️ Retoucher cette pièce à la main</button>
          </>}
          {mode === 'organic' && tab === 'atelier' && <>
            <details open style={sect}><summary style={sum}>Mesures réelles</summary>
              <Field label="Hauteur de la pièce finie (mm)"><div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="range" min={20} max={600} step={5} value={Math.min(600, fab.realH)} onChange={(e) => setFab({ realH: +e.target.value })} style={{ ...rngStyle, flex: 1 }} /><input type="number" min={10} max={3000} value={fab.realH} onChange={(e) => { const v = +e.target.value; if (Number.isFinite(v) && v >= 10 && v <= 3000) setFab({ realH: v }) }} aria-label="Hauteur en millimètres" style={numStyle} /></div></Field>
              <Field label={`Retrait de la terre — ${fab.shrink === 0 ? 'aucun' : nf(fab.shrink, 1) + ' %'}`}><input type="range" min={0} max={20} step={0.5} value={fab.shrink} onChange={(e) => setFab({ shrink: +e.target.value })} style={rngStyle} /></Field>
              {measure ? <>
                <p style={{ ...hint, color: '#ece2d8', fontSize: 11, lineHeight: 1.5 }}>
                  Pièce finie : <b>{nf(measure.size[0] * mmUnit)} × {nf(measure.size[1] * mmUnit)} × {nf(measure.size[2] * mmUnit)} mm</b> (largeur × hauteur × profondeur)<br />
                  {fab.shrink > 0 && <>À façonner ou imprimer : <b>{nf(fab.realH * wet)} mm</b> de haut (× {wet.toFixed(3)})<br /></>}
                  Matière : <b>{nf(cm3(measure.volume), cm3(measure.volume) < 100 ? 1 : 0)} cm³</b>
                </p>
                <Field label={`Poids estimé — ≈ ${nf(cm3(measure.volume) * wet ** 3 * fab.density)} g`}><select value={fab.density} onChange={(e) => setFab({ density: +e.target.value })} style={selStyle}>{DENSITIES.map((q) => <option key={q.name} value={q.d}>{q.name} · {nf(q.d, 2)} g/cm³</option>)}</select></Field>
                {measure.capacity && (holds
                  ? <Field label={`Contenance — ≈ ${nf(cm3(measure.capacity[Math.round(fill * (measure.capacity.length - 1))]))} mL, rempli à ${Math.round(fill * 100)} %`}><input type="range" min={0.1} max={1} step={0.05} value={fill} onChange={(e) => setFill(+e.target.value)} style={rngStyle} /></Field>
                  : <p style={hint}>Pièce percée : elle ne retient pas un liquide, la contenance n'est pas affichée.</p>)}
              </> : <p style={hint}>Les mesures s'affichent une fois la pièce calculée.</p>}
              <p style={hint}>Le fichier .stl de la pièce sort à cette taille, en millimètres{fab.shrink > 0 ? ', retrait compensé' : ''}. Le volume est mesuré sur le maillage fermé ; la contenance est comptée par tranches dans le creux, à la taille finie.</p>
            </details>
            <details open style={sect}><summary style={sum}>Moule{moldInfo ? ' ●' : ''}</summary>
              <Field label="Parties du moule">
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
                  <button onClick={() => setFab({ parts: 1 })} aria-pressed={fab.parts === 1} style={tabBtn(fab.parts === 1, true)} title="Un bloc ouvert en haut : la pièce en sort par le dessus. Pour les formes qui s'évasent (bol, gobelet)."><span style={{ fontSize: 11 }}>1 · ouvert en haut</span></button>
                  <button onClick={() => setFab({ parts: 2 })} aria-pressed={fab.parts === 2} style={tabBtn(fab.parts === 2, true)} title="Deux moitiés qui se rejoignent sur un plan vertical, avec clés de repérage et trou de coulée."><span style={{ fontSize: 11 }}>2 · moitiés à clés</span></button>
                </div>
              </Field>
              <Field label={`Épaisseur autour de la pièce — ${fab.wallMm} mm`}><input type="range" min={10} max={60} step={1} value={fab.wallMm} onChange={(e) => setFab({ wallMm: +e.target.value })} style={rngStyle} /></Field>
              {fab.parts === 2 && <>
                <Field label="Clés de repérage"><select value={fab.key} onChange={(e) => setFab({ key: e.target.value as MoldSpec['key'] })} style={selStyle}><option value="sphere">⚪ Demi-sphères</option><option value="cone">🔺 Plots coniques</option></select></Field>
                <Field label={`Taille des clés — ${Math.round(fab.keySize * 100)} %`}><input type="range" min={0} max={1} step={0.05} value={fab.keySize} onChange={(e) => setFab({ keySize: +e.target.value })} style={rngStyle} /></Field>
                <Field label={`Jeu clé / logement — ${nf(fab.tolMm, 2)} mm`}><input type="range" min={0} max={1} step={0.05} value={fab.tolMm} onChange={(e) => setFab({ tolMm: +e.target.value })} style={rngStyle} /></Field>
              </>}
              <button onClick={castMold} disabled={orgBusy || moldBusy || orgTris === 0} style={{ ...selStyle, fontSize: 12, marginBottom: 6, opacity: orgBusy || moldBusy || orgTris === 0 ? 0.5 : 1, background: 'rgba(120,220,200,0.2)', borderColor: 'rgba(120,220,200,0.55)' }}>{moldBusy ? `⏳ Moule — ${moldProgress} %` : moldInfo ? '🧱 Refaire le moule' : '🧱 Fabriquer le moule'}</button>
              {moldMsg && <p style={{ ...hint, color: '#ffcf9a' }}>{moldMsg}</p>}
              {moldInfo && (() => {
                const L = (v: number) => (v * moldInfo.scale ** 3) / 1e6, k = moldInfo.scale, b = moldInfo.block
                const mix = plasterMix(moldInfo.parts.reduce((a, q) => a + L(q.volume), 0))
                return <>
                  <p style={{ ...hint, fontSize: 11, color: moldInfo.undercut > 0.01 ? '#ffcf9a' : '#a8f0e0' }}>{moldInfo.undercut > 0.01
                    ? `⚠ Contre-dépouille : ${nf(moldInfo.undercut * 100, 1)} % de la pièce resterait prise dans un moule rigide. ${moldInfo.n === 1 ? 'Essaie deux parties, ou une forme qui s\'évase vers le haut.' : 'Allège le relief, ou prévois un moule souple.'}`
                    : '✓ Dépouille : rien ne retient la pièce dans ce moule.'}</p>
                  <p style={{ ...hint, color: '#ece2d8', fontSize: 11, lineHeight: 1.5 }}>
                    Bloc : <b>{nf((b.max[0] - b.min[0]) * k)} × {nf((b.max[1] - b.min[1]) * k)} × {nf((b.max[2] - b.min[2]) * k)} mm</b><br />
                    {moldInfo.parts.map((q, i) => `${moldInfo.n === 1 ? 'Moule' : i === 0 ? 'Partie A' : 'Partie B'} : ${nf(L(q.volume), 2)} L${q.watertight ? '' : ' (maillage à vérifier)'}`).join(' · ')}<br />
                    Coulé en plâtre : ≈ <b>{nf(mix.plasterKg, 2)} kg</b> de plâtre et <b>{nf(mix.waterL, 2)} L</b> d'eau
                  </p>
                  <Field label={`Écart d'affichage — ${moldGap.toFixed(2)}`}><input type="range" min={0} max={1} step={0.01} value={moldGap} onChange={(e) => setMoldGap(+e.target.value)} style={rngStyle} /></Field>
                  <div style={{ display: 'flex', gap: 5, marginBottom: 6 }}>
                    {moldInfo.parts.map((_q, i) => <button key={i} onClick={() => exportMoldPart(i)} style={{ ...selStyle, flex: 1, fontSize: 11, padding: 7 }} title="Maillage fermé, en millimètres, retrait compensé.">🖨️ {moldInfo.n === 1 ? 'Moule' : i === 0 ? 'Partie A' : 'Partie B'} .stl</button>)}
                    <button onClick={dropMold} style={{ ...selStyle, width: 34, fontSize: 11, padding: 7, background: 'rgba(255,80,80,0.18)', borderColor: 'rgba(255,80,80,0.4)' }} title="Retirer le moule de la vue">✕</button>
                  </div>
                </>
              })()}
              <p style={hint}>Le moule épouse la peau extérieure de la pièce : ni les ajours ni le creux. Les fichiers sont les parties elles-mêmes (à imprimer pour estamper, ou comme modèles) ; le dosage plâtre / eau est un repère pour les couler (environ 73 d'eau pour 100 de plâtre), la fiche de ton plâtre fait foi.</p>
            </details>
          </>}
          </div>
        </div>
      )}

      {/* ── VOIR : la vue, les mains, le capteur ── */}
      <div style={{ ...barStyle, top: 16, right: 16 }}>
        <button onClick={() => setHandsPaused((v) => !v)} aria-pressed={handsPaused} style={barBtn(handsPaused, '90,200,255')} title="Fige le suivi des mains : la caméra n'agit plus sur la matière. Orbite, cadrage, souris et curseurs restent actifs. (Leap ou caméra)">{handsPaused ? '▶' : '⏸'}{narrow ? '' : handsPaused ? ' Mains en pause' : ' Mains'}</button>
        <button onClick={() => setShowSkeleton((v) => !v)} aria-pressed={showSkeleton} style={barBtn(showSkeleton)} title="Afficher le squelette des mains">✋{narrow ? '' : ' Squelette'}</button>
        {mode === 'organic' && <button onClick={() => setSpin((v) => !v)} aria-pressed={spin} style={barBtn(spin)} title="La pièce tourne lentement (présentation, vidéo)">🔄{narrow ? '' : ' Rotation'}</button>}
        <select value={bgMode} onChange={(e) => setBgMode(e.target.value as 'webcam' | 'black' | 'studio')} title="Fond de la vue" style={{ ...selStyle, width: 'auto', padding: '7px 6px', fontSize: 12 }}><option value="studio">🏛 Studio</option><option value="black">⬛ Noir</option><option value="webcam">📷 Webcam</option></select>
        <button onClick={() => setPop(pop === 'leap' ? null : 'leap')} aria-expanded={pop === 'leap'} style={barBtn(pop === 'leap')} title="Leap Motion : suivre les mains avec le capteur au lieu de la caméra">🛰{narrow ? '' : ' Leap'}</button>
      </div>
      {pop === 'leap' && <div style={{ ...popStyle, top: 70, right: 16, width: 'min(290px, calc(100vw - 32px))' }}><LeapToggle accent="#ff8c3c" /></div>}

      {/* ── FICHIER : faire entrer un objet, garder un projet, sortir une image ou un maillage ── */}
      {pop === 'proj' && <div style={{ ...popStyle, bottom: 74, left: fileLeft, transform: 'translateX(-50%)', width: 'min(320px, calc(100vw - 32px))', maxHeight: '60vh', overflowY: 'auto' }}>
          <Field label="Nom du projet">
            <input value={projName} onChange={(e) => setProjName(e.target.value)} placeholder="mon-vase" style={{ width: '100%', background: 'rgba(255,255,255,0.1)', border: '1px solid rgba(255,255,255,0.2)', color: 'white', padding: 8, borderRadius: 6, fontSize: 12, fontFamily: 'inherit' }} />
            <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
              <button onClick={doSaveProject} style={{ ...selStyle, flex: 1, fontSize: 11 }} title="Enregistre les réglages dans ce navigateur.">💾 Enregistrer</button>
              <button onClick={() => { const p = makeProject(projName, { org, orgSmooth, mainOnly, material, colorA, colorB, colorC, lamp, sourceName: orgSourceName || undefined, source: orgSourceRef.current }); downloadBlob(projectToBlob(p), `${p.name}.json`); setProjMsg('✓ Projet exporté en .json.') }} style={{ ...selStyle, flex: 1, fontSize: 11 }} title="Fichier portable, sauvegardable — inclut la forme source si tu en as une.">⬇ .json</button>
              <label style={{ ...selStyle, flex: 1, fontSize: 11, textAlign: 'center' }} title="Recharger un projet .json">⬆ Ouvrir<input type="file" accept=".json" onChange={(e) => { onLoadProjectFile(e.target.files?.[0] ?? null); e.currentTarget.value = '' }} style={{ display: 'none' }} /></label>
            </div>
            {projMsg && <p style={{ color: projMsg.startsWith('✓') ? '#a8f0e0' : '#ffcf9a', fontSize: 10, margin: '6px 0 0', lineHeight: 1.35 }}>{projMsg}</p>}
            {projList.length > 0 && <div style={{ display: 'grid', gap: 4, marginTop: 6 }}>{projList.map((p) => (
              <div key={p.name} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                <button onClick={() => doLoadProject(p.name)} style={{ ...selStyle, flex: 1, fontSize: 11, padding: 6, textAlign: 'left' }} title={`Enregistré le ${new Date(p.savedAt).toLocaleString('fr-FR')} · ${(p.bytes / 1024).toFixed(1)} ko${p.hasSource ? ' · avec forme source' : ''}`}>📂 {p.name}</button>
                <button onClick={() => { deleteProject(p.name); refreshProjects(); setProjMsg(`« ${p.name} » supprimé.`) }} style={{ ...selStyle, width: 34, fontSize: 11, padding: 6, background: 'rgba(255,80,80,0.18)', borderColor: 'rgba(255,80,80,0.4)' }} title="Supprimer">✕</button>
              </div>
            ))}</div>}
            <p style={{ color: '#7a6a58', fontSize: 10, margin: '6px 0 0', lineHeight: 1.35 }}>Un projet enregistre les <b>réglages</b>, pas le maillage : la forme est régénérée à l'identique. Seule une forme source importée voyage avec (et alourdit le fichier).</p>
          </Field>
      </div>}
      <div style={{ ...barStyle, bottom: 16, left: fileLeft, transform: 'translateX(-50%)', maxWidth: 'calc(100vw - 24px)' }}>
        <label style={{ ...barBtn(false), background: 'rgba(120,220,200,0.18)', borderColor: 'rgba(120,220,200,0.5)' }} title={`STL, OBJ, GLB, PLY, 3MF ou SVG. ${mode === 'organic' ? "L'objet devient le corps : il reçoit relief, coque, ajours et déformations." : mode === 'morph' ? "L'objet prend la place de la pâte : il est répliqué et déformé." : "L'objet prend la place de la pâte : il se sculpte."}`}>
          📥{narrow ? '' : ` Importer${mode === 'morph' ? ' à métamorphoser' : mode === 'sculpt' ? ' à sculpter' : ' comme corps'}`}
          <input type="file" accept={IMPORT_ACCEPT} aria-label="Importer un objet 3D" onChange={(e) => { onImport(e.target.files?.[0] ?? null); e.currentTarget.value = '' }} style={{ display: 'none' }} />
        </label>
        <button onClick={() => setPop(pop === 'proj' ? null : 'proj')} aria-expanded={pop === 'proj'} style={barBtn(pop === 'proj')} title="Enregistrer, rouvrir ou partager les réglages d'une pièce">💾{narrow ? '' : ' Projets'}</button>
        <span style={{ width: 1, alignSelf: 'stretch', background: 'rgba(255,255,255,0.18)', margin: '0 2px' }} />
        <button onClick={exportPng} style={barBtn()} title="Image de la vue">📸{narrow ? '' : ' PNG'}</button>
        <button onClick={() => { exportRef.current = 'glb' }} style={barBtn()} title="Maillage avec ses couleurs">🗿 .glb</button>
        <button onClick={() => { exportRef.current = 'stl' }} style={barBtn()} title="Maillage pour impression 3D">🖨️ .stl</button>
        <button onClick={() => { recording ? recCtl.current?.stop() : recCtl.current?.start() }} style={barBtn(recording, '255,40,60')} title="Enregistrer la vue en vidéo (WebM)">{recording ? '⏹' : '🔴'}{narrow ? '' : recording ? ' Arrêter' : ' Vidéo'}</button>
      </div>
      {!narrow && <div style={{ position: 'absolute', right: 20, top: 66, zIndex: 9, fontSize: 10, color: bgMode === 'studio' ? '#6f6a62' : '#8a8a8a', pointerEvents: 'none', textAlign: 'right', lineHeight: 1.4 }}>{mode === 'sculpt' ? 'clic gauche : sculpter · clic droit : tourner' : 'glisser : tourner'} · molette : zoom</div>}
    </div>
  )
}

/** Le profil d'une pièce tournée : six poignées, du pied au bord, à tirer de côté. */
function ProfileEditor({ value, onChange }: { value: number[]; onChange: (v: number[]) => void }) {
  const W = 268, H = 190, pad = 14, n = value.length, sc = (W / 2 - pad) / 0.84
  const drag = useRef(-1)
  const yOf = (t: number) => H - pad - t * (H - 2 * pad)
  const side = Array.from({ length: 41 }, (_v, i) => [profileRadius(value, i / 40) * sc, yOf(i / 40)])
  const path = `M ${side.map(([r, y]) => `${(W / 2 + r).toFixed(1)} ${y.toFixed(1)}`).join(' L ')} L ${[...side].reverse().map(([r, y]) => `${(W / 2 - r).toFixed(1)} ${y.toFixed(1)}`).join(' L ')} Z`
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    if (drag.current < 0) return
    const b = e.currentTarget.getBoundingClientRect(), r = Math.abs((e.clientX - b.left) * (W / b.width) - W / 2) / sc
    const v = value.slice(); v[drag.current] = Math.round(clamp(0.05, 0.8, r) * 100) / 100
    if (v[drag.current] !== value[drag.current]) onChange(v)
  }
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Profil de la pièce" onPointerMove={move} onPointerUp={() => { drag.current = -1 }} onPointerLeave={() => { drag.current = -1 }}
      style={{ width: '100%', display: 'block', background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.14)', borderRadius: 8, touchAction: 'none' }}>
      <line x1={W / 2} y1={4} x2={W / 2} y2={H - 4} stroke="rgba(255,255,255,0.22)" strokeDasharray="3 4" />
      <path d={path} fill="rgba(111,224,200,0.16)" stroke="#6fe0c8" strokeWidth={1.5} />
      {value.map((r, i) => <g key={i}>
        <line x1={W / 2} y1={yOf(i / (n - 1))} x2={W / 2 + r * sc} y2={yOf(i / (n - 1))} stroke="rgba(255,140,60,0.35)" />
        <circle cx={W / 2 + r * sc} cy={yOf(i / (n - 1))} r={7} fill="#ff8c3c" stroke="#1a1310" strokeWidth={1.5} style={{ cursor: 'ew-resize' }}
          onPointerDown={(e) => { drag.current = i; try { (e.currentTarget.ownerSVGElement as SVGSVGElement).setPointerCapture(e.pointerId) } catch { /* pointeur fabriqué */ } }}><title>{`Rayon ${r.toFixed(2)}`}</title></circle>
      </g>)}
    </svg>
  )
}

function downloadBlob(blob: Blob, name: string) { const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1500) }
const selStyle: React.CSSProperties = { width: '100%', background: 'rgba(255,255,255,0.1)', border: '1px solid rgba(255,255,255,0.2)', color: 'white', padding: 8, borderRadius: 6, cursor: 'pointer', fontWeight: 600, fontSize: 13 }
const barStyle: React.CSSProperties = { position: 'absolute', zIndex: 10, display: 'flex', gap: 6, alignItems: 'center', background: 'rgba(12,9,8,0.88)', padding: 7, borderRadius: 14, backdropFilter: 'blur(10px)', border: '1px solid rgba(255,140,60,0.22)', boxShadow: '0 8px 24px rgba(0,0,0,0.4)', color: '#ece2d8' }
const popStyle: React.CSSProperties = { position: 'absolute', zIndex: 12, boxSizing: 'border-box', background: 'rgba(12,9,8,0.94)', padding: 14, borderRadius: 14, backdropFilter: 'blur(10px)', border: '1px solid rgba(255,140,60,0.3)', boxShadow: '0 10px 30px rgba(0,0,0,0.5)', color: '#ece2d8' }
const rngStyle: React.CSSProperties = { width: '100%', accentColor: '#ff8c3c' }
const sect: React.CSSProperties = { borderTop: '1px solid rgba(255,255,255,0.12)', padding: '8px 0 2px', marginBottom: 4 }
const sum: React.CSSProperties = { fontSize: 11, color: '#6fe0c8', textTransform: 'uppercase', letterSpacing: 1, cursor: 'pointer', marginBottom: 8, userSelect: 'none' }
const hint: React.CSSProperties = { color: '#7a6a58', fontSize: 10, margin: '2px 0 8px', lineHeight: 1.35 }
const chkRow: React.CSSProperties = { display: 'flex', gap: 8, alignItems: 'center', fontSize: 12, color: '#ece2d8', marginTop: 8, marginBottom: 8, cursor: 'pointer' }
function Field({ label, children }: { label: string; children: React.ReactNode }) { return (<div style={{ marginBottom: 12 }}><div style={{ fontSize: 11, color: '#ff8c3c', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 5 }}>{label}</div>{children}</div>) }
