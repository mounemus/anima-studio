/**
 * Atelier « Acquisition 3D » (`/kinect`, ex-atelier Kinect) — faire entrer le réel dans DigiArt.
 * Par le Kinect de Xbox 360 : nuage de points 3D en direct, squelettes, masque de présence pour le mapping (réglé
 * ici, utilisé par le studio principal), scan 3D d'une vue ou autour d'un objet. Par le téléphone : photogrammétrie
 * (`PhotoScan.tsx`, page `/capture`). Les scans s'exportent en PLY, STL ou GLB.
 * Le Kinect arrive par le pont local `bridge/kinect/lancer.cmd` (`link.ts`), la photogrammétrie par `bridge/photo/lancer.cmd`.
 */
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { giveScan, hasPhotos } from './handoff'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js'
import { PLYExporter } from 'three/examples/jsm/exporters/PLYExporter.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { useKinect, kinect, kinectView, connectKinect, turnKinectOff, autoConnectKinect, sendKinect, setKinectSettings, setMaskOpts, captureBackground, requestSnap, kinectMask, startFusion, stopFusion, requestFusionMesh } from './link'
import { senseBus } from '../senses/SenseBus'
import { BONES, SCAN_DEFAULTS, pointAt, present, meshFromDepth, depthStats, type DepthFrame, type ScanOpts, type MaskMode, type Mesh } from './core'
import { refine, meshStats, RECIPE_DEFAULTS, type Recipe, type Holes } from './refine'
import { askAdvice, localAdvice, type Advice, type Origin } from './advice'
import { AtelierMenu } from '../ui/ateliers'
import { PhotoScan } from './PhotoScan'
import { usePhone, viewNow, isPhone } from '../ui/phone'

const ACCENT = '#35e0c8'
const LIN = Float32Array.from({ length: 256 }, (_, i) => { const c = i / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 })
const MAX_PTS = 320 * 240
/** Gabarits du scan autour d'un objet : côté du cube (m) et distance de l'objet au départ (m). */
const CUBES = [{ size: 0.768, dist: 1.0, label: 'Objet (cube de 0,75 m)' }, { size: 1.5, dist: 1.3, label: 'Buste, meuble (cube de 1,5 m)' }, { size: 3, dist: 2, label: 'Personne, coin de pièce (cube de 3 m)' }]
const WHO = [[1, 0.82, 0.25], [0.3, 0.9, 1], [1, 0.45, 0.75], [0.6, 1, 0.4], [0.75, 0.6, 1], [1, 0.6, 0.3]]

/** Bouton de la barre du haut du studio principal : relie ou coupe le Kinect. */
export function KinectToggle() {
  const { status, message, sim } = useKinect()
  useEffect(() => { autoConnectKinect() }, [])
  const on = status === 'on'
  return (
    <button onClick={() => (on || status === 'connecting' ? turnKinectOff() : connectKinect())} className={on ? 'primary' : ''}
      title={message || 'Kinect : posture et masque de présence par le capteur de profondeur (marche dans le noir). Réglages dans l\'atelier Acquisition 3D.'}>
      Kinect{sim && on ? ' (simulé)' : ''}{status === 'error' && <span style={{ color: '#ff6b6b', marginLeft: 4 }} aria-label="erreur">!</span>}
    </button>
  )
}

function save(data: BlobPart, ext: string) {
  const d = new Date(), p = (n: number) => String(n).padStart(2, '0')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([data]))
  a.download = `scan-3d-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.${ext}`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

function Slider({ label, value, min, max, step = 1, unit = '', onChange, onCommit }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void; onCommit?: () => void }) {
  return (
    <label style={{ display: 'block', fontSize: 11, color: '#aaa', margin: '8px 0 2px' }}>
      <span style={{ display: 'flex', justifyContent: 'space-between' }}><span>{label}</span><span style={{ color: '#fff' }}>{step < 1 ? value.toFixed(2) : value}{unit}</span></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} onPointerUp={onCommit} onKeyUp={onCommit} style={{ width: '100%', accentColor: ACCENT }} />
    </label>
  )
}
const Check = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) => (
  <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12, color: '#ccc', margin: '5px 0' }}>
    <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ accentColor: ACCENT }} /> {label}
  </label>
)
/** `bare` : toujours ouverte et sans titre (affichage téléphone). Reste un `<details>` : son contenu n'est pas remonté. */
const Section = ({ title, children, open = false, bare = false }: { title: string; children: React.ReactNode; open?: boolean; bare?: boolean }) => (
  <details open={open || bare} style={bare ? undefined : { borderTop: '1px solid rgba(255,255,255,0.12)', padding: '8px 0' }}>
    <summary style={{ display: bare ? 'none' : undefined, cursor: 'pointer', fontSize: 13, fontWeight: 600, color: '#fff' }}>{title}</summary>
    {children}
  </details>
)

