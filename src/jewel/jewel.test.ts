import { describe, it, expect } from 'vitest'
import { distanceMap, skeleton, crossings, alternate, compose, inkOf, bounds, type Trait } from './strokes'
import { DEFAUTS, planifier, sanitise, parseProjet, MAIN0, masse, prix, COUTS0, tailles, place, ellipse, calame, type Params, type Plan } from './model'
import { build, maille, section } from './solid'
import { outline, gemMesh, carats, TAILLES, type Taille } from './gems'
import { motif } from './motifs'
import { silhouette, faireRelief, emballer } from './relief'

/** Image d'essai : des traits épais (capsules) et des disques. */
function ink(w: number, h: number, caps: [number, number, number, number, number][], discs: [number, number, number][] = []) {
  const f = new Float32Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let on = false
    for (const [x0, y0, x1, y1, r] of caps) { const dx = x1 - x0, dy = y1 - y0, t = Math.min(1, Math.max(0, ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy))); if (Math.hypot(x - x0 - t * dx, y - y0 - t * dy) <= r) on = true }
    for (const [cx, cy, r] of discs) if (Math.hypot(x - cx, y - cy) <= r) on = true
    f[y * w + x] = on ? 1 : 0
  }
  return f
}
const ring = (w: number, h: number, cx: number, cy: number, R: number, r: number) => { const f = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (Math.abs(Math.hypot(x - cx, y - cy) - R) <= r) f[y * w + x] = 1; return f }
const X = () => skeleton(ink(240, 200, [[40, 30, 200, 170, 9], [40, 170, 200, 30, 9]]), 240, 200)
const projet = (p: Partial<Params> = {}) => ({ p: sanitise(p), m: MAIN0 })
const fait = (pl: Plan, cases = 3e5) => build(pl, maille(pl, cases))

