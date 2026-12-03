import { describe, it, expect } from 'vitest'
import { muqarnas, MUQ_DEFAULTS, profile, wave, type MuqParams, type MuqMesh } from './muqarnas'

/** Chaque arête portée par exactement deux triangles, en sens opposés. */
function manifold(m: MuqMesh) {
  const dir = new Map<string, number>()
  for (let t = 0; t < m.indices.length; t += 3) for (let e = 0; e < 3; e++) {
    const k = `${m.indices[t + e]}>${m.indices[t + ((e + 1) % 3)]}`
    dir.set(k, (dir.get(k) ?? 0) + 1)
  }
  for (const [k, n] of dir) { if (n !== 1) return false; const [a, b] = k.split('>'); if (dir.get(`${b}>${a}`) !== 1) return false }
  return true
}
const TYPES = ['dome', 'demi', 'trompe', 'corniche'] as const

describe('profil et onde', () => {
  it('le profil va de (0, 0) à (1, 1) sans jamais reculer ni redescendre', () => {
    for (const k of ['quart', 'ogive', 'facette', 'gradin'] as const) for (const f of [0, 0.3, 0.7]) {
      const p = profile(k, f)
      expect(p[0]).toEqual([0, 0]); expect(p.at(-1)![0]).toBeCloseTo(1, 9); expect(p.at(-1)![1]).toBeCloseTo(1, 9)
      for (let i = 1; i < p.length; i++) { expect(p[i][0]).toBeGreaterThanOrEqual(p[i - 1][0] - 1e-12); expect(p[i][1]).toBeGreaterThanOrEqual(p[i - 1][1] - 1e-12) }
    }
  })
  it('l\'onde vaut 0 au creux et 1 à la pointe', () => {
    for (const k of ['pointe', 'arc', 'lobe'] as const) { expect(wave(k, 0)).toBeCloseTo(0, 9); expect(wave(k, 0.5)).toBeCloseTo(1, 9); expect(wave(k, 3)).toBeCloseTo(0, 9) }
  })
})

describe('muqarnas', () => {
  for (const type of TYPES) for (const volume of ['bloc', 'noyau'] as const) {
    it(`${type} en ${volume} : volume fermé, faces vers l'extérieur`, () => {
      const m = muqarnas({ ...MUQ_DEFAULTS, type, volume })
      expect(m.stats.ferme).toBe(true)
      expect(manifold(m)).toBe(true)
      expect(m.stats.volume).toBeGreaterThan(0)
      for (const v of m.positions) expect(Number.isFinite(v)).toBe(true)
    })
  }
  it('la coque n\'est pas fermée et ne compte que la surface', () => {
    const m = muqarnas({ ...MUQ_DEFAULTS, volume: 'coque' })
    expect(m.stats.ferme).toBe(false); expect(m.stats.volume).toBe(0)
    expect([...m.tier].every((t) => t !== 65535)).toBe(true)
    expect(m.stats.surface).toBeGreaterThan(0)
  })
  it('bloc + noyau d\'une coupole = le cylindre qui les contient', () => {
    const base: MuqParams = { ...MUQ_DEFAULTS, type: 'dome', cells: 16, paroi: 50 }
    const bloc = muqarnas({ ...base, volume: 'bloc' }), noyau = muqarnas({ ...base, volume: 'noyau' })
    // Cercle extérieur approché par le même polygone que le maillage : aire = n/2 · r² · sin(2π/n).
    let n = 0
    for (let i = 0; i < bloc.positions.length; i += 3) if (bloc.positions[i + 2] === 0 && Math.abs(Math.hypot(bloc.positions[i], bloc.positions[i + 1]) - (base.rayon + 50)) < 1e-3) n++
    const aire = (n / 2) * (base.rayon + 50) ** 2 * Math.sin((2 * Math.PI) / n)
    const total = aire * (bloc.stats.hauteurTotale + 50)
    expect((bloc.stats.volume + noyau.stats.volume) / total).toBeCloseTo(1, 4)
  })
  it('aucun rang ne recule : la surface ne revient jamais vers le mur en montant', () => {
    for (const type of TYPES) for (const relief of [0, 0.5, 1]) for (const onde of ['pointe', 'arc', 'lobe'] as const) {
      const m = muqarnas({ ...MUQ_DEFAULTS, type, relief, onde, volume: 'coque' }), round = type !== 'corniche'
      // Les sommets sont rangés par rangées de même taille : on compare chaque point à celui du dessous.
      const cols = type === 'dome' ? undefined : undefined
      void cols
      const proj = (i: number) => (round ? MUQ_DEFAULTS.rayon - Math.hypot(m.positions[i * 3], m.positions[i * 3 + 1]) : m.positions[i * 3 + 1])
      const A = m.plan[0].length / 2 - 1, per = type === 'dome' ? A : A + 1, rowsN = Math.floor(m.positions.length / 3 / per)
      for (let r = 1; r < rowsN; r++) for (let c = 0; c < per; c += 7) expect(proj(r * per + c)).toBeGreaterThanOrEqual(proj((r - 1) * per + c) - 1e-3)
    }
  })
  it('la réduction divise le nombre de cellules vers le sommet, jamais sans diviseur', () => {
    const m = muqarnas({ ...MUQ_DEFAULTS, type: 'dome', cells: 32, tiers: 10, reduction: true })
    expect(m.cellsPerTier[0]).toBe(32)
    expect(m.cellsPerTier.at(-1)!).toBeLessThan(32)
    for (let k = 1; k < m.cellsPerTier.length; k++) { expect(m.cellsPerTier[k]).toBeLessThanOrEqual(m.cellsPerTier[k - 1]); expect(32 % m.cellsPerTier[k]).toBe(0) }
    expect(muqarnas({ ...MUQ_DEFAULTS, type: 'dome', cells: 32, tiers: 10, reduction: false }).cellsPerTier.every((c) => c === 32)).toBe(true)
  })
  it('mesures : hauteur de rang, cellules, tracé en plan', () => {
    const m = muqarnas({ ...MUQ_DEFAULTS, type: 'corniche', cells: 10, tiers: 4, hauteur: 400, longueur: 2000, rayon: 300 })
    expect(m.stats.hauteurRang).toBe(100); expect(m.stats.cellules).toBe(40); expect(m.stats.largeurCellule).toBe(200)
    expect(m.plan.length).toBeGreaterThan(5)
    let maxY = 0, maxX = 0, maxZ = 0
    for (let i = 0; i < m.positions.length; i += 3) { maxX = Math.max(maxX, m.positions[i]); maxY = Math.max(maxY, m.positions[i + 1]); maxZ = Math.max(maxZ, m.positions[i + 2]) }
    expect(maxX).toBeCloseTo(2000, 3); expect(maxZ).toBeCloseTo(400, 3)
    expect(maxY).toBeGreaterThan(300); expect(maxY).toBeLessThan(300 * 1.6)
  })
  it('réglages extrêmes : toujours fermé', () => {
    for (const type of TYPES) for (const [cells, tiers] of [[1, 1], [48, 14], [5, 3], [7, 9]]) {
      const m = muqarnas({ ...MUQ_DEFAULTS, type, cells, tiers, profil: 'gradin', onde: 'lobe', relief: 1, facette: 0.7, volume: 'bloc' })
      expect(m.stats.ferme).toBe(true); expect(manifold(m)).toBe(true); expect(m.stats.volume).toBeGreaterThan(0)
    }
  })
})
