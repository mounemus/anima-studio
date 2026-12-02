import { describe, it, expect } from 'vitest'
import { parseFrame, parsePreview, parseMesh, parsePeople, pointAt, fillMask, toSensor, toScreen, toPose, meshFromDepth, depthStats, MASK_DEFAULTS, SCAN_DEFAULTS, FOCAL, type DepthFrame, type Joint } from './core'

/** Mur à `wallMm`, avec un carré plus proche (joueur 1) de `x0..x1`, `y0..y1`. */
function scene(w: number, h: number, wallMm: number, box?: { x0: number; x1: number; y0: number; y1: number; mm: number }, rgb = false): DepthFrame {
  const depth = new Uint16Array(w * h).fill(wallMm << 3)
  if (box) for (let y = box.y0; y < box.y1; y++) for (let x = box.x0; x < box.x1; x++) depth[y * w + x] = (box.mm << 3) | 1
  return { kind: 1, w, h, n: 1, depth, rgb: rgb ? new Uint8Array(w * h * 3).fill(128) : null }
}

function message(f: DepthFrame): ArrayBuffer {
  const px = f.w * f.h, buf = new ArrayBuffer(16 + px * (f.rgb ? 5 : 2)), v = new DataView(buf)
  v.setUint8(0, f.kind); v.setUint8(1, f.rgb ? 1 : 0); v.setUint16(2, f.w, true); v.setUint16(4, f.h, true); v.setUint32(8, f.n, true)
  new Uint16Array(buf, 16, px).set(f.depth)
  if (f.rgb) new Uint8Array(buf, 16 + px * 2).set(f.rgb)
  return buf
}

describe('message du pont', () => {
  it('relit une image avec et sans couleur', () => {
    const a = parseFrame(message(scene(8, 6, 2000)))!
    expect([a.w, a.h, a.depth.length, a.rgb]).toEqual([8, 6, 48, null])
    expect(a.depth[0] >> 3).toBe(2000)
    const b = parseFrame(message(scene(8, 6, 2000, undefined, true)))!
    expect(b.rgb!.length).toBe(48 * 3)
  })
  it('refuse un message tronqué, trop grand ou étranger', () => {
    const ok = message(scene(8, 6, 2000))
    expect(parseFrame(ok.slice(0, ok.byteLength - 2))).toBeNull()
    expect(parseFrame(new ArrayBuffer(4))).toBeNull()
    const big = new ArrayBuffer(16); new DataView(big).setUint8(0, 1); new DataView(big).setUint16(2, 4000, true); new DataView(big).setUint16(4, 4000, true)
    expect(parseFrame(big)).toBeNull()
    const kind = message(scene(8, 6, 2000)); new DataView(kind).setUint8(0, 9)
    expect(parseFrame(kind)).toBeNull()
  })
  it('ne garde que des personnes bien formées', () => {
    const j: Joint[] = Array.from({ length: 20 }, () => [0, 0, 2, 2, 0.5, 0.5])
    expect(parsePeople({ people: [{ i: 1, id: 7, k: 2, p: [0, 0, 2], j }, { i: 2, p: [0, NaN, 2] }, { i: 3, p: [0, 0, 2], j: j.slice(0, 5) }, null] }).length).toBe(1)
    expect(parsePeople({})).toEqual([])
    expect(parsePeople(null)).toEqual([])
  })
})

describe('point 3D', () => {
  it('le centre de l\'image est sur l\'axe, les bords à la bonne distance', () => {
    const p = [0, 0, 0]
    pointAt(319.5, 239.5, 2000, 640, 480, FOCAL, p)
    expect(p[0]).toBeCloseTo(0, 5); expect(p[1]).toBeCloseTo(0, 5); expect(p[2]).toBeCloseTo(2, 5)
    pointAt(639.5, 239.5, 2000, 640, 480, FOCAL, p)
    expect(p[0]).toBeCloseTo(320 * 2 / FOCAL, 4)   // 1,12 m à droite de l'axe, à 2 m
  })
  it('donne le même point à 320 comme à 640 de large, et s\'inverse avec une focale négative', () => {
    const a = [0, 0, 0], b = [0, 0, 0], c = [0, 0, 0]
    pointAt(500, 100, 1500, 640, 480, FOCAL, a); pointAt(250, 50, 1500, 320, 240, FOCAL, b); pointAt(500, 100, 1500, 640, 480, -FOCAL, c)
    expect(b[0]).toBeCloseTo(a[0], 2); expect(b[1]).toBeCloseTo(a[1], 2)
    expect(c[0]).toBeCloseTo(-a[0], 5); expect(c[1]).toBeCloseTo(a[1], 5)
  })
})

