import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { Clay, symmetries, joinMeshes, type Brush, type DabOpts, type MeshIn } from './clay'
import { voxelize, polyDist } from './voxel'
import { edgeCensus } from './finish'
import { toMesh } from './clayKit'
import { loadSets, setOf } from './toolset'

const ball = (r = 1, det = 20, x = 0): MeshIn => {
  const g = new THREE.IcosahedronGeometry(r, det); g.deleteAttribute('uv'); g.deleteAttribute('normal')
  const m = mergeVertices(g); m.translate(x, 0, 0)
  return { pos: m.getAttribute('position').array as Float32Array, idx: Uint32Array.from(m.getIndex()!.array) }
}
const clay = (m = ball()) => { const c = new Clay(); c.load([c.make(m, 'boule')]); return c }
const o = (brush: Brush, x: Partial<DabOpts> = {}): DabOpts => ({ brush, r: 0.4, s: 0.8, neg: false, ...x })
const ID = symmetries({ x: false, y: false, z: false, radial: 1 }), MIR = symmetries({ x: true, y: false, z: false, radial: 1 })
const maxR = (p: Float32Array) => { let m = 0; for (let i = 0; i < p.length; i += 3) m = Math.max(m, Math.hypot(p[i], p[i + 1], p[i + 2])); return m }
const vol = (m: MeshIn) => { let v = 0; const p = m.pos; for (let t = 0; t < m.idx.length; t += 3) { const [a, b, c] = [m.idx[t] * 3, m.idx[t + 1] * 3, m.idx[t + 2] * 3]; v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) + p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]) } return v / 6 }
const census = (m: MeshIn) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(m.pos, 3)); g.setIndex(new THREE.BufferAttribute(m.idx, 1)); return edgeCensus(g) }
const stroke = (c: Clay, b: Brush, x: Partial<DabOpts> = {}, sym = ID) => { c.begin(); for (let i = 0; i < 6; i++) c.dab([0, 0, 1], [0.05, 0, 0.05], o(b, x), sym); c.end() }

