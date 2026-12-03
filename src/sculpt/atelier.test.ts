/** Trame paramétrique, profil sur mesure, pied, relief en creux, mesures et moule : chaque
 *  réglage doit donner une pièce fermée d'un seul tenant, et ce que disent les commentaires
 *  du code (épaisseur tenue, gouttière garantie, moule ouvert, clés qui s'emboîtent) est
 *  mesuré ici. */
import { describe, it, expect, vi } from 'vitest'
import { marchingCubes, type Field } from '../morpho/marching'
import { sdSphere } from '../morpho/fields'
import { organicParts, organicField, formField, profileRadius, ORG_DEFAULTS, ORG_BOUND, type OrganicParams } from './organic'
import { trame } from './trame'
import { finishMesh } from './finish'
import { meshVolume, capacityCurve, solidBox, undercut, moldFields, plasterMix, outward, type MoldSpec } from './mold'
import { sanitiseOrganic, textToOrganic } from './organicAI'

// Chaque essai maille une ou plusieurs pièces : 5 s ne suffisent pas quand toute la suite tourne.
vi.setConfig({ testTimeout: 60000 })

const P = (o: Partial<OrganicParams> = {}): OrganicParams => ({ ...ORG_DEFAULTS, pore: 'aucun', relief: 'aucun', shell: 0, mirror: false, ...o })
const mesh = (f: Field, res: number, bound = ORG_BOUND, c = [0, 0, 0]) => finishMesh(marchingCubes((x, y, z) => f(x + c[0], y + c[1], z + c[2]), res, bound, 0, undefined, true), { smooth: 0, minFrac: 0.02 })
const count = (f: Field, n = 40, b = ORG_BOUND) => { let c = 0; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) if (f(((i + 0.5) / n - 0.5) * 2 * b, ((j + 0.5) / n - 0.5) * 2 * b, ((k + 0.5) / n - 0.5) * 2 * b) < 0) c++; return c * (2 * b / n) ** 3 }
const clean = (s: { components: number; removed: number; boundary: number; nonManifold: number }, what: string) => {
  expect(s.components - s.removed, `${what} : pièces`).toBe(1)
  expect(s.removed, `${what} : fragments`).toBe(0)
  expect(s.boundary, `${what} : bords ouverts`).toBe(0)
  expect(s.nonManifold, `${what} : arêtes non-manifold`).toBe(0)
}

describe('trame : des cases et des gouttières par construction', () => {
  const T = { form: 'ovoide', pore: 'trame', shell: 0.03, poreCount: 7, poreRows: 5, blend: 0.01 } as const
  const variants: [string, Partial<OrganicParams>][] = [
    ['pastilles', {}],
    ['carreaux, gouttière au minimum', { cellCorner: 0, cellGutter: 0.05 }],
    ['gouttière au maximum', { cellGutter: 0.6 }],
    ['losanges', { cellCorner: 0.1, cellRot: 45 }],
    ['tournée de 90°, quinconce, dense', { cellRot: 90, cellStagger: true, poreCount: 12, poreRows: 8 }],
    ['dégradé vers le haut', { cellGrade: 1 }],
    ['dégradé vers le pied, sur une gourde', { form: 'gourde', cellGrade: -1, cellRot: 20 }],
    ['sur une lyre torsadée', { form: 'lyre', twist: 1, cellCorner: 0.4 }],
  ]
  for (const [name, o] of variants) for (const res of [72, 96]) it(`${name} : une pièce fermée à la résolution ${res}`, () => {
    const p = P({ ...T, ...o, res })
    const m = mesh(organicField(p), res)
    clean(m.stats, name)
    expect(meshVolume(m.geo), `${name} : rien n'est percé`).toBeLessThan(meshVolume(mesh(organicField({ ...p, pore: 'aucun' }), res).geo) * 0.98)
  })
  it('le milieu d\'une gouttière est plein, le centre d\'une case est ouvert, quels que soient les réglages', () => {
    for (const rot of [0, 30, 45, 90]) for (const corner of [0, 0.5, 1]) for (const stagger of [false, true]) {
      const C = 12, R = 8, t = trame({ cols: C, rows: R, gutter: 0.05, corner, rot, grade: 0, stagger, res: 96 }).field, rowH = 1.75 / R
      for (const rad of [0.25, 0.4, 0.6]) for (let q = 0; q < 24; q++) {
        const a = (q / 24) * Math.PI * 2, x = rad * Math.cos(a), z = rad * Math.sin(a)
        expect(t(x, 0.5 * rowH, z), `gouttière entre deux rangs, rot ${rot}`).toBeGreaterThan(0)
      }
      // centre de la case (0, 0) : sur l'axe des x, à la hauteur 0
      expect(t(0.4, 0, 0)).toBeLessThan(0)
      // entre deux colonnes du même rang
      const mid = Math.PI / C
      expect(t(0.4 * Math.cos(mid), 0, 0.4 * Math.sin(mid))).toBeGreaterThan(0)
    }
  })
  it('une case trop petite pour s\'ouvrir d\'une maille se referme au lieu de s\'émietter', () => {
    const t = trame({ cols: 40, rows: 30, gutter: 0.05, corner: 1, rot: 0, grade: 0, stagger: false, res: 48 }).field
    for (let q = 0; q < 50; q++) expect(t(0.1 * Math.cos(q), (q / 50 - 0.5) * 1.6, 0.1 * Math.sin(q))).toBeGreaterThan(0)
  })
})

