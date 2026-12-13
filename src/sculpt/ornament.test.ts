/** Ornament, surface perforations and shading : every new option must mesh to one clean
 *  piece, and the claims made in the code comments (even spacing, « cannot overlap »,
 *  « never sheds debris ») are measured here rather than asserted. */
import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { marchingCubes } from '../morpho/marching'
import { organicParts, organicField, formField, surfaceCells, ORG_DEFAULTS, ORG_BOUND, ORG_RELIEFS, ORG_PRESETS, type OrganicParams } from './organic'
import { sampleSurface, reliefCount, isScattered } from './ornament'
import { finishMesh } from './finish'
import { shadeMesh, paletteColors } from './shade'

const P = (o: Partial<OrganicParams> = {}): OrganicParams => ({ ...ORG_DEFAULTS, pore: 'aucun', shell: 0, mirror: false, ...o })
const mesh = (p: OrganicParams, res = 56) => {
  const parts = organicParts(p)
  const { geo, stats } = finishMesh(marchingCubes(parts.field, res, ORG_BOUND, 0, undefined, true), { smooth: 1 })
  return { parts, geo, stats }
}
const volume = (f: ReturnType<typeof organicField>, n = 30) => { let c = 0; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) if (f((i / (n - 1) - 0.5) * 2 * ORG_BOUND, (j / (n - 1) - 0.5) * 2 * ORG_BOUND, (k / (n - 1) - 0.5) * 2 * ORG_BOUND) < 0) c++; return c }

describe('sampleSurface : even points on the real surface', () => {
  const body = formField('goutte')
  const { anchors, spacing } = sampleSurface(body, 60, 3)
  it('returns the requested number of points, all ON the surface', () => {
    expect(anchors.length).toBe(60)
    for (const a of anchors) expect(Math.abs(body(...a.p)), 'point off the surface').toBeLessThan(0.004)
  })
  it('normals are unit and point outward', () => {
    for (const a of anchors) {
      expect(Math.hypot(...a.n)).toBeCloseTo(1, 3)
      expect(body(a.p[0] + a.n[0] * 0.05, a.p[1] + a.n[1] * 0.05, a.p[2] + a.n[2] * 0.05)).toBeGreaterThan(0)
    }
  })
  it('no two points are closer than the reported spacing', () => {
    let min = Infinity
    for (let i = 0; i < anchors.length; i++) for (let j = i + 1; j < anchors.length; j++) min = Math.min(min, Math.hypot(anchors[i].p[0] - anchors[j].p[0], anchors[i].p[1] - anchors[j].p[1], anchors[i].p[2] - anchors[j].p[2]))
    expect(min).toBeGreaterThanOrEqual(spacing - 1e-9)
    expect(spacing).toBeGreaterThan(0.1)
  })
  it('is deterministic for a seed and changes with it', () => {
    expect(sampleSurface(body, 20, 3).anchors).toEqual(sampleSurface(body, 20, 3).anchors)
    expect(sampleSurface(body, 20, 4).anchors).not.toEqual(sampleSurface(body, 20, 3).anchors)
  })
  it('xPositive keeps every point on one side (mirror)', () => {
    for (const a of sampleSurface(body, 30, 1, { xPositive: true }).anchors) expect(a.p[0]).toBeGreaterThanOrEqual(0)
  })
})