describe('NŪR : de l’encre au trait', () => {
  it('la carte de distance est exacte', () => {
    const on = new Uint8Array(21 * 21); for (let y = 3; y < 18; y++) for (let x = 3; x < 18; x++) on[y * 21 + x] = 1
    const d = distanceMap(on, 21, 21)
    expect(d[10 * 21 + 10]).toBeCloseTo(8, 5); expect(d[3 * 21 + 3]).toBeCloseTo(1, 5); expect(d[0]).toBe(0)
  })
  it('un X donne deux traits qui se traversent, avec leur demi-largeur', () => {
    const ts = X()
    expect(ts.filter((t) => !t.point)).toHaveLength(2)
    for (const t of ts) { expect(t.closed).toBe(false); const mid = t.p[Math.floor(t.p.length / 6) * 3 + 2]; expect(mid).toBeGreaterThan(7); expect(mid).toBeLessThan(14); const b = bounds([t], false); expect(b.x1 - b.x0).toBeGreaterThan(140) }
    const cs = crossings(ts)
    expect(cs).toHaveLength(1); expect(Math.hypot(cs[0].x, cs[0].y)).toBeLessThan(4)
  })
  it('un anneau donne une boucle fermée, un disque un point, un T deux traits sans croisement', () => {
    const o = skeleton(ring(160, 160, 80, 80, 50, 7), 160, 160)
    expect(o).toHaveLength(1); expect(o[0].closed).toBe(true)
    const d = skeleton(ink(200, 120, [[30, 80, 170, 80, 8]], [[100, 30, 11]]), 200, 120)
    expect(d.filter((t) => t.point)).toHaveLength(1); expect(d.find((t) => t.point)!.p[2]).toBeCloseTo(11, 0); expect(d.filter((t) => !t.point)).toHaveLength(1)
    const t = skeleton(ink(200, 160, [[20, 30, 180, 30, 8], [100, 30, 100, 140, 8]]), 200, 160).filter((x) => !x.point)
    expect(t).toHaveLength(2); expect(crossings(t)).toHaveLength(0)
  })
  it('un trait droit n’a pas de barbes et une image vide ne casse rien', () => {
    expect(skeleton(ink(220, 80, [[30, 40, 190, 40, 14]]), 220, 80)).toHaveLength(1)
    expect(skeleton(new Float32Array(100), 10, 10)).toEqual([])
  })
  it('l’alternance dessus-dessous se tient sur un entrelacs', () => {
    // Trois cercles qui se chevauchent : six croisements, alternés sans conflit.
    const c = (cx: number, cy: number): Trait => { const p: number[] = []; for (let i = 0; i < 90; i++) p.push(cx + 10 * Math.cos(i / 90 * 2 * Math.PI), cy + 10 * Math.sin(i / 90 * 2 * Math.PI), 0.5); return { p, closed: true, el: 0 } }
    const ts = [c(0, 0), c(12, 0), c(6, 10)], cs = crossings(ts)
    expect(cs).toHaveLength(6); expect(alternate(cs, 3)).toBe(0)
    const ups = cs.filter((x) => x.a === 0 || x.b === 0).map((x) => (x.a === 0) === x.dessus)
    expect(ups.filter(Boolean)).toHaveLength(2)
  })
  it('compositions : le miroir double, le cercle répète, l’arc garde les traits', () => {
    const ts = X()
    expect(compose(ts, 'miroir', { n: 1, chev: 0, arc: 150, etire: 1 })).toHaveLength(4)
    expect(compose(ts, 'cercle', { n: 5, chev: 0.2, arc: 150, etire: 1 })).toHaveLength(10)
    const a = compose(ts, 'arc', { n: 1, chev: 0, arc: 180, etire: 1 }); expect(a).toHaveLength(2); for (const t of a) for (const v of t.p) expect(Number.isFinite(v)).toBe(true)
    expect(compose(ts, 'spirale', { n: 1, chev: 0, arc: 150, etire: 1 }).every((t) => t.p.every(Number.isFinite))).toBe(true)
  })
  it('lit l’encre d’une photo, claire sur sombre comme sombre sur clair', () => {
    const px = new Uint8ClampedArray(40 * 40 * 4).fill(255); for (let y = 15; y < 25; y++) for (let x = 5; x < 35; x++) { px[(y * 40 + x) * 4] = px[(y * 40 + x) * 4 + 1] = px[(y * 40 + x) * 4 + 2] = 20 }
    const a = inkOf(px, 40, 40); expect(a[20 * 40 + 20]).toBe(1); expect(a[0]).toBe(0)
    const inv = px.map((v, i) => (i % 4 === 3 ? 255 : 255 - v)), b = inkOf(inv, 40, 40); expect(b[20 * 40 + 20]).toBe(1); expect(b[0]).toBe(0)
  })
  it('le calame élargit le trait selon l’angle de la plume', () => {
    const h = calame(Array.from({ length: 30 }, (_, i) => ({ x: i, y: 0, f: 0.5 })), { largeur: 2, angle: 0, contraste: 0.8, lissage: 0.3, effile: 0 })!
    const v = calame(Array.from({ length: 30 }, (_, i) => ({ x: 0, y: i, f: 0.5 })), { largeur: 2, angle: 0, contraste: 0.8, lissage: 0.3, effile: 0 })!
    expect(v.p[47]).toBeGreaterThan(h.p[47] * 3)
  })
})

