import { describe, it, expect } from 'vitest'
import { girih, GIRIH_DEFAULTS, TILINGS } from './girih'
import { knotLevels, levelAt, knotField, knotRibbons, type KnotInput } from './knot'
import { piercedSolid, reliefSolid, solidCheck } from './trace'

const input = (g: ReturnType<typeof girih>): KnotInput => ({ segs: g.segs, passes: g.weave.passes, cont: g.weave.cont })
const CAS = TILINGS.flatMap((t) => ([[55, 1, 0], [67.5, 2, 0], [60, 1, 0.2]] as const).map(([angle, saut, delta]) => ({ ...GIRIH_DEFAULTS, tiling: t.id, angle, saut, delta, module: 60 })))

describe('niveaux le long des brins', () => {
  it('chaque brin connaît ses croisements, et dessus / dessous y alternent, bouts compris', () => {
    for (const p of CAS) {
      const g = girih(p, 300, 300), ks = knotLevels(input(g))
      expect(g.weave.conflicts).toBe(0)
      expect(g.weave.passes).toHaveLength(g.segs.length)
      let pairs = 0
      for (const k of ks) for (let i = 0; i + 1 < k.s.length; i++) {
        expect(k.s[i + 1]).toBeGreaterThanOrEqual(k.s[i] - 1e-9)
        if (k.s[i + 1] - k.s[i] > 1e-6) { expect(k.l[i + 1], `${p.tiling} ${p.angle} ${p.saut}`).toBe(-k.l[i]); pairs++ }
      }
      expect(pairs).toBeGreaterThan(50)
    }
  })
  it('le niveau est continu au coude (même valeur vue des deux brins jumeaux)', () => {
    const g = girih({ ...GIRIH_DEFAULTS, saut: 2 }, 300, 300), ks = knotLevels(input(g)), len = g.segs.map((s) => Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]))
    g.segs.forEach((s, i) => expect(levelAt(ks[i], len[i], 5)).toBeCloseTo(levelAt(ks[s.mate], len[s.mate], 5), 6))
  })
  it('palier au croisement, raccord monotone entre deux, constant au-delà', () => {
    const k = { s: [0, 100], l: [1, -1] }
    expect(levelAt(k, -5, 6)).toBe(1); expect(levelAt(k, 4, 6)).toBe(1); expect(levelAt(k, 50, 6)).toBeCloseTo(0, 9); expect(levelAt(k, 97, 6)).toBe(-1); expect(levelAt(k, 500, 6)).toBe(-1)
    let last = 2
    for (let x = 0; x <= 100; x += 2) { const v = levelAt(k, x, 6); expect(v).toBeLessThanOrEqual(last); last = v }
    expect(levelAt({ s: [], l: [] }, 3, 6)).toBe(1)          // brin sans croisement : pleine hauteur
    expect(levelAt({ s: [0, 0, 10], l: [1, 1, -1] }, 0, 6)).toBe(1)
  })
})

