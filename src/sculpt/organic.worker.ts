/**
 * Web Worker : evaluates the organic-parametric field off the main thread.
 * Marching cubes costs ~0.5 s at res 64 and ~3.4 s at res 128 — running it inline would
 * freeze the sculpt studio's render loop, so the params (plain JSON) are sent here and the
 * finished geometry's typed arrays are transferred back.
 *
 * When `source` is present (a sculpted blob or an imported model) it is first BAKED into a
 * signed-distance grid, which then replaces the primitive body — so an arbitrary mesh gets
 * shelled / perforated / twisted by exactly the same pipeline. Baking is the expensive half,
 * so it owns the first 45 % of the reported progress.
 */
/// <reference lib="webworker" />
import * as THREE from 'three'
import { organicParts, ORG_BOUND, type OrganicParams } from './organic'
import { marchingCubes } from '../morpho/marching'
import { shadeMesh } from './shade'
import { meshToField, type BodyField } from './meshField'
import { finishMesh } from './finish'
import type { Field } from '../morpho/marching'
import { meshVolume, capacityCurve, solidBox, undercut, moldFields, outward, type MoldSpec } from './mold'

interface Req { id: number; kind?: 'mold'; mold?: MoldSpec; params: OrganicParams; smooth: number; mainOnly?: boolean; source?: { pos: number[] | Float32Array; idx?: number[] | Uint32Array } | null }

/** Le dernier objet importé, déjà mis en grille : bouger un curseur ne le recalcule pas. */
let kept: { n: number; sum: number; body: BodyField } | null = null
const signature = (p: ArrayLike<number>) => { let s = 0; for (let i = 0; i < p.length; i++) s = (s * 31 + p[i] * 8191) % 1e9; return s }

self.onmessage = (e: MessageEvent<Req>) => {
  const { id, params, smooth, source } = e.data
  const post = (self as unknown as Worker).postMessage.bind(self)
  let last = -1
  const report = (t: number) => { const pc = Math.round(t * 90); if (pc !== last) { last = pc; post({ id, progress: pc }) } }
  try {
    // ── Bake an arbitrary mesh into an SDF body, when one was supplied ──
    let body: BodyField | null = null
    const usesMesh = params.form === 'mesh'
    if (usesMesh && source?.pos?.length) {
      const n = source.pos.length, sum = signature(source.pos)
      if (kept?.n !== n || kept.sum !== sum) {
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(Float32Array.from(source.pos), 3))
      if (source.idx?.length) g.setIndex(new THREE.BufferAttribute(Uint32Array.from(source.idx), 1))
      kept = { n, sum, body: meshToField(g, { grid: 96, onProgress: (t) => report(t * 0.45) }) }
      }
      body = kept.body
    } else if (usesMesh) {
      post({ id, error: 'Aucune forme source — sculpte ou importe un objet d\'abord.' }); return
    }
    const base = usesMesh ? 0.45 : 0
    const parts = organicParts(params, body)
    if (e.data.kind === 'mold' && e.data.mold) { castMold(id, parts.solid(), e.data.mold, params.res, base, report, (msg, t) => post(msg, t ?? [])); return }
    const raw = marchingCubes(parts.field, Math.max(24, Math.min(160, Math.round(params.res))), ORG_BOUND, 0, (t) => report(base + t * (1 - base)), true)
    if (raw.getAttribute('position').count < 3) { post({ id, empty: true }); return }
    post({ id, progress: 94 })
    // Finition : soudure, retrait des débris flottants, fermeture, puis lissage.
    // « mainOnly » ne garde que la plus grosse pièce → un solide unique, imprimable.
    const { geo, stats } = finishMesh(raw, { smooth, minFrac: e.data.mainOnly ? 1 : 0.05 })
    const pos = (geo.getAttribute('position').array as Float32Array).slice()
    const nAttr = geo.getAttribute('normal')
    const nrm = nAttr ? (nAttr.array as Float32Array).slice() : null
    const iAttr = geo.getIndex()
    const idx = iAttr ? new Uint32Array(iAttr.array as ArrayLike<number>) : null
    // Hauteur de relief + occlusion par sommet : la matière de l'émail (voir shade.ts).
    const shade = shadeMesh(geo, parts.field, parts.height, params.shell)
    const transfer: Transferable[] = [pos.buffer, shade.buffer]
    if (nrm) transfer.push(nrm.buffer)
    if (idx) transfer.push(idx.buffer)
    // Mesures : la matière (volume du maillage fermé) et, pour un récipient, ce qu'il contient
    // à chaque niveau de remplissage.
    const measure = { volume: meshVolume(geo), capacity: parts.cavity ? capacityCurve(parts.cavity, params) : null }
    post({ id, position: pos, normal: nrm, index: idx, shade, tris: (idx ? idx.length : pos.length / 3) / 3, stats, measure, wall: !!body?.wall }, transfer)
  } catch (err) {
    post({ id, error: String((err as Error)?.message ?? err) })
  }
}

/** The mould : each part meshed at the piece's own grain, on a grid centred on the block. */
function castMold(id: number, solid: Field, m: MoldSpec, pieceRes: number, base: number, report: (t: number) => void, post: (msg: unknown, transfer?: Transferable[]) => void) {
  const sb = solidBox(solid)
  if (!sb) { post({ id, kind: 'mold', error: 'Rien à mouler : la pièce est vide.' }); return }
  const wall = Math.max(m.wall, 0.06)
  const half = Math.max(sb.box.max[0] - sb.box.min[0], sb.box.max[1] - sb.box.min[1] + 0.2, sb.box.max[2] - sb.box.min[2]) / 2 + wall + 0.06
  const res = Math.max(48, Math.min(160, Math.round((2 * half) / ((2 * ORG_BOUND) / Math.max(40, pieceRes)))))
  const vox = (2 * half) / res
  // Loin de la pièce, sa distance n'a pas à être calculée : celle à sa boîte suffit.
  const [a0, a1, a2] = sb.box.min, [b0, b1, b2] = sb.box.max
  const near: Field = (x, y, z) => { const q = Math.hypot(Math.max(a0 - x, 0, x - b0), Math.max(a1 - y, 0, y - b1), Math.max(a2 - z, 0, z - b2)); return q > 0.06 ? q : solid(x, y, z) }
  const { fields, block, keys } = moldFields(near, sb.box, sb.top, { ...m, wall }, vox)
  const c = [(block.min[0] + block.max[0]) / 2, (block.min[1] + block.max[1]) / 2, (block.min[2] + block.max[2]) / 2]
  const out: { position: Float32Array; normal: Float32Array; index: Uint32Array; volume: number; watertight: boolean }[] = []
  const transfer: Transferable[] = []
  fields.forEach((f, i) => {
    const raw = marchingCubes((x, y, z) => f(x + c[0], y + c[1], z + c[2]), res, half, 0, (t) => report(base + ((i + t) / fields.length) * (1 - base) * 0.92), true)
    raw.translate(c[0], c[1], c[2])
    const { geo, stats } = finishMesh(raw, { smooth: 0, minFrac: 0.02 })
    outward(geo)
    const position = (geo.getAttribute('position').array as Float32Array).slice(), normal = (geo.getAttribute('normal').array as Float32Array).slice()
    const index = new Uint32Array(geo.getIndex()!.array as ArrayLike<number>)
    out.push({ position, normal, index, volume: meshVolume(geo), watertight: stats.watertight && stats.components - stats.removed === 1 })
    transfer.push(position.buffer, normal.buffer, index.buffer)
  })
  post({ id, kind: 'mold', parts: out, undercut: undercut(solid, sb.box, m.parts), block, keys }, transfer)
}
