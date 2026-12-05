import { describe, expect, it } from 'vitest'
import { makeView, ringBasis, surface, type View } from './hull'
import { gridDepth } from './relief'
import { applyPose, bounds, fitPose, pickViews, refineUv, sampleColors, silhouetteScore, weld } from './gen'

// Un objet d'essai sans symétrie (une plaque debout avec un pied qui avance d'un seul côté), vu par 12 photos d'un tour.
const N = 48, B = 0.35, dim = N + 1, step = 2 * B / N, W = 192, H = 256
const grid = new Float32Array(dim ** 3)
for (let k = 1; k < N; k++) for (let j = 1; j < N; j++) for (let i = 1; i < N; i++) {
  const x = -B + i * step, y = -B + j * step, z = -B + k * step
  if ((Math.abs(x) < 0.2 && Math.abs(y) < 0.25 && Math.abs(z) < 0.07) || (x > 0.02 && x < 0.2 && y > -0.25 && y < -0.08 && z > 0 && z < 0.22)) grid[i + j * dim + k * dim * dim] = 1
}
const truth = surface(grid, N, B)
const views: View[] = Array.from({ length: 12 }, (_, i) => {
  const b = ringBasis(i, 12, 20), all: View = { w: W, h: H, mask: new Float32Array(W * H).fill(1), cw: 0, ch: 0, rgb: null, r: b.slice(0, 3), u: b.slice(3, 6), f: b.slice(6, 9), ox: 0, oy: 0, s: 1 }
  const v = makeView(Array.from(gridDepth(all, grid, N, B, true), (z) => (z > 0 ? 1 : 0)), W, H, b)
  v.ox = v.oy = 0
  return v
})
const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length

describe('IA générative : poser l’objet du modèle sur les silhouettes', () => {
  it('le vrai objet, à sa place, s’accorde avec ses propres silhouettes', () => {
    expect(mean(silhouetteScore(truth.positions, truth.indices, views))).toBeGreaterThan(0.93)
  })
  it('objet rendu couché, tourné, à une autre échelle et ailleurs : il est remis en place', () => {
    // ce que rend un modèle : le même objet, dans son repère à lui (ici couché sur le côté, tourné de 100°, 3,7 fois plus grand)
    const a = 100 * Math.PI / 180, c = Math.cos(a), s = Math.sin(a)
    const lost = Float32Array.from({ length: truth.positions.length }, (_, q) => {
      const i = q - (q % 3), x = truth.positions[i], y = truth.positions[i + 1], z = truth.positions[i + 2]
      const X = c * x + s * z, Y = y, Z = -s * x + c * z                 // tourné autour de la verticale…
      return [5 + 3.7 * -Y, -2 + 3.7 * X, 1 + 3.7 * Z][q % 3]            // … puis couché (quart de tour autour de z), agrandi, déplacé
    })
    const box = bounds(truth.positions), fit = fitPose(lost, views, { c: box.c, height: box.size[1] * 1.1 })   // hauteur de départ fausse de 10 %, comme une enveloppe
    const back = applyPose(lost, fit.pose)
    expect(mean(silhouetteScore(back, truth.indices, views))).toBeGreaterThan(0.9)
    let err = 0
    for (let q = 0; q < back.length; q++) err = Math.max(err, Math.abs(back[q] - truth.positions[q]))
    expect(err).toBeLessThan(0.03)                                       // chaque sommet revenu à moins de 4 % de la taille de l'objet
  }, 60000)
  it('un autre objet (une boule) à la place : la note le dit', () => {
    const ball = new Float32Array(dim ** 3)
    for (let k = 1; k < N; k++) for (let j = 1; j < N; j++) for (let i = 1; i < N; i++) if ((-B + i * step) ** 2 + (-B + j * step) ** 2 + (-B + k * step) ** 2 < 0.2 ** 2) ball[i + j * dim + k * dim * dim] = 1
    const m = surface(ball, N, B), box = bounds(truth.positions), fit = fitPose(m.positions, views, { c: box.c, height: box.size[1] })
    expect(mean(silhouetteScore(applyPose(m.positions, fit.pose), m.indices, views))).toBeLessThan(0.8)
  }, 60000)
})

describe('IA générative : photos envoyées, texture, coutures', () => {
  it('quatre photos à un quart de tour l’une de l’autre, jamais une vue jumelle', () => {
    const owner = views.map((_, i) => i)
    expect(pickViews(views, owner, 4)).toEqual([0, 3, 6, 9])
    // sujet symétrique : six photos sur un demi-tour, suivies de leurs six jumelles ; seules les vraies sont prises
    const picked = pickViews(views, [0, 1, 2, 3, 4, 5, 0, 1, 2, 3, 4, 5], 4)
    expect(picked.every((i) => i < 6)).toBe(true)
    expect(picked).toContain(0); expect(picked).toContain(3)
    expect(pickViews(views.slice(0, 1), [0], 4)).toEqual([0])            // une seule photo : une seule envoyée
  })
  it('triangle affiné : la couleur de la texture arrive aux nouveaux sommets', () => {
    const r = refineUv(Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]), Float32Array.from([0, 0, 1, 0, 0, 1]), Uint32Array.from([0, 1, 2]), 2)
    expect(r.indices.length).toBe(3 * 16); expect(r.positions.length / 3).toBe(15); expect(r.uvs.length / 2).toBe(15)
    // texture de 2 × 2 : rouge en haut à gauche, vert en haut à droite, bleu en bas à gauche, blanc en bas à droite
    const col = sampleColors(r.uvs, { w: 2, h: 2, data: [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255] })
    expect(Array.from(col.slice(0, 3))).toEqual([1, 0, 0])               // sommet d'origine (0, 0)
    const at = (u: number, v: number) => { for (let i = 0; i < 15; i++) if (r.uvs[i * 2] === u && r.uvs[i * 2 + 1] === v) return Array.from(col.slice(i * 3, i * 3 + 3)); return null }
    expect(at(0.75, 0)).toEqual([0, 1, 0]); expect(at(0, 0.75)).toEqual([0, 0, 1])
  })
  it('coutures : deux triangles aux sommets dédoublés redeviennent une seule peau', () => {
    const m = weld({ positions: Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), colors: Float32Array.from([1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1]), indices: Uint32Array.from([0, 1, 2, 3, 4, 5]) })
    expect(m.positions.length / 3).toBe(4); expect(m.indices.length).toBe(6)
    expect(Array.from(m.colors!.slice(3, 6))).toEqual([0.5, 0, 0.5])     // le sommet partagé prend la moyenne
  })
})