describe('relief en trame et relief en creux', () => {
  const bare = count(organicField(P({ form: 'ovoide' })))
  it('en saillie il ajoute de la matière, en creux il en retire, la pièce reste entière', () => {
    const up = P({ form: 'ovoide', relief: 'trame', reliefDensity: 0.3, reliefHeight: 0.05, reliefSize: 0.8 })
    expect(count(organicField(up))).toBeGreaterThan(bare)
    expect(count(organicField({ ...up, reliefSunk: true }))).toBeLessThan(bare)
    for (const res of [72, 96]) { clean(mesh(organicField({ ...up, res }), res).stats, 'pastilles'); clean(mesh(organicField({ ...up, reliefSunk: true, res }), res).stats, 'pastilles en creux') }
  })
  it('pointes de diamant denses et cannelures creusées : une pièce fermée', () => {
    for (const res of [72, 96]) {
      clean(mesh(organicField(P({ form: 'goutte', relief: 'trame', reliefDensity: 1, reliefHeight: 0.06, reliefSize: 0, cellCorner: 0, cellRot: 45, res })), res).stats, 'pointes')
      clean(mesh(organicField(P({ form: 'gourde', relief: 'cannelures', reliefSunk: true, reliefHeight: 0.04, res })), res).stats, 'cannelures en creux')
    }
  })
  it("sous le fond plat d'une pièce tournée en coque, la trame ne détache rien", () => {
    for (const res of [72, 96, 128]) for (const reliefSunk of [false, true])
      clean(mesh(organicField(P({ form: 'profil', relief: 'trame', reliefSunk, reliefDensity: 0.28, reliefHeight: 0.05, reliefSize: 0, cellGutter: 0.08, cellCorner: 0, cellRot: 45, cellStagger: true, shell: 0.035, open: 0.06, foot: 0.04, res })), res).stats, `vase à pointes, ${res}`)
  })
  it('un creux prend la couleur des creux : sa hauteur de relief est négative', () => {
    const p = P({ form: 'ovoide', relief: 'trame', reliefSunk: true, reliefDensity: 0.15, reliefHeight: 0.05, res: 96 }), parts = organicParts(p)
    let low = 0
    for (let q = 0; q < 400; q++) { const a = q * 0.37, y = ((q % 20) / 20 - 0.5) * 0.9; let r = 0.9; while (r > 0 && parts.field(r * Math.cos(a), y, r * Math.sin(a)) > 0) r -= 0.004; if (parts.height(r * Math.cos(a), y, r * Math.sin(a)) < -0.02) low++ }
    expect(low).toBeGreaterThan(40)
  })
})

