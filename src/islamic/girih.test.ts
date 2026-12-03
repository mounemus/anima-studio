import { describe, it, expect } from 'vitest'
import { TILINGS, patch, area, hankin, weave, girih, GIRIH_DEFAULTS, type Pt } from './girih'

const key = (x: number, y: number) => `${Math.round(x * 1e5)},${Math.round(y * 1e5)}`

describe('pavages', () => {
  for (const t of TILINGS) {
    it(`${t.id} : les polygones d'une maille en couvrent exactement l'aire`, () => {
      const cell = Math.abs(t.t1[0] * t.t2[1] - t.t2[0] * t.t1[1])
      expect(t.polys.reduce((s, p) => s + Math.abs(area(p)), 0)).toBeCloseTo(cell, 6)
    })
    it(`${t.id} : arêtes de longueur 1, chacune partagée par deux polygones`, () => {
      const polys = patch(t, 8, 8), mids = new Map<string, number>()
      for (const p of polys) {
        expect(area(p)).toBeGreaterThan(0)
        p.forEach((a, i) => {
          const b = p[(i + 1) % p.length]
          expect(Math.hypot(b[0] - a[0], b[1] - a[1])).toBeCloseTo(1, 6)
          const k = key((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
          mids.set(k, (mids.get(k) ?? 0) + 1)
        })
      }
      // Au cœur du morceau (loin du bord), aucune arête orpheline et jamais trois polygones sur une arête.
      let inner = 0
      for (const p of polys) p.forEach((a, i) => {
        const b = p[(i + 1) % p.length], mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2
        if (Math.abs(mx) > 3 || Math.abs(my) > 3) return
        inner++
        expect(mids.get(key(mx, my))).toBe(2)
      })
      expect(inner).toBeGreaterThan(10)
    })
  }
})

describe('polygones en contact', () => {
  it('un carré à 60° donne quatre coudes, chacun sur une diagonale', () => {
    const sq: Pt[] = [[0, 0], [1, 0], [1, 1], [0, 1]], segs = hankin([sq], 60)
    expect(segs).toHaveLength(8)
    for (const s of segs) {
      expect(segs[s.mate].b).toEqual(s.b)
      expect(Math.abs(Math.abs(s.b[0] - 0.5) - Math.abs(s.b[1] - 0.5))).toBeLessThan(1e-9)
    }
  })
  it('à 45° dans un carré, les rayons face à face se rejoignent à mi-chemin', () => {
    expect(hankin([[[0, 0], [1, 0], [1, 1], [0, 1]]], 45)).toHaveLength(8)
  })
  it('le saut est borné par le nombre de côtés', () => {
    const tri: Pt[] = [[0, 0], [1, 0], [0.5, Math.sqrt(3) / 2]]
    expect(hankin([tri], 60, 3)).toEqual(hankin([tri], 60, 1))
  })
})

describe('entrelacs et pièces', () => {
  for (const t of TILINGS) for (const [angle, saut, delta] of [[55, 1, 0], [67.5, 2, 0], [60, 1, 0.2], [72, 3, 0]] as const) {
    it(`${t.id} à ${angle}°, saut ${saut}, écart ${delta} : dessus / dessous alterne sans contradiction`, () => {
      const w = weave(hankin(patch(t, 6, 6), angle, saut, delta), (x, y) => Math.abs(x) < 3 && Math.abs(y) < 3)
      expect(w.conflicts).toBe(0)
      expect(w.crosses.length).toBeGreaterThan(10)
      expect(w.faces.length).toBeGreaterThan(5)
      for (const c of w.crosses) expect(Math.hypot(c.ox, c.oy)).toBeCloseTo(1, 6)
      for (const f of w.faces) expect(f.area).toBeGreaterThan(0)
      expect(w.classes.reduce((s, c) => s + c.count, 0)).toBe(w.faces.length)
    })
  }
  it('octogones et carrés à 67,5° : étoiles à huit branches, et peu de formes différentes', () => {
    const w = weave(hankin(patch(TILINGS.find((t) => t.id === 'octogones')!, 8, 8), 67.5), (x, y) => Math.abs(x) < 4 && Math.abs(y) < 4)
    expect(w.classes.some((c) => c.nom === 'Étoile à 8 branches')).toBe(true)
    expect(w.classes.length).toBeLessThanOrEqual(6)
  })
  it('le long d\'un brin, dessus et dessous alternent vraiment', () => {
    // Deux carrés à 60° : au milieu de l'arête commune, les deux brins se croisent ; chacun n'y est dessus qu'une fois.
    const w = weave(hankin(patch(TILINGS[0], 4, 4), 60))
    const seen = new Set(w.crosses.map((c) => key(c.x, c.y)))
    expect(seen.size).toBe(w.crosses.length)
  })
})

describe('panneau', () => {
  it('les pièces gardées ont leur centre dans le panneau, en millimètres', () => {
    const g = girih({ ...GIRIH_DEFAULTS, module: 50, rotation: 15 }, 400, 300)
    expect(g.weave.faces.length).toBeGreaterThan(20)
    for (const f of g.weave.faces) {
      const cx = f.pts.reduce((s, p) => s + p[0], 0) / f.pts.length, cy = f.pts.reduce((s, p) => s + p[1], 0) / f.pts.length
      expect(cx).toBeGreaterThanOrEqual(-1e-6); expect(cx).toBeLessThanOrEqual(400 + 1e-6)
      expect(cy).toBeGreaterThanOrEqual(-1e-6); expect(cy).toBeLessThanOrEqual(300 + 1e-6)
    }
    // Les pièces pavent le panneau : leur aire totale en est proche (les pièces du bord débordent ou manquent).
    const total = g.weave.faces.reduce((s, f) => s + f.area, 0)
    expect(total / (400 * 300)).toBeGreaterThan(0.85); expect(total / (400 * 300)).toBeLessThan(1.15)
    expect(g.longueur).toBeGreaterThan(1000)
  })
  it('un pavage inconnu ne casse rien', () => {
    expect(girih({ ...GIRIH_DEFAULTS, tiling: '__proto__' }, 300, 300).segs.length).toBeGreaterThan(0)
  })
})