describe('masque de présence', () => {
  const f = scene(40, 30, 3000, { x0: 10, x1: 20, y0: 5, y1: 25, mm: 1500 })
  const count = (o = {}, bg: Uint16Array | null = null, mw = 40, mh = 30) => { const d = new Uint8Array(mw * mh); fillMask(d, mw, mh, f, { ...MASK_DEFAULTS, ...o }, bg); return d }
  const sum = (d: Uint8Array) => d.reduce((a, v) => a + (v ? 1 : 0), 0)

  it('personnes : exactement les points marqués joueur', () => { expect(sum(count())).toBe(200) })
  it('tranche : seulement ce qui est entre les deux distances', () => {
    expect(sum(count({ mode: 'slice', near: 1000, far: 2000 }))).toBe(200)
    expect(sum(count({ mode: 'slice', near: 2500, far: 3500 }))).toBe(40 * 30 - 200)
    expect(sum(count({ mode: 'slice', near: 100, far: 200 }))).toBe(0)
  })
  it('changement : rien sans décor, puis seulement ce qui est venu devant', () => {
    expect(sum(count({ mode: 'change', far: 4000 }))).toBe(0)
    const bg = new Uint16Array(40 * 30).fill(3000 << 3)
    expect(sum(count({ mode: 'change', far: 4000 }, bg))).toBe(200)
    expect(sum(count({ mode: 'change', far: 4000, tol: 2000 }, bg))).toBe(0)   // l'objet n'est qu'à 1,5 m devant le mur
    expect(sum(count({ mode: 'change', far: 4000 }, new Uint16Array(5)))).toBe(0)   // décor d'une autre taille : ignoré
  })
  it('un trou du décor (profondeur inconnue) rempli par un objet compte comme présence', () => {
    const bg = new Uint16Array(40 * 30)
    expect(sum(count({ mode: 'change', near: 1000, far: 2000 }, bg))).toBe(200)
  })
  it('miroir : le carré passe de l\'autre côté', () => {
    const d = count({ mirror: true })
    expect(d[10 * 40 + 25]).toBe(255); expect(d[10 * 40 + 15]).toBe(0)
  })
  it('agrandi 2 fois : 4 fois plus de surface, et rien hors de l\'image du capteur quand on rétrécit', () => {
    const c = scene(40, 30, 3000, { x0: 15, x1: 25, y0: 10, y1: 20, mm: 1500 })
    const d = new Uint8Array(40 * 30); fillMask(d, 40, 30, c, { ...MASK_DEFAULTS, zoom: 2 }, null)
    expect(sum(d)).toBe(400)
    const all = scene(40, 30, 1500); all.depth.fill((1500 << 3) | 1)
    fillMask(d, 40, 30, all, { ...MASK_DEFAULTS, zoom: 0.5 }, null)
    expect(sum(d)).toBe(300)
  })
  it('écran -> capteur -> écran revient au même point', () => {
    const o = { ...MASK_DEFAULTS, mirror: true, zoom: 1.4, dx: 0.12, dy: -0.07 }
    const [u, v] = toSensor(0.3, 0.8, o), [x, y] = toScreen(u, v, o)
    expect(x).toBeCloseTo(0.3, 9); expect(y).toBeCloseTo(0.8, 9)
  })
})

describe('posture', () => {
  it('place les 33 jalons d\'après les articulations, avec le cadrage du masque', () => {
    const j: Joint[] = Array.from({ length: 20 }, (_, i) => [0, 0, 2 + i * 0.01, 2, i / 20, 0.5])
    const dst = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, vis: 0 }))
    expect(toPose({ i: 1, id: 1, k: 2, p: [0, 0, 2], j }, MASK_DEFAULTS, dst)).toBe(true)
    expect(dst[0].x).toBeCloseTo(3 / 20); expect(dst[15].x).toBeCloseTo(6 / 20); expect(dst[16].x).toBeCloseTo(10 / 20)   // tête, poignet gauche, poignet droit
    expect(dst[16].z).toBeCloseTo(0.1); expect(dst[0].vis).toBe(1)
    toPose({ i: 1, id: 1, k: 2, p: [0, 0, 2], j }, { ...MASK_DEFAULTS, mirror: true }, dst)
    expect(dst[15].x).toBeCloseTo(1 - 6 / 20)
    expect(toPose({ i: 1, id: 1, k: 1, p: [0, 0, 2] }, MASK_DEFAULTS, dst)).toBe(false)
  })
})

