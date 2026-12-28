import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { Clay, symmetries, type DabOpts, type MeshIn } from './clay'
import { voxelize } from './voxel'
import { edgeCensus } from './finish'
import { toMesh } from './clayKit'
import { around, tube } from './forge'
import { quadAt } from './quad'
import { VDMS, vdmFromPixels, vdmOf } from './vdm'

const geo = (g: THREE.BufferGeometry) => { g.deleteAttribute('uv'); g.deleteAttribute('normal'); return toMesh(g.index ? g.toNonIndexed() : g) }
const ball = (x = 0) => geo(new THREE.IcosahedronGeometry(1, 16).translate(x, 0, 0))
const closed = (m: { pos: Float32Array; idx: Uint32Array }) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(m.pos, 3)); g.setIndex(new THREE.BufferAttribute(m.idx, 1)); const c = edgeCensus(g); return [c.boundary, c.nonManifold] }
const vol = (m: { pos: Float32Array; idx: Uint32Array }) => { let v = 0; const p = (i: number) => new THREE.Vector3().fromArray(m.pos, i * 3); for (let i = 0; i < m.idx.length; i += 3) v += p(m.idx[i]).dot(p(m.idx[i + 1]).cross(p(m.idx[i + 2]))) / 6; return v }
const clay = (...m: MeshIn[]) => { const c = new Clay(); c.load(m.map((q, i) => c.make(q, `o${i}`))); return c }
const ID = symmetries({ x: false, y: false, z: false, radial: 1 })
/** Plus grand rapport entre côtés d'un quadrilatère, en moyenne. */
const skew = (m: { pos: Float32Array; idx: Uint32Array }) => { let s = 0; const F = m.idx.length / 6, p = (v: number) => new THREE.Vector3().fromArray(m.pos, v * 3); for (let f = 0; f < F; f++) { const q = quadAt(m.idx, f).map(p), l = q.map((a, j) => a.distanceTo(q[(j + 1) % 4])); s += Math.max(...l) / Math.max(1e-9, Math.min(...l)) } return s / F }

