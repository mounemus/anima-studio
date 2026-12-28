import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { Clay, joinMeshes, symmetries, type DabOpts, type MeshIn } from './clay'
import { NO_BEND, around, bender, cage, controls, ffd, lathe, tube } from './forge'
import { edgeCensus } from './finish'
import { toMesh } from './clayKit'

const ball = (x = 0) => { const g = new THREE.IcosahedronGeometry(1, 14); g.deleteAttribute('uv'); g.deleteAttribute('normal'); g.translate(x, 0, 0); return toMesh(g) }
const clay = (m: MeshIn = ball()) => { const c = new Clay(); c.load([c.make(m, 'boule')]); return c }
const vol = (m: { pos: Float32Array; idx: Uint32Array }) => { let v = 0; const p = (i: number) => new THREE.Vector3().fromArray(m.pos, i * 3); for (let i = 0; i < m.idx.length; i += 3) v += p(m.idx[i]).dot(p(m.idx[i + 1]).cross(p(m.idx[i + 2]))) / 6; return v }
const closed = (m: { pos: Float32Array; idx: Uint32Array }) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(m.pos, 3)); g.setIndex(new THREE.BufferAttribute(m.idx, 1)); const c = edgeCensus(g); return [c.boundary, c.nonManifold] }
const dab = (c: Clay, x: Partial<DabOpts>, at = [0, 0, 1]) => { c.begin(); for (let i = 0; i < 5; i++) c.dab(at, [0, 0, 0], { brush: 'brosse', r: 0.5, s: 0.8, neg: false, ...x }, symmetries({ x: false, y: false, z: false, radial: 1 })); c.end() }
const V3 = (...p: number[][]) => p.map((q) => new THREE.Vector3(...(q as [number, number, number])))