describe('profil sur mesure', () => {
  it('la courbe passe par chaque poignée', () => {
    const pr = [0.3, 0.5, 0.52, 0.34, 0.22, 0.28]
    pr.forEach((r, i) => expect(profileRadius(pr, i / 5)).toBeCloseTo(r, 6))
    expect(profileRadius([0.05, 0.8, 0.05, 0.8, 0.05, 0.8], 0.1)).toBeGreaterThanOrEqual(0.04)
  })
  it('la paroi garde son épaisseur sur une épaule raide', () => {
    const pr = [0.2, 0.2, 0.2, 0.7, 0.7, 0.7], shell = 0.03, f = organicField(P({ form: 'profil', profile: pr, shell }))
    const t0 = 0.5, y0 = 0, e = 1e-3, slope = (profileRadius(pr, t0 + e) - profileRadius(pr, t0 - e)) / (2 * e * 1.72)
    expect(Math.abs(slope), 'le profil d\'essai doit être raide').toBeGreaterThan(1.2)
    const n = [1 / Math.hypot(1, slope), -slope / Math.hypot(1, slope)], r0 = profileRadius(pr, t0)
    const at = (s: number) => f(r0 + s * n[0], y0 + s * n[1], 0)
    let a = 0, b = 0
    while (at(a) < 0 && a > -0.2) a -= 0.0005
    while (at(b) < 0 && b < 0.2) b += 0.0005
    expect(b - a).toBeGreaterThan(2 * shell * 0.85)
    expect(b - a).toBeLessThan(2 * shell * 1.15)
  })
  it('plein, en coque ouverte, ou tourmenté : une pièce fermée', () => {
    for (const res of [72, 96]) {
      clean(mesh(organicField(P({ form: 'profil', res })), res).stats, 'profil plein')
      clean(mesh(organicField(P({ form: 'profil', shell: 0.03, open: 0.08, foot: 0.06, res })), res).stats, 'vase sur pied')
      clean(mesh(organicField(P({ form: 'profil', profile: [0.05, 0.8, 0.05, 0.8, 0.05, 0.8], shell: 0.03, open: 0.05, res })), res).stats, 'profil extrême')
    }
  })
})

describe('pied annulaire', () => {
  const low = (f: Field) => { for (let y = -1.14; y < 0; y += 0.004) for (let r = 0; r < 0.8; r += 0.02) if (f(r, y, 0) < 0) return y; return 0 }
  it('descend sous la base de la hauteur demandée, soudé au corps', () => {
    for (const form of ['ovoide', 'profil', 'dome', 'gourde'] as const) {
      const p = P({ form }), base = low(organicField(p)), withFoot = organicField({ ...p, foot: 0.08 })
      expect(base - low(withFoot), form).toBeGreaterThan(0.06)
      expect(base - low(withFoot), form).toBeLessThan(0.1)
      clean(mesh(withFoot, 80).stats, `${form} sur pied`)
    }
  })
  it('petit ou large, il tient à la maille', () => {
    for (const footSize of [0.3, 1]) for (const res of [72, 96]) clean(mesh(organicField(P({ form: 'ovoide', foot: 0.03, footSize, res })), res).stats, `pied ${footSize}`)
  })
  it('un corps sans fond sur son axe n\'en reçoit pas', () => {
    const a = organicField(P({ form: 'tore' })), b = organicField(P({ form: 'tore', foot: 0.1 }))
    for (let q = 0; q < 200; q++) { const x = Math.sin(q) * 0.9, y = Math.cos(q * 1.7) * 0.5, z = Math.sin(q * 2.3) * 0.9; expect(b(x, y, z)).toBe(a(x, y, z)) }
  })
})

