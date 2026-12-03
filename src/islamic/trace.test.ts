import { describe, it, expect } from 'vitest'
import { traceMask, outlines, reliefSolid, solidCheck, simplifyLoop, tesserae } from './trace'

/** Image w × h : couverture adoucie d'une forme donnée par sa distance signée (négative dedans). */
const raster = (w: number, h: number, sd: (x: number, y: number) => number) => Float32Array.from({ length: w * h }, (_, i) => Math.min(1, Math.max(0, 0.5 - sd(i % w, Math.floor(i / w)))))

describe('contours', () => {
  it('un disque : un seul contour plein, de la bonne aire', () => {
    const loops = traceMask(raster(120, 120, (x, y) => Math.hypot(x - 60, y - 60) - 40), 120, 120)
    expect(loops).toHaveLength(1)
    expect(loops[0].area / (Math.PI * 1600)).toBeCloseTo(1, 2)
  })
  it('un anneau : un plein et son trou, rangés ensemble', () => {
    const loops = traceMask(raster(120, 120, (x, y) => Math.abs(Math.hypot(x - 60, y - 60) - 35) - 10), 120, 120)
    expect(loops.map((l) => Math.sign(l.area)).sort()).toEqual([-1, 1])
    const o = outlines(loops)
    expect(o).toHaveLength(1); expect(o[0].holes).toHaveLength(1)
  })
  it('une île dans un trou devient un second plein, sans prendre le trou du premier', () => {
    const f = raster(160, 160, (x, y) => { const r = Math.hypot(x - 80, y - 80); return Math.min(Math.abs(r - 60) - 8, r - 20) })
    const o = outlines(traceMask(f, 160, 160))
    expect(o).toHaveLength(2)
    expect(o.map((s) => s.holes.length).sort()).toEqual([0, 1])
  })
  it('une forme qui touche le bord de l\'image se referme quand même', () => {
    const loops = traceMask(new Float32Array(50 * 40).fill(1), 50, 40)
    expect(loops).toHaveLength(1)
    expect(loops[0].area).toBeCloseTo(50 * 40, -1)
    expect(loops[0].pts.length / 2).toBeLessThanOrEqual(8)      // un rectangle, une fois simplifié
  })
  it('deux coins qui se touchent en diagonale ne font pas de contour en huit', () => {
    const f = new Float32Array(16); f[5] = f[10] = 1
    for (const l of traceMask(f, 4, 4, 0.5, 0)) expect(l.pts.length / 2).toBeGreaterThanOrEqual(3)
  })
  it('simplifier garde un contour fermé même quand il revient à son départ', () => {
    const sq = [0, 0, 5, 0, 10, 0, 10, 5, 10, 10, 5, 10, 0, 10, 0, 5]
    expect(simplifyLoop(sq, 0.1)).toEqual([0, 0, 10, 0, 10, 10, 0, 10])
  })
})

describe('bas-relief', () => {
  it('fermé, faces dehors, et du volume attendu', () => {
    const nx = 40, ny = 30, h = Float32Array.from({ length: nx * ny }, (_, i) => (i % nx > 10 && i % nx < 30 ? 1 : 0))
    const s = reliefSolid(h, nx, ny, 390, 290, 10, 5), c = solidCheck(s)
    expect(c.closed).toBe(true)
    // Semelle entière + bande relevée : 18 intervalles pleins et deux rampes d'un intervalle, qui en valent un (10 mm par intervalle).
    expect(c.volume).toBeCloseTo(390 * 290 * 5 + (180 + 10) * 290 * 10, -2)
  })
  it('une image plate donne une simple dalle', () => {
    const c = solidCheck(reliefSolid(new Float32Array(9), 3, 3, 100, 50, 8, 4))
    expect(c.closed).toBe(true); expect(c.volume).toBeCloseTo(100 * 50 * 4, 6)
  })
})

describe('mosaïque', () => {
  it('compte les cases couvertes à plus de moitié', () => {
    const f = raster(40, 40, (x, y) => Math.max(Math.abs(x - 19.5) - 10, Math.abs(y - 19.5) - 10))
    const t = tesserae(f, 40, 40, 10)
    expect(t.cols).toBe(4); expect(t.rows).toBe(4); expect(t.count).toBe(4)
  })
})