describe('carte de hauteurs', () => {
  const g = girih({ ...GIRIH_DEFAULTS, module: 60, bande: 9 }, 300, 300), nx = 240, amp = 0.5
  const k = knotField(input(g), { W: 300, H: 300, nx, ny: nx, bande: 9, amp, cadre: 0 })
  const at = (x: number, y: number) => Math.round((y / 300) * (nx - 1)) * nx + Math.round((x / 300) * (nx - 1))
  it('à chaque croisement, c\'est le brin du dessus qui affleure, à pleine hauteur', () => {
    const inside = g.weave.crosses.filter((c) => c.x > 10 && c.x < 290 && c.y > 10 && c.y < 290)
    expect(inside.length).toBeGreaterThan(10)
    for (const c of inside) { expect(k.f[at(c.x, c.y)]).toBe(1); expect(k.z[at(c.x, c.y)]).toBeCloseTo(1, 5) }
  })
  it('de part et d\'autre d\'un croisement, le brin du dessous est plus bas, jamais sous le creux demandé', () => {
    // Matière franche (hors lisière) : une part plonge presque au creux demandé, une part reste à pleine hauteur.
    let low = 0, high = 0, n = 0
    for (let i = 0; i < k.z.length; i++) if (k.f[i] > 0.99) { n++; if (k.z[i] < 1 - 0.9 * amp) low++; else if (k.z[i] > 1 - 0.1 * amp) high++ }
    expect(low / n).toBeGreaterThan(0.1); expect(high / n).toBeGreaterThan(0.1)
    for (let i = 0; i < k.z.length; i++) { expect(k.z[i]).toBeGreaterThanOrEqual(1 - amp - 1e-6); expect(k.z[i]).toBeLessThanOrEqual(1 + 1e-6); expect(k.h[i]).toBeLessThanOrEqual(k.f[i] + 1e-6) }
  })
  it('la matière couvre la même part du panneau que des bandes plates (les coudes en onglet compris)', () => {
    const flat = knotField(input(g), { W: 300, H: 300, nx, ny: nx, bande: 9, amp: 0, cadre: 0 })
    const part = (f: Float32Array) => f.reduce((s, v) => s + v, 0) / f.length
    expect(part(k.f)).toBeCloseTo(part(flat.f), 6)
    expect(part(k.f)).toBeGreaterThan(0.2); expect(part(k.f)).toBeLessThan(0.8)
    for (let i = 0; i < flat.z.length; i++) expect(flat.z[i]).toBe(1)
    // Longueur de bande × largeur, moins les recouvrements aux croisements : même ordre de grandeur.
    expect(part(k.f) * 300 * 300).toBeLessThan(g.longueur * 9 * 1.05)
  })
  it('bordure pleine : toute sa largeur à pleine hauteur', () => {
    const b = knotField(input(g), { W: 300, H: 300, nx, ny: nx, bande: 9, amp, cadre: 20 })
    for (const [x, y] of [[5, 150], [150, 5], [295, 150], [150, 295], [10, 10]]) { expect(b.f[at(x, y)]).toBe(1); expect(b.h[at(x, y)]).toBe(1) }
  })
  it('les trois volumes sont fermés, et l\'entrelacs retire de la matière sans jamais en ajouter', () => {
    const flat = knotField(input(g), { W: 300, H: 300, nx, ny: nx, bande: 9, amp: 0, cadre: 12 }), kn = knotField(input(g), { W: 300, H: 300, nx, ny: nx, bande: 9, amp, cadre: 12 })
    const a = solidCheck(piercedSolid(flat.f, flat.z, nx, nx, 300, 300, 12)), b = solidCheck(piercedSolid(kn.f, kn.z, nx, nx, 300, 300, 12))
    expect(a.closed).toBe(true); expect(b.closed).toBe(true)
    expect(b.volume).toBeLessThan(a.volume); expect(b.volume).toBeGreaterThan(a.volume * (1 - amp))
    const matiere = flat.f.reduce((s, v) => s + v, 0) / flat.f.length
    expect(a.volume / (300 * 300 * 12 * matiere)).toBeCloseTo(1, 1)
    const r = solidCheck(reliefSolid(kn.h, nx, nx, 300, 300, 12, 4)), m = solidCheck(reliefSolid(kn.h.map((v) => 1 - v), nx, nx, 300, 300, 12, 4))
    expect(r.closed).toBe(true); expect(m.closed).toBe(true)
    expect(r.volume + m.volume).toBeCloseTo(300 * 300 * (12 + 8), -3)      // relief + moule = un bloc plein
  })
})