describe('le bijou', { timeout: 60000 }, () => {
  it('borne les réglages et refuse les noms piégés', () => {
    const p = sanitise({ taille: 9999, epaisseur: -4, bijou: '__proto__', metal: 'constructor', comp: 'cercle', texte: '<b>نور</b>', n: 3.6, pierre: 'toString' })
    expect(p.taille).toBe(120); expect(p.epaisseur).toBe(0.6); expect(p.bijou).toBe('pendentif'); expect(p.metal).toBe('or18'); expect(p.comp).toBe('cercle'); expect(p.texte).toBe('bنور/b'); expect(p.n).toBe(4); expect(p.pierre).toBe('rond')
    expect(parseProjet({ format: 'autre' })).toBeNull()
    const pr = parseProjet({ format: 'nur', p: { taille: 40 }, m: { edits: { 2: { dx: 99, s: 0 }, x: {} }, inverses: [1, -3, 'a'], libres: [{ p: [0, 0, 1, 5, 5] }, { p: [0, 0, 1, 2, 2, 1] }], touches: [{ op: 'fondre', x: 1 }, { op: 'gonfler', x: 1, y: 2, r: 900, f: 1 }] } })!
    expect(pr.p.taille).toBe(40); expect(pr.m.edits[2]).toMatchObject({ dx: 5, s: 0.2 }); expect(pr.m.inverses).toEqual([1]); expect(pr.m.libres).toHaveLength(1); expect(pr.m.touches).toEqual([{ op: 'gonfler', x: 1, y: 2, r: 60, f: 1, dx: 0, dy: 0 }])
  })
  it('masse, tailles de bague et prix de revient', () => {
    expect(masse(1000, 'or18')).toBeCloseTo(15.5, 5); expect(masse(263.56, 'argent')).toBeCloseTo(2.73, 2)
    expect(tailles(17.3).eu).toBeCloseTo(54.3, 1); expect(tailles(17.3).us).toBeCloseTo(7, 1)
    const r = prix({ ...COUTS0, gramme: 80, pertes: 10, pierre: 50, sertissage: 10, heures: 2, taux: 40, frais: 10, marge: 100 }, 3, 0, 2)
    expect(r.metal).toBeCloseTo(264, 5); expect(r.revient).toBeCloseTo((264 + 120 + 80) * 1.1, 5); expect(r.vente).toBeCloseTo(r.revient * 2, 5)
  })
  it('la surface d’un bracelet ovale garde les longueurs', () => {
    const e = ellipse(30, 24), S = { rond: true, a: 30, b: 24, C: e.C, galbe: 0, R: 30 }
    const a = place(S, 0, 0, 0), b = place(S, 10, 0, 0), c = place(S, e.C / 2, 0, 2)
    expect(a.o[2]).toBeCloseTo(24, 2); expect(a.az[2]).toBeCloseTo(1, 3); expect(c.o[2]).toBeCloseTo(-26, 1)
    let L = 0, prev = a.o; for (let i = 1; i <= 100; i++) { const q = place(S, i / 10, 0, 0).o; L += Math.hypot(q[0] - prev[0], q[2] - prev[2]); prev = q }
    expect(L).toBeCloseTo(10, 1); expect(b.o[0]).toBeGreaterThan(9)
  })
  it('les sections ont la bonne taille', () => {
    for (const s of ['ovale', 'fil', 'plat', 'bombe', 'arete'] as const) { expect(section(s, 0, 0, 1, s === 'fil' ? 1 : 0.6)).toBeLessThan(0); expect(section(s, 1.3, 0, 1, 0.6)).toBeGreaterThan(0); expect(section(s, 0, s === 'fil' ? -1.2 : -0.8, 1, 0.6)).toBeGreaterThan(0) }
    expect(section('bombe', 0, 0.59, 1, 0.6)).toBeLessThan(0); expect(section('bombe', 0.99, -0.59, 1, 0.6)).toBeLessThan(0)
  })
  it('pendentif tressé : une seule pièce fermée, le croisement en relief', () => {
    const pl = planifier(projet({ taille: 30, beliere: 'profil', tresse: 'tresse', leve: 0.8, epaisseur: 1.6 }), X())
    expect(pl.croix).toHaveLength(1); expect(pl.bel).toHaveLength(1)
    const z = pl.lettres.map((t) => Math.max(...t.p.filter((_, i) => i % 6 === 2)) + Math.min(...t.p.filter((_, i) => i % 6 === 2)))
    expect(Math.abs(z[0] - z[1])).toBeCloseTo(0.8, 1)
    const b = fait(pl)
    expect(b.stats.pieces).toBe(1); expect(b.stats.fermes).toBe(true); expect(b.stats.volume).toBeGreaterThan(40); expect(b.stats.volume).toBeLessThan(400)
    expect(b.stats.mince).toBeGreaterThan(0.5)
  })
  it('le volume d’un fil droit est celui du calcul', () => {
    const t: Trait = { p: [-10, 0, 1, 10, 0, 1], closed: false, el: 0 }
    const pl = planifier(projet({ taille: 22, section: 'fil', beliere: 'aucune', largeur: 1, contraste: 0, plancher: 0.4, adouci: 0 }), [t])
    const r = pl.lettres[0].p[3], L = 22 - 2 * r, v = Math.PI * r * r * L + (4 / 3) * Math.PI * r ** 3
    expect(fait(pl, 6e5).stats.volume / v).toBeGreaterThan(0.97); expect(fait(pl, 6e5).stats.volume / v).toBeLessThan(1.03)
  })
  it('un point détaché est relié par un pont, ou compté comme pièce séparée sans pont', () => {
    const src = skeleton(ink(200, 140, [[30, 100, 170, 100, 8]], [[100, 40, 10]]), 200, 140)
    const avec = planifier(projet({ points: false, beliere: 'aucune' }), src), sans = planifier(projet({ points: false, beliere: 'aucune', pont: 'aucun' }), src)
    expect(avec.ponts).toHaveLength(1); expect(fait(avec).stats.pieces).toBe(1)
    expect(sans.ponts).toHaveLength(0); const b = fait(sans); expect(b.stats.pieces).toBe(2); expect(b.piece.some((v) => v === 1)).toBe(true)
  })
  it('le point devient une pierre sertie, d’un seul tenant avec le mot', () => {
    const src = skeleton(ink(200, 140, [[30, 100, 170, 100, 8]], [[100, 40, 10]]), 200, 140)
    for (const serti of ['clos', 'griffes', 'grain', 'demi'] as const) {
      const pl = planifier(projet({ points: true, serti, beliere: 'aucune' }), src)
      expect(pl.pierres).toHaveLength(1)
      const b = fait(pl, 5e5); expect([serti, b.stats.pieces, b.stats.fermes]).toEqual([serti, 1, true]); expect(b.own.some((v) => v === 2)).toBe(true)
    }
  })
  it('bagues : anneau fin, ajouré, relief et gravé sortent d’une pièce au bon diamètre', () => {
    for (const support of ['anneau', 'ajoure', 'bandeau', 'grave'] as const) {
      const pl = planifier(projet({ bijou: 'bague', support, doigt: 17, corpsL: 7, corpsE: 1.5, couvre: 140, epaisseur: 1.4 }), X())
      const b = fait(pl, 6e5)
      expect([support, b.stats.pieces, b.stats.fermes]).toEqual([support, 1, true])
      let rmin = Infinity; for (let i = 0; i < b.pos.length; i += 3) rmin = Math.min(rmin, Math.hypot(b.pos[i], b.pos[i + 2]))
      expect(rmin).toBeGreaterThan(8.5 - 0.12); expect(rmin).toBeLessThan(8.5 + 0.25)
    }
  })
  it('anneau pavé, bracelet ouvert, médaillon à fond plein ou ajouré, boucles', () => {
    const pave = planifier(projet({ bijou: 'bague', support: 'bandeau', paves: 7, paveD: 1.5, corpsL: 3.2, corpsE: 1.6, couvre: 120, serti: 'grain' }), [])
    expect(pave.pierres).toHaveLength(7); expect(fait(pave, 6e5).stats.pieces).toBe(1)
    const br = planifier(projet({ bijou: 'bracelet', support: 'ajoure', poignet: 160, ovale: 0.8, ouverture: 28, corpsL: 16, couvre: 90, repet: 3 }), X())
    const bb = fait(br, 9e5); expect(bb.stats.pieces).toBe(1); expect(bb.stats.box[0]).toBeGreaterThan(50)
    for (const fond of ['plein', 'girih'] as const) { const m = planifier(projet({ cadre: 'cercle', fond, taille: 28 }), X()); expect(m.cadre).not.toBeNull(); const b = fait(m, 6e5); expect([fond, b.stats.pieces, b.stats.fermes]).toEqual([fond, 1, true]) }
    const bo = planifier(projet({ bijou: 'boucles', taille: 20 }), X()); expect(bo.copies).toBe(2); expect(bo.bel).toHaveLength(1)
    expect(planifier(projet({ bijou: 'collier', taille: 40 }), X()).bel).toHaveLength(2)
  })
  it('l’épaisseur mesurée suit l’épaisseur demandée', () => {
    const t: Trait = { p: [-12, 0, 1.2, 12, 0, 1.2], closed: false, el: 0 }
    for (const e of [0.8, 1.6]) { const pl = planifier(projet({ taille: 30, section: 'plat', epaisseur: e, modele: 0, beliere: 'aucune', plancher: 0.4, contraste: 0, largeur: 1 }), [t]); const b = fait(pl, 6e5); expect(b.stats.mince).toBeGreaterThan(e * 0.8); expect(b.stats.mince).toBeLessThan(e * 1.15) }
  })
})