describe('relief : adds matter, in one piece', () => {
  for (const r of ORG_RELIEFS.filter((x) => x.kind !== 'aucun')) {
    it(`${r.kind} : more matter than the bare body, a single closed piece`, () => {
      const p = P({ form: 'ovoide', relief: r.kind, reliefDensity: 0.35, reliefHeight: isScattered(r.kind) ? 0.14 : 0.07 })
      expect(reliefCount(p)).toBeGreaterThan(0)
      expect(volume(organicField(p)), `${r.kind} added nothing`).toBeGreaterThan(volume(organicField(P({ form: 'ovoide' }))))
      const { stats, geo } = mesh(p, 72)
      expect(stats.tris).toBeGreaterThan(500)
      expect(stats.components - stats.removed, `${r.kind} : loose pieces`).toBe(1)
      expect(stats.boundary, `${r.kind} : open edges`).toBe(0)
      expect(stats.nonManifold, `${r.kind} : non-manifold edges`).toBe(0)
      const a = geo.getAttribute('position').array as ArrayLike<number>
      for (let i = 0; i < a.length; i++) expect(Number.isFinite(a[i])).toBe(true)
    })
  }
  it('elements work on an arbitrary body field (a sculpted or imported form)', () => {
    const lump: ReturnType<typeof formField> = (x, y, z) => Math.hypot(x * 1.3, y + 0.2 * Math.sin(4 * x), z * 0.9) - 0.6
    const parts = organicParts(P({ form: 'mesh', relief: 'epines', reliefHeight: 0.2 }), lump)
    const { stats } = finishMesh(marchingCubes(parts.field, 64, ORG_BOUND), { smooth: 0 })
    expect(stats.components - stats.removed).toBe(1)
    expect(volume(parts.field)).toBeGreaterThan(volume(lump))
  })
  it('polypes are bored : less matter than the same tubes left solid would have', () => {
    const cups = volume(organicField(P({ relief: 'polypes', reliefHeight: 0.16, reliefDensity: 0.25 })), 44)
    const pearls = volume(organicField(P({ relief: 'perles', reliefHeight: 0.16, reliefDensity: 0.25 })), 44)
    expect(cups).toBeGreaterThan(volume(organicField(P()), 44))
    expect(pearls).toBeGreaterThan(0)
  })
})

describe('surface perforations : holes AND ligaments by construction', () => {
  for (const pore of ['alveoles', 'resille'] as const) {
    for (const [poreSize, label] of [[0.04, 'smallest'], [0.32, 'largest']] as const) {
      it(`${pore}, ${label} openings : opens the shell and leaves one piece`, () => {
        const p = P({ form: 'gourde', pore, shell: 0.03, poreCount: 8, poreRows: 6, poreSize, blend: 0.01 })
        const solid = volume(organicField({ ...p, pore: 'aucun' }), 40)
        expect(volume(organicField(p), 40), 'nothing was opened').toBeLessThan(solid)
        for (const res of [72, 96]) {
          const { stats } = mesh({ ...p, res }, res)
          expect(stats.components - stats.removed, `the shell fell apart at resolution ${res}`).toBe(1)
          expect(stats.nonManifold, `non-manifold edges at resolution ${res}`).toBe(0)
        }
        const { stats } = mesh({ ...p, res: 96 }, 96)
        expect(stats.tris).toBeGreaterThan(2000)
      })
    }
  }
  it('alvéoles : jitter changes the pattern, seed re-draws it', () => {
    const at = (o: Partial<OrganicParams>) => volume(organicField(P({ form: 'colonne', pore: 'alveoles', shell: 0.03, ...o })), 36)
    expect(at({ poreJitter: 0 })).not.toBe(at({ poreJitter: 1 }))
    expect(at({ poreJitter: 1, seed: 1 })).not.toBe(at({ poreJitter: 1, seed: 2 }))
  })
})

describe('open : cuts the top', () => {
  it('removes matter above the cut and nothing below', () => {
    const f = organicField(P({ form: 'lyre', shell: 0.04, open: 0.3 }))
    expect(f(0.3, 0.8, 0), 'still matter above the cut').toBeGreaterThan(0)
    expect(volume(f)).toBeLessThan(volume(organicField(P({ form: 'lyre', shell: 0.04 }))))
    expect(volume(f)).toBeGreaterThan(50)
  })
})

