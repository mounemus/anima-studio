import { describe, it, expect } from 'vitest'
import { traceMask, outlines, reliefSolid, piercedSolid, crownMap, solidCheck, simplifyLoop, tesserae } from './trace'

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

describe('plaque ajourée à dessus sculpté', () => {
  const ones = (n: number) => new Float32Array(n).fill(1)
  it('une image pleine donne une dalle fermée, faces dehors, aux dimensions du panneau', () => {
    const c = solidCheck(piercedSolid(ones(20 * 12), ones(20 * 12), 20, 12, 190, 110, 8))
    expect(c.closed).toBe(true); expect(c.volume).toBeCloseTo(190 * 110 * 8, 3)
  })
  it("un anneau : fermé, du volume de l'anneau, et son trou traverse", () => {
    const n = 120, f = raster(n, n, (x, y) => Math.abs(Math.hypot(x - 60, y - 60) - 35) - 10), s = piercedSolid(f, ones(n * n), n, n, 119, 119, 5), c = solidCheck(s)
    expect(c.closed).toBe(true); expect(c.volume / (Math.PI * (45 * 45 - 25 * 25) * 5)).toBeCloseTo(1, 2)
    // Aucun point du maillage au centre du trou.
    for (let i = 0; i < s.positions.length; i += 3) expect(Math.hypot(s.positions[i] - 60, s.positions[i + 1] - 59)).toBeGreaterThan(20)
  })
  it('le dessus suit la carte de hauteurs, le dessous reste plat', () => {
    const nx = 30, ny = 10, z = Float32Array.from({ length: nx * ny }, (_, i) => (i % nx < 15 ? 1 : 0.5)), s = piercedSolid(ones(nx * ny), z, nx, ny, 290, 90, 10), c = solidCheck(s)
    expect(c.closed).toBe(true)
    // Moitié à 10 mm, moitié à 5 mm, et une rampe d'un intervalle entre les deux (7,5 mm en moyenne).
    expect(c.volume).toBeCloseTo(90 * (140 * 10 + 10 * 7.5 + 140 * 5), 3)
    let zmin = Infinity; for (let i = 2; i < s.positions.length; i += 3) zmin = Math.min(zmin, s.positions[i]); expect(zmin).toBe(0)
  })
  it('deux coins qui se touchent en diagonale, des formes au bord, une image vide : toujours fermé', () => {
    const f = new Float32Array(16); f[5] = f[10] = 1; f[0] = f[3] = 1
    expect(solidCheck(piercedSolid(f, ones(16), 4, 4, 30, 30, 4)).closed).toBe(true)
    const g = new Float32Array(16); g[5] = g[10] = 0.9; g[6] = g[9] = 0.45                   // même diagonale, mais reliée par le centre
    expect(solidCheck(piercedSolid(g, ones(16), 4, 4, 30, 30, 4)).closed).toBe(true)
    expect(piercedSolid(new Float32Array(16), ones(16), 4, 4, 30, 30, 4).indices).toHaveLength(0)
  })
})

describe('mosaïque', () => {
  it('compte les cases couvertes à plus de moitié', () => {
    const f = raster(40, 40, (x, y) => Math.max(Math.abs(x - 19.5) - 10, Math.abs(y - 19.5) - 10))
    const t = tesserae(f, 40, 40, 10)
    expect(t.cols).toBe(4); expect(t.rows).toBe(4); expect(t.count).toBe(4)
  })
})

describe('dessus bombé', () => {
  it("un disque : plein au centre, bas au bord, et qui ne redescend jamais en allant vers le centre", () => {
    const n = 120, f = raster(n, n, (x, y) => Math.hypot(x - 60, y - 60) - 40), z = crownMap(f, n, n, 20, (u) => 0.4 + 0.6 * Math.sqrt(Math.max(0, 1 - u * u)))
    expect(z[60 * n + 60]).toBeCloseTo(1, 5); expect(z[60 * n + 21]).toBeLessThan(0.6)
    for (let x = 21; x < 60; x++) expect(z[60 * n + x + 1]).toBeGreaterThanOrEqual(z[60 * n + x] - 1e-6)
    for (let i = 0; i < z.length; i++) { expect(z[i]).toBeGreaterThanOrEqual(0.4 - 1e-6); expect(z[i]).toBeLessThanOrEqual(1 + 1e-6) }
  })
  it("le bord de l'image compte comme un bord de la forme, et la plaque bombée reste fermée", () => {
    const n = 40, f = new Float32Array(n * n).fill(1), z = crownMap(f, n, n, 8, (u) => 1 - 0.6 * u)
    expect(z[20 * n]).toBeLessThan(0.5); expect(z[20 * n + 20]).toBe(1)
    const c = solidCheck(piercedSolid(f, z, n, n, 390, 390, 10))
    expect(c.closed).toBe(true); expect(c.volume).toBeLessThan(390 * 390 * 10); expect(c.volume).toBeGreaterThan(390 * 390 * 10 * 0.7)
  })
})