describe('pierres', () => {
  it('chaque taille a un contour à la bonne largeur et un maillage fermé', () => {
    for (const t of Object.keys(TAILLES) as Taille[]) {
      const c = outline(t, 2); let x0 = 9, x1 = -9, y0 = 9, y1 = -9, a = 0
      for (let i = 0; i < c.length; i += 2) { x0 = Math.min(x0, c[i]); x1 = Math.max(x1, c[i]); y0 = Math.min(y0, c[i + 1]); y1 = Math.max(y1, c[i + 1]); const j = (i + 2) % c.length; a += c[i] * c[j + 1] - c[j] * c[i + 1] }
      expect([t, +(x1 - x0).toFixed(3)]).toEqual([t, 2]); expect(y1 - y0).toBeCloseTo(2 * TAILLES[t].ratio, 3); expect(a).toBeGreaterThan(0)
      const m = gemMesh(t, 2), e = new Map<string, number>(), k = (i: number) => `${m[i].toFixed(4)},${m[i + 1].toFixed(4)},${m[i + 2].toFixed(4)}`
      for (let i = 0; i < m.length; i += 9) for (let s = 0; s < 3; s++) { const p = k(i + s * 3), q = k(i + ((s + 1) % 3) * 3); if (p === q) continue; e.set(`${p}|${q}`, (e.get(`${p}|${q}`) ?? 0) + 1) }
      for (const [key, n] of e) { const [p, q] = key.split('|'); expect([t, n, e.get(`${q}|${p}`)]).toEqual([t, 1, 1]) }
    }
  })
  it('un brillant de 6,5 mm pèse environ un carat', () => { expect(carats('rond', 6.5, 'diamant')).toBeGreaterThan(0.9); expect(carats('rond', 6.5, 'diamant')).toBeLessThan(1.15) })
})