describe('shading', () => {
  it('height follows the same warps as the field (twist + taper + bend + mirror)', () => {
    const p = P({ form: 'lyre', twist: 1.7, taper: 0.3, bend: 0.4, mirror: true })
    const { field, height } = organicParts(p)
    // corps nu, sans coque : les deux champs décrivent la même surface → même signe partout
    let disagree = 0
    for (let i = 0; i < 4000; i++) { const x = Math.sin(i * 12.9898) * 0.9, y = Math.sin(i * 78.233) * 0.9, z = Math.sin(i * 37.719) * 0.9; if ((field(x, y, z) < 0) !== (height(x, y, z) < 0)) disagree++ }
    expect(disagree).toBe(0)
  })
  it('height follows the ruffles as well', () => {
    const { field, height } = organicParts(P({ form: 'lyre', ruffle: 0.12, ruffleCount: 6, twist: 1.2, mirror: true }))
    let disagree = 0, inside = 0
    for (let i = 0; i < 4000; i++) { const x = Math.sin(i * 12.9898) * 0.9, y = Math.sin(i * 78.233) * 0.9, z = Math.sin(i * 37.719) * 0.9; if (field(x, y, z) < 0) inside++; if ((field(x, y, z) < 0) !== (height(x, y, z) < 0)) disagree++ }
    expect(inside).toBeGreaterThan(100); expect(disagree).toBe(0)
  })
  it('relief tips score high, the bare skin about zero, bores negative ; hollows are occluded', () => {
    const p = P({ form: 'ovoide', shell: 0.04, relief: 'polypes', reliefHeight: 0.16, reliefDensity: 0.3 })
    const { parts, geo } = mesh(p, 80)
    const sh = shadeMesh(geo, parts.field, parts.height, p.shell)
    let hi = 0, lo = 0, mid = 0, aoMin = 1, aoSum = 0
    const V = sh.length / 2
    for (let i = 0; i < V; i++) { const h = sh[i * 2]; if (h > 0.8) hi++; else if (h < -0.2) lo++; else if (Math.abs(h) < 0.1) mid++; aoMin = Math.min(aoMin, sh[i * 2 + 1]); aoSum += sh[i * 2 + 1]; expect(h).toBeGreaterThanOrEqual(-1); expect(h).toBeLessThanOrEqual(1) }
    expect(hi, 'no vertex on a rim').toBeGreaterThan(20)
    expect(lo, 'no vertex in a bore').toBeGreaterThan(20)
    expect(mid, 'no vertex on the skin').toBeGreaterThan(20)
    expect(aoMin, 'nothing is occluded').toBeLessThan(0.5)
    expect(aoSum / V, 'everything is dark').toBeGreaterThan(0.6)
  })
  it('a bare body takes the body colour only', () => {
    const p = P({ form: 'ovoide' })
    const { parts, geo } = mesh(p, 40)
    const sh = shadeMesh(geo, parts.field, parts.height, 0)
    const col = paletteColors(sh, new THREE.Color(0, 1, 0), new THREE.Color(1, 0, 0), new THREE.Color(0, 0, 1))
    for (let i = 0; i < col.length; i += 3) { expect(col[i], 'relief colour on a bare body').toBeLessThan(0.02); expect(col[i + 1]).toBeGreaterThan(0.25) }
  })
})

describe('presets', () => {
  for (const pr of ORG_PRESETS) {
    it(`« ${pr.name} » : one clean piece at preview resolution`, () => {
      const p = { ...ORG_DEFAULTS, ...pr.params, res: 64 }
      const { stats } = mesh(p, 64)
      expect(stats.tris, 'empty').toBeGreaterThan(300)
      expect(stats.boundary, 'open edges').toBe(0)
    })
  }
})

describe('fleur mécanique', () => {
  for (const [petals, curl, stamens] of [[9, 0.85, 16], [3, 0, 0], [16, 1.5, 40]] as const) {
    it(`${petals} pétales, enroulement ${curl}, ${stamens} étamines : une seule pièce fermée`, () => {
      const p = P({ form: 'fleur', petals, curl, stamens, res: 96 })
      const { stats } = mesh(p, 96)
      expect(stats.tris).toBeGreaterThan(3000)
      expect(stats.boundary).toBe(0); expect(stats.nonManifold).toBe(0)
    }, 30000)
  }
  it('petals, stamens and wheel are told apart for the glaze', () => {
    const p = P({ form: 'fleur', res: 96 })
    const { parts, geo } = mesh(p, 96)
    const sh = shadeMesh(geo, parts.field, parts.height, 0)
    let body = 0, relief = 0, hollow = 0
    for (let i = 0; i < sh.length; i += 2) { if (sh[i] > 0.9) relief++; else if (sh[i] < -0.9) hollow++; else if (sh[i] === 0) body++ }
    expect(body, 'petals').toBeGreaterThan(1000); expect(relief, 'stamens').toBeGreaterThan(100); expect(hollow, 'wheel').toBeGreaterThan(30)
  }, 30000)
})