describe('mesures', () => {
  it('le volume d\'une boule maillée est celui de la boule', () => {
    const { geo } = mesh(sdSphere(0.5), 64, 0.7)
    expect(meshVolume(geo)).toBeGreaterThan((4 / 3) * Math.PI * 0.125 * 0.98)
    expect(meshVolume(geo)).toBeLessThan((4 / 3) * Math.PI * 0.125 * 1.02)
  })
  it('contenance d\'un cylindre : π r² h au bord, la moitié à mi-hauteur, croissante', () => {
    const cyl: Field = (x, y, z) => Math.max(Math.hypot(x, z) - 0.3, Math.abs(y) - 0.4), full = Math.PI * 0.09 * 0.8
    const c = capacityCurve(cyl, { mirror: false, taper: 0 })
    expect(c[0]).toBe(0)
    expect(c[c.length - 1] / full).toBeGreaterThan(0.97); expect(c[c.length - 1] / full).toBeLessThan(1.03)
    expect(c[10] / full).toBeGreaterThan(0.47); expect(c[10] / full).toBeLessThan(0.53)
    for (let i = 1; i < c.length; i++) expect(c[i]).toBeGreaterThanOrEqual(c[i - 1])
  })
  it('la contenance suit la pièce déformée : comptée dans le champ final, elle donne le même volume', () => {
    // Bol effilé et torsadé : on compte à part, dans l'espace final, ce qui est dans l'enveloppe
    // pleine, sous le bord, et hors de la matière.
    const p = P({ form: 'profil', profile: [0.22, 0.4, 0.5, 0.56, 0.6, 0.62], shell: 0.04, open: 0.3, taper: 0.4, twist: 0.8 }), parts = organicParts(p)
    expect(parts.cavity).not.toBeNull()
    const cap = capacityCurve(parts.cavity!, p).pop()!, solid = parts.solid()
    const direct = count((x, y, z) => (solid(x, y, z) < 0 && parts.field(x, y, z) > 0 ? -1 : 1), 90)
    expect(cap / direct).toBeGreaterThan(0.93); expect(cap / direct).toBeLessThan(1.07)
  })
  it('seul un récipient a une contenance', () => {
    expect(organicParts(P({ form: 'ovoide' })).cavity).toBeNull()
    expect(organicParts(P({ form: 'ovoide', shell: 0.03 })).cavity).toBeNull()
    expect(organicParts(P({ form: 'anneau', open: 0.3 })).cavity).toBeNull()
    expect(organicParts(P({ form: 'ovoide', shell: 0.03, open: 0.3 })).cavity).not.toBeNull()
  })
  it('dosage du plâtre : proportionnel au volume, plus de plâtre que d\'eau', () => {
    const m = plasterMix(2)
    expect(m.plasterKg).toBeCloseTo(2 * plasterMix(1).plasterKg, 9)
    expect(m.waterL / m.plasterKg).toBeGreaterThan(0.65); expect(m.waterL / m.plasterKg).toBeLessThan(0.8)
  })
})

describe('enveloppe pleine', () => {
  it('contient toute la pièce, sans ses ajours ni son creux', () => {
    const p = P({ form: 'lyre', pore: 'alveoles', shell: 0.03, poreCount: 8, poreRows: 6, relief: 'perles', reliefHeight: 0.05, twist: 0.7, taper: 0.2, foot: 0.05 }), parts = organicParts(p), solid = parts.solid()
    let inside = 0
    for (let i = 0; i < 40000; i++) { const x = Math.sin(i * 12.9898) * 0.7, y = Math.sin(i * 78.233) * 1.05, z = Math.sin(i * 37.719) * 0.7; if (parts.field(x, y, z) < 0) { inside++; expect(solid(x, y, z), 'un point de la pièce hors de son enveloppe').toBeLessThan(0.004) } }
    expect(inside).toBeGreaterThan(50)
    expect(count(solid)).toBeGreaterThan(count(parts.field) * 3)
    const m = mesh(solid, 72).stats
    expect(m.components).toBe(1); expect(m.boundary).toBe(0)
  })
})