describe('brosses', () => {
  it('chaque brosse de forme déplace la matière, sans valeur non finie, et se défait exactement', () => {
    const list: Brush[] = ['argile', 'brosse', 'etirer', 'gonfler', 'pli', 'pincer', 'couche', 'pousser']
    for (const b of list) {
      const c = clay(), before = c.piece.pos.slice()
      stroke(c, b)
      expect(c.piece.pos.every(Number.isFinite), b).toBe(true)
      expect(c.piece.pos.some((v, i) => Math.abs(v - before[i]) > 1e-3), b).toBe(true)
      expect(c.undo()).toBe(true); expect(c.piece.pos, b).toEqual(before)
    }
  })
  it('ajouter fait sortir, inverser fait rentrer', () => {
    for (const b of ['argile', 'brosse', 'gonfler', 'couche'] as Brush[]) {
      const a = clay(), n = clay(); stroke(a, b); stroke(n, b, { neg: true })
      expect(vol(a.piece), b).toBeGreaterThan(vol(clay().piece)); expect(vol(n.piece), b).toBeLessThan(vol(clay().piece))
    }
  })
  it('racler rabote une bosse, combler ne la touche pas', () => {
    const c = clay(); stroke(c, 'brosse', { r: 0.2, s: 1 }); const top = maxR(c.piece.pos)
    const f = clay(); stroke(f, 'brosse', { r: 0.2, s: 1 })
    stroke(c, 'racler', { r: 0.5 }); stroke(f, 'combler', { r: 0.5 })
    expect(maxR(c.piece.pos)).toBeLessThan(top - 0.01); expect(maxR(f.piece.pos)).toBeCloseTo(top, 5)
  })
  it('la couche garde une épaisseur constante quand on repasse', () => {
    const c = clay(); c.begin(); for (let i = 0; i < 3; i++) c.dab([0, 0, 1], [0, 0, 0], o('couche'), ID); const a = maxR(c.piece.pos)
    for (let i = 0; i < 20; i++) c.dab([0, 0, 1], [0, 0, 0], o('couche'), ID); expect(maxR(c.piece.pos)).toBeCloseTo(a, 5)
  })
  it('déplacer : le point attrapé suit le geste, et revenir au départ rend la forme', () => {
    for (const b of ['deplacer', 'elastique'] as Brush[]) {
      const c = clay(), p = c.piece.pos.slice(); c.begin(); c.grab([0, 0, 1], o(b), MIR); c.pull([0, 0, 0.5], o(b, { s: 1 }))
      expect(maxR(c.piece.pos), b).toBeGreaterThan(1.4); expect(maxR(c.piece.pos), b).toBeLessThan(1.55)
      c.pull([0, 0, 0], o(b, { s: 1 })); expect(Math.max(...c.piece.pos.map((v, i) => Math.abs(v - p[i])))).toBeLessThan(1e-6)
    }
  })
  it('le masque protège', () => {
    const c = clay(); c.markWhere('mask', (x) => x > 0, 1); const p = c.piece.pos.slice(); stroke(c, 'brosse')
    let kept = true, moved = false; for (let i = 0; i < p.length; i += 3) { const d = Math.abs(c.piece.pos[i + 2] - p[i + 2]); if (p[i] > 0 && d > 0) kept = false; if (p[i] < 0 && d > 1e-3) moved = true }
    expect(kept && moved).toBe(true)
  })
  it('miroir : la forme reste symétrique ; radial × 5 : cinq bosses', () => {
    const c = clay(); c.begin(); c.dab([0.6, 0, 0.8], [0, 0, 0], o('brosse'), MIR); c.end()
    const side = (s: number) => { let m = 0; const p = c.piece.pos; for (let i = 0; i < p.length; i += 3) if (p[i] * s > 0) m = Math.max(m, Math.hypot(p[i], p[i + 1], p[i + 2])); return m }
    expect(side(1)).toBeGreaterThan(1.02); expect(side(1)).toBeCloseTo(side(-1), 2)
    expect(symmetries({ x: false, y: false, z: false, radial: 5 })).toHaveLength(5)
    expect(symmetries({ x: true, y: false, z: true, radial: 2 })).toHaveLength(4)        // les doublons ne comptent pas deux fois
  })
  it('peindre pose la couleur, l\'inverse la gomme', () => {
    const c = clay(); stroke(c, 'peindre', { color: [1, 0, 0], s: 1 }); const w = Math.max(...c.piece.paint.filter((_, i) => i % 4 === 3)); expect(w).toBeGreaterThan(0.95)
    stroke(c, 'estomper'); expect(c.piece.paint.every(Number.isFinite)).toBe(true)
    stroke(c, 'peindre', { neg: true, s: 1 }); const after = Math.max(...c.piece.paint.filter((_, i) => i % 4 === 3)); expect(after).toBeLessThan(w)
  })
  it('les normales suivies au fil du geste valent celles recalculées en entier', () => {
    const c = clay(); stroke(c, 'brosse', {}, MIR); const n = c.nrm.slice(); c.fresh()
    expect(Math.max(...n.map((v, i) => Math.abs(v - c.nrm[i])))).toBeLessThan(1e-4)
  })
})

