/**
 * File imports for MORPHOGENESIS STUDIO and the sculpture studio — STL / OBJ / GLB / glTF /
 * PLY / 3MF (meshes) and SVG (extruded contours). The loaders of the last four are fetched
 * only when such a file is opened.
 * Parsed on the main thread into a compact {pos, idx} payload embedded in a `meshimport`
 * node's `data` (so it travels to the worker with the graph JSON). Large meshes are
 * auto-decimated + fitted to the unit box.
 */
import * as THREE from 'three'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { SVGLoader } from 'three/examples/jsm/loaders/SVGLoader.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { fitUnit } from './parametric'
import { decimate } from './mesh'

export interface MeshData { pos: number[]; idx?: number[] }

export function geomToData(g: THREE.BufferGeometry): MeshData {
  const pos = Array.from(g.getAttribute('position').array as Float32Array)
  const index = g.getIndex()
  return { pos, idx: index ? Array.from(index.array as ArrayLike<number>) : undefined }
}
export function dataToGeom(d: MeshData): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(d.pos, 3)); if (d.idx) g.setIndex(d.idx); g.computeVertexNormals(); return g
}

/** Couleur de chaque coin de triangle : texture de l'objet lue au point, couleur de sommet et couleur de matière. */
function tint(m: THREE.Mesh, n: number): Float32Array {
  const out = new Float32Array(n * 3), idx = m.geometry.getIndex(), uv = m.geometry.getAttribute('uv'), vc = m.geometry.getAttribute('color')
  const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial, base = mat?.color ?? new THREE.Color(1, 1, 1), img = mat?.map?.image as (CanvasImageSource & { width: number; height: number }) | undefined
  let px: Uint8ClampedArray | null = null, w = 0, h = 0
  if (img?.width && uv) try { const k = Math.min(1, 2048 / Math.max(img.width, img.height)); w = Math.max(1, Math.round(img.width * k)); h = Math.max(1, Math.round(img.height * k)); const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d', { willReadFrequently: true })!; x.drawImage(img, 0, 0, w, h); px = x.getImageData(0, 0, w, h).data } catch { px = null }
  const lin = new Float32Array(256); for (let i = 0; i < 256; i++) { const v = i / 255; lin[i] = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
  const wrap = (v: number, k: number) => Math.min(k - 1, Math.floor((v - Math.floor(v)) * k))
  for (let i = 0; i < n; i++) {
    const v = idx ? idx.getX(i) : i; let r = base.r, g = base.g, b = base.b
    if (vc) { r *= vc.getX(v); g *= vc.getY(v); b *= vc.getZ(v) }
    if (px && uv) { const V = uv.getY(v), q = (wrap(uv.getX(v), w) + w * wrap(mat.map!.flipY ? 1 - V : V, h)) * 4; r *= lin[px[q]]; g *= lin[px[q + 1]]; b *= lin[px[q + 2]] }
    out[i * 3] = r; out[i * 3 + 1] = g; out[i * 3 + 2] = b
  }
  return out
}

function collect(obj: THREE.Object3D, colors = false): THREE.BufferGeometry {
  let tinted = false
  if (colors) obj.traverse((c) => { const m = c as THREE.Mesh; if (m.isMesh && (m.geometry.getAttribute('color') || (Array.isArray(m.material) ? m.material[0] : m.material as THREE.MeshStandardMaterial & { map?: unknown }) && ((Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial).map)) tinted = true })
  const geos: THREE.BufferGeometry[] = []
  obj.updateMatrixWorld(true)
  // Triangles à plat, un sommet par coin, lus un à un : cela déplie l'index (un .glb en a
  // toujours un ; l'ôter sans déplier mélangeait tous les triangles) et marche aussi quand
  // les positions sont entrelacées ou quantifiées.
  const v = new THREE.Vector3()
  obj.traverse((c) => {
    const m = c as THREE.Mesh, pos = m.isMesh ? m.geometry?.getAttribute('position') : undefined
    if (!pos) return
    const idx = m.geometry.getIndex(), n = idx ? idx.count : pos.count
    const out = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) { v.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(m.matrixWorld); out[i * 3] = v.x; out[i * 3 + 1] = v.y; out[i * 3 + 2] = v.z }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(out, 3)); if (tinted) g.setAttribute('color', new THREE.BufferAttribute(tint(m, n), 3)); geos.push(g)
  })
  if (!geos.length) throw new Error('Aucun maillage trouvé')
  return geos.length === 1 ? geos[0] : (mergeGeometries(geos, false) ?? geos[0])
}

function svgToGeom(text: string): THREE.BufferGeometry {
  const data = new SVGLoader().parse(text)
  const geos: THREE.BufferGeometry[] = []
  for (const path of data.paths) for (const shape of SVGLoader.createShapes(path)) { const g = new THREE.ExtrudeGeometry(shape, { depth: 30, bevelEnabled: true, bevelThickness: 4, bevelSize: 3, bevelSegments: 2 }); geos.push(g.toNonIndexed()) }
  if (!geos.length) throw new Error('Aucun contour dans le SVG')
  const merged = geos.length === 1 ? geos[0] : (mergeGeometries(geos, false) ?? geos[0])
  merged.scale(1, -1, 1)   // SVG Y is downward
  return merged
}

/** What the file pickers accept, and what the error message lists. */
export const IMPORT_ACCEPT = '.stl,.obj,.glb,.gltf,.ply,.3mf,.svg'
const IMPORT_FORMATS = 'STL, OBJ, GLB, PLY, 3MF, SVG'

/** Lit un fichier SANS l'alléger, recentré et mis à l'échelle. `colors` : garde texture et couleurs d'un .glb, par sommet. */
export async function loadGeometry(file: File, colors = false): Promise<THREE.BufferGeometry> {
  const ext = (file.name.split('.').pop() ?? '').toLowerCase()
  let geo: THREE.BufferGeometry
  if (ext === 'stl') geo = new STLLoader().parse(await file.arrayBuffer())
  else if (ext === 'obj') geo = collect(new OBJLoader().parse(await file.text()))
  else if (ext === 'svg') geo = svgToGeom(await file.text())
  else if (ext === 'glb' || ext === 'gltf') {
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js')
    const buf = await file.arrayBuffer()
    // Un .gltf qui renvoie à des fichiers voisins (.bin, textures) échoue ici : le dire.
    const gltf = await new Promise<{ scene: THREE.Object3D }>((ok, ko) => new GLTFLoader().parse(buf, '', ok, () => ko(new Error(ext === 'gltf' ? 'ce .gltf dépend de fichiers voisins : exporte-le en .glb' : '.glb illisible (compression Draco ou Meshopt non prise en charge)'))))
    geo = collect(gltf.scene, colors)
  } else if (ext === 'ply') {
    const { PLYLoader } = await import('three/examples/jsm/loaders/PLYLoader.js')
    geo = new PLYLoader().parse(await file.arrayBuffer())
    if (!geo.getIndex()) throw new Error('ce .ply est un nuage de points, sans faces')
    for (const k of Object.keys(geo.attributes)) if (k !== 'position' && !(colors && k === 'color')) geo.deleteAttribute(k)
  } else if (ext === '3mf') {
    const { ThreeMFLoader } = await import('three/examples/jsm/loaders/3MFLoader.js')
    geo = collect(new ThreeMFLoader().parse(await file.arrayBuffer()))
  } else throw new Error(`Format .${ext} non supporté (${IMPORT_FORMATS})`)
  geo.computeBoundingBox(); const s = geo.boundingBox!.getSize(new THREE.Vector3()), big = Math.max(s.x, s.y, s.z), out = fitUnit(geo, 1.7)
  // Combien de millimètres vaut une unité : STL, 3MF et OBJ sont en millimètres par usage, glTF en mètres par norme.
  out.userData.mm = (big / 1.7) * (/\.gl(b|tf)$/i.test(file.name) ? 1000 : 1)
  return out
}

/** Fichier → données légères (30 000 triangles environ), pour les ateliers qui recalculent la forme. */
export async function importFile(file: File): Promise<{ data: MeshData; name: string; tris: number }> {
  let geo = await loadGeometry(file)
  const triCount = () => (geo.getIndex() ? geo.getIndex()!.count : geo.getAttribute('position').count) / 3
  if (triCount() > 30000) geo = decimate(geo, 100)
  return { data: geomToData(geo), name: file.name, tris: Math.round(triCount()) }
}