// ───────────── fabrication : sections, rail, encoches, charnière, fermoirs, moucharabieh ─────────────
import { echelle, planche } from './drawing'
import { poseDoigt, posePoignet, poseVisage, versCadre } from './fit'

describe('fabrication', () => {
  const mot = () => { const t: Trait[] = [{ p: [0, 0, 1, 6, 4, 1.1, 12, 0, 1, 18, -3, 1], closed: false, el: 0 }, { p: [22, 1, 0.9], closed: false, el: 1, point: true }]; return t }
  const faire = (o: Partial<Params>, cases = 4e5) => { const plan = planifier({ p: sanitise(o, DEFAUTS), m: MAIN0 }, mot()); return { plan, b: build(plan, maille(plan, cases), 0.8) } }

  it('les sections concave et asymétrique sont pleines au cœur et vides au-delà', () => {
    for (const s of ['concave', 'asym'] as const) { expect(section(s, 0, -0.4, 1, 0.6)).toBeLessThan(0); expect(section(s, 1.6, 0, 1, 0.6)).toBeGreaterThan(0); expect(section(s, 0, 1.2, 1, 0.6)).toBeGreaterThan(0) }
    expect(section('concave', 0, 0.5, 1, 0.6)).toBeGreaterThan(0)                    // la gorge est creusée dans le dessus
    expect(section('asym', 0.9, 0.2, 1, 0.6)).toBeLessThan(section('asym', -0.9, 0.2, 1, 0.6))   // le sommet est déporté
  })
  it('un ruban concave ou asymétrique donne une pièce fermée', () => {
    for (const s of ['concave', 'asym'] as const) { const { b } = faire({ section: s, points: false }); expect(b.stats.fermes).toBe(true); expect(b.stats.pieces).toBe(1) }
  }, 30000)
  it('serti rail : une file de pierres entre deux murs, une seule pièce', () => {
    const plan = planifier({ p: sanitise({ bijou: 'bague', support: 'bandeau', paves: 7, paveD: 1.6, serti: 'rail', couvre: 120, corpsL: 5, corpsE: 2, points: false }, DEFAUTS), m: MAIN0 }, []), b = build(plan, maille(plan, 6e5), 0.8)
    const s = plan.ops.filter((o) => o.k === 'siege')
    expect(s.length).toBe(7); expect(s.every((o) => o.k === 'siege' && o.serti === 'rail' && (o.pas ?? 0) > 1.6)).toBe(true)
    expect(b.stats.fermes).toBe(true); expect(b.stats.pieces).toBe(1)
  }, 30000)
  it('un rail sans file retombe en serti clos', () => {
    const { plan } = faire({ serti: 'rail', points: true })
    expect(plan.ops.some((o) => o.k === 'siege' && o.serti === 'rail')).toBe(false)
  })
  it('griffes : l’encoche retire du métal sans détacher la griffe', () => {
    const a = faire({ serti: 'griffes', pierreD: 3 }), s = a.plan.ops.find((o) => o.k === 'siege')
    expect(s && s.k === 'siege' && s.serti).toBe('griffes')
    expect(a.b.stats.fermes).toBe(true); expect(a.b.stats.pieces).toBe(1)
  }, 30000)
  it('bracelet à charnière : deux moitiés, ni plus ni moins', () => {
    const { plan, b } = faire({ bijou: 'bracelet', support: 'bandeau', fermoir: 'charniere', ouverture: 0, couvre: 120, corpsL: 12, corpsE: 2, poignet: 150, points: false }, 2.5e6)
    expect(plan.attendu).toBe(2); expect(plan.ops.filter((o) => o.k === 'charniere').length).toBe(2)
    expect(b.stats.fermes).toBe(true); expect(b.stats.pieces).toBe(2)
  }, 90000)
  it('charnière refusée sur un bracelet ouvert, avec une alerte', () => {
    const { plan } = faire({ bijou: 'bracelet', fermoir: 'charniere', ouverture: 20 })
    expect(plan.attendu).toBe(1); expect(plan.alertes.some((a) => a.includes('Charnière'))).toBe(true)
  })
  it('fermoirs : bâtonnet et anneau (2 pièces de plus), crochet (1 de plus)', () => {
    const a = faire({ fermoir: 'baton' }), c = faire({ fermoir: 'crochet' })
    expect(a.plan.attendu).toBe(3); expect(a.b.stats.pieces).toBe(3); expect(c.plan.attendu).toBe(2); expect(c.b.stats.pieces).toBe(2)
    expect(faire({ bijou: 'bague', fermoir: 'baton' }).plan.attendu).toBe(1)
  }, 40000)
  it('fond moucharabieh : un treillis à perles, soudé au cadre', () => {
    const { b } = faire({ cadre: 'cercle', fond: 'moucharabieh', module: 5, bande: 0.8 })
    expect(b.stats.fermes).toBe(true); expect(b.stats.pieces).toBe(1)
  }, 30000)
})

