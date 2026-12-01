/** Import d'un objet 3D : chaque format doit rendre les mêmes triangles, dans le bon ordre.
 *  Un .glb porte toujours un index ; l'ôter sans le déplier mélangeait tous les triangles
 *  (l'objet arrivait en pelote de fils). Le test mesure donc la plus longue arête. */
import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js'
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js'
import { importFile, dataToGeom, IMPORT_ACCEPT, type MeshData } from './imports'

const torus = () => new THREE.Mesh(new THREE.TorusGeometry(1, 0.3, 12, 36), new THREE.MeshBasicMaterial())
const TRIS = 12 * 36 * 2

/** Minimal binary glTF : one indexed mesh, positions only. */
function glb(g: THREE.BufferGeometry): ArrayBuffer {
  const pos = g.getAttribute('position').array as Float32Array, idx = Uint32Array.from(g.getIndex()!.array as ArrayLike<number>)
  const bb = new THREE.Box3().setFromBufferAttribute(g.getAttribute('position') as THREE.BufferAttribute)
  const bin = new Uint8Array(pos.byteLength + idx.byteLength)
  bin.set(new Uint8Array(pos.buffer, pos.byteOffset, pos.byteLength), 0); bin.set(new Uint8Array(idx.buffer), pos.byteLength)
  const json = JSON.stringify({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    buffers: [{ byteLength: bin.byteLength }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: pos.byteLength }, { buffer: 0, byteOffset: pos.byteLength, byteLength: idx.byteLength }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: pos.length / 3, type: 'VEC3', min: bb.min.toArray(), max: bb.max.toArray() },
      { bufferView: 1, componentType: 5125, count: idx.length, type: 'SCALAR' },
    ],
  })
  const jb = new TextEncoder().encode(json + ' '.repeat((4 - (json.length % 4)) % 4))
  const out = new ArrayBuffer(12 + 8 + jb.byteLength + 8 + bin.byteLength), dv = new DataView(out), u8 = new Uint8Array(out)
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.byteLength, true)
  dv.setUint32(12, jb.byteLength, true); dv.setUint32(16, 0x4e4f534a, true); u8.set(jb, 20)
  dv.setUint32(20 + jb.byteLength, bin.byteLength, true); dv.setUint32(24 + jb.byteLength, 0x004e4942, true); u8.set(bin, 28 + jb.byteLength)
  return out
}

/** Longest triangle edge and overall size of what came back. */
function measure(d: MeshData) {
  const g = dataToGeom(d), p = g.getAttribute('position'), idx = g.getIndex()
  const n = idx ? idx.count : p.count, a = new THREE.Vector3(), b = new THREE.Vector3()
  let longest = 0
  for (let i = 0; i < n; i += 3) for (let k = 0; k < 3; k++) {
    a.fromBufferAttribute(p, idx ? idx.getX(i + k) : i + k); b.fromBufferAttribute(p, idx ? idx.getX(i + (k + 1) % 3) : i + (k + 1) % 3)
    longest = Math.max(longest, a.distanceTo(b))
  }
  g.computeBoundingBox()
  return { tris: n / 3, longest, size: g.boundingBox!.getSize(new THREE.Vector3()) }
}

describe('importFile', () => {
  const files: [string, () => BlobPart][] = [
    ['tore.stl', () => new STLExporter().parse(torus())],
    ['tore.obj', () => new OBJExporter().parse(torus())],
    ['tore.glb', () => glb(torus().geometry)],
  ]
  for (const [name, make] of files) {
    it(`${name} : mêmes triangles, recentrés, à l'échelle, aucun fil tendu en travers`, async () => {
      const { data, tris } = await importFile(new File([make()], name))
      const m = measure(data)
      expect(tris).toBe(TRIS); expect(m.tris).toBe(TRIS)
      expect(Math.max(m.size.x, m.size.y, m.size.z)).toBeCloseTo(1.7, 2)
      // tore de 2,6 de large ramené à 1,7 : la plus longue arête d'origine fait 0,23 × 0,65
      expect(m.longest, 'des triangles relient des sommets sans rapport').toBeLessThan(0.2)
    })
  }
  it('un format inconnu est refusé avec la liste de ceux qui passent', async () => {
    await expect(importFile(new File(['x'], 'objet.fbx'))).rejects.toThrow(/GLB/)
    for (const ext of ['stl', 'obj', 'glb', 'gltf', 'ply', '3mf', 'svg']) expect(IMPORT_ACCEPT).toContain(`.${ext}`)
  })
})
