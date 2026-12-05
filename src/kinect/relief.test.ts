import { describe, expect, it } from 'vitest'
import { makeView, ringBasis, subdivide, surface, type View } from './hull'
import { alignDepth, cropBox, dig, fuse, gridDepth, mainPiece, type DepthMap } from './relief'

// Un volume d'essai : grille de N cases par côté, demi-côté B, appareil à distance 1 (comme le moteur).
const N = 48, B = 0.35, dim = N + 1, step = 2 * B / N, W = 96, H = 128
const volume = (inside: (x: number, y: number, z: number) => boolean) => {
  const g = new Float32Array(dim ** 3)
  for (let k = 1; k < N; k++) for (let j = 1; j < N; j++) for (let i = 1; i < N; i++) if (inside(-B + i * step, -B + j * step, -B + k * step)) g[i + j * dim + k * dim * dim] = 1
  return g
}
const count = (g: Float32Array, keep: (q: number) => boolean = () => true) => { let n = 0; for (let q = 0; q < g.length; q++) if (g[q] > 0.5 && keep(q)) n++; return n }
/** Les vues d'un tour autour de `truth`, avec sa vraie profondeur dans chacune. La silhouette vient du vrai objet. */
const tour = (truth: Float32Array, n: number) => Array.from({ length: n }, (_, i) => {
  const b = ringBasis(i, n, 15), all: View = { w: W, h: H, mask: new Float32Array(W * H).fill(1), cw: 0, ch: 0, rgb: null, r: b.slice(0, 3), u: b.slice(3, 6), f: b.slice(6, 9), ox: 0, oy: 0, s: 1 }
  const z = gridDepth(all, truth, N, B, true), v = makeView(Array.from(z, (x) => (x > 0 ? 1 : 0)), W, H, b)
  v.ox = v.oy = 0                                            // la vraie caméra vise le centre : pas de recalage dans cet essai
  return { v, z }
})
/** Ce que rend un modèle de profondeur parfait : l'inverse de la distance, à une échelle et un décalage près. */
const model = (z: Float32Array): DepthMap => ({ w: W, h: H, d: Float32Array.from(z, (x) => 5 + 2 / (x > 0 ? x : 3)), x0: 0, y0: 0, x1: 1, y1: 1 })