describe('essayage et mise en plan', () => {
  it('cadrage cover et miroir', () => {
    const f = versCadre(1280, 720, 640, 720, false), g = versCadre(1280, 720, 640, 720, true)
    expect(f({ x: 0.5, y: 0.5, z: 0 })).toEqual([320, -360, -0]); expect(f({ x: 0.5, y: 0, z: 0 })[1]).toBeCloseTo(0)
    expect(g({ x: 0.75, y: 0.5, z: 0 })[0]).toBeCloseTo(640 - f({ x: 0.75, y: 0.5, z: 0 })[0])
  })
  it('bague : axe le long du doigt, devant vers la caméra, échelle d’après la phalange', () => {
    const q = poseDoigt([100, -300, 0], [100, -200, 0], 17.3)
    expect(q.y).toEqual([0, 1, 0]); expect(q.z[2]).toBeCloseTo(1); expect(q.pos[1]).toBeCloseTo(-258); expect(q.s * 17.3).toBeCloseTo(42)
    const d = Math.hypot(...q.x); expect(d).toBeCloseTo(1); expect(q.x[0] * q.y[0] + q.x[1] * q.y[1] + q.x[2] * q.y[2]).toBeCloseTo(0)
    expect(poseDoigt([0, 0, 0], [0, 0, 50], 17).z).toEqual([0, 1, 0])               // doigt pointé vers la caméra : pas de division par zéro
  })
  it('bracelet et visage : repères orthonormés, échelles plausibles', () => {
    const b = posePoignet([0, -400, 0], [0, -300, 0], [-40, -300, 0], [40, -300, 0], 60)
    expect(b.y[1]).toBeCloseTo(-1); expect(b.s).toBeCloseTo((0.78 * 80) / 60); expect(b.pos[1]).toBeLessThan(-400)
    const v = poseVisage([0, 100, 0], [0, -100, 0], [-70, 0, 0], [70, 0, 0])
    expect(v.s).toBeCloseTo(1); expect(v.y).toEqual([0, 1, 0]); expect(v.z[2]).toBeCloseTo(1); expect(v.pos[1]).toBeCloseTo(-195); expect(v.x[0]).toBeCloseTo(1)
  })
  it('planche : SVG valide, échelle normalisée, cotes et nomenclature', () => {
    const vues = [{ nom: 'Face', url: 'data:image/png;base64,AAAA', w: 24, h: 20 }, { nom: 'Côté', url: 'data:image/png;base64,AAAA', w: 3, h: 20 }, { nom: 'Dessus', url: 'data:image/png;base64,AAAA', w: 24, h: 3 }]
    expect(echelle(vues)).toBe(3); expect(echelle([{ w: 200, h: 60 }, { w: 60, h: 60 }, { w: 200, h: 60 }])).toBe(0.25)
    const s = planche({ titre: 'Pendentif <نور>', sous: 'Or & argent', date: '2026-12-22', vues, cotes: [['Encombrement', '24 × 20 × 3']], nomenclature: [['1', 'Pendentif', 'Or 18 ct', '1']] })
    const doc = new DOMParser().parseFromString(s, 'image/svg+xml')
    expect(doc.querySelector('parsererror')).toBeNull(); expect(doc.querySelectorAll('image').length).toBe(3)
    expect(s).toContain('Échelle 3:1'); expect(s).toContain('24,0'); expect(s).toContain('&lt;نور&gt;'); expect(s).toContain('Or &amp; argent')
  })
})

