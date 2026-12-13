/** Formes mathématiques : chacune doit sortir en UNE pièce fermée, à basse résolution comme à
 *  moyenne, à ses réglages de départ et aux bouts de ses curseurs — ce sont des voiles, des
 *  rubans et des tubes, tout ce que le marching cubes émiette quand un plancher manque. */
import { describe, it, expect } from 'vitest'
import { marchingCubes } from '../morpho/marching'
import { organicParts, organicField, ORG_DEFAULTS, ORG_BOUND, ORG_FORMS, MATH_FORMS, isMathForm, mathIsWall, type OrganicParams, type MathForm } from './organic'
import { saddleTwist, twistLabel } from './mathform'
import { finishMesh } from './finish'
import { sanitiseOrganic, textToOrganic } from './organicAI'

const P = (form: MathForm, o: Partial<OrganicParams> = {}): OrganicParams => ({ ...ORG_DEFAULTS, mirror: false, pore: 'aucun', relief: 'aucun', shell: 0, form, ...MATH_FORMS[form].init, ...o })
const mesh = (p: OrganicParams, res: number) => { const parts = organicParts({ ...p, res }); return { parts, ...finishMesh(marchingCubes(parts.field, res, ORG_BOUND, 0, undefined, true), { smooth: 1 }) } }
const FORMS = Object.keys(MATH_FORMS) as MathForm[]
const SHEETS: MathForm[] = ['gyroide', 'schwarz', 'diamant']
const T = 120000

describe('formes mathématiques : réglages de départ', () => {
  it('chaque forme est dans la liste des corps', () => { for (const f of FORMS) expect(ORG_FORMS.some((x) => x.kind === f), f).toBe(true) })
  for (const form of FORMS) for (const res of [72, 96]) {
    it(`${form} à ${res} : une seule pièce fermée`, () => {
      const { stats } = mesh(P(form), res)
      expect(stats.tris, 'vide').toBeGreaterThan(2000)
      expect(stats.components - stats.removed, 'en morceaux').toBe(1)
      expect(stats.boundary, 'bords ouverts').toBe(0); expect(stats.nonManifold, 'arêtes non-manifold').toBe(0)
      // Une nappe taillée dans une sphère peut laisser des îlots à la coupe, que la finition retire ; les autres formes, rien.
      if (!SHEETS.includes(form)) expect(stats.removed, 'fragments').toBe(0)
    }, T)
  }
})

describe('formes mathématiques : aux bouts des curseurs', () => {
  const cases: [string, OrganicParams][] = [
    ['selles, 2 trous, selles à 4 branches, voiles épais', P('selles', { mathN: 2, mathM: 4, mathTwist: 0, mathWidth: 0, mathThick: 1 })],
    ['selles, 12 trous à 4 branches, ailes larges et épaisses', P('selles', { mathN: 12, mathM: 4, mathTwist: 4, mathWidth: 1, mathThick: 1 })],
    ['selles, 7 trous à 3 branches, une seule face', P('selles', { mathN: 7, mathM: 3, mathTwist: -3, mathWidth: 0, mathThick: 1 })],
    ['selles, 12 trous, ailes étroites et fines', P('selles', { mathN: 12, mathM: 2, mathTwist: 0, mathWidth: 0, mathThick: 0 })],
    ['ruban large et fin, huit demi-tours', P('mobius', { mathTwist: 8, mathWidth: 1, mathThick: 0 })],
    ['ruban étroit et épais, sans torsion', P('mobius', { mathTwist: 0, mathWidth: 0, mathThick: 1 })],
    ['prisme triangulaire large, huit crans', P('mobius', { mathM: 3, mathTwist: 8, mathWidth: 1 })],
    ['prisme hexagonal mince', P('mobius', { mathM: 6, mathTwist: 1, mathWidth: 0 })],
    ['nœud (5, 9), tube', P('noeud', { mathN: 5, mathM: 9, mathWidth: 1, mathThick: 1 })],
    ['nœud (3, 4), ruban vrillé', P('noeud', { mathN: 3, mathM: 4, mathWidth: 1, mathThick: 0, mathTwist: 3 })],
    ['boucle (1, 2), ruban large vrillé', P('noeud', { mathN: 1, mathM: 2, mathWidth: 1, mathThick: 0, mathTwist: 3 })],
    ['nœud (2, 5), fil fin', P('noeud', { mathN: 2, mathM: 5, mathWidth: 0, mathThick: 1 })],
    ['gyroïde, 4 mailles, nappe fine', P('gyroide', { mathN: 4, mathThick: 0 })],
    ['Schwarz, 4 mailles, nappe épaisse', P('schwarz', { mathN: 4, mathThick: 1 })],
    ['diamant, 1 maille', P('diamant', { mathN: 1, mathThick: 1 })],
    ['tétraèdre en cage fine', P('polyedre', { mathN: 1, mathWidth: 1 })],
    ['icosaèdre en cage épaisse', P('polyedre', { mathN: 5, mathWidth: 0.1 })],
    ['cube plein', P('polyedre', { mathN: 2, mathWidth: 0 })],
  ]
  for (const [name, p] of cases) it(`${name} : une seule pièce fermée à 72`, () => {
    const { stats } = mesh(p, 72)
    expect(stats.tris, 'vide').toBeGreaterThan(1000)
    expect(stats.components - stats.removed, 'en morceaux').toBe(1)
    expect(stats.boundary).toBe(0); expect(stats.nonManifold).toBe(0)
    if (!SHEETS.includes(p.form as MathForm)) expect(stats.removed, 'fragments').toBe(0)
  }, T)
})