describe('tressage réel : rubans', () => {
  const g = girih({ ...GIRIH_DEFAULTS, module: 60, bande: 9 }, 300, 300), E = 12
  const opts = { W: 300, H: 300, bande: 9, epaisseur: E, amp: 0.5, cadre: 0, profil: 'plat' as const, socle: 0 }
  const box = (p: Float32Array) => { const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (let i = 0; i < p.length; i++) { lo[i % 3] = Math.min(lo[i % 3], p[i]); hi[i % 3] = Math.max(hi[i % 3], p[i]) } return { lo, hi } }
  it('le niveau est continu au point de contact (même valeur vue du brin et de son prolongement)', () => {
    for (const p of CAS.slice(0, 9)) {
      const gg = girih(p, 300, 300), ks = knotLevels(input(gg))
      gg.weave.cont.forEach((c, i) => { if (c >= 0) expect(levelAt(ks[i], 0, 5)).toBeCloseTo(levelAt(ks[c], 0, 5), 6) })
    }
  })
  it('chaque ruban est un volume fermé, dans le panneau, entre 0 et la hauteur demandée', () => {
    for (const profil of ['plat', 'bombe', 'biseau'] as const) {
      const s = knotRibbons(input(g), { ...opts, profil }), c = solidCheck(s), b = box(s.positions)
      expect(c.closed, profil).toBe(true); expect(c.volume).toBeGreaterThan(0)
      expect(b.lo[0]).toBeGreaterThanOrEqual(-1e-3); expect(b.hi[0]).toBeLessThanOrEqual(300.001); expect(b.lo[1]).toBeGreaterThanOrEqual(-1e-3); expect(b.hi[1]).toBeLessThanOrEqual(300.001)
      expect(b.lo[2]).toBeCloseTo(0, 3); expect(b.hi[2]).toBeCloseTo(E, 3)
    }
  })
  it('les rubans ont une épaisseur constante : leur volume est celui de la bande (croisements comptés deux fois)', () => {
    const s = knotRibbons(input(g), opts), t = E / 1.5
    expect(solidCheck(s).volume / (g.longueur * 9 * t)).toBeGreaterThan(0.85); expect(solidCheck(s).volume / (g.longueur * 9 * t)).toBeLessThan(1.15)
    // Sans écart entre les nappes : des bandes à plat, de toute la hauteur.
    const f = knotRibbons(input(g), { ...opts, amp: 0 })
    expect(solidCheck(f).closed).toBe(true); expect(solidCheck(f).volume / (g.longueur * 9 * E)).toBeGreaterThan(0.85)
  })
  it('au croisement, le brin du dessus garde ses flancs : des points de deux hauteurs différentes à la même place', () => {
    const s = knotRibbons(input(g), opts), t = E / 1.5, tops = new Set<number>()
    for (let i = 2; i < s.positions.length; i += 3) tops.add(Math.round(s.positions[i] * 100) / 100)
    expect(tops.has(0)).toBe(true); expect(tops.has(E)).toBe(true)                   // dessous de la nappe basse, dessus de la nappe haute
    expect(tops.has(Math.round((E - t) * 100) / 100)).toBe(true)                      // dessous du brin du dessus : il ne descend pas jusqu'en bas
  })
  it('bordure et semelle : toujours fermé, la semelle porte les rubans', () => {
    const a = knotRibbons(input(g), { ...opts, cadre: 14 }), r = knotRibbons(input(g), { ...opts, cadre: 14, socle: 5 })
    expect(solidCheck(a).closed).toBe(true); expect(solidCheck(r).closed).toBe(true)
    expect(box(r.positions).hi[2]).toBeCloseTo(E + 5, 3); expect(box(r.positions).lo[2]).toBe(0)
    expect(solidCheck(r).volume).toBeGreaterThan(300 * 300 * 5)
  })
  it('les neuf pavages, avec et sans deuxième point de contact : fermé partout', () => {
    // Deux rubans coupés par le bord au même endroit se touchent par une arête : on compte donc les faces de chaque côté de chaque arête.
    const etanche = (s: { positions: Float32Array; indices: Uint32Array }) => {
      const nv = s.positions.length / 3, ix = s.indices, dir = new Map<number, number>()
      for (let t = 0; t < ix.length; t += 3) for (let e = 0; e < 3; e++) { const k = ix[t + e] * nv + ix[t + ((e + 1) % 3)]; dir.set(k, (dir.get(k) ?? 0) + 1) }
      for (const [k, n] of dir) if (dir.get((k % nv) * nv + Math.floor(k / nv)) !== n) return false
      return ix.length > 0
    }
    for (const p of CAS) expect(etanche(knotRibbons(input(girih(p, 300, 300)), { ...opts, bande: 6 })), `${p.tiling} ${p.angle} ${p.saut} ${p.delta}`).toBe(true)
  })
})