describe('moule', () => {
  const SPEC: MoldSpec = { parts: 2, wall: 0.2, key: 'sphere', keySize: 0.6, tol: 0.01 }
  const cast = (p: OrganicParams, m: MoldSpec, res = 84) => {
    const solid = organicParts(p).solid(), sb = solidBox(solid)!
    const half = Math.max(sb.box.max[0] - sb.box.min[0], sb.box.max[1] - sb.box.min[1] + 0.2, sb.box.max[2] - sb.box.min[2]) / 2 + m.wall + 0.06
    const made = moldFields(solid, sb.box, sb.top, m, (2 * half) / res), b = made.block
    const c = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2]
    return { ...made, solid, sb, meshes: made.fields.map((f) => mesh(f, res, half, c)), volume: (b.max[0] - b.min[0]) * (b.max[1] - b.min[1]) * (b.max[2] - b.min[2]) }
  }
  const bol = P({ form: 'profil', profile: [0.25, 0.4, 0.5, 0.56, 0.6, 0.62], shell: 0.03, open: 0.3 })
  it('une partie : un bloc fermé d\'un seul tenant, donc bien ouvert sur la pièce', () => {
    const m = cast(bol, { ...SPEC, parts: 1 })
    expect(m.meshes.length).toBe(1)
    // S'il restait une peau de plâtre au-dessus de la pièce, le creux serait une seconde surface.
    expect(m.meshes[0].stats.components).toBe(1)
    clean(m.meshes[0].stats, 'moule en une partie')
    expect(meshVolume(m.meshes[0].geo)).toBeLessThan(m.volume)
  })
  for (const [name, p] of [['bol', bol], ['lyre', P({ form: 'lyre' })], ['goutte à rosettes', P({ form: 'goutte', relief: 'rosettes', reliefHeight: 0.05 })]] as const) it(`deux parties autour d'un(e) ${name} : deux blocs fermés, la partie à clés plus lourde`, () => {
    const m = cast(p, SPEC)
    expect(m.meshes.length).toBe(2); expect(m.keys).toBe(4)
    m.meshes.forEach((q, i) => { expect(q.stats.components, `partie ${i}`).toBe(1); clean(q.stats, `partie ${i}`) })
    const a = meshVolume(m.meshes[0].geo), b = meshVolume(m.meshes[1].geo)
    expect(a).toBeGreaterThan(b)
    expect(a + b).toBeLessThan(m.volume * 0.99)            // la pièce et la coulée sont bien retirées
    expect(a + b).toBeGreaterThan(m.volume * 0.4)
  })
  it('les faces du moule exporté regardent vers l’extérieur', () => {
    const m = cast(bol, SPEC, 60)
    for (const q of m.meshes) {
      const g = outward(q.geo), pos = g.getAttribute('position'), nrm = g.getAttribute('normal')
      g.computeBoundingBox(); const bb = g.boundingBox!
      let n = 0
      for (let i = 0; i < pos.count; i++) if (Math.abs(pos.getY(i) - bb.min.y) < 1e-4 && Math.abs(pos.getX(i) - (bb.min.x + bb.max.x) / 2) < 0.1 && Math.abs(pos.getZ(i)) < 0.3) { n++; expect(nrm.getY(i), 'le dessous du bloc doit regarder vers le bas').toBeLessThan(-0.9) }
      expect(n).toBeGreaterThan(10)
      expect(meshVolume(g)).toBeGreaterThan(0)
    }
  })
  it('le trou de coulée relie la pièce au dessus du bloc', () => {
    const m = cast(P({ form: 'goutte' }), SPEC), [A, B] = m.fields, yTop = m.block.max[1], [tx, tz] = m.sb.top
    for (let y = m.sb.box.max[1] - 0.02; y < yTop - 0.004; y += 0.01) { expect(A(tx - 0.01, y, tz), `plâtre dans la coulée à ${y.toFixed(2)}`).toBeGreaterThan(0); expect(B(tx + 0.01, y, tz)).toBeGreaterThan(0) }
  })
  it('les clés entrent dans leurs logements, avec le jeu demandé', () => {
    for (const key of ['sphere', 'cone'] as const) {
      const m = cast(bol, { ...SPEC, key }, 60), [A, B] = m.fields, cx = (m.block.min[0] + m.block.max[0]) / 2
      // premier coin : au milieu de la marge de plâtre
      const d = 0.5 * 0.2, ky = m.block.min[1] + d, kz = m.block.min[2] + d
      expect(A(cx + 0.02, ky, kz), `${key} : la clé dépasse du plan de joint`).toBeLessThan(0)
      expect(B(cx + 0.02, ky, kz), `${key} : le logement est creux`).toBeGreaterThan(0)
      // en tout point, les deux parties ne s'interpénètrent pas
      for (let i = 0; i < 4000; i++) { const x = cx + Math.sin(i * 12.9898) * 0.12, y = ky + Math.sin(i * 78.233) * 0.12, z = kz + Math.sin(i * 37.719) * 0.12; expect(A(x, y, z) < 0 && B(x, y, z) < 0, 'matière des deux parties au même endroit').toBe(false) }
      // et il reste du jeu : quelque part autour de la clé, ni l'une ni l'autre
      let play = 0
      for (let i = 0; i < 4000; i++) { const x = cx + Math.abs(Math.sin(i * 12.9898)) * 0.09, y = ky + Math.sin(i * 78.233) * 0.09, z = kz + Math.sin(i * 37.719) * 0.09; if (A(x, y, z) > 0 && B(x, y, z) > 0) play++ }
      expect(play, `${key} : aucun jeu`).toBeGreaterThan(0)
    }
  })
  it('dépouille : un bol sort d\'un moule ouvert, une boule non ; deux moitiés libèrent une forme tournée, pas des épines', () => {
    const u = (p: OrganicParams, n: 1 | 2) => { const s = organicParts(p).solid(); return undercut(s, solidBox(s)!.box, n) }
    expect(u(bol, 1)).toBeLessThan(0.005)
    expect(u(P({ form: 'ovoide' }), 1)).toBeGreaterThan(0.3)
    expect(u(P({ form: 'ovoide' }), 2)).toBeLessThan(0.005)
    expect(u(P({ form: 'lyre', twist: 1 }), 2)).toBeLessThan(0.005)
    expect(u(P({ form: 'ovoide', relief: 'epines', reliefHeight: 0.2, reliefDensity: 0.4 }), 2)).toBeGreaterThan(0.01)
  })
})