describe('historique, objets, calques', () => {
  it('annuler puis rétablir à travers objets, sélection et topologie', () => {
    const c = clay(); stroke(c, 'brosse'); const a = c.piece.pos.slice()
    c.add(ball(0.5, 5, 2), 'petite'); stroke(c, 'gonfler', { r: 3 }); c.select(c.pieces[0].id); expect(c.subdivide()).toBe(true); stroke(c, 'brosse')
    while (c.undo()); expect(c.pieces).toHaveLength(1); expect(c.piece.pos).toEqual(ball().pos)
    c.redo(); expect(c.piece.pos).toEqual(a); while (c.redo()); expect(c.pieces).toHaveLength(2)
  })
  it('un calque se dose et se retire sans toucher à la base', () => {
    const c = clay(); stroke(c, 'brosse'); const base = c.piece.pos.slice(); c.addLayer(); const id = c.piece.layer; stroke(c, 'argile'); const full = c.piece.pos.slice()
    c.setLayer(id, { w: 0.5 }); const i = full.findIndex((v, k) => Math.abs(v - base[k]) > 0.01); expect(c.piece.pos[i]).toBeCloseTo((full[i] + base[i]) / 2, 5)
    c.setLayer(id, { on: false }); expect(Math.max(...c.piece.pos.map((v, k) => Math.abs(v - base[k])))).toBeLessThan(1e-5)
    c.setLayer(id, { on: true }); c.subdivide(); c.dropLayer(id, false); expect(maxR(c.piece.pos)).toBeLessThanOrEqual(maxR(base) + 1e-4)
  })
  it('extraire la partie masquée donne une coque fermée', () => {
    const c = clay(); c.markWhere('mask', (_x, y) => y > 0.5, 1); expect(c.extract(0.1)).toBe(true); expect(c.pieces).toHaveLength(2)
    expect(census(c.piece)).toEqual({ boundary: 0, nonManifold: 0 }); expect(vol(c.piece)).toBeGreaterThan(0)
  })
  it('une transformation en miroir garde les faces vers le dehors', () => { const c = clay(); c.transform(new THREE.Matrix4().makeScale(-1, 1, 1).elements); expect(vol(c.piece)).toBeGreaterThan(0) })
})

describe('topologie', () => {
  it('subdiviser et affiner laissent un maillage fermé', () => {
    const c = clay(ball(1, 6)); const v = c.V; c.subdivide(); expect(c.V).toBe(v * 4 - 6); expect(census(c.piece)).toEqual({ boundary: 0, nonManifold: 0 })
    c.markWhere('mask', (x) => x > 0, 1); expect(c.refineMask()).toBeGreaterThan(0); expect(census(c.piece)).toEqual({ boundary: 0, nonManifold: 0 })
    c.edit(); expect(c.refine(0.08, null)).toBeGreaterThan(0); expect(census(c.piece)).toEqual({ boundary: 0, nonManifold: 0 }); expect(vol(c.piece)).toBeGreaterThan(3.8)
  })
  const B = 4.18879
  it('remailler garde le volume et la peinture', () => {
    const c = clay(); c.fill([1, 0, 0]); const m = voxelize({ op: 'remailler', res: 60, meshes: [c.piece] })!
    expect(Math.abs(vol(m) / B - 1)).toBeLessThan(0.02); expect(census(m)).toEqual({ boundary: 0, nonManifold: 0 }); expect(m.paint[0]).toBeCloseTo(1, 3)
  })
  it('union, soustraction, intersection de deux boules', () => {
    const two = [ball(1, 14), ball(1, 14, 1)], lens = (Math.PI * 5) / 12, v = (op: 'unir' | 'soustraire' | 'croiser') => vol(voxelize({ op, res: 70, meshes: two })!)
    expect(v('unir') / (2 * B - lens)).toBeCloseTo(1, 1); expect(v('soustraire') / (B - lens)).toBeCloseTo(1, 1); expect(v('croiser') / lens).toBeCloseTo(1, 1)
    expect(vol(voxelize({ op: 'remailler', res: 70, meshes: [joinMeshes(two)] })!) / (2 * B - lens)).toBeCloseTo(1, 1)   // recouvrement réuni, pas creusé
  })
  it('couper au lasso retire ce qui est dessous, à travers', () => {
    const cam = new THREE.PerspectiveCamera(50, 1, 0.01, 100); cam.position.set(0, 0, 4); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(); cam.updateProjectionMatrix()
    const m = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).elements as unknown as number[]
    const r = voxelize({ op: 'couper', res: 60, meshes: [ball()], cut: { poly: [250, -50, 600, -50, 600, 600, 250, 600], m: [...m], w: 500, h: 500 } })!
    expect(vol(r) / (B / 2)).toBeCloseTo(1, 1); expect(census(r)).toEqual({ boundary: 0, nonManifold: 0 }); expect(polyDist([0, 0, 10, 0, 10, 10, 0, 10], 5, 4)).toBeCloseTo(-4)
  })
  it('symétriser recopie le côté droit à gauche', () => { const c = clay(ball(1, 14, 0.2)); const m = voxelize({ op: 'symetriser', res: 60, meshes: [c.piece] })!; let a = 0, b = 0; for (let i = 0; i < m.pos.length; i += 3) { a = Math.min(a, m.pos[i]); b = Math.max(b, m.pos[i]) } expect(a).toBeCloseTo(-b, 2) })
})

