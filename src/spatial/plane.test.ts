import { describe, it, expect } from 'vitest'
import { crossings, depthNear } from './plane'

describe('plan de dessin', () => {
  it('trouve où un trait traverse le plan', () => {
    const out = new Float32Array(30)
    // de z = -1 à z = 1 en ligne droite : une traversée, au milieu
    expect(crossings([0, 0, -1, 2, 4, 1], 2, 0, 0.01, out)).toBe(1)
    expect([...out.slice(0, 3)]).toEqual([1, 2, 0])
    // plan avancé : la traversée suit
    crossings([0, 0, -1, 2, 4, 1], 2, 0.5, 0.01, out)
    expect(out[0]).toBeCloseTo(1.5); expect(out[2]).toBeCloseTo(0.5)
    // aller, retour, aller : trois traversées, ajoutées à la suite de celles déjà écrites
    expect(crossings([0, 0, -1, 1, 0, 1, 2, 0, -1, 3, 0, 1], 4, 0, 0.01, out, 2)).toBe(5)
  })

  it('un trait posé sur le plan ne s\'y coupe pas', () => {
    const out = new Float32Array(30)
    // le trait tremble autour du plan sans jamais le quitter franchement
    expect(crossings([0, 0, 0.001, 1, 0, -0.002, 2, 0, 0.003, 3, 0, -0.001], 4, 0, 0.01, out)).toBe(0)
    // il le longe puis le traverse : une seule traversée, entre les deux derniers points francs
    expect(crossings([0, 0, -1, 1, 0, 0.001, 2, 0, -0.001, 3, 0, 1], 4, 0, 0.01, out)).toBe(1)
    expect(out[0]).toBeCloseTo(1.5)
    // d'un seul côté : rien
    expect(crossings([0, 0, 1, 1, 0, 2, 2, 0, 3], 3, 0, 0.01, out)).toBe(0)
  })

  it('ne déborde pas du tableau de sortie', () => {
    const out = new Float32Array(3)
    expect(crossings([0, 0, -1, 1, 0, 1, 2, 0, -1, 3, 0, 1], 4, 0, 0.01, out)).toBe(1)
  })

  it('donne la profondeur du trait touché', () => {
    const path = [{ x: 0, y: 0, z: 0 }, { x: 100, y: 0, z: 1 }, { x: 100, y: 100, z: 1 }]
    const mid = depthNear(path, { x: 50, y: 6 })
    expect(mid.d).toBeCloseTo(6); expect(mid.z).toBeCloseTo(0.5)
    // au-delà du bout : le bout lui-même
    const end = depthNear(path, { x: 100, y: 130 })
    expect(end.d).toBeCloseTo(30); expect(end.z).toBeCloseTo(1)
    // un seul point, puis aucun
    expect(depthNear([{ x: 3, y: 4, z: 7 }], { x: 0, y: 0 })).toEqual({ d: 5, z: 7 })
    expect(depthNear([], { x: 0, y: 0 }).d).toBe(Infinity)
  })
})