export function KinectStudio() {
  const k = useKinect(), navigate = useNavigate()
  const { settings } = k, m = settings.mask
  const mountRef = useRef<HTMLDivElement>(null), insetRef = useRef<HTMLCanvasElement>(null), fusionRef = useRef<HTMLCanvasElement>(null)
  // Téléphone : reconnu au pointeur tactile, pas à la largeur (980 px en « version pour ordinateur »). L'atelier s'y
  // réduit au scan par photos : la vue 3D en haut, le panneau en bas, grossi de `fit`. `full` rend l'atelier entier.
  const { phone, touch, fit, wide } = usePhone()
  const [full, setFull] = useState(false)
  const compact = phone && !full
  const [panelOpen, setPanelOpen] = useState(() => window.innerWidth > 700 || hasPhotos() || isPhone(viewNow()))
  const [mirror, setMirror] = useState(true)
  const [ptSize, setPtSize] = useState(2)
  const [tiltWant, setTiltWant] = useState<number | null>(null)
  const [scan, setScan] = useState<ScanOpts>(SCAN_DEFAULTS)
  const [snap, setSnap] = useState<DepthFrame | null>(null)
  const [showScan, setShowScan] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [stats, setStats] = useState({ fps: 0, valid: 0, near: 0, people: [] as string[] })
  const [scanInfo, setScanInfo] = useState('')
  const [mode, setMode] = useState<'vue' | 'autour' | 'photo'>(() => (hasPhotos() || viewNow().coarse ? 'photo' : 'vue'))   // une vue (Kinect posé), autour d'un objet (Kinect à la main), photos du téléphone
  const around = mode === 'autour'
  const [cube, setCube] = useState({ size: 1.5, vox: 384, dist: 1.3 })
  const [meshStep, setMeshStep] = useState(1)
  const live = useRef({ mirror, ptSize, scan, showScan, compact })
  live.current = { mirror, ptSize, scan, showScan, compact }
  const three = useRef<{ mesh: THREE.Mesh; cloud: THREE.Points; shot: () => string; look: (keep?: boolean) => void } | null>(null)
  const [fromCapture] = useState(hasPhotos)   // arrivé de la page de prise de vue avec des photos : la section Scan 3D s'ouvre
  const raw = useRef<{ mesh: Mesh; around: boolean; origine?: Origin } | null>(null)   // le scan tel qu'il est sorti, avant finition
  const [recipe, setRecipe] = useState<Recipe>(RECIPE_DEFAULTS)
  const [advice, setAdvice] = useState<Advice | null>(null)
  const [aiNote, setAiNote] = useState('')
  const [refined, setRefined] = useState('')

  useEffect(() => { autoConnectKinect() }, [])

  // téléphone : replier ou rouvrir le panneau, ou coucher l'appareil, change la taille de la vue ; le sujet y est recadré
  useEffect(() => { if (!compact) return; const t = setTimeout(() => three.current?.look(true), 80); return () => clearTimeout(t) }, [panelOpen, compact, wide])

  // ---------- scène 3D + image de profondeur, redessinées à chaque image reçue ----------
  useEffect(() => {
    const mount = mountRef.current!, inset = insetRef.current!
    const renderer = new THREE.WebGLRenderer({ antialias: true })
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))
    mount.appendChild(renderer.domElement)
    const scene = new THREE.Scene()
    scene.background = new THREE.Color(0x05060d)
    const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 30)
    camera.position.set(0, 0.4, 1.6)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.target.set(0, 0, -2); controls.enableDamping = true
    scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 1.6))
    const sun = new THREE.DirectionalLight(0xffffff, 1.4); sun.position.set(0.5, 1, 2); scene.add(sun)

    // Tout ce qui vient du capteur vit dans ce groupe : repère du capteur (z devant lui), retourné pour l'écran.
    const world = new THREE.Group(); scene.add(world)
    const cloudGeo = new THREE.BufferGeometry()
    const pos = new Float32Array(MAX_PTS * 3), col = new Float32Array(MAX_PTS * 3)
    cloudGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage))
    cloudGeo.setAttribute('color', new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage))
    cloudGeo.setDrawRange(0, 0)
    cloudGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 2), 20)
    const cloudMat = new THREE.PointsMaterial({ size: 2, sizeAttenuation: false, vertexColors: true })
    const cloud = new THREE.Points(cloudGeo, cloudMat); world.add(cloud)

    const boneGeo = new THREE.BufferGeometry()
    const bpos = new Float32Array(6 * BONES.length * 6), bcol = new Float32Array(bpos.length)
    boneGeo.setAttribute('position', new THREE.BufferAttribute(bpos, 3).setUsage(THREE.DynamicDrawUsage))
    boneGeo.setAttribute('color', new THREE.BufferAttribute(bcol, 3).setUsage(THREE.DynamicDrawUsage))
    boneGeo.boundingSphere = cloudGeo.boundingSphere
    const bones = new THREE.LineSegments(boneGeo, new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false }))
    bones.renderOrder = 2; world.add(bones)

    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ color: 0xcfd6e6, roughness: 0.85, side: THREE.DoubleSide }))
    mesh.visible = false; world.add(mesh)
    // Le capteur lui-même : une petite barre à l'origine.
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.04, 0.06), new THREE.MeshBasicMaterial({ color: 0x35e0c8, wireframe: true, transparent: true, opacity: 0.5 }))
    world.add(bar)
    // Ce que le modèle verra : la vue 3D telle qu'elle est affichée, réduite à 1024 px, en JPEG (base64 sans en-tête).
    const shot = () => {
      renderer.render(scene, camera)
      const src = renderer.domElement, k = Math.min(1, 1024 / Math.max(src.width, src.height)), c = document.createElement('canvas')
      c.width = Math.max(1, Math.round(src.width * k)); c.height = Math.max(1, Math.round(src.height * k))
      c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height)
      return c.toDataURL('image/jpeg', 0.85).split(',')[1] ?? ''
    }
    // Cadre la vue sur le scan affiché (un scan par photos n'est pas là où le Kinect regarde).
    // `keep` : la vue a changé de taille, on garde le côté d'où l'on regardait. Vue étroite (téléphone debout) : on recule d'autant.
    const look = (keep = false) => {
      mesh.geometry.computeBoundingSphere()
      const s = mesh.geometry.boundingSphere
      if (!s || !(s.radius > 0)) return
      const c = world.localToWorld(s.center.clone()), d = Math.max(0.25, s.radius * 2.9 / Math.min(1, camera.aspect))
      const dir = keep ? camera.position.clone().sub(controls.target).normalize() : new THREE.Vector3(0, 0.25, 1).normalize()
      controls.target.copy(c); camera.position.copy(c).addScaledVector(dir, d)
    }
    three.current = { mesh, cloud, shot, look }

    const g2 = inset.getContext('2d')!
    let img = g2.createImageData(320, 240)
    const gf = fusionRef.current!.getContext('2d')!
    let fimg = gf.createImageData(320, 240), pseq = -1
    let seq = -1, frames = 0, statAt = performance.now(), raf = 0

    const resize = () => { const w = mount.clientWidth, h = mount.clientHeight; renderer.setSize(w, h); camera.aspect = w / Math.max(1, h); camera.updateProjectionMatrix() }
    resize(); const sized = new ResizeObserver(resize); sized.observe(mount)   // la vue change aussi de taille quand le panneau du téléphone se replie

    const draw = () => {
      raf = requestAnimationFrame(draw)
      const L = live.current, f = kinect.frame, v = kinectView()
      bar.visible = !L.compact   // sans Kinect (téléphone), la barre du capteur ne veut rien dire
      world.scale.set(L.mirror ? 1 : -1, 1, -1)
      cloudMat.size = L.ptSize
      cloud.visible = bones.visible = !L.showScan; mesh.visible = L.showScan
      if (f && kinect.seq !== seq) {
        seq = kinect.seq; frames++
        const d = f.depth, mo = v.settings.mask, bg = mo.mode === 'change' && kinect.bg?.length === d.length ? kinect.bg : null
        const noBg = mo.mode === 'change' && !bg
        if (img.width !== f.w || img.height !== f.h) { inset.width = f.w; inset.height = f.h; img = g2.createImageData(f.w, f.h) }
        const px = img.data
        let n = 0
        for (let y = 0, i = 0; y < f.h; y++) for (let x = 0; x < f.w; x++, i++) {
          const s = d[i], mm = s >> 3, o = i * 4
          px[o + 3] = 255
          if (!mm) { px[o] = 8; px[o + 1] = 9; px[o + 2] = 16; continue }
          const t = Math.min(1, Math.max(0, (mm - 500) / 3500)), gy = 235 - t * 190
          if (!noBg && present(s, bg ? bg[i] : 0, mo)) { px[o] = 20; px[o + 1] = 120 + gy * 0.5; px[o + 2] = 100 + gy * 0.45 }
          else { px[o] = gy * 0.8; px[o + 1] = gy * 0.8; px[o + 2] = gy * 0.86 }
          if (n >= MAX_PTS) continue
          pointAt(x, y, mm, f.w, f.h, v.focal, pos, n * 3)
          const who = s & 7, dim = mm < L.scan.near || mm > L.scan.far ? 0.4 : 1
          if (f.rgb) { col[n * 3] = LIN[f.rgb[i * 3]]; col[n * 3 + 1] = LIN[f.rgb[i * 3 + 1]]; col[n * 3 + 2] = LIN[f.rgb[i * 3 + 2]] }
          else if (who) { const c = WHO[who - 1] ?? WHO[0]; col[n * 3] = c[0]; col[n * 3 + 1] = c[1]; col[n * 3 + 2] = c[2] }
          else { col[n * 3] = (0.75 - t * 0.6) * dim; col[n * 3 + 1] = (0.35 + 0.45 * Math.sin(t * Math.PI)) * dim; col[n * 3 + 2] = (0.3 + t * 0.7) * dim }
          n++
        }
        cloudGeo.setDrawRange(0, n)
        cloudGeo.attributes.position.needsUpdate = true; cloudGeo.attributes.color.needsUpdate = true
        g2.putImageData(img, 0, 0)

        let b = 0
        g2.lineWidth = 2
        for (const p of kinect.people) {
          const c = WHO[(p.i - 1) % 6]
          if (!p.j) continue
          g2.strokeStyle = `rgb(${c[0] * 255},${c[1] * 255},${c[2] * 255})`
          g2.beginPath()
          for (const [a, z] of BONES) {
            const ja = p.j[a], jz = p.j[z]
            if (!ja[3] || !jz[3]) continue
            g2.moveTo(ja[4] * f.w, ja[5] * f.h); g2.lineTo(jz[4] * f.w, jz[5] * f.h)
            bpos.set([ja[0], ja[1], ja[2], jz[0], jz[1], jz[2]], b * 6)
            bcol.set([c[0], c[1], c[2], c[0], c[1], c[2]], b * 6); b++
          }
          g2.stroke()
        }
        boneGeo.setDrawRange(0, b * 2)
        boneGeo.attributes.position.needsUpdate = true; boneGeo.attributes.color.needsUpdate = true
      }
      if (!f) { cloudGeo.setDrawRange(0, 0); boneGeo.setDrawRange(0, 0) }
      const now = performance.now()
      if (now - statAt > 500) {
        const st = f ? depthStats(f) : { valid: 0, near: 0 }
        setStats({
          fps: Math.round(frames * 1000 / (now - statAt)), valid: f ? Math.round(st.valid * 100 / f.depth.length) : 0, near: st.near,
          people: kinect.people.map((p) => `Personne ${p.i} : ${p.p[2].toFixed(2)} m${p.j ? '' : ' (position seule)'}`),
        })
        frames = 0; statAt = now
      }
      const pv = kinect.preview
      if (pv && kinect.previewSeq !== pseq) {   // aperçu du scan autour d'un objet : ce que le cube contient, vu du capteur
        pseq = kinect.previewSeq
        if (fimg.width !== pv.w || fimg.height !== pv.h) { gf.canvas.width = pv.w; gf.canvas.height = pv.h; fimg = gf.createImageData(pv.w, pv.h) }
        for (let i = 0, o = 0; i < pv.rgb.length; i += 3, o += 4) { fimg.data[o] = pv.rgb[i]; fimg.data[o + 1] = pv.rgb[i + 1]; fimg.data[o + 2] = pv.rgb[i + 2]; fimg.data[o + 3] = 255 }
        gf.putImageData(fimg, 0, 0)
      }
      controls.update()
      renderer.render(scene, camera)
    }
    draw()
    if (import.meta.env.DEV) (window as any).__kinect = { kinect, scene, camera, world, view: kinectView, mask: kinectMask, bus: senseBus }
    return () => {
      cancelAnimationFrame(raf); sized.disconnect()
      controls.dispose(); renderer.dispose(); cloudGeo.dispose(); boneGeo.dispose(); mesh.geometry.dispose()
      mount.removeChild(renderer.domElement); three.current = null
    }
  }, [])

  // ---------- scan : la capture est gardée, le maillage est refait quand un réglage change ----------
  /** Affiche un maillage. `fresh` = un nouveau scan (il devient le point de départ de la finition), sinon le résultat d'une finition. */
  const show = (r: Mesh, empty: string, fresh: 'vue' | 'autour' | false) => {
    const t = three.current
    if (!t) return
    if (fresh) { raw.current = { mesh: r, around: fresh === 'autour' }; setAdvice(null); setAiNote(''); setRefined('') }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(r.positions, 3))
    if (r.colors) g.setAttribute('color', new THREE.BufferAttribute(Float32Array.from(r.colors, (c) => LIN[Math.max(0, Math.min(255, Math.round(c * 255)))]), 3))
    g.setIndex(new THREE.BufferAttribute(r.indices, 1))
    g.computeVertexNormals(); g.computeBoundingBox()
    t.mesh.geometry.dispose(); t.mesh.geometry = g
    const mat = t.mesh.material as THREE.MeshStandardMaterial
    mat.vertexColors = !!r.colors; mat.color.set(r.colors ? 0xffffff : 0xcfd6e6); mat.needsUpdate = true
    const s = g.boundingBox!.getSize(new THREE.Vector3())
    setScanInfo(r.indices.length ? `${(r.positions.length / 3).toLocaleString('fr')} sommets, ${(r.indices.length / 3).toLocaleString('fr')} triangles, ${Math.round(s.x * 1000)} × ${Math.round(s.y * 1000)} × ${Math.round(s.z * 1000)} mm` : empty)
  }
  useEffect(() => { if (snap) show(meshFromDepth(snap, scan, k.focal), 'Rien entre ces deux distances : élargir la plage.', 'vue') }, [snap, scan, k.focal])

  // Scan autour d'un objet : le pont reconstruit, l'atelier ne fait que demander le maillage à la fin.
  const finishAround = async () => {
    setBusy(true); setNote('Fabrication du maillage…')
    const r = await requestFusionMesh(meshStep)
    setBusy(false)
    if (!r) { setNote("Le pont n'a pas renvoyé de maillage."); return }
    setNote(''); setSnap(null); show(r, "Rien : le cube est vide. Viser l'objet à la distance réglée, puis recommencer.", 'autour'); setShowScan(true); stopFusion()
  }

  // ---------- assistant de finition : le modèle reconnaît et règle la recette, le calcul se fait ici ----------
  const recognise = async () => {
    const t = three.current, src = raw.current
    if (!t || !src) return
    setBusy(true); setAiNote('Le modèle regarde le scan…')
    const stats = meshStats(src.mesh)
    try {
      const a = await askAdvice(t.shot(), stats, src.around, src.origine)
      setAdvice(a); setRecipe(a.recette); setAiNote('')
    } catch (e: any) {
      setAdvice(null); setRecipe(localAdvice(stats))
      setAiNote(`IA indisponible (${e?.message ?? e}) : recette réglée d'après les seules mesures, sans reconnaissance.`)
    }
    setBusy(false)
  }
  const applyRecipe = () => {
    const src = raw.current
    if (!src) return
    setBusy(true)
    setTimeout(() => {   // laisser l'écran afficher « calcul… » avant de bloquer
      // ponytail: calcul dans le fil d'affichage (une à deux secondes pour 500 000 triangles) ; le passer dans un worker si les scans grossissent
      const t0 = performance.now(), out = refine(src.mesh, recipe), s = meshStats(out)
      show(out, 'Il ne reste rien après cette finition : décocher le retrait du support.', false)
      setRefined(`Après finition : ${s.pieces} pièce${s.pieces > 1 ? 's' : ''}, ${s.holes ? `${s.holes} trou${s.holes > 1 ? 's' : ''} encore ouvert${s.holes > 1 ? 's' : ''}` : 'fermé, sans trou'} (${Math.round(performance.now() - t0)} ms)`)
      setShowScan(true); setBusy(false)
    }, 30)
  }
  const backToRaw = () => { const src = raw.current; if (src) { show(src.mesh, '', false); setRefined('') } }

  /** Un scan d'après photos (photogrammétrie ou silhouettes), déjà redressé et à l'échelle : montré tel qu'il est (pas en miroir), vue cadrée sur lui. */
  const fromPhotos = (r: Mesh, origine: Origin) => {
    setSnap(null); setMirror(false); live.current.mirror = false
    show(r, "Rien autour du point visé : agrandir « Garder autour du point visé ».", 'autour'); setShowScan(true)
    if (raw.current) raw.current.origine = origine
    requestAnimationFrame(() => requestAnimationFrame(() => three.current?.look()))   // après que la vue a quitté le miroir
  }

  const capture = async () => {
    setBusy(true); setNote('Capture : ne pas bouger…')
    const f = await requestSnap(15)
    setBusy(false)
    if (!f) { setNote("Le pont n'a pas renvoyé de capture."); return }
    setNote(''); setSnap(f); setShowScan(true)
  }

  const exportScan = (kind: 'ply' | 'stl' | 'glb') => {
    const src = three.current?.mesh.geometry
    if (!src?.index?.count) return
    const g = src.clone()
    if (kind !== 'glb') g.scale(1000, 1000, 1000)   // millimètres pour l'impression ; le glTF reste en mètres
    g.computeBoundingBox(); const c = g.boundingBox!.getCenter(new THREE.Vector3()); g.translate(-c.x, -c.y, -c.z)
    const obj = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: g.hasAttribute('color') }))
    if (kind === 'stl') save((new STLExporter().parse(obj, { binary: true }) as DataView).buffer as ArrayBuffer, 'stl')
    else if (kind === 'ply') new PLYExporter().parse(obj, (res) => save(res as ArrayBuffer, 'ply'), { binary: true, littleEndian: true })
    else new GLTFExporter().parse(obj, (res) => save(res as ArrayBuffer, 'glb'), (e) => setNote(`Export refusé : ${e}`), { binary: true })
  }

  /** Le scan affiché (fini ou brut) part dans l'atelier Sculpture, qui l'importe comme un fichier .glb. */
  const toSculpt = () => {
    const src = three.current?.mesh.geometry
    if (!src?.index?.count) return
    const g = src.clone()
    g.computeBoundingBox(); const c = g.boundingBox!.getCenter(new THREE.Vector3()); g.translate(-c.x, -c.y, -c.z)
    new GLTFExporter().parse(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: g.hasAttribute('color') })),
      (res) => { giveScan(new File([res as ArrayBuffer], 'scan-kinect.glb', { type: 'model/gltf-binary' })); navigate('/sculpt') },
      (e) => setNote(`Envoi refusé : ${e}`), { binary: true })
  }

  const on = k.status === 'on', seeing = on && k.live
  const btn: React.CSSProperties = { width: '100%', boxSizing: 'border-box', background: 'rgba(255,255,255,0.1)', border: '1px solid rgba(255,255,255,0.2)', color: 'white', padding: compact ? 12 : 8, borderRadius: compact ? 10 : 6, cursor: 'pointer', fontWeight: 600, fontSize: compact ? 14 : 13, justifyContent: 'center' }
  const hint: React.CSSProperties = { fontSize: compact ? 12 : 11, lineHeight: 1.4, color: '#9a9aa5', margin: '6px 0' }
  const zoom = fit * 1.12   // téléphone : grossissement du panneau
  // téléphone : la vue 3D en haut et le panneau dessous ; appareil couché, la vue à gauche et le panneau à droite
  const view: React.CSSProperties = wide ? { position: 'absolute', left: 0, top: 0, bottom: 0, width: panelOpen ? '45%' : '100%' } : { position: 'absolute', left: 0, right: 0, top: 0, height: panelOpen ? '40%' : '100%' }
  const sheet: React.CSSProperties = wide ? { right: 0, top: 0, bottom: 0, width: '55%', borderLeft: '1px solid rgba(255,255,255,0.2)' } : { left: 0, right: 0, bottom: 0, height: '60%', borderTop: '1px solid rgba(255,255,255,0.2)', borderRadius: '18px 18px 0 0' }
  /** Du téléphone, on scanne avec son appareil photo : la page de prise de vue, déjà réglée, puis retour ici avec les photos. */
  const toCapture = (sujet: string, forme: string, prise: string) => {
    try { void (window as any).DeviceOrientationEvent?.requestPermission?.()?.catch?.(() => { /* refusé : photos sans orientation */ }) } catch { /* pas d'iPhone */ }
    navigate('/capture', { state: { solo: true, sujet, forme, prise } })
  }

  return (
    <div style={{ position: 'fixed', inset: 0, background: '#05060d', overflow: 'hidden', fontFamily: 'system-ui' }}>
      <div ref={mountRef} style={compact ? view : { position: 'absolute', inset: 0 }} />
      {compact && !scanInfo && <div style={{ ...view, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
        <div style={{ zoom, textAlign: 'center', color: '#8b90a0', fontSize: 13, lineHeight: 1.6, padding: 16 }}><div style={{ fontSize: 34 }}>📷</div>Le sujet scanné apparaîtra ici, en 3D.<br />Choisir · photographier · tourner autour</div>
      </div>}
      {compact && !panelOpen && <button onClick={() => setPanelOpen(true)} style={{ ...btn, zoom, position: 'absolute', left: '50%', bottom: 'calc(14px + env(safe-area-inset-bottom))', transform: 'translateX(-50%)', width: 'auto', padding: '10px 18px', background: 'rgba(20,22,32,0.9)' }}>▴ Réglages et export</button>}
      <div style={{ position: 'absolute', inset: 0, paddingLeft: panelOpen ? 316 : 0, display: k.fusion.on ? 'flex' : 'none', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none', background: 'rgba(5,6,13,0.85)' }}>
        <canvas ref={fusionRef} width={320} height={240} aria-label="Aperçu du scan autour de l'objet : ce que le cube contient, vu du capteur"
          style={{ height: 'min(88vh, 62vw)', maxWidth: '100%', aspectRatio: '4 / 3', borderRadius: 12, border: `2px solid ${k.fusion.ok ? ACCENT : '#ff9b4a'}` }} />
      </div>
      <canvas ref={insetRef} width={320} height={240} aria-label="Image de profondeur du Kinect, présence en couleur, squelettes"
        style={{ position: 'absolute', right: 16, bottom: 16, width: 'min(320px, 40vw)', borderRadius: 10, border: '1px solid rgba(255,255,255,0.2)', display: seeing && !k.fusion.on ? 'block' : 'none' }} />
      {k.sim && on && <div style={{ position: 'absolute', top: 16, right: 16, padding: '6px 12px', borderRadius: 8, background: '#ffd200', color: '#000', fontWeight: 700, fontSize: 12 }}>CAPTEUR SIMULÉ</div>}
      {!panelOpen && !compact && <button onClick={() => setPanelOpen(true)} aria-label="Ouvrir le panneau" style={{ ...btn, position: 'absolute', top: 16, left: 16, width: 'auto', padding: '8px 12px' }}>☰</button>}
      {/* replié, le panneau reste monté (seulement masqué) : les photos reçues et le rapport du scan y vivent */}
      <div style={compact
        ? { position: 'absolute', ...sheet, display: panelOpen ? 'block' : 'none', boxSizing: 'border-box', background: '#0b0c13', overflowY: 'auto', color: '#ccc' }
        : { position: 'absolute', top: 16, left: 16, width: 300, maxWidth: 'calc(100vw - 32px)', display: panelOpen ? 'block' : 'none', boxSizing: 'border-box', background: 'rgba(10,10,15,0.88)', padding: 16, borderRadius: 16, backdropFilter: 'blur(10px)', border: '1px solid rgba(255,255,255,0.15)', maxHeight: 'calc(100vh - 32px)', overflowY: 'auto', color: '#ccc' }}>
        <div style={compact ? { zoom, padding: '12px 16px calc(22px + env(safe-area-inset-bottom))' } : undefined}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <strong style={{ color: '#fff', fontSize: compact ? 16 : 15 }}>Acquisition 3D</strong>
            <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}><AtelierMenu />
              {compact ? <button onClick={() => setPanelOpen(false)} disabled={!scanInfo} title="Voir le sujet en grand" style={{ ...btn, width: 'auto', padding: '7px 12px', fontSize: 13, opacity: scanInfo ? 1 : 0.4 }}>⤢ Voir en grand</button>
                : <button onClick={() => setPanelOpen(false)} aria-label="Replier le panneau" style={{ background: 'transparent', border: 'none', color: '#aaa', cursor: 'pointer', fontSize: 16 }}>«</button>}</span>
          </div>
          {!compact && <>
          <button onClick={() => (on || k.status === 'connecting' ? turnKinectOff() : connectKinect())} aria-pressed={on} style={{ ...btn, background: on ? ACCENT : btn.background, color: on ? '#000' : '#fff' }}>
            Kinect {on ? '— relié (couper)' : k.status === 'connecting' ? '— recherche… (annuler)' : '— relier'}
          </button>
          {k.message && <div role="status" style={{ ...hint, color: k.status === 'error' || on ? '#ffb86b' : '#9a9aa5' }}>{k.message}</div>}
          {!on && <p style={hint}>Pour le Kinect : sur ce PC, lancer d'abord le pont : double-clic sur <code>bridge\kinect\lancer.cmd</code> dans le dossier de DigiArt (ajouter <code>--sim</code> pour un capteur simulé).</p>}
          {seeing && <div style={{ ...hint, color: '#7ddc9a' }}>{stats.fps} images/s · {stats.valid} % de points lus · au plus près {(stats.near / 1000).toFixed(2)} m
            {stats.people.map((p) => <div key={p}>{p}</div>)}{!stats.people.length && <div style={{ color: '#9a9aa5' }}>Personne en vue (se tenir entre 1 et 4 m, corps entier visible).</div>}</div>}
          </>}
          {note && <div role="status" style={{ ...hint, color: '#ffd200' }}>{note}</div>}

          {!compact && <>
          <Section title="Capteur et vue" open={!fromCapture && !touch}>
            <Slider label="Inclinaison du capteur (moteur)" value={tiltWant ?? k.tilt} min={-27} max={27} unit="°" onChange={setTiltWant}
              onCommit={() => { if (tiltWant !== null) { sendKinect({ cmd: 'tilt', angle: tiltWant }); setTimeout(() => setTiltWant(null), 2500) } }} />
            <Check label="Couleur de la caméra sur les points" checked={settings.color} onChange={(v) => setKinectSettings({ color: v })} />
            <Check label="Personnes assises (haut du corps seul)" checked={k.seated} onChange={(v) => sendKinect({ cmd: 'opts', seated: v })} />
            <Check label="Vue en miroir" checked={mirror} onChange={setMirror} />
            <Slider label="Taille des points" value={ptSize} min={1} max={6} onChange={setPtSize} />
            <p style={hint}>Glisser : tourner la vue. Molette : zoom. Clic droit : déplacer.</p>
          </Section>

          <Section title="Suivi et mapping (vers le studio)">
            <p style={hint}>Ce que le studio principal reçoit du Kinect, caméra éteinte et même dans le noir. En couleur dans l'image en bas à droite : ce qui compte comme présence.</p>
            <Check label="Masque de présence (obstacle « silhouette », masques)" checked={settings.feedMask} onChange={(v) => setKinectSettings({ feedMask: v })} />
            <Check label="Posture du corps (33 jalons)" checked={settings.feedPose} onChange={(v) => setKinectSettings({ feedPose: v })} />
            <Check label="Main la plus avancée (sans pince : pas de doigts)" checked={settings.feedHand} onChange={(v) => setKinectSettings({ feedHand: v })} />
            <Check label="Mains pour les autres ateliers (main fermée = pince)" checked={settings.hands} onChange={(v) => setKinectSettings({ hands: v })} />
            <p style={hint}>Dans Sketch, Esquisse spatiale, Lutherie d'air, Mandala, Poterie et Sculpture : debout à 1,5–3 m, lever la main la transforme en curseur, la fermer pince (dessine, saisit), baisser le bras lâche. {k.grip ? `En ce moment : ${k.who} personne${k.who > 1 ? 's' : ''} suivie${k.who > 1 ? 's' : ''}, ${k.inZone} main${k.inZone > 1 ? 's' : ''} levée${k.inZone > 1 ? 's' : ''}.` : on && k.live ? 'Ce pont ne reconnaît pas encore la main fermée (Developer Toolkit 1.8 absent, ou personne vue).' : ''}</p>
            <label style={{ fontSize: 11, color: '#aaa', display: 'block', marginTop: 8 }}>Ce qui compte comme présence
              <select value={m.mode} onChange={(e) => setMaskOpts({ mode: e.target.value as MaskMode })} style={{ ...btn, fontWeight: 400, marginTop: 3 }}>
                <option value="people">Les personnes reconnues</option>
                <option value="slice">Tout ce qui est entre deux distances</option>
                <option value="change">Tout ce qui vient devant le décor mémorisé</option>
              </select>
            </label>
            {m.mode !== 'people' && <>
              <Slider label="À partir de" value={m.near} min={400} max={4000} step={50} unit=" mm" onChange={(v) => setMaskOpts({ near: Math.min(v, m.far - 50) })} />
              <Slider label="Jusqu'à" value={m.far} min={450} max={8000} step={50} unit=" mm" onChange={(v) => setMaskOpts({ far: Math.max(v, m.near + 50) })} />
            </>}
            {m.mode === 'change' && <>
              <Slider label="Épaisseur minimale devant le décor" value={m.tol} min={15} max={300} step={5} unit=" mm" onChange={(v) => setMaskOpts({ tol: v })} />
              <button onClick={captureBackground} disabled={!seeing} style={btn}>{k.hasBg ? 'Décor mémorisé — recommencer' : 'Mémoriser le décor vide'}</button>
              <p style={hint}>Sortir du champ, mémoriser, revenir : une main posée sur un mur ou une table devient une présence (surface tactile).</p>
            </>}
            <div style={{ fontSize: 11, color: '#aaa', marginTop: 10 }}>Caler le masque sur l'image projetée</div>
            <Check label="Retourner gauche-droite" checked={m.mirror} onChange={(v) => setMaskOpts({ mirror: v })} />
            <Slider label="Agrandissement" value={m.zoom} min={0.5} max={3} step={0.01} onChange={(v) => setMaskOpts({ zoom: v })} />
            <Slider label="Décalage horizontal" value={m.dx} min={-0.5} max={0.5} step={0.005} onChange={(v) => setMaskOpts({ dx: v })} />
            <Slider label="Décalage vertical" value={m.dy} min={-0.5} max={0.5} step={0.005} onChange={(v) => setMaskOpts({ dy: v })} />
          </Section>
          </>}

          <Section title="Scan 3D" open={fromCapture || touch} bare={compact}>
            <div style={{ display: compact ? 'none' : 'flex', gap: 6, margin: '8px 0' }}>
              {([['vue', 'Une vue', 'Kinect posé : une vue en relief'], ['autour', 'Autour', "Kinect à la main : autour d'un objet"], ['photo', 'Photos', 'D’après des photos prises tout autour de l’objet (téléphone)']] as const).map(([id, label, title]) => (
                <button key={id} onClick={() => setMode(id)} aria-pressed={mode === id} title={title} disabled={k.fusion.on && id !== 'autour'} style={{ ...btn, padding: '8px 4px', fontSize: 12, background: mode === id ? ACCENT : btn.background, color: mode === id ? '#000' : '#fff' }}>{label}</button>
              ))}
            </div>
            {/* toujours monté : les photos reçues et la liaison du téléphone survivent à un changement de mode */}
            <div style={{ display: mode === 'photo' ? 'block' : 'none' }}><PhotoScan ui={{ btn, hint, accent: ACCENT, Slider, Check, phone: compact, onCapture: touch ? toCapture : undefined }} onMesh={fromPhotos} /></div>
            {mode === 'photo' ? null : around ? <>
              <p style={hint}>Kinect tenu à la main. Viser l'objet à la distance réglée, démarrer, puis tourner lentement autour de lui en le gardant au centre de l'image. L'objet et son support ne doivent pas bouger. Le résultat est un objet en volume, vu de tous les côtés où le capteur est passé.</p>
              <label style={{ fontSize: 11, color: '#aaa', display: 'block' }}>Ce qu'on scanne
                <select value={cube.size} disabled={k.fusion.on} onChange={(e) => { const c = CUBES.find((q) => q.size === Number(e.target.value))!; setCube({ ...cube, size: c.size, dist: c.dist }) }} style={{ ...btn, fontWeight: 400, marginTop: 3 }}>
                  {CUBES.map((c) => <option key={c.size} value={c.size}>{c.label}</option>)}
                </select>
              </label>
              <Check label={`Détail fin (${(cube.size * 1000 / 512).toFixed(1)} mm au lieu de ${(cube.size * 1000 / 384).toFixed(1)} mm)`} checked={cube.vox === 512} onChange={(v) => !k.fusion.on && setCube({ ...cube, vox: v ? 512 : 384 })} />
              <Slider label="Distance de l'objet au départ" value={cube.dist} min={0.9} max={3} step={0.05} unit=" m" onChange={(v) => !k.fusion.on && setCube({ ...cube, dist: v })} />
              <Slider label="Allègement du maillage (1 = complet)" value={meshStep} min={1} max={3} onChange={setMeshStep} />
              <button onClick={() => startFusion(cube.size, cube.vox, cube.dist)} disabled={!seeing || busy} style={{ ...btn, background: k.fusion.on ? btn.background : ACCENT, color: k.fusion.on ? '#fff' : '#000', marginTop: 6 }}>{k.fusion.on ? 'Recommencer à zéro' : 'Démarrer le scan'}</button>
              {k.fusion.on && <>
                <div role="status" style={{ ...hint, color: k.fusion.ok ? '#7ddc9a' : '#ff9b4a' }}>
                  {k.fusion.ok ? `Suivi bon · ${k.fusion.frames} images versées dans le cube · voxels de ${k.fusion.mm} mm`
                    : k.fusion.lost > 8 ? 'Suivi perdu : revenir lentement vers une partie déjà scannée, sans à-coup. Si rien ne revient, recommencer.' : 'Recherche de la position du capteur…'}
                </div>
                <button onClick={finishAround} disabled={busy} style={{ ...btn, background: ACCENT, color: '#000' }}>{busy ? 'Maillage…' : 'Terminer : fabriquer le maillage'}</button>
                <button onClick={stopFusion} disabled={busy} style={{ ...btn, marginTop: 6 }}>Abandonner</button>
              </>}
              {k.fusion.error && <div role="status" style={{ ...hint, color: '#ff6b6b' }}>{k.fusion.error}</div>}
            </> : <>
            <p style={hint}>Une capture = une vue de l'objet, en relief (pas un objet fermé). Poser l'objet entre 0,6 et 1,2 m du capteur ; les points hors plage sont assombris dans la vue.</p>
            <Slider label="Garder à partir de" value={scan.near} min={400} max={3900} step={10} unit=" mm" onChange={(v) => setScan({ ...scan, near: Math.min(v, scan.far - 20) })} />
            <Slider label="Garder jusqu'à" value={scan.far} min={420} max={4000} step={10} unit=" mm" onChange={(v) => setScan({ ...scan, far: Math.max(v, scan.near + 20) })} />
            <Slider label="Finesse (1 = tous les points)" value={scan.step} min={1} max={4} onChange={(v) => setScan({ ...scan, step: v })} />
            <Slider label="Saut toléré entre voisins" value={scan.edge} min={0.01} max={0.15} step={0.005} onChange={(v) => setScan({ ...scan, edge: v })} />
            <Check label="Seulement les personnes reconnues" checked={scan.people} onChange={(v) => setScan({ ...scan, people: v })} />
            <button onClick={capture} disabled={!seeing || busy} style={{ ...btn, background: ACCENT, color: '#000', marginTop: 6 }}>{busy ? 'Capture…' : 'Capturer (15 images moyennées)'}</button>
            </>}
            {scanInfo && !k.fusion.on && <>
              <div style={{ ...hint, color: '#7ddc9a' }}>{scanInfo}</div>
              {!compact && <Check label="Voir le scan (sinon le direct)" checked={showScan} onChange={setShowScan} />}
              <div style={{ display: 'flex', gap: 6 }}>
                {(['ply', 'stl', 'glb'] as const).map((e) => <button key={e} onClick={() => exportScan(e)} disabled={scanInfo.startsWith('Rien')} style={btn}>.{e}</button>)}
              </div>
              <button onClick={toSculpt} disabled={scanInfo.startsWith('Rien')} style={{ ...btn, marginTop: 6 }}>Ouvrir dans l'atelier Sculpture</button>
              <p style={hint}>PLY et GLB gardent les couleurs. STL et PLY en millimètres. « Ouvrir dans l'atelier Sculpture » y envoie le scan affiché, sans fichier : il devient le corps d'une sculpture générative, ou la pâte à sculpter et à métamorphoser.</p>
              <div style={{ borderTop: '1px dashed rgba(255,255,255,0.2)', marginTop: 10, paddingTop: 8 }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: '#fff' }}>Assistant de finition</div>
                <button onClick={recognise} disabled={busy || scanInfo.startsWith('Rien')} style={{ ...btn, marginTop: 6 }}>{busy ? '…' : 'Reconnaître et conseiller (IA)'}</button>
                <p style={hint}>Envoie l'image de la vue 3D affichée au modèle Claude, par la clé du studio. Il dit ce que c'est, ce qui manque, et règle la recette ci-dessous. Tourner la vue pour bien montrer l'objet avant de cliquer.</p>
                {aiNote && <div role="status" style={{ ...hint, color: '#ffd200' }}>{aiNote}</div>}
                {advice && <div style={{ fontSize: 11, lineHeight: 1.45, background: 'rgba(53,224,200,0.08)', border: '1px solid rgba(53,224,200,0.3)', borderRadius: 8, padding: 8, margin: '6px 0' }}>
                  <div style={{ color: '#fff', fontWeight: 600, fontSize: 13 }}>{advice.nom}</div>
                  <div style={{ color: '#9a9aa5' }}>{[advice.categorie, `sûr à ${Math.round(advice.confiance * 100)} %`, advice.symetrie === 'gauche-droite' ? 'symétrique gauche-droite' : advice.symetrie === 'revolution' ? 'forme tournée' : ''].filter(Boolean).join(' · ')}</div>
                  {advice.description && <div style={{ marginTop: 4 }}>{advice.description}</div>}
                  {advice.manque && <div style={{ marginTop: 4 }}><span style={{ color: '#ffb86b' }}>Ce qui manque : </span>{advice.manque}</div>}
                  {advice.conseil && <div style={{ marginTop: 4 }}><span style={{ color: '#7ddc9a' }}>Pour un meilleur scan : </span>{advice.conseil}</div>}
                </div>}
                <Check label="Retirer le support (mur, table, sol)" checked={recipe.support} onChange={(v) => setRecipe({ ...recipe, support: v })} />
                <Check label="Retirer les débris flottants" checked={recipe.debris} onChange={(v) => setRecipe({ ...recipe, debris: v })} />
                <Slider label="Lissage" value={recipe.smooth} min={0} max={3} onChange={(v) => setRecipe({ ...recipe, smooth: v })} />
                <label style={{ fontSize: 11, color: '#aaa', display: 'block', marginTop: 8 }}>Parties manquantes
                  <select value={recipe.holes} onChange={(e) => setRecipe({ ...recipe, holes: e.target.value as Holes })} style={{ ...btn, fontWeight: 400, marginTop: 3 }}>
                    <option value="aucun">Ne rien boucher</option>
                    <option value="petits">Boucher les petits manques</option>
                    <option value="tous">Tout fermer (dos plat, objet imprimable)</option>
                  </select>
                </label>
                <Slider label="Alléger vers (0 = garder tout)" value={Math.round(recipe.target / 1000)} min={0} max={300} step={10} unit=" k triangles" onChange={(v) => setRecipe({ ...recipe, target: v * 1000 })} />
                <button onClick={applyRecipe} disabled={busy || !raw.current} style={{ ...btn, background: ACCENT, color: '#000', marginTop: 6 }}>{busy ? 'Calcul…' : 'Appliquer la finition'}</button>
                {refined && <>
                  <div role="status" style={{ ...hint, color: '#7ddc9a' }}>{refined}</div>
                  <button onClick={backToRaw} disabled={busy} style={btn}>Revenir au scan brut</button>
                </>}
                <p style={hint}>La finition est un calcul fait ici, à partir du scan brut à chaque fois. Elle bouche et ferme ; elle n'invente pas la forme d'une partie que le capteur n'a jamais vue.</p>
              </div>
            </>}
          </Section>
          {phone && <button onClick={() => { if (full) setMode('photo'); setFull(!full) }} style={{ ...btn, background: 'transparent', fontWeight: 400, marginTop: 14, color: '#9a9aa5' }}>{full ? '📱 Revenir à l’affichage téléphone' : 'Atelier complet : Kinect et réglages (prévu pour un PC)'}</button>}
        </div>
      </div>
    </div>
  )
}