describe('scan', () => {
  it('un mur plat donne une grille pleine, faces vers le capteur', () => {
    const m = meshFromDepth(scene(10, 8, 1000), { ...SCAN_DEFAULTS, far: 2000 })
    expect(m.positions.length / 3).toBe(80); expect(m.indices.length / 3).toBe(9 * 7 * 2)
    const [a, b, c] = [0, 1, 2].map((k) => [0, 1, 2].map((d) => m.positions[m.indices[k] * 3 + d]))
    const nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    expect(nz).toBeLessThan(0)   // normale vers -z : vers le capteur
  })
  it('focale négative : mêmes faces, toujours tournées vers le capteur', () => {
    const m = meshFromDepth(scene(10, 8, 1000), { ...SCAN_DEFAULTS, far: 2000 }, -FOCAL)
    const [a, b, c] = [0, 1, 2].map((k) => [0, 1, 2].map((d) => m.positions[m.indices[k] * 3 + d]))
    expect((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])).toBeLessThan(0)
  })
  it('ne tend pas de voile entre l\'objet et le fond', () => {
    const f = scene(20, 20, 1800, { x0: 5, x1: 15, y0: 5, y1: 15, mm: 1000 })
    const m = meshFromDepth(f, { ...SCAN_DEFAULTS, far: 2000 })
    for (let t = 0; t < m.indices.length; t += 3) {
      const z = [0, 1, 2].map((k) => m.positions[m.indices[t + k] * 3 + 2])
      expect(Math.max(...z) - Math.min(...z)).toBeLessThan(0.1)
    }
    expect(m.indices.length / 3).toBe(9 * 9 * 2 + (19 * 19 - 11 * 11) * 2 + 2)   // le carré, le fond moins la bande autour du carré, et deux demi-cases de fond aux coins de la bande
  })
  it('la plage de distances isole l\'objet ; « personnes » aussi', () => {
    const f = scene(20, 20, 1800, { x0: 5, x1: 15, y0: 5, y1: 15, mm: 1000 })
    expect(meshFromDepth(f, { ...SCAN_DEFAULTS, near: 500, far: 1200 }).positions.length / 3).toBe(100)
    expect(meshFromDepth(f, { ...SCAN_DEFAULTS, far: 2000, people: true }).positions.length / 3).toBe(100)
    expect(meshFromDepth(f, { ...SCAN_DEFAULTS, near: 100, far: 200 }).indices.length).toBe(0)
  })
  it('un point sur deux : quatre fois moins de sommets ; les couleurs suivent', () => {
    const f = scene(20, 20, 1000, undefined, true)
    const m = meshFromDepth(f, { ...SCAN_DEFAULTS, far: 2000, step: 2 })
    expect(m.positions.length / 3).toBe(100); expect(m.colors!.length).toBe(300); expect(m.colors![0]).toBeCloseTo(128 / 255)
  })
  it('les trous (profondeur 0) ne donnent ni sommet ni face', () => {
    const f = scene(10, 10, 1000); f.depth[55] = 0
    const m = meshFromDepth(f, { ...SCAN_DEFAULTS, far: 2000 })
    expect(m.positions.length / 3).toBe(99); expect(m.indices.length / 3).toBe(9 * 9 * 2 - 6)
  })
})

describe('mesures', () => {
  it('compte les points lus, le plus proche et la médiane', () => {
    const f = scene(10, 10, 3000, { x0: 0, x1: 2, y0: 0, y1: 10, mm: 900 }); f.depth[99] = 0
    expect(depthStats(f)).toEqual({ valid: 99, near: 900, median: 3000 })
    expect(depthStats(scene(4, 4, 0))).toEqual({ valid: 0, near: 0, median: 0 })
  })
})

describe('scan autour d\'un objet : messages du pont', () => {
  const meshMsg = (nv: number, tris: number[]) => {
    const nt = tris.length / 3, buf = new ArrayBuffer(16 + nv * 15 + nt * 12), v = new DataView(buf)
    v.setUint8(0, 3); v.setUint8(1, 1); v.setUint32(4, nv, true); v.setUint32(8, nt, true)
    new Float32Array(buf, 16, nv * 3).set(Array.from({ length: nv * 3 }, (_, i) => i * 0.5))
    new Uint32Array(buf, 16 + nv * 12, nt * 3).set(tris)
    new Uint8Array(buf, 16 + nv * 12 + nt * 12).fill(255)
    return buf
  }
  it('relit un maillage : positions, faces, couleurs de 0 à 1', () => {
    const m = parseMesh(meshMsg(4, [0, 1, 2, 1, 3, 2]))!
    expect(m.positions.length).toBe(12); expect(m.positions[5]).toBe(2.5)
    expect(Array.from(m.indices)).toEqual([0, 1, 2, 1, 3, 2]); expect(m.colors![0]).toBe(1)
  })
  it('accepte un maillage vide, refuse un indice hors des sommets, un message tronqué ou d\'un autre genre', () => {
    expect(parseMesh(meshMsg(0, []))!.indices.length).toBe(0)
    expect(parseMesh(meshMsg(4, [0, 1, 4]))).toBeNull()
    const ok = meshMsg(4, [0, 1, 2])
    expect(parseMesh(ok.slice(0, ok.byteLength - 1))).toBeNull()
    new DataView(ok).setUint8(0, 1)
    expect(parseMesh(ok)).toBeNull()
  })
  it('relit un aperçu et refuse une taille qui ne colle pas', () => {
    const buf = new ArrayBuffer(16 + 4 * 2 * 3), v = new DataView(buf)
    v.setUint8(0, 4); v.setUint16(2, 4, true); v.setUint16(4, 2, true)
    const p = parsePreview(buf)!
    expect([p.w, p.h, p.rgb.length]).toEqual([4, 2, 24])
    v.setUint16(2, 5, true)
    expect(parsePreview(buf)).toBeNull()
    expect(parsePreview(new ArrayBuffer(3))).toBeNull()
  })
})