describe('relief : creuser l’enveloppe d’après la profondeur des photos', () => {
  // une boule avec un creux rond sur le côté : aucune silhouette ne le montre, l'enveloppe est la boule pleine
  const ball = (x: number, y: number, z: number) => x * x + y * y + z * z < 0.25 ** 2, dent = (x: number, y: number, z: number) => (x - 0.27) ** 2 + y * y + z * z < 0.12 ** 2
  const truth = volume((x, y, z) => ball(x, y, z) && !dent(x, y, z)), hull = volume(ball), views = tour(truth, 16)
  const filled = (q: number) => truth[q] < 0.5                // les nœuds du creux, que l'enveloppe comble

  it('la profondeur calée retrouve le fond du creux, sans connaître ni l’échelle ni le décalage du modèle', () => {
    const { v, z } = views[0], zs = alignDepth(v, model(z), gridDepth(v, hull, N, B), B, { win: 0 })!, mid = Math.floor(H / 2) * W + Math.floor(W / 2)
    expect(gridDepth(v, hull, N, B)[mid]).toBeLessThan(z[mid] - 0.06)      // l'enveloppe passe bien devant le fond du creux
    expect(Math.abs(zs[mid] - z[mid])).toBeLessThan(0.02)
  })
  it('profondeur exacte : le creux est retiré, le reste de la boule ne bouge pas', () => {
    const zs = views.map(({ v, z }) => alignDepth(v, model(z), gridDepth(v, hull, N, B), B, { win: 0 }))
    const out = fuse(views.map((x) => x.v), zs, hull, N, B).grid, extra = count(hull, filled)
    expect(count(out, filled)).toBeLessThan(0.6 * extra)                    // près de la moitié du creux retrouvée, à cette petite définition (le creux fait 12 points de rayon)
    expect(count(out, (q) => !filled(q))).toBeGreaterThan(0.97 * count(truth))
  })
  it('réglage par défaut (contact local avec l’enveloppe) : creuse moins, mais n’abîme rien', () => {
    const zs = views.map(({ v, z }) => alignDepth(v, model(z), gridDepth(v, hull, N, B), B))
    const f = fuse(views.map((x) => x.v), zs, hull, N, B), extra = count(hull, filled)
    expect(count(f.grid, filled)).toBeLessThan(0.85 * extra)
    expect(count(f.grid, (q) => !filled(q))).toBeGreaterThan(0.97 * count(truth))
    expect(f.carved).toBeGreaterThan(0)
  })
  it('un modèle qui voit le relief à l’envers est refusé', () => {
    const { v, z } = views[0], m = model(z)
    expect(alignDepth(v, { ...m, d: m.d.map((d) => -d) }, gridDepth(v, hull, N, B), B)).toBeNull()
  })
  it('garde-fou : une profondeur fausse (tout vu trop loin) ne vide aucune silhouette, la plaque mince est rendue', () => {
    const plate = volume((x, y, z) => Math.abs(x) < 0.2 && Math.abs(y) < 0.2 && Math.abs(z) < 0.03), vs = tour(plate, 12), cams = vs.map((x) => x.v)
    const zh = cams.map((v) => gridDepth(v, plate, N, B)), far = zh.map((h, i) => h.map((z, p) => (z > 0 && cams[i].mask[p] > 0.9 ? z + 0.15 : 0)))
    const out = fuse(cams, far, plate, N, B)
    expect(out.carved).toBeGreaterThan(0)                                   // les photos de face creusent bien la plaque…
    expect(count(out.grid)).toBeGreaterThan(0.8 * count(plate))             // … mais celles qui la voient par la tranche la font rendre
    const safe = dig(cams, zh, far, plate, N, B)
    if (safe) expect(count(safe.grid)).toBeGreaterThan(0.8 * count(plate))
    // et une profondeur juste passe sans être réduite
    const good = dig(views.map((x) => x.v), views.map(({ v }) => gridDepth(v, hull, N, B)), views.map(({ v, z }) => alignDepth(v, model(z), gridDepth(v, hull, N, B), B, { win: 0 })), hull, N, B)
    expect(good?.gain).toBe(1)
  })
  it('ne garde que le plus gros morceau', () => {
    const g = volume((x, y, z) => x * x + y * y + z * z < 0.15 ** 2 || (x - 0.28) ** 2 + y * y + z * z < 0.04 ** 2), big = count(volume((x, y, z) => x * x + y * y + z * z < 0.15 ** 2))
    mainPiece(g, N)
    expect(count(g)).toBe(big)
  })
  it('cadre du sujet : carré, centré sur la silhouette, avec sa marge', () => {
    const bin = new Uint8Array(100 * 200); for (let y = 80; y < 120; y++) for (let x = 40; x < 60; x++) bin[y * 100 + x] = 1
    const b = cropBox(bin, 100, 200, 0.25)
    expect((b.x1 - b.x0) * 100).toBeCloseTo(60); expect((b.y1 - b.y0) * 200).toBeCloseTo(60)
    expect((b.x0 + b.x1) / 2).toBeCloseTo(0.5); expect((b.y0 + b.y1) / 2).toBeCloseTo(0.5)
  })
})

describe('maillage affiné pour la couleur', () => {
  it('quatre fois plus de triangles, mêmes sommets d’origine, surface toujours fermée', () => {
    const m = surface(volume((x, y, z) => x * x + y * y + z * z < 0.2 ** 2), N, B), f = subdivide(m), nv = m.positions.length / 3
    expect(f.indices.length).toBe(m.indices.length * 4)
    expect(Array.from(f.positions.slice(0, nv * 3))).toEqual(Array.from(m.positions))
    expect(f.positions.length / 3).toBe(nv + m.indices.length / 2)          // surface fermée : une arête et demie par triangle
  })
})
