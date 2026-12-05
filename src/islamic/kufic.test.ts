import { describe, it, expect } from 'vitest'
import { compose, check, encode, decode, images, plot, between, resize, shift, invert, blank, readable, straight, outline, flood, fromLuminance, KUFIC_MAX, type KuficOpts, type Grid } from './kufic'

const o = (p: Partial<KuficOpts> = {}): KuficOpts => ({ disposition: 'ligne', hampe: 6, dent: 2, espace: 1, cadre: false, ...p })
const count = (g: Grid) => g.on.reduce((s, v) => s + v, 0)
const TEXTES = ['السلام', 'نور', 'جمال', 'علم', 'حب', 'الصبر مفتاح الفرج', 'بسم الله الرحمن الرحيم', 'حسب الله ونعم الوكيل', 'ابجد هوز حطي كلمن سعفص قرشت ثخذ ضظغ', 'لا إله إلا الله', 'هذه شمس ظهرت قبل ضحى']

describe('alphabet', () => {
  it('un alef seul : une hampe de la hauteur de la ligne', () => {
    const g = compose('ا', o({ hampe: 7 }))
    expect([g.cols, g.rows]).toEqual([1, 8]); expect(count(g)).toBe(8)
  })
  it('lam + alef : un seul signe en U', () => {
    const g = compose('لا', o())
    expect(g.cols).toBe(3); expect(check(g).morceaux).toBe(1); expect(count(g)).toBe(3 + 2 * 6)
  })
  it('les lettres liées font un seul morceau, les lettres qui ne se lient pas en font plusieurs', () => {
    expect(check(compose('سلم', o())).morceaux).toBe(1)
    expect(check(compose('ببب', o())).morceaux).toBe(1)
    expect(check(compose('دد', o())).morceaux).toBe(2)
    expect(check(compose('ورد', o())).morceaux).toBe(3)
  })
  it('aucun trait plus épais qu\'une case, quels que soient le texte, la hampe et les dents', () => {
    for (const t of TEXTES) for (const hampe of [4, 6, 9]) for (const dent of [1, 2, hampe]) for (const disposition of ['ligne', 'bloc', 'tournant'] as const) for (const cadre of [false, true]) {
      const g = compose(t, o({ hampe, dent, disposition, cadre, espace: 2 }))
      expect(check(g).pleins, `${t} · hampe ${hampe} · dent ${dent} · ${disposition}`).toHaveLength(0)
      expect(count(g)).toBeGreaterThan(0)
    }
  })
  it('voyelles et signes ignorés ; sans lettre arabe, une trame vide', () => {
    expect(encode(compose('بِسْمِ', o()))).toBe(encode(compose('بسم', o())))
    expect(count(compose('hello 123', o()))).toBe(0); expect(readable('hello')).toBe(0); expect(readable('نور')).toBe(3)
  })
  it('des dents plus hautes ajoutent de la matière sans changer la largeur', () => {
    const a = compose('بسم', o({ dent: 1 })), b = compose('بسم', o({ dent: 6 }))
    expect(b.cols).toBe(a.cols); expect(count(b)).toBeGreaterThan(count(a))
  })
})

describe('composition', () => {
  it('bloc : plus proche du carré que la ligne, et chaque ligne touche les deux bords', () => {
    const l = compose('بسم الله الرحمن الرحيم', o()), b = compose('بسم الله الرحمن الرحيم', o({ disposition: 'bloc' }))
    expect(Math.abs(b.cols - b.rows)).toBeLessThan(Math.abs(l.cols - l.rows))
    const col = (g: Grid, x: number) => { let s = 0; for (let y = 0; y < g.rows; y++) s += g.on[y * g.cols + x]; return s }
    expect(col(b, 0)).toBeGreaterThan(0); expect(col(b, b.cols - 1)).toBeGreaterThan(0)
    expect(count(b)).toBeGreaterThanOrEqual(count(l))          // les liaisons étirées ajoutent des cases, n'en retirent aucune
  })
  it('tournant : un carré inchangé par un quart de tour', () => {
    const g = compose('نور', o({ disposition: 'tournant' })), S = g.cols
    expect(g.rows).toBe(S)
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) expect(g.on[x * S + (S - 1 - y)]).toBe(g.on[y * S + x])
    expect(count(g)).toBe(4 * count(compose('نور', o())))
  })
  it('filet : une case pleine tout autour, une case vide derrière', () => {
    const a = compose('علم', o()), g = compose('علم', o({ cadre: true }))
    expect([g.cols, g.rows]).toEqual([a.cols + 4, a.rows + 4])
    for (let x = 0; x < g.cols; x++) { expect(g.on[x]).toBe(1); expect(g.on[(g.rows - 1) * g.cols + x]).toBe(1) }
    for (let x = 1; x < g.cols - 1; x++) expect(g.on[g.cols + x]).toBe(0)
    expect(check(g).pleins).toHaveLength(0)
  })
  it('un texte très long reste dans la limite de la trame', () => {
    const g = compose('الصبر مفتاح الفرج '.repeat(11), o())
    expect(g.cols).toBe(KUFIC_MAX); expect(g.rows).toBeLessThanOrEqual(KUFIC_MAX)
  })
  it('réglages hors bornes ou absurdes : bornés, sans erreur', () => {
    for (const p of [{ hampe: -5, dent: 99, espace: 0 }, { hampe: NaN, dent: NaN, espace: NaN }, { hampe: 1e9, dent: 1e9, espace: 1e9 }]) expect(count(compose('نور', o(p)))).toBeGreaterThan(0)
  })
})