describe('assistant : les nouveaux réglages passent par l\'assainisseur et l\'interprète local', () => {
  it('borne tout, et n\'accepte un profil que complet', () => {
    const s = sanitiseOrganic({ foot: 9, footSize: -1, cellGutter: 5, cellCorner: -3, cellRot: 400, cellGrade: -7, cellStagger: 'oui', reliefSunk: 1, profile: [9, -9, 0.3, 0.3, 0.3, 0.3] } as never)
    expect(s).toEqual({ foot: 0.12, footSize: 0.3, cellGutter: 0.6, cellCorner: 0, cellRot: 90, cellGrade: -1, profile: [0.8, 0.05, 0.3, 0.3, 0.3, 0.3] })
    expect(sanitiseOrganic({ profile: [0.3, 0.3] } as never).profile).toBeUndefined()
    expect(sanitiseOrganic({ profile: [0.3, 0.3, 'x', 0.3, 0.3, 0.3] } as never).profile).toBeUndefined()
    expect(sanitiseOrganic({ form: 'profil', pore: 'trame', relief: 'trame' })).toEqual({ form: 'profil', pore: 'trame', relief: 'trame' })
  })
  it('comprend damier, pastilles percées, gravé, sur pied, tulipe', () => {
    const d = textToOrganic('un vase à damier en relief').params
    expect(d.relief).toBe('trame'); expect(d.cellCorner).toBe(0); expect(d.pore).toBe('aucun')
    const l = textToOrganic('une lanterne à pastilles percées').params
    expect(l.pore).toBe('trame'); expect(l.shell).toBeGreaterThan(0)
    expect(textToOrganic('une gourde à motif gravé').params.reliefSunk).toBe(true)
    expect(textToOrganic('un bol sur pied').params.foot).toBeGreaterThan(0)
    const t = textToOrganic('une tulipe')
    expect(t.params.form).toBe('profil'); expect(t.params.profile?.length).toBe(6); expect(t.matched).toBe(true)
  })
  it('chaque phrase donne une pièce qui se maille', () => {
    for (const q of ['un vase à damier en relief', 'une lanterne à pastilles percées', 'un gobelet gravé sur pied', 'un sablier à pointe de diamant']) {
      const p = { ...ORG_DEFAULTS, relief: 'aucun', mirror: false, ...textToOrganic(q).params, res: 56 } as OrganicParams
      expect(mesh(organicField(p), 56).stats.tris, q).toBeGreaterThan(500)
    }
  })
})

describe('corps', () => {
  it('le profil par défaut de formField est celui des réglages par défaut', () => {
    const a = formField('profil'), b = formField('profil', ORG_DEFAULTS.profile)
    expect(a(0.2, 0.1, 0.1)).toBe(b(0.2, 0.1, 0.1))
  })
})