describe('formes mathématiques : règles', () => {
  it('la torsion des selles garde la parité du nombre de trous', () => {
    expect(saddleTwist({ mathN: 4, mathTwist: 2 })).toBe(2)
    expect(saddleTwist({ mathN: 4, mathTwist: 1 })).toBe(2)
    expect(saddleTwist({ mathN: 5, mathTwist: 2 })).toBe(3)
    expect(saddleTwist({ mathN: 5, mathTwist: -2 })).toBe(-3)
    expect(saddleTwist({ mathN: 5, mathTwist: 0 })).toBe(1)
    expect(twistLabel('selles', { ...MATH_FORMS.selles.init, res: 96 })).toBe('180°')
    expect(twistLabel('mobius', { ...MATH_FORMS.mobius.init, res: 96 })).toContain('une seule face')
  })
  it('une paroi n\'est ni évidée ni percée ; un polyèdre plein, si', () => {
    for (const form of FORMS) {
      const bare = organicField(P(form)), dressed = organicField(P(form, { shell: 0.05, pore: 'alveoles' }))
      let same = true
      for (let i = 0; i < 400 && same; i++) { const x = Math.sin(i * 1.3) * 0.9, y = Math.sin(i * 2.1 + 1) * 0.9, z = Math.sin(i * 0.7 + 2) * 0.9; if (Math.abs(bare(x, y, z) - dressed(x, y, z)) > 1e-9) same = false }
      expect(same, form).toBe(mathIsWall(form, P(form)))
    }
    expect(mathIsWall('polyedre', P('polyedre', { mathWidth: 0.5 }))).toBe(true)
    expect(mathIsWall('ovoide', ORG_DEFAULTS)).toBe(false)
  })
  it('un ruban à deux faces a deux couleurs, un ruban de Möbius une seule', () => {
    const faces = (tw: number) => { const { parts, geo } = mesh(P('mobius', { mathTwist: tw }), 72), a = geo.getAttribute('position').array as ArrayLike<number>; const seen = new Set<number>(); for (let i = 0; i < a.length; i += 3) seen.add(parts.height(a[i], a[i + 1], a[i + 2])); return seen }
    const one = faces(1), two = faces(2)
    expect(one.has(-0.2), 'Möbius : une seconde face').toBe(false); expect(one.has(0)).toBe(true); expect(one.has(0.2), 'la tranche').toBe(true)
    expect(two.has(-0.2), 'deux demi-tours : pas de seconde face').toBe(true); expect(two.has(0)).toBe(true)
  }, T)
  it('avec un relief, c\'est le relief qui prend la couleur', () => {
    const h = organicParts(P('mobius', { relief: 'perles', reliefHeight: 0.05 })).height
    const v = h(0.6, 0, 0.5)                          // loin au-dessus du ruban : une distance, plus une étiquette de face
    expect(v).toBeGreaterThan(0.205); expect(Math.abs(v - 0.2)).toBeGreaterThan(1e-3)
  })
})

describe('formes mathématiques : assistant', () => {
  it('l\'assainisseur borne les cinq réglages', () => {
    const s = sanitiseOrganic({ form: 'selles', mathN: 99, mathM: -3, mathTwist: 40, mathWidth: 7, mathThick: -1 })
    expect(s).toMatchObject({ form: 'selles', mathN: 12, mathM: 1, mathTwist: 8, mathWidth: 1, mathThick: 0 })
    expect(sanitiseOrganic({ mathN: NaN as number }).mathN).toBeUndefined()
  })
  const said: [string, Partial<OrganicParams>][] = [
    ['un anneau de selles de Scherk blanc', { form: 'selles', mathN: 4, mathM: 2, pore: 'aucun', shell: 0 }],
    ['des selles de singe en bronze', { form: 'selles', mathM: 3 }],
    ['un ruban de Möbius orange mat', { form: 'mobius', mathM: 2, mathTwist: 1 }],
    ['un nœud de trèfle chromé', { form: 'noeud', mathN: 2, mathM: 3 }],
    ['a trefoil knot as a flat ribbon', { form: 'noeud', mathThick: 0.15 }],
    ['une surface minimale', { form: 'gyroide' }],
    ['la surface P de Schwarz en porcelaine', { form: 'schwarz' }],
    ['un dodécaèdre en cage', { form: 'polyedre', mathN: 4, mathWidth: 0.6 }],
    ['un icosaèdre plein', { form: 'polyedre', mathN: 5, mathWidth: 0 }],
  ]
  for (const [text, want] of said) it(`« ${text} »`, () => { const r = textToOrganic(text); expect(r.matched).toBe(true); expect(r.params).toMatchObject(want) })
  it('un mot des silhouettes ne déclenche pas une forme mathématique', () => {
    expect(textToOrganic('un ruban chromé massif et poli').params.form).toBe('ruban')
    expect(textToOrganic('un os gyroïde').params.form).toBeUndefined()
  })
  it('un tirage au hasard qui tombe sur une forme mathématique la laisse intacte', () => {
    for (let seed = 1; seed < 400; seed++) { const p = textToOrganic('', seed).params; if (p.form && isMathForm(p.form)) { expect(p.pore).toBe('aucun'); expect(p.relief).toBe('aucun'); expect(p.mirror).toBe(false); expect(p.mathN).toBe(MATH_FORMS[p.form].init.mathN) } }
  })
})