describe('réglages d\'outil', () => {
  const move = (x: Partial<DabOpts>, b: Brush = 'brosse') => { const c = clay(), p = c.piece.pos; stroke(c, b, x); const d: number[] = []; for (let i = 0; i < p.length; i += 3) d.push(Math.hypot(c.piece.pos[i] - p[i], c.piece.pos[i + 1] - p[i + 1], c.piece.pos[i + 2] - p[i + 2])); return { d, p, c, n: d.filter((v) => v > 1e-6).length, max: Math.max(...d) } }
  const flat = Float32Array.from({ length: 65 }, () => 1)
  it('le profil change la répartition : plein déplace plus que celui de l\'outil', () => { const a = move({}), b = move({ fall: flat }); expect(b.d.reduce((x, y) => x + y)).toBeGreaterThan(a.d.reduce((x, y) => x + y) * 1.5) })
  it('cylindre traverse ; faces visibles seulement épargne l\'arrière', () => {
    const back = (r: ReturnType<typeof move>) => r.d.filter((v, i) => v > 1e-6 && r.p[i * 3 + 2] < 0).length
    expect(back(move({ view: [0, 0, -1] }))).toBe(0); expect(back(move({ view: [0, 0, -1], cyl: true }))).toBeGreaterThan(5); expect(back(move({ view: [0, 0, -1], cyl: true, front: true }))).toBe(0)
  })
  it('paroi mince : faces visibles seulement laisse l\'arrière intact, au tampon comme en déplaçant', () => {
    const plate = () => { const m = ball(); for (let i = 2; i < m.pos.length; i += 3) m.pos[i] *= 0.08; return m }
    const back = (b: Brush, front: boolean) => { const c = clay(plate()), p = c.piece.pos.slice(), x = o(b, { front, view: [0, 0, -1] }); c.begin(); if (b === 'deplacer') { c.grab([0, 0, 0.08], x, ID); c.pull([0, 0, 0.2], x) } else c.dab([0, 0, 0.08], [0, 0, 0], x, ID); c.end(); let f = 0, k = 0; for (let i = 0; i < p.length; i += 3) if (Math.abs(c.piece.pos[i + 2] - p[i + 2]) > 1e-6) { if (p[i + 2] < -0.02) k++; if (p[i + 2] > 0.02) f++ } expect(f).toBeGreaterThan(10); return k }
    for (const b of ['tampon', 'deplacer', 'argile'] as Brush[]) expect(back(b, true)).toBe(0)
    expect(back('tampon', false)).toBeGreaterThan(10)
  })
  it('le masque protège, sauf si l\'outil l\'ignore', () => { const go = (bare: boolean) => { const c = clay(); c.mask('tout'); stroke(c, 'brosse', { bare }); return maxR(c.piece.pos) }; expect(go(false)).toBeCloseTo(1, 4); expect(go(true)).toBeGreaterThan(1.02) })
  it('surface reliée : ne touche pas l\'objet voisin', () => {
    const run = (linked: boolean) => { const c = clay(joinMeshes([ball(0.5, 8, -0.52), ball(0.5, 8, 0.52)])), p = c.piece.pos; c.begin(); c.dab([-0.05, 0, 0], [0, 0, 0], o('gonfler', { r: 0.4, linked }), ID); c.end(); let n = 0; for (let i = 0; i < p.length; i += 3) if (p[i] > 0 && c.piece.pos[i] !== p[i]) n++; return n }
    expect(run(false)).toBeGreaterThan(0); expect(run(true)).toBe(0)
  })
  it('sans accumulation, insister ne dépasse pas l\'épaisseur ni l\'opacité', () => {
    const go = (b: Brush, flat: boolean, n: number, s = 0.5) => { const c = clay(); c.begin(); for (let i = 0; i < n; i++) c.dab([0, 0, 1], [0, 0, 0], o(b, { flat, s, color: [1, 0, 0] }), ID); c.end(); return c }
    expect(maxR(go('brosse', true, 60).piece.pos)).toBeLessThan(1.09); expect(maxR(go('brosse', false, 60).piece.pos)).toBeGreaterThan(1.3)
    const w = (c: Clay) => Math.max(...c.piece.paint.filter((_, i) => i % 4 === 3)); expect(w(go('peindre', true, 30, 0.4))).toBeCloseTo(0.4, 2); expect(w(go('peindre', false, 30, 0.4))).toBeGreaterThan(0.95)
  })
  it('un motif module n\'importe quel outil, dans les trois projections, et se déroule', () => {
    const half = { w: 2, h: 2, d: new Float32Array([0, 1, 0, 1]) }, at = { scale: 1, rot: 0, flip: false, inv: false, tile: 1, proj: 'surface' as const }
    const side = (x: Partial<DabOpts>) => { const c = clay(), p = c.piece.pos; c.begin(); c.dab([0, 0, 1], [0.01, 0, 0], o('brosse', { alpha: half, view: [0, 0, -1], ...x }), ID); c.end(); let l = 0, r = 0; for (let i = 0; i < p.length; i += 3) { const d = c.piece.pos[i + 2] - p[i + 2]; if (p[i] < 0) l += d; else r += d } return r / (l + 1e-9) }
    expect(side({ at })).toBeGreaterThan(1.5); expect(side({ at: { ...at, inv: true } })).toBeLessThan(0.8); expect(side({ at: { ...at, flip: true } })).toBeLessThan(0.8); expect(side({ at: { ...at, proj: 'ecran' } })).toBeGreaterThan(1.5)
    for (const x of [{ at: { ...at, proj: 'objet' as const, tile: 3 } }, { at, roll: 0.3 }]) expect(Number.isFinite(side(x))).toBe(true)
  })
  it('lisser en gardant le volume fait moins fondre une petite boule', () => { const v = (k: number[]) => { const c = clay(ball(1, 8)); c.begin(); for (let i = 0; i < 8; i++) c.dab([0, 0, 0], [0, 0, 0], o('lisser', { r: 3, k }), ID); c.end(); return vol(c.piece) }; expect(v([4, 1])).toBeGreaterThan(v([4, 0]) * 1.02) })
  it('un million de triangles se soude sans rien perdre', () => {
    const g = new THREE.SphereGeometry(1, 1000, 500).toNonIndexed(), n = g.getAttribute('position').count / 3, t = performance.now(), m = toMesh(g)
    expect(m.idx.length / 3).toBeGreaterThan(n * 0.995); expect(m.pos.length / 3).toBeLessThan(n * 0.52); expect(census({ pos: ball().pos, idx: ball().idx }).boundary).toBe(0); expect(performance.now() - t).toBeLessThan(8000)
  }, 20000)
  it('des réglages abîmés dans le navigateur ne passent pas', () => { localStorage.setItem('digiart:sculpt:outils', '{"argile":{"size":"gros","force":0.3,"at":null,"k":[0.4]}}'); const q = setOf(loadSets(), 'argile'); expect([q.size, q.force, q.at.scale, q.k[0]]).toEqual([60, 0.3, 1, 0.4]) })
})