describe('motifs génératifs et accessoires', () => {
  const P = (o: Partial<Params>) => ({ p: sanitise({ tresse: 'fusion', pont: 'organique', ...o }), m: MAIN0 })
  for (const source of ['cellules', 'veines', 'corail', 'labyrinthe', 'spirales', 'ondes'] as const) {
    it(`${source} : même graine, même dessin ; un pendentif d'une pièce`, () => {
      const o = { graine: 3, densite: 0.4, desordre: 0.3, aspect: 1, rond: false }, a = motif(source, o)
      expect(a.length).toBeGreaterThan(2)
      expect(motif(source, { ...o })).toEqual(a)
      expect(a.every((t) => t.p.length % 3 === 0 && t.p.every(Number.isFinite))).toBe(true)
      const plan = planifier(P({ source, graine: 3, taille: 36 }), []), b = build(plan, 0.32, 0)
      expect(b.stats.pieces).toBe(plan.attendu)
    }, 60000)
  }
  it('cellules sur une bague ajourée : une pièce', () => {
    const plan = planifier(P({ source: 'cellules', bijou: 'bague', support: 'ajoure', couvre: 340, corpsL: 9, densite: 0.3 }), []), b = build(plan, 0.22, 0)
    expect(b.stats.pieces).toBe(1)
  }, 60000)
  it('broche, boutons de manchette, peigne : sans bélière, une pièce, la paire comptée', () => {
    for (const bijou of ['broche', 'manchettes', 'peigne'] as const) {
      const plan = planifier(P({ source: 'cellules', bijou, taille: bijou === 'manchettes' ? 18 : 40, densite: bijou === 'manchettes' ? 0.1 : 0.4 }), [])
      expect(plan.bel.length).toBe(0)
      expect(plan.copies).toBe(bijou === 'manchettes' ? 2 : 1)
      expect(build(plan, 0.35, 0).stats.pieces).toBe(1)
    }
  }, 60000)
})