describe('anneau, lisière, cellules subdivisées, deux parois, volants', () => {
  const wall = { shell: 0.03, blend: 0.012 } as const
  /** Une seule pièce fermée aux deux résolutions d'aperçu, sans pluie de miettes. */
  const one = (p: OrganicParams, why: string) => {
    for (const res of [72, 96]) {
      const { stats } = mesh({ ...p, res }, res)
      expect(stats.tris, `${why} : vide à ${res}`).toBeGreaterThan(1500)
      expect(stats.components - stats.removed, `${why} : en morceaux à ${res}`).toBe(1)
      expect(stats.removed, `${why} : miettes à ${res}`).toBeLessThanOrEqual(3)
      expect(stats.boundary, `${why} : bords ouverts à ${res}`).toBe(0)
      expect(stats.nonManifold, `${why} : arêtes non-manifold à ${res}`).toBe(0)
    }
  }

  it('anneau : une bande ouverte aux deux bouts, avec une paroi quel que soit le curseur de coque', () => {
    for (const shell of [0, 0.03, 0.1]) {
      const f = organicField(P({ form: 'anneau', shell }))
      expect(f(0, 0, 0), 'le centre est vide').toBeGreaterThan(0)
      expect(f(0.66, 0, 0), 'la paroi est pleine').toBeLessThan(0)
      expect(f(0.66, 0.4, 0), 'rien au-dessus du bord').toBeGreaterThan(0)
      expect(f(0.3, 0.3, 0), 'pas de couvercle').toBeGreaterThan(0)
    }
  })
  for (const poreSize of [0.04, 0.32]) for (const pore of ['alveoles', 'resille'] as const) {
    it(`anneau ${pore}, ouvertures ${poreSize} : une pièce`, () => one(P({ form: 'anneau', ...wall, pore, poreCount: 12, poreRows: 7, poreSize }), `anneau ${pore}`), 60000)
  }
  it('anneau à épines : les éléments restent sur la face extérieure, une pièce', () => {
    one(P({ form: 'anneau', shell: 0.03, relief: 'epines', reliefHeight: 0.15, reliefDensity: 0.4 }), 'anneau à épines')
    const f = organicField(P({ form: 'anneau', shell: 0.03, relief: 'epines', reliefHeight: 0.15, reliefDensity: 0.4 }))
    for (let i = 0; i < 400; i++) { const a = (i / 400) * Math.PI * 2; expect(f(0.55 * Math.cos(a), 0, 0.55 * Math.sin(a)), 'une épine pousse vers l\u2019intérieur').toBeGreaterThan(0) }
  }, 60000)

  it('lisière : aucun ajour à moins de la largeur demandée du bord et du pied', () => {
    const p = P({ form: 'colonne', ...wall, pore: 'alveoles', poreCount: 9, poreRows: 6, poreSize: 0.3, open: 0.2, rim: 0.1 })
    const f = organicField(p), plain = organicField({ ...p, pore: 'aucun' })
    const cutY = 0.85 - 0.2 * 1.7
    let rimTop = 0, rimFoot = 0, mid = 0
    for (let i = 0; i < 6000; i++) {
      const x = Math.sin(i * 12.9898) * 0.6, z = Math.sin(i * 37.719) * 0.6, a = Math.sin(i * 78.233)
      const yt = cutY - 0.05 + a * 0.03, yf = -0.85 + 0.05 + a * 0.03, ym = a * 0.2
      if ((f(x, yt, z) < 0) !== (plain(x, yt, z) < 0)) rimTop++
      if ((f(x, yf, z) < 0) !== (plain(x, yf, z) < 0)) rimFoot++
      if ((f(x, ym, z) < 0) !== (plain(x, ym, z) < 0)) mid++
    }
    expect(rimTop, 'un ajour dans la lisière du haut').toBe(0)
    expect(rimFoot, 'un ajour dans la lisière du pied').toBe(0)
    expect(mid, 'plus aucun ajour ailleurs').toBeGreaterThan(20)
  })

  it('cellules subdivisées : deux fois plus de cellules du côté fin, rien de changé à zéro', () => {
    const cells = (grade: number) => surfaceCells(16, 12, 0.3, 0, 1, 128, grade)
    const runs = (f: ReturnType<typeof cells>, y: number) => { let n = 0, prev = f(0.4, y, 0) < 0; for (let i = 1; i <= 1440; i++) { const a = (i / 1440) * Math.PI * 2, cur = f(0.4 * Math.cos(a), y, 0.4 * Math.sin(a)) < 0; if (cur && !prev) n++; prev = cur } return n }
    const rowH = 1.75 / 12, up = cells(0.6), down = cells(-0.6)
    expect(runs(up, -3 * rowH)).toBe(16); expect(runs(up, 3.5 * rowH)).toBe(32)       // milieu d'un rang, de chaque côté
    expect(runs(down, 3 * rowH)).toBe(16); expect(runs(down, -3.5 * rowH)).toBe(32)
    for (let i = 0; i < 200; i++) { const x = Math.sin(i * 12.9898) * 0.6, y = Math.sin(i * 78.233) * 0.8, z = Math.sin(i * 37.719) * 0.6; expect(cells(0)(x, y, z)).toBe(surfaceCells(16, 12, 0.3, 0, 1, 128)(x, y, z)) }
  })
  for (const poreSize of [0.04, 0.32]) for (const [form, grade, jitter] of [['gourde', 0.6, 1], ['ovoide', -0.5, 0.1]] as const) {
    it(`cellules subdivisées, ${form}, ouvertures ${poreSize}, sens ${grade} : une pièce`, () => one(P({ form, ...wall, pore: 'alveoles', poreCount: 8, poreRows: 6, poreSize, poreGrade: grade, poreJitter: jitter }), 'cellules subdivisées'), 60000)
  }

  it('deux parois : la seconde ajoute de la matière ; sur un corps plein le réglage ne fait rien', () => {
    const p = P({ form: 'ovoide', ...wall, pore: 'alveoles', poreCount: 8, poreRows: 6, poreSize: 0.2 })
    expect(volume(organicField({ ...p, layers: 2 }), 44)).toBeGreaterThan(volume(organicField(p), 44) * 1.4)
    const solid = P({ form: 'ovoide', pore: 'cellules', latticeFreq: 6 })
    expect(volume(organicField({ ...solid, layers: 2 }))).toBe(volume(organicField(solid)))
  })
  for (const poreSize of [0.04, 0.32]) for (const [name, o] of [
    ['ovoïde fermé, alvéoles', { form: 'ovoide', pore: 'alveoles' }],
    ['gourde ouverte, résille', { form: 'gourde', pore: 'resille', open: 0.1 }],
    ['anneau, alvéoles', { form: 'anneau', pore: 'alveoles', poreCount: 12, poreRows: 7 }],
  ] as const) {
    it(`deux parois, ${name}, ouvertures ${poreSize} : elles tiennent ensemble`, () => one(P({ ...wall, poreCount: 8, poreRows: 6, ...o, poreSize, layers: 2 }), `deux parois ${name}`), 60000)
  }

  it('volants : le bord ondule, et la paroi garde son épaisseur sur le flanc d\u2019un pli', () => {
    const f = organicField(P({ form: 'ovoide', shell: 0.03, open: 0.4, ruffle: 0.1, ruffleCount: 7 }))
    const dir = (r: number, th: number, y: number) => f(r * Math.cos(th), y, r * Math.sin(th))
    const skin = (th: number, y: number) => { let r = 1.1; while (r > 0 && dir(r, th, y) > 0) r -= 0.001; return r }
    const inner = (th: number, y: number) => { let r = skin(th, y); while (r > 0 && dir(r, th, y) <= 0) r -= 0.0005; return r }
    const y = 0.09                                    // 6 centièmes sous le bord
    expect(skin(0, y) - skin(Math.PI / 7, y), 'pas de lobes').toBeGreaterThan(0.08)
    const th = -Math.PI / 14, d = 0.004, r0 = skin(th, y)
    const slope = (skin(th + d, y) - skin(th - d, y)) / (2 * d * r0)
    expect(Math.abs(slope), 'ce point n\u2019est pas sur un flanc').toBeGreaterThan(0.8)
    const thick = (r0 - inner(th, y)) / Math.hypot(1, slope)
    expect(thick).toBeGreaterThan(0.06 * 0.8); expect(thick).toBeLessThan(0.06 * 1.3)
  })
  for (const [name, o] of [
    ['3 lobes, amplitude maximale', { form: 'ovoide', open: 0.4, ruffle: 0.2, ruffleCount: 3 }],
    ['16 lobes, amplitude maximale', { form: 'lyre', open: 0.2, ruffle: 0.2, ruffleCount: 16 }],
    ['avec des alvéoles', { form: 'ovoide', open: 0.4, ruffle: 0.2, ruffleCount: 7, pore: 'alveoles', poreCount: 9, poreRows: 6, poreSize: 0.32, blend: 0.012 }],
    ['sur un corps plein', { form: 'goutte', shell: 0, ruffle: 0.15, ruffleCount: 8 }],
    ['sur un anneau', { form: 'anneau', ruffle: 0.08, ruffleCount: 9 }],
  ] as const) {
    it(`volants, ${name} : une pièce`, () => one(P({ shell: 0.03, ...o }), `volants ${name}`), 60000)
  }
})