describe('quadrilatères', () => {
  it('peau fermée, au bon nombre, au bon volume, mailles régulières', () => {
    for (const [m, v] of [[ball(), 4.17], [geo(new THREE.TorusGeometry(1, 0.35, 40, 90)), 2.41], [geo(new THREE.TorusKnotGeometry(0.8, 0.22, 260, 30)), 0], [tube([[-1, 0, 0], [0, 0.5, 0.2], [1, -0.3, 0]].map((p) => new THREE.Vector3(...(p as [number, number, number]))), 0.15), 0]] as [MeshIn, number][]) {
      const q = voxelize({ op: 'quads', res: 0, meshes: [m], count: 5000 })!; expect(q.quads).toBe(true); expect(closed(q)).toEqual([0, 0]); const n = q.idx.length / 6; expect(n).toBeGreaterThan(3000); expect(n).toBeLessThan(8000); if (v) expect(vol(q)).toBeCloseTo(v, 0); expect(vol(q)).toBeGreaterThan(vol(m as Required<MeshIn>) * 0.95); expect(skew(q)).toBeLessThan(1.7)
    }
  }, 30000)
  it('subdiviser garde les quadrilatères, fermés, et le miroir aussi ; couper une arête les abandonne', () => {
    const q = voxelize({ op: 'quads', res: 0, meshes: [ball()], count: 1500 })!, c = clay(q), n = c.piece.idx.length; expect(c.piece.quad).toBe(c.piece.idx); c.subdivide(); expect(c.piece.idx.length).toBe(n * 4); expect(c.piece.quad).toBe(c.piece.idx); expect(closed(c.piece)).toEqual([0, 0]); expect(vol(c.piece)).toBeCloseTo(4.1, 0)
    c.transform(around([0, 0, 0], [0, 0, 0], [-1, 1, 1])); expect(c.piece.quad).toBe(c.piece.idx); expect(vol(c.piece)).toBeGreaterThan(3.9); expect(skew(c.piece)).toBeLessThan(1.7)
    c.edit(); c.refine(0.01, new Set([0])); expect(c.piece.quad === c.piece.idx).toBe(false)
  })
  it('le remaillage garde les groupes', () => { const c = clay(ball()); c.markWhere('grp', (x) => x > 0, 4); for (const op of ['quads', 'remailler'] as const) { const q = voxelize({ op, res: 40, meshes: [c.piece as MeshIn], count: 2000 })!; let bad = 0; for (let i = 0; i < q.grp.length; i++) if (Math.abs(q.pos[i * 3]) > 0.1 && (q.grp[i] === 4) !== q.pos[i * 3] > 0) bad++; expect(bad).toBe(0) } })
})
describe('plusieurs objets', () => {
  it('bouger, déformer, dupliquer, retirer : tous les choisis, et eux seuls', () => {
    const c = clay(ball(-3), ball(0), ball(3)), [a, b, d] = c.pieces.map((p) => p.id), p0 = c.pieces.map((p) => p.pos); c.select(a); c.toggle(d); expect(c.chosen().map((p) => p.id).sort()).toEqual([a, d].sort()); expect(c.bounds().max[0] - c.bounds().min[0]).toBeCloseTo(8, 1)
    c.transform(around([0, 0, 0], [0, 0, 0], [1, 2, 1])); expect(c.pieces.map((p, i) => p.pos !== p0[i])).toEqual([true, false, true]); expect(Math.max(...c.pieces[2].pos.filter((_, i) => i % 3 === 1))).toBeCloseTo(2, 1); c.undo(); expect(c.pieces.map((p, i) => p.pos[1] === p0[i][1])).toEqual([true, true, true])
    c.clone(); expect(c.pieces.length).toBe(5); expect(c.chosen().length).toBe(2); expect(c.removeChosen()).toBe(true); expect(c.pieces.length).toBe(3); c.choose([a, b, d]); expect(c.removeChosen()).toBe(false); c.choose([a, b]); c.join(); expect(c.pieces.length).toBe(2); c.toggle(c.cur); expect(c.chosen().length).toBe(1)
  })
})
describe('VDM', () => {
  const v = (k: Partial<DabOpts>) => { const c = clay(ball()); c.begin(); c.dab([0, 0, 1], [0, 0, 0], { brush: 'vdm', r: 0.5, s: 1, neg: false, ...k }, ID); c.end(); return c.piece.pos }
  it('chaque forme sort de la surface, rien ne bouge hors du cercle, valeurs finies', () => { for (const k of VDMS) { const m = vdmOf(k.kind); if (!m) continue; expect(m.d.every(Number.isFinite), k.kind).toBe(true); const p = v({ vdm: m }), q = ball().pos; let top = 0; for (let i = 0; i < p.length; i += 3) { top = Math.max(top, p[i + 2]); if (Math.hypot(q[i], q[i + 1], q[i + 2] - 1) > 0.5) expect(p[i]).toBe(q[i]) } expect(top, k.kind).toBeGreaterThan(1.1) } })
  it('surplomb : le champignon est plus large en haut qu\'au pied ; tourné et retourné, il suit', () => {
    const m = vdmOf('champignon')!; let foot = 0, cap = 0; for (let i = 0; i < m.d.length / 3; i++) { const x = ((i % m.w) / (m.w - 1)) * 2 - 1 + m.d[i * 3], y = (Math.floor(i / m.w) / (m.h - 1)) * 2 - 1 + m.d[i * 3 + 1], z = m.d[i * 3 + 2], r = Math.hypot(x, y); if (Math.abs(z - 0.55) < 0.08) foot = Math.max(foot, r); if (z > 0.7) cap = Math.max(cap, r) } expect(cap).toBeGreaterThan(foot * 1.5)
    const tip = (k: Partial<DabOpts>) => { const p = v({ vdm: vdmOf('corne')!, up: [0, 1, 0], ...k }); let t = 0; for (let i = 0; i < p.length; i += 3) if (p[i + 2] > p[t + 2]) t = i; return [p[t], p[t + 1]] }, at = { scale: 1, rot: 0, flip: false, inv: false, tile: 1, proj: 'surface' as const }
    expect(tip({ at })[1]).toBeGreaterThan(0.1); expect(tip({ at: { ...at, rot: Math.PI } })[1]).toBeLessThan(-0.1); const a = tip({ at: { ...at, rot: 1 } }), b = tip({ at: { ...at, rot: 1, flip: true } }); expect(a[0]).toBeCloseTo(-b[0], 1)
  })
  it('symétrie : un motif tourné donne deux moitiés exactement en miroir', () => {
    const half = { w: 2, h: 2, d: new Float32Array([0, 1, 0, 0.3]) }, at = { scale: 1, rot: 0.7, flip: false, inv: false, tile: 1, proj: 'surface' as const }, S = symmetries({ x: true, y: false, z: false, radial: 1 })
    for (const k of [{ brush: 'vdm', vdm: vdmOf('corne') }, { brush: 'brosse', alpha: half }] as Partial<DabOpts>[]) { const m = geo(new THREE.BoxGeometry(4, 2, 0.4, 80, 40, 2)), c = clay(m), key = (x: number, y: number, z: number) => [x, y, z].map((q) => Math.round(q * 1e4)).join(), at0 = new Map<string, number>(), q = m.pos.slice(); for (let i = 0; i < q.length; i += 3) at0.set(key(q[i], q[i + 1], q[i + 2]), i); c.begin(); c.dab([1, 0, 0.2], [0, 0, 0], { r: 0.6, s: 1, neg: false, at, up: [0, 1, 0], ...k } as DabOpts, S); c.end(); let far = 0, moved = 0; const p = c.piece.pos; for (let i = 0; i < q.length; i += 3) { const j = at0.get(key(-q[i], q[i + 1], q[i + 2])); if (j === undefined) continue; moved = Math.max(moved, Math.abs(p[i + 2] - q[i + 2])); far = Math.max(far, Math.abs(p[i] + p[j]), Math.abs(p[i + 1] - p[j + 1]), Math.abs(p[i + 2] - p[j + 2])) } expect(moved).toBeGreaterThan(0.02); expect(far).toBeLessThan(1e-3) }
  })
  it('fichier : trois couches, mis à l\'échelle, abîmé refusé', () => { const d = Float32Array.from({ length: 64 * 4 }, (_, i) => (i % 4 === 2 ? 5 : 0)), m = vdmFromPixels(8, 8, d, 4); expect(m.d[2]).toBeCloseTo(1.2, 5); expect(m.square).toBe(true); expect(() => vdmFromPixels(8, 8, new Float32Array(64), 1)).toThrow(); expect(() => vdmFromPixels(2, 2, new Float32Array(12), 3)).toThrow() })
})