describe('bas-relief d’après image', () => {
  // Un disque clair sur fond sombre, plus clair au centre : la silhouette, puis un dôme.
  const w = 96, h = 80, px = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const r = Math.hypot(x - 48, y - 40), i = (y * w + x) * 4, v = r < 30 ? 255 - r * 5 : 12; px[i] = px[i + 1] = px[i + 2] = v; px[i + 3] = 255 }
  px.fill(12, (40 * w + 46) * 4, (40 * w + 49) * 4); for (let x = 46; x < 49; x++) px[(40 * w + x) * 4 + 3] = 255   // un reflet sombre au centre : rebouché
  const on = silhouette(px, w, h, 0.3), lum = Float32Array.from({ length: w * h }, (_, i) => px[i * 4] / 255), r = faireRelief(on, lum, w, h, { seuil: 0.3, lisse: 0.3, inverse: false })!
  it('silhouette recadrée, trous rebouchés, hauteurs étalées', () => {
    expect([r.w, r.h]).toEqual([59, 59])
    expect(r.g[29 * 59 + 29]).toBeGreaterThan(150)
    expect(r.g[0]).toBe(0)
    expect(faireRelief(new Uint8Array(w * h), null, w, h, { seuil: 0.3, lisse: 0, inverse: false })).toBeNull()
  })
  it('pendentif en relief : une pièce, haute du dos plus le relief, bélière posée', () => {
    const m = { ...MAIN0, relief: emballer('disque', r) }, plan = planifier({ p: sanitise({ source: 'image', taille: 30, epaisseur: 1.2, relief: 2, reliefBord: 0.6 }), m }, []), b = build(plan, 0.3, 0)
    expect(b.stats.pieces).toBe(1)
    expect(plan.bel.length).toBe(1)
    let z1 = -9; for (let i = 2; i < b.pos.length; i += 3) z1 = Math.max(z1, b.pos[i])
    expect(z1).toBeGreaterThan(2.0); expect(z1).toBeLessThan(2.75)
    expect(parseProjet(JSON.parse(JSON.stringify({ format: 'nur', p: DEFAUTS, m })))!.m.relief!.w).toBe(59)
    expect(parseProjet({ format: 'nur', p: DEFAUTS, m: { relief: { w: 9999, h: 4, d: '<x>' } } })!.m.relief).toBeNull()
  }, 60000)
})
