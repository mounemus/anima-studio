import { describe, expect, it } from 'vitest'
import { ASSIST_SCHEMA, PLANCHES, applyAssist, localAssist } from './assist'
import { CREATURES, DEFAUTS, STYLES, cellOf, crosses, hyperbolic, outlineOf, place, rectCell, sanitise, svg, tileParams, type Creature } from './motifs'

const area = (p: number[]) => { let a = 0; for (let i = 0; i < p.length; i += 2) { const j = (i + 2) % p.length; a += p[i] * p[j + 1] - p[j] * p[i + 1] } return Math.abs(a / 2) }
const P = (o: object) => sanitise({ contour: 0, ...o })

describe('motifs', () => {
  it('les pavages pleins couvrent exactement leur maille', () => {
    // Barres : deux petits triangles restent vides. Tribar : le trou du centre et les coins.
    const vide: Record<string, number> = { briques: 2 * (Math.sqrt(3) / 4) }
    for (const style of ['triades', 'briques', 'cubes', 'empilement', 'damier', 'chevrons', 'asanoha']) for (const niveaux of [2, 4]) {
      const c = cellOf(P({ style, niveaux })), det = Math.abs(c.A[0] * c.B[1] - c.A[1] * c.B[0])
      expect(c.shapes.filter((s) => s.w === undefined).reduce((s, q) => s + area(q.pts), 0) + (vide[style] ?? 0), style).toBeCloseTo(det, 6)
    }
  })
  it('une figure garde l’aire de sa tuile, quels que soient ses bords et sa symétrie', () => {
    for (const [n, cr] of Object.entries(CREATURES)) for (const lisse of [true, false]) {
      const c = cellOf(P({ style: 'creature', creature: { ...cr, lisse } })), det = Math.abs(c.A[0] * c.B[1] - c.A[1] * c.B[0])
      expect(c.shapes.filter((s) => s.w === undefined && !s.bande).reduce((s, q) => s + area(q.pts), 0), n).toBeCloseTo(det, 6)
    }
  })
  it('le contour d’une figure est fermé, sans saut', () => {
    for (const cr of Object.values(CREATURES)) { const o = outlineOf(cr); for (let i = 0; i < o.length; i++) { const a = o[i].f, b = o[(i + 1) % o.length].f; expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(0.3) } }
  })
  it('la tuile est raccordable : ce qui sort d’un côté rentre de l’autre', () => {
    for (const style of Object.keys(STYLES).filter((s) => s !== 'limite')) {
      const p = P({ style, module: 20 }), t = tileParams(p); expect(t, style).not.toBeNull()
      const key = (q: number[], dx: number, dy: number) => `${(q[0] + dx).toFixed(2)},${(q[1] + dy).toFixed(2)},${q.length}`.replace(/-0\.00/g, '0.00')
      const s = place(t!).shapes, all = new Set(s.flatMap((q) => [-0.01, 0, 0.01].flatMap((a) => [-0.01, 0, 0.01].map((b) => key(q.pts, a, b)))))
      for (const q of s) { const xs = q.pts.filter((_, i) => i % 2 === 0), ys = q.pts.filter((_, i) => i % 2); if (Math.max(...xs) > t!.largeur + 0.1 && Math.min(...xs) < t!.largeur - 0.1 && Math.max(...ys) > 1 && Math.min(...ys) < t!.hauteur - 1) expect(all.has(key(q.pts, -t!.largeur, 0)), `${style} ${q.pts.slice(0, 2)}`).toBe(true) }
    }
  })
  it('blobs : contours fermés dans la maille, au taux de plein demandé, galets jamais collés', () => {
    const signe = (q: number[]) => { let a = 0; for (let i = 0; i < q.length; i += 2) { const j = (i + 2) % q.length; a += q[i] * q[j + 1] - q[j] * q[i + 1] } return a / 2 }
    for (const seed of [1, 2, 3]) for (const epais of [0.2, 0.55, 0.95]) for (const [desordre, coupes] of [[0, 0], [1, 0.4]]) {
      const c = cellOf(P({ style: 'meandres', seed, epais, desordre, coupes })), but = 0.12 + (0.76 * (epais - 0.2)) / 0.75, part = c.shapes.reduce((s, q) => s + signe(q.pts), 0) / (c.A[0] * c.B[1])
      expect(c.shapes.length).toBeGreaterThan(0); expect(c.shapes.every((q) => (q.c === -1) === signe(q.pts) < 0)).toBe(true)
      expect(part, `${seed} ${epais} ${desordre}`).toBeGreaterThan(but - 0.16); expect(part).toBeLessThan(but + 0.03)
    }
    for (const desordre of [0, 0.5, 1]) for (const jeu of [0, 0.4]) {
      const c = cellOf(P({ style: 'galets', desordre, jeu })), pts = c.shapes.map((q) => q.pts); let min = 9
      for (let a = 0; a < pts.length; a++) for (let b = 0; b < pts.length; b++) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (a !== b || i || j) for (let u = 0; u < pts[a].length; u += 6) for (let v = 0; v < pts[b].length; v += 6) min = Math.min(min, Math.hypot(pts[a][u] - pts[b][v] - i * 6, pts[a][u + 1] - pts[b][v + 1] - j * 6))
      expect(min, `${desordre} ${jeu}`).toBeGreaterThan(jeu * 0.95 - 1e-6)
    }
  }, 60000)
  it('chaque style, à plat et déformé, rend des nombres finis dans le panneau', () => {
    for (const style of Object.keys(STYLES)) for (const deform of ['plat', 'spirale', 'bulle', 'vague']) for (const largeur of [600, 200]) {
      const { shapes } = place(P({ style, deform, largeur, tours: 3, bras: 1, brins: 3, croix: 0.4 }))
      expect(shapes.length, `${style} ${deform}`).toBeGreaterThan(5)
      expect(shapes.every((s) => s.pts.every(Number.isFinite) && Number.isFinite(s.lw)), `${style} ${deform}`).toBe(true)
    }
  })
  it('la métamorphose part du polygone et arrive à la figure', () => {
    const f = (morphe: string) => place(P({ style: 'creature', morphe, module: 40, creature: CREATURES.Cocotte }))
    const left = f('x').shapes.filter((s) => !s.line && !s.bande && Math.max(...s.pts.filter((_, i) => i % 2 === 0)) < 90)
    // À gauche, des triangles droits : tous les points sont sur l'enveloppe, l'aire vaut celle du triangle.
    for (const s of left) expect(area(s.pts)).toBeCloseTo((40 * 40 * Math.sqrt(3)) / 4, 3)
    expect(left.length).toBeGreaterThan(4); expect(f('non').shapes.length).toBeGreaterThan(f('x').shapes.length)
  })
  it('la limite du cercle reste dans le disque et ne pave pas deux fois', () => {
    for (const [hp, hq] of [[6, 4], [7, 3], [4, 5], [8, 8], [3, 3]]) {
      const s = place(P({ style: 'limite', hp, hq, figure: 'triangles' })).shapes, R = 288
      expect(s.every((q) => q.pts.every((_, i) => i % 2 || Math.hypot(q.pts[i] - 300, q.pts[i + 1] - 300) <= R + 0.01))).toBe(true)
      const a = s.reduce((t, q) => t + area(q.pts), 0) / (Math.PI * R * R); expect(a, `${hp},${hq}`).toBeLessThan(1.001); expect(a, `${hp},${hq}`).toBeGreaterThan(0.75)
    }
    expect(hyperbolic(4, 4)).toBe(false); expect(hyperbolic(7, 3)).toBe(true)
  })
  it('borne un fichier piégé et rend un SVG sans intrus', () => {
    const p = sanitise({ style: '__proto__', module: 1e9, seed: NaN, couleurs: ['"/><script>', '#ff0000'], fond: 'red', creature: { sym: 'tiers', bords: 'x', yeux: [[NaN, 9e9, 5]], traits: [null] } as unknown as Creature })
    expect(p.style).toBe(DEFAUTS.style); expect(p.module).toBe(300); expect(p.couleurs).toEqual(['#ff0000']); expect(p.fond).toBe(DEFAUTS.fond)
    expect(p.creature.bords).toEqual([[], [], []]); expect(p.creature.yeux[0]).toEqual([0, 3, 0.3])
    const x = new DOMParser().parseFromString(svg(p, place({ ...p, style: 'creature' }).shapes), 'image/svg+xml'); expect(x.querySelector('parsererror')).toBeNull(); expect(x.querySelectorAll('path').length).toBeGreaterThan(3)
    expect(rectCell(cellOf(P({ style: 'triades' })))!.map((v) => +v.toFixed(3))).toEqual([5.196, 3])
  })
  it('aucune figure fournie ne se croise ; une figure forcée est reconnue', () => {
    for (const [n, c] of Object.entries(CREATURES)) expect(crosses(c), n).toBe(false)
    expect(crosses({ ...CREATURES.Cocotte, bords: [[[0.5, 2.5]], [[0.5, 2.5]], [[0.5, 2.5]]] })).toBe(true)
  })
  it('assistant : borne la réponse, aplatit une figure qui se croise, refuse un style inconnu', () => {
    const base = { style: 'creature', reglages: [{ nom: 'module', valeur: 1e6 }, { nom: 'largeur', valeur: 1 }], deform: 'spirale', couleurs: ['#112233', 'nope'], creature: 'nouvelle', dessin: { sym: 'glisse', lisse: false, bords: [[{ u: 0.5, v: 0.95 }], [{ u: 0.5, v: 0.95 }]], yeux: [{ x: 0.5, y: 0.5 }] }, explication: 'x' }
    const a = applyAssist(base, DEFAUTS)!
    expect(a.params.module).toBe(300); expect(a.params.largeur).toBe(DEFAUTS.largeur); expect(a.params.couleurs).toEqual(['#112233']); expect(a.params.deform).toBe('spirale')
    expect(a.params.creature.sym).toBe('glisse'); expect(crosses(a.params.creature)).toBe(false)
    expect(applyAssist({ ...base, creature: 'Tortue' }, DEFAUTS)!.params.creature).toEqual(CREATURES.Tortue)
    for (const x of [null, 'x', {}, { style: 'constructor' }]) expect(applyAssist(x, DEFAUTS)).toBeNull()
    expect(JSON.stringify(ASSIST_SCHEMA)).not.toMatch(/maxItems|minItems|maxLength|minimum|maximum/)
  })
  it('sans modèle : les mots désignent une planche qui existe', () => {
    for (const [t, style] of [['des tortues en spirale', 'creature'], ['un Labyrinthe bleu', 'labyrinthe'], ['pied-de-poule', 'poule'], ['des nœuds celtiques', 'hexagones'], ['escaliers', 'empilement']]) expect(localAssist(t, DEFAUTS)!.params.style, t).toBe(style)
    expect(localAssist('des tortues en spirale', DEFAUTS)!.params.deform).toBe('spirale'); expect(localAssist('bonjour', DEFAUTS)).toBeNull(); expect(PLANCHES.length).toBe(38)
  })
})
