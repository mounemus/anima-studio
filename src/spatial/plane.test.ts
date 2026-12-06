import { describe, it, expect } from 'vitest'
import { corners, crossings, depthNear, facingAxis } from './plane'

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
  it('choisit le plan droit qui regarde la caméra, sans basculer pour un rien', () => {
    expect(facingAxis([0, 0, 1], 2)).toBe(2)                    // vue de face : plan de face
    expect(facingAxis([0.1, 0.95, 0.3], 2)).toBe(1)             // vue de dessus : le sol
    expect(facingAxis([0.9, 0.2, 0.4], 1)).toBe(0)              // vue de côté
    expect(facingAxis([0.57, 0.6, 0.56], 2)).toBe(2)            // trois quarts : on garde le plan en cours
    expect(facingAxis([0.57, 0.6, 0.56], 0)).toBe(0)
    expect(facingAxis([0.4, 0.75, 0.52], 2)).toBe(1)            // nettement plus de dessus : il bascule
  })

  it("trouve les bouts et les coins d'un tracé à élever", () => {
    const seg = (a: number[], b: number[], n = 20) => Array.from({ length: n }, (_, i) => a.map((v, c) => v + (b[c] - v) * i / n))
    // un « L » ouvert sur le sol : deux bouts et un coin
    const L = [...seg([0, 0, 0], [2, 0, 0]), ...seg([2, 0, 0], [2, 0, 1]), [2, 0, 1]]
    expect(corners(L)).toEqual([0, 20, 40])
    // un rectangle fermé : quatre coins, dont la jointure, comptée une fois
    const R = [...seg([0, 0, 0], [2, 0, 0]), ...seg([2, 0, 0], [2, 0, 1]), ...seg([2, 0, 1], [0, 0, 1]), ...seg([0, 0, 1], [0, 0, 0]), [0, 0, 0]]
    expect(corners(R)).toEqual([0, 20, 40, 60])
    // un cercle fermé : pas de coin, trois montants répartis
    const C = Array.from({ length: 73 }, (_, i) => [Math.cos(i * Math.PI / 36), 0, Math.sin(i * Math.PI / 36)])
    const c3 = corners(C)
    expect(c3.length).toBe(3); expect(c3[0]).toBe(0); expect(Math.abs(c3[1] - 24)).toBeLessThanOrEqual(1)
    // une droite : ses deux bouts ; un seul point : rien
    expect(corners(seg([0, 0, 0], [1, 0, 0]))).toEqual([0, 19])
    expect(corners([[0, 0, 0]])).toEqual([])
  })
})