describe('trame à la main', () => {
  it('la trame s\'écrit et se relit ; une chaîne de la mauvaise longueur est refusée', () => {
    const g = compose('جمال', o())
    expect(decode(g.cols, g.rows, encode(g))!.on).toEqual(g.on)
    expect(decode(3, 3, '0101')).toBeNull(); expect(decode(0, 3, '')).toBeNull()
  })
  it('symétries : nombre d\'images, et le quart de tour seulement sur une trame carrée', () => {
    expect(images(1, 2, 'aucune', 8, 6)).toHaveLength(1); expect(images(1, 2, 'h', 8, 6)).toContainEqual([6, 2]); expect(images(1, 2, 'v', 8, 6)).toContainEqual([1, 3])
    expect(images(1, 2, 'hv', 8, 6)).toHaveLength(4); expect(images(1, 2, 'demi', 8, 6)).toContainEqual([6, 3])
    expect(images(1, 2, 'quart', 8, 6)).toHaveLength(1)
    const g = blank(9, 9); plot(g, [[1, 2]], 1, 'quart')
    expect(count(g)).toBe(4)
    for (let y = 0; y < 9; y++) for (let x = 0; x < 9; x++) expect(g.on[x * 9 + (8 - y)]).toBe(g.on[y * 9 + x])
  })
  it('dessiner hors de la trame ne fait rien ; vider retire', () => {
    const g = blank(4, 4); plot(g, [[-1, 0], [4, 4], [2, 2]], 1, 'hv')
    expect(count(g)).toBe(4); plot(g, [[2, 2]], 0, 'hv'); expect(count(g)).toBe(0)
  })
  it('un geste rapide passe par toutes les cases entre deux points', () => {
    expect(between(0, 0, 4, 0)).toHaveLength(5); expect(between(2, 2, 2, 2)).toEqual([[2, 2]])
    const d = between(0, 0, 3, 6)
    expect(d[0]).toEqual([0, 0]); expect(d.at(-1)).toEqual([3, 6]); expect(d).toHaveLength(7)
  })
  it('agrandir puis rétrécir garde le dessin ; décaler le déplace ; inverser deux fois le rend', () => {
    const g = compose('حب', o()), big = resize(g, g.cols + 6, g.rows + 4)
    expect(count(big)).toBe(count(g)); expect(resize(big, g.cols, g.rows).on).toEqual(g.on)
    const s = shift(big, 2, 1)
    expect(count(s)).toBe(count(g)); expect(shift(s, -2, -1).on).toEqual(big.on)
    expect(invert(invert(g)).on).toEqual(g.on); expect(count(invert(g))).toBe(g.cols * g.rows - count(g))
  })
  it('la règle : un pâté de 2 × 2 et un blanc de 2 × 2 sont comptés', () => {
    const g = blank(4, 4); plot(g, [[0, 0], [1, 0], [0, 1], [1, 1]], 1, 'aucune')
    const c = check(g)
    expect(c.pleins).toEqual([0]); expect(c.vides.length).toBeGreaterThan(0); expect(c.cases).toBe(4); expect(c.morceaux).toBe(1)
  })
})

describe('outils de dessin', () => {
  it('trait droit : horizontal ou vertical, jamais oblique', () => {
    expect(straight(2, 3, 6, 4)).toEqual([[2, 3], [3, 3], [4, 3], [5, 3], [6, 3]])
    expect(straight(2, 3, 3, 7).every(([c]) => c === 2)).toBe(true); expect(straight(2, 3, 3, 7)).toHaveLength(5)
    expect(straight(4, 4, 4, 4)).toEqual([[4, 4]])
  })
  it("contour de rectangle : une case d'épaisseur, vide dedans", () => {
    const g = blank(8, 6); plot(g, outline(1, 1, 5, 4), 1, 'aucune')
    expect(check(g).cases).toBe(14); expect(g.on[2 * 8 + 3]).toBe(0); expect(check(g).pleins).toHaveLength(0)
  })
  it('pot : remplit la zone fermée, ou efface le trait touché, sans déborder', () => {
    const g = blank(8, 6); plot(g, outline(1, 1, 5, 4), 1, 'aucune')
    const plein = flood(g, 3, 2)
    expect(check(plein).cases).toBe(20); expect(plein.on[0]).toBe(0); expect(check(g).cases).toBe(14)      // la trame d'origine n'est pas touchée
    expect(check(flood(g, 1, 1)).cases).toBe(0)
    expect(check(flood(g, 0, 0)).cases).toBe(8 * 6 - 6)                                                     // le dehors : tout sauf le dedans
    expect(flood(g, -1, 9).on).toEqual(g.on)
  })
  it("image → trame : l'encre est la teinte la moins répandue, une image unie ne donne rien", () => {
    const lum = Float32Array.from({ length: 6 * 4 }, (_, i) => (i % 6 === 2 ? 0.1 : 0.95))
    expect(Array.from(fromLuminance(lum, 6, 4).on).filter(Boolean)).toHaveLength(4)
    expect(fromLuminance(lum.map((v) => 1 - v), 6, 4).on).toEqual(fromLuminance(lum, 6, 4).on)          // blanc sur noir : même dessin
    expect(check(fromLuminance(new Float32Array(24).fill(0.5), 6, 4)).cases).toBe(0)
  })
})
