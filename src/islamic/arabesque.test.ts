import { describe, it, expect } from 'vitest'
import {
  ARABESQUE_DEFAULTS as D, arabesque, childOf, polyArea, sanitiseArabesque, volutePoint,
  type ArabesqueParams, type ArabesqueSym, type Poly, type Vol,
} from './arabesque'

const SYMS: ArabesqueSym[] = ['miroir', 'tapis', 'rosace', 'frise']
const BOXES: [number, number][] = [[600, 600], [900, 300]]

function bbox(ps: Poly[]) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const q of ps) {
    for (let i = 0; i < q.length; i += 2) {
      x0 = Math.min(x0, q[i]); x1 = Math.max(x1, q[i]); y0 = Math.min(y0, q[i + 1]); y1 = Math.max(y1, q[i + 1])
    }
  }
  return { x0, y0, x1, y1 }
}
const verts = (ps: Poly[]) => ps.flatMap((q) => Array.from({ length: q.length / 2 }, (_, i) => [q[2 * i], q[2 * i + 1]] as const))
const near = (pts: (readonly [number, number])[], x: number, y: number, tol: number) =>
  pts.some(([a, b]) => Math.abs(a - x) < tol && Math.abs(b - y) < tol)

describe('arabesque', () => {
  it('est déterministe et dépend de la graine', () => {
    const a = arabesque(D, 600, 600)
    expect(arabesque(D, 600, 600)).toEqual(a)
    expect(arabesque({ ...D, seed: 2 }, 600, 600)).not.toEqual(a)
  })

  it('rend des polygones finis, d’au moins 3 points, d’aire positive', () => {
    for (const sym of SYMS) {
      for (const [w, h] of BOXES) {
        for (const q of arabesque({ ...D, sym }, w, h)) {
          expect(q.length).toBeGreaterThanOrEqual(6)
          expect(q.every(Number.isFinite)).toBe(true)
          expect(polyArea(q)).toBeGreaterThan(0)
        }
      }
    }
  })

  it('tient dans la boîte (+6 %) et la remplit', () => {
    for (const sym of SYMS) {
      for (const [w, h] of BOXES) {
        const b = bbox(arabesque({ ...D, sym }, w, h))
        const m = 0.03
        expect(b.x0).toBeGreaterThanOrEqual(-m * w)
        expect(b.y0).toBeGreaterThanOrEqual(-m * h)
        expect(b.x1).toBeLessThanOrEqual((1 + m) * w)
        expect(b.y1).toBeLessThanOrEqual((1 + m) * h)
        // une rosace est un disque : couverture mesurée sur le plus petit côté de la boîte
        const ref = sym === 'rosace' ? Math.min(w, h) : 0
        expect((b.x1 - b.x0) / (ref || w)).toBeGreaterThanOrEqual(0.55)
        if (sym !== 'frise') expect((b.y1 - b.y0) / (ref || h)).toBeGreaterThanOrEqual(0.55)
      }
    }
  })

  it('miroir : chaque sommet a son reflet (aussi avec deux volutes mères)', () => {
    for (const [w, h] of [[600, 600], [900, 300], [300, 600]]) {
      const pts = verts(arabesque({ ...D, sym: 'miroir' }, w, h))
      for (let i = 0; i < pts.length; i += 211) expect(near(pts, w - pts[i][0], pts[i][1], 1e-6)).toBe(true)
    }
  }, 30000)

  it('rosace n = 8 : invariante par rotation de 45°', () => {
    const w = 600, h = 500, R = 0.48 * 500
    const pts = verts(arabesque({ ...D, sym: 'rosace', n: 8 }, w, h))
    const co = Math.SQRT1_2, si = Math.SQRT1_2
    for (let i = 0; i < pts.length; i += 997) {
      const dx = pts[i][0] - w / 2, dy = pts[i][1] - h / 2
      expect(near(pts, w / 2 + dx * co - dy * si, h / 2 + dx * si + dy * co, 1e-6 * R)).toBe(true)
    }
  }, 30000)

  it('volute fille : même tangente que la mère au départ, sens opposé, à l’extérieur', () => {
    for (const s of [1, -1]) {
      const m: Vol = { c: [10, 5], r0: 3, a0: 0.7, s, T: 1.6 }
      for (const t of [0.15, 0.3, 0.6]) {
        const P = volutePoint(m, t), k = childOf(m, t, 0.55), K = volutePoint(k, 0)
        expect(K.x).toBeCloseTo(P.x, 9)
        expect(K.y).toBeCloseTo(P.y, 9)
        expect(K.tx).toBeCloseTo(P.tx, 9)
        expect(K.ty).toBeCloseTo(P.ty, 9)
        expect(k.s).toBe(-s)
        expect((k.c[0] - P.x) * (P.x - m.c[0]) + (k.c[1] - P.y) * (P.y - m.c[1])).toBeGreaterThan(0)
      }
    }
  })

  it('compte de polygones raisonnable', () => {
    for (const sym of SYMS) {
      const n = arabesque({ ...D, sym }, 600, 600).length
      expect(n).toBeGreaterThan(20)
      expect(n).toBeLessThan(6000)
      const max: ArabesqueParams = { ...D, sym, n: 6, depth: 3, branches: 3, leaves: 8 }
      expect(arabesque(max, 600, 600).length).toBeLessThan(20000)
    }
    expect(arabesque({ ...D, sym: 'rosace', n: 16, depth: 3, branches: 3, leaves: 8 }, 600, 600).length).toBeLessThan(20000)
  })
})

describe('sanitiseArabesque', () => {
  it('objet vide ou non-objet : défauts', () => {
    expect(sanitiseArabesque({})).toEqual(D)
    expect(sanitiseArabesque(null)).toEqual(D)
    expect(sanitiseArabesque('x')).toEqual(D)
  })

  it('borne, arrondit et remplace', () => {
    const s = sanitiseArabesque({ n: 99, tours: -3, depth: 'x', leaves: NaN, stem: Infinity, leafSize: 0.5, branches: 2.6, sym: 'zzz', seed: 3.7, flower: -4 })
    expect(s).toEqual({ ...D, n: 16, tours: 0.8, leafSize: 0.5, branches: 3, seed: 4, flower: 0 })
  })

  it('ignore __proto__ et les clés inconnues', () => {
    const s = sanitiseArabesque(JSON.parse('{"__proto__":{"n":9},"evil":1,"sym":"tapis"}'))
    expect(s).toEqual({ ...D, sym: 'tapis' })
    expect('evil' in s).toBe(false)
    expect(({} as Record<string, unknown>).n).toBeUndefined()
  })
})
