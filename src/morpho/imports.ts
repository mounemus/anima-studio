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

function collect(obj: THREE.Object3D): THREE.BufferGeometry {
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
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(out, 3)); geos.push(g)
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

export async function importFile(file: File): Promise<{ data: MeshData; name: string; tris: number }> {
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
    geo = collect(gltf.scene)
  } else if (ext === 'ply') {
    const { PLYLoader } = await import('three/examples/jsm/loaders/PLYLoader.js')
    geo = new PLYLoader().parse(await file.arrayBuffer())
    if (!geo.getIndex()) throw new Error('ce .ply est un nuage de points, sans faces')
    for (const k of Object.keys(geo.attributes)) if (k !== 'position') geo.deleteAttribute(k)
  } else if (ext === '3mf') {
    const { ThreeMFLoader } = await import('three/examples/jsm/loaders/3MFLoader.js')
    geo = collect(new ThreeMFLoader().parse(await file.arrayBuffer()))
  } else throw new Error(`Format .${ext} non supporté (${IMPORT_FORMATS})`)
  geo = fitUnit(geo, 1.7)
  const triCount = () => (geo.getIndex() ? geo.getIndex()!.count : geo.getAttribute('position').count) / 3
  if (triCount() > 30000) geo = decimate(geo, 100)
  return { data: geomToData(geo), name: file.name, tris: Math.round(triCount()) }
}