describe('formes', () => {
  it('tube : fermé, à l\'endroit, au bon volume ; effilé, il maigrit', () => {
    const p = V3([-1, 0, 0], [0, 0, 0], [1, 0, 0]), a = tube(p, 0.2); expect(closed(a)).toEqual([0, 0]); expect(vol(a)).toBeCloseTo(Math.PI * 0.04 * (2 + 0.8 / 3), 1)
    expect(vol(tube(p, 0.2, 0.9))).toBeLessThan(vol(a) * 0.55); expect(closed(tube(V3([0, 0, 0], [0.5, 0.8, 0], [1, 0, 0.4], [0.2, -0.6, 0.1]), 0.1))).toEqual([0, 0])
  })
  it('tour : pleine ou creuse, fermée ; dessinée de haut en bas aussi', () => {
    const p: [number, number][] = [[0.5, -1], [0.5, 0], [0.5, 1]], a = lathe(p), b = lathe(p, 0.1); expect(closed(a)).toEqual([0, 0]); expect(vol(a)).toBeCloseTo(Math.PI * 0.5, 1); expect(closed(b)).toEqual([0, 0]); expect(vol(b)).toBeCloseTo(Math.PI * (0.5 - 0.16 * 1.9), 1)
    expect(vol(lathe([...p].reverse()))).toBeCloseTo(vol(a), 3); expect(closed(lathe([[0, -1], [0.6, 0], [0, 1]]))).toEqual([0, 0]); expect(closed(lathe([[0.02, -1], [0.6, 0], [0.05, 1]], 0.2))).toEqual([0, 0])
  })
  it('points de contrôle : bouts gardés', () => { const q = controls(V3([0, 0, 0], [0, 0, 0], [1, 0, 0], [2, 0, 0]), 5); expect(q.length).toBe(5); expect(q[4].x).toBeCloseTo(2, 5) })
})
describe('déformations', () => {
  const b = { min: [-1, -1, -1], max: [1, 1, 1] }, at = (w: ReturnType<typeof bender>, p: number[]) => { const o = [0, 0, 0]; w(p[0], p[1], p[2], o); return o }
  it('à zéro rien ne bouge ; vriller, effiler, étirer font ce qu\'ils disent', () => {
    expect(at(bender(b, NO_BEND), [0.3, 0.4, -0.2]).map((v) => +v.toFixed(6))).toEqual([0.3, 0.4, -0.2])
    const t = at(bender(b, { ...NO_BEND, twist: 180 }), [1, 1, 0]); expect(Math.hypot(t[0], t[2])).toBeCloseTo(1, 5); expect(Math.abs(t[2])).toBeCloseTo(1, 5)
    expect(at(bender(b, { ...NO_BEND, taper: -1 }), [1, 1, 0])[0]).toBeCloseTo(0.02, 3)
    const c = clay(), v = vol(c.piece); c.warp(bender(c.bounds(), { ...NO_BEND, stretch: 0.5 })); expect(c.bounds().max[1]).toBeCloseTo(1.5, 1); expect(vol(c.piece)).toBeCloseTo(v, 1)
  })
  it('courber à 180° ramène les bouts du même côté, sans changer la longueur de l\'axe', () => { for (const turn of [false, true]) { const w = bender(b, { ...NO_BEND, bend: 180, turn }), p = at(w, [0, 1, 0]), q = at(w, [0, -1, 0]); expect(Math.hypot(...p.map((v, i) => v - q[i]))).toBeCloseTo(4 / Math.PI, 4); expect(Math.abs(p[1] + q[1])).toBeLessThan(1e-6) } })
  it('treillis : au repos rien, un coin tiré n\'entraîne pas le coin opposé', () => {
    const rest = cage(b, 3); expect(at(ffd(b, 3, rest), [0.2, -0.7, 0.9]).map((v) => +v.toFixed(6))).toEqual([0.2, -0.7, 0.9])
    const p = rest.map((q) => [...q]); p[26][0] += 1; const w = ffd(b, 3, p); expect(at(w, [1, 1, 1])[0]).toBeCloseTo(2, 6); expect(at(w, [-1, -1, -1])[0]).toBeCloseTo(-1, 6)
  })
  it('le masque et le caché tiennent en place ; les calques suivent', () => {
    const c = clay(); c.markWhere('mask', (x) => x < 0, 1); c.markWhere('hid', (_x, y) => y > 0.5, 1); const p = c.piece.pos.slice(); c.transform(around([0, 0, 0], [0, 0, 0], [2, 2, 2])); for (let i = 0; i < p.length; i += 3) expect(Math.abs(c.piece.pos[i] - p[i]) > 1e-6).toBe(p[i] > 1e-6 && p[i + 1] <= 0.5 && Math.abs(p[i]) > 1e-6)
    const d = clay(); d.addLayer(); dab(d, {}); d.warp(bender(b, { ...NO_BEND, twist: 90 })); d.setLayer(d.piece.layers[0].id, { w: 0 }); expect(Math.max(...d.piece.pos.filter((_, i) => i % 3 === 1))).toBeLessThan(1.01); let m = 0; for (let i = 0; i < d.V; i++) m = Math.max(m, Math.hypot(d.piece.pos[i * 3], d.piece.pos[i * 3 + 1], d.piece.pos[i * 3 + 2])); expect(m).toBeLessThan(1.02)
  })
  it('en direct : dix réglages, une seule étape ; autre chose entre deux, deux étapes', () => {
    const c = clay(), n = c.past.length; for (let k = 1; k <= 10; k++) c.live('x', () => c.transform(around([0, 0, 0], [0, 0, 0], [1 + k / 10, 1, 1]))); expect(c.past.length).toBe(n + 1); expect(c.bounds().max[0]).toBeCloseTo(2, 2)
    c.edit(); c.version++; c.live('x', () => c.transform(around([0, 0, 0], [0, 0, 0], [2, 1, 1]))); expect(c.past.length).toBe(n + 3); expect(c.bounds().max[0]).toBeCloseTo(4, 1)
  })
  it('aligner et cotes', () => { const c = clay(); c.add(ball(5), 'b'); expect(c.align(0, 'min', 'autres')).toBe(true); expect(c.bounds().min[0]).toBeCloseTo(-1, 2); c.align(1, 'min', 'origine'); expect(c.bounds().min[1]).toBeCloseTo(0, 5); expect(clay().align(0, 'mid', 'autres')).toBe(false) })
})
describe('cacher et groupes de faces', () => {
  it('ce qui est caché n\'est touché par aucune brosse ; Inverser le remontre ; Annuler aussi', () => {
    const c = clay(); dab(c, { brush: 'cacher', r: 0.4 }); const h = c.piece.hid!; const k = h.reduce((a, v) => a + v, 0); expect(k).toBeGreaterThan(5)
    const p = c.piece.pos.slice(); dab(c, { r: 0.8 }); for (let i = 0; i < h.length; i++) if (h[i]) expect(c.piece.pos[i * 3 + 2]).toBe(p[i * 3 + 2])
    dab(c, { brush: 'cacher', neg: true, r: 1 }); expect(c.piece.hid!.some((v) => v)).toBe(false); c.undo(); c.undo(); c.undo(); expect(c.piece.hid).toBeUndefined()
    c.markWhere('mask', (x) => x > 0, 1); c.hide('masque'); expect(c.piece.hid!.some((v) => v)).toBe(true); c.hide('inverser'); c.hide('montrer'); expect(c.piece.hid).toBeUndefined(); c.mask('tout'); expect(c.hide('masque')).toMatch(/tout/)
  })
  it('groupes : morceaux, directions, brosse, rester dans le groupe, subdivision', () => {
    const c = clay(joinMeshes([ball(-1.5), ball(1.5)])); expect(c.group('morceaux')).toBe(2); expect(new Set(c.piece.grp).size).toBe(2); expect(c.group('directions')).toBe(6)
    dab(c, { stay: true, r: 0.9, brush: 'gonfler' }, [-1.5, 0, 1]); const o = c.past[c.past.length - 1].pieces[0].pos, g = c.groupAt([-1.5, 0, 1]); for (let i = 0; i < c.V; i++) if (c.piece.pos[i * 3 + 2] !== o[i * 3 + 2]) expect(c.piece.grp![i]).toBe(g)
    dab(c, { brush: 'groupe', grp: 9, r: 0.9 }, [-1.5, 0, 1]); expect(c.piece.grp!.includes(9)).toBe(true); c.subdivide(); expect(c.piece.grp!.length).toBe(c.V); expect(c.piece.grp!.includes(9)).toBe(true)
  })
  it('détacher : deux objets fermés, volume gardé', () => { const c = clay(), v = vol(c.piece); c.markWhere('grp', (x) => x > 0.2, 3); expect(c.detach((i) => c.piece.grp?.[i] === 3, 'bout')).toBe(true); expect(c.pieces.length).toBe(2); for (const p of c.pieces) expect(closed(p)).toEqual([0, 0]); expect(vol(c.pieces[0]) + vol(c.pieces[1])).toBeCloseTo(v, 1); expect(vol(c.pieces[1])).toBeGreaterThan(0.3); c.undo(); expect(c.pieces.length).toBe(1) })
  it('gommer un calque ramène à la base', () => { const c = clay(), b = c.piece.pos.slice(); c.addLayer(); dab(c, {}); for (let k = 0; k < 12; k++) dab(c, { brush: 'gommer', r: 1, s: 1 }); let m = 0; for (let i = 0; i < b.length; i++) m = Math.max(m, Math.abs(c.piece.pos[i] - b[i]), Math.abs(c.piece.layers[0].d[i])); expect(m).toBeLessThan(0.02) })
})
