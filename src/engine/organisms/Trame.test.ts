import { describe, it, expect } from 'vitest'
import { stepField, rowsFor } from './Trame'

describe('trame réactive : carte de présence', () => {
  it('des cases carrées, bornées', () => {
    expect(rowsFor(40, 16 / 9)).toBe(23)
    expect(rowsFor(120, 0.1)).toBe(120)
    expect(rowsFor(8, 100)).toBe(2)
  })
  it('monte vite sous la main, retombe selon la persistance, reste dans 0..1', () => {
    const cols = 20, rows = 10
    const run = (persist: number) => {
      const f = new Float32Array(cols * rows)
      const hand = [{ x: 0.5, y: 0.5, r: 0.2 }]
      for (let i = 0; i < 30; i++) stepField(f, cols, rows, 1 / 60, 2, persist, hand, null)
      const centre = f[5 * cols + 10], loin = f[0]
      for (let i = 0; i < 30; i++) stepField(f, cols, rows, 1 / 60, 2, persist, [], null)
      return { centre, loin, apres: f[5 * cols + 10] }
    }
    const vif = run(0), lent = run(0.95)
    expect(vif.centre).toBeGreaterThan(0.6)
    expect(vif.loin).toBe(0)
    expect(vif.apres).toBeLessThan(0.02)          // sans persistance : effacé en une demi-seconde
    expect(lent.apres).toBeGreaterThan(0.4)       // empreinte : encore là
  })
  it('la silhouette remplit ses cases, et rien ne devient NaN', () => {
    const cols = 8, rows = 8
    const f = new Float32Array(cols * rows)
    for (let i = 0; i < 60; i++) stepField(f, cols, rows, 1 / 30, 1, 0.5, [{ x: NaN, y: 0.5, r: 0 }], (x) => x < 0.5)
    expect(f[0]).toBeGreaterThan(0.95)
    expect(f[7]).toBe(0)
    expect([...f].every((v) => Number.isFinite(v) && v >= 0 && v <= 1)).toBe(true)
  })
})
