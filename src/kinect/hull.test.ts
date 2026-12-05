import { describe, it, expect } from 'vitest'
import { FOCAL, cameraBasis, ringBasis, turnBasis, turnEnd, pickTurn, softMask, maskStats, makeView, carve, boundOf, reproject, tableHeight, reconstruct, dissent, revolve, mirror, yawFlip, elevationOf, SHAPES, type View } from './hull'
import { centralBlob, judge, fillHoles, steady, type Cut } from './segment'

// Vérité terrain : le vase des essais (200 mm de haut, section ovale 140 × 98 mm), en unités « distance de prise de
// vue = 1 » (55 cm), centré sur l'origine, pied à y = −H/2. Rouge en haut, bleu en bas.
const K = 1 / 0.55, H = 0.2 * K
const PROFILE: [number, number][] = [[0, 0.045], [0.03, 0.062], [0.075, 0.07], [0.125, 0.058], [0.16, 0.036], [0.18, 0.034], [0.2, 0.046]]
const radius = (y: number) => { const t = (y + H / 2) / K; if (t < 0 || t > 0.2) return 0; for (let i = 1; i < PROFILE.length; i++) if (t <= PROFILE[i][0]) { const [y0, r0] = PROFILE[i - 1], [y1, r1] = PROFILE[i]; return (r0 + (r1 - r0) * (t - y0) / (y1 - y0)) * K } return 0 }
const cloud = (flat: number) => { const p: number[] = [], s = 0.004; for (let y = -H / 2; y <= H / 2; y += s) for (let x = -0.14; x <= 0.14; x += s) for (let z = -0.14; z <= 0.14; z += s) { const r = radius(y); if (r > 0 && x * x + (z / flat) ** 2 <= r * r) p.push(x, y, z) } return p }
const POINTS = cloud(0.7), ROUND = cloud(1)   // le vase ovale des essais, et le même tourné (de révolution)

const ROUND_OR_OVAL = POINTS
let seed = 11
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a: number[]) => { const l = Math.hypot(...a); return a.map((v) => v / l) }

/** Une photo de synthèse : silhouette et couleurs, prise d'où l'on veut, visée approximative. */
function shot(azim: number, elev: number, dist = 1, aim = [0, 0, 0], W = 120, Hh = 160, POINTS = ROUND_OR_OVAL) {
  const e = elev * Math.PI / 180, P = [dist * Math.cos(e) * Math.cos(azim), dist * Math.sin(e), dist * Math.cos(e) * Math.sin(azim)]
  const f = unit([aim[0] - P[0], aim[1] - P[1], aim[2] - P[2]]), r = unit(cross(f, [0, 1, 0])), u = cross(r, f), L = Math.max(W, Hh)
  const bin = new Uint8Array(W * Hh), rgb = new Uint8Array(W * Hh * 4), depth = new Float32Array(W * Hh).fill(1e9)
  for (let i = 0; i < POINTS.length; i += 3) {
    const d = [POINTS[i] - P[0], POINTS[i + 1] - P[1], POINTS[i + 2] - P[2]], zc = d[0] * f[0] + d[1] * f[1] + d[2] * f[2]
    const px = Math.floor(W / 2 + FOCAL * L * (d[0] * r[0] + d[1] * r[1] + d[2] * r[2]) / zc), py = Math.floor(Hh / 2 - FOCAL * L * (d[0] * u[0] + d[1] * u[1] + d[2] * u[2]) / zc)
    {
      const X = px, Y = py
      if (X < 0 || Y < 0 || X >= W || Y >= Hh) continue
      const q = Y * W + X; bin[q] = 1
      if (zc < depth[q]) { depth[q] = zc; const top = POINTS[i + 1] > 0; rgb[q * 4] = top ? 220 : 30; rgb[q * 4 + 1] = 40; rgb[q * 4 + 2] = top ? 30 : 220; rgb[q * 4 + 3] = 255 }
    }
  }
  return makeView(bin, W, Hh, [...r, ...u, ...f], rgb, W, Hh)
}
const rings = (noise = 0): View[] => {
  const v: View[] = []
  for (const [n, elev] of [[16, 20], [8, 50]]) for (let i = 0; i < n; i++)
    v.push(shot(2 * Math.PI * (i + (elev === 50 ? 0.5 : 0)) / n + noise * 0.035 * rnd(), elev + noise * 3 * rnd(), 1 + noise * 0.08 * rnd(), [noise * 0.04 * rnd(), noise * 0.04 * rnd(), noise * 0.04 * rnd()]))
  return v
}
const size = (p: Float32Array) => { const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (let i = 0; i < p.length; i++) { lo[i % 3] = Math.min(lo[i % 3], p[i]); hi[i % 3] = Math.max(hi[i % 3], p[i]) } return { lo, hi, d: hi.map((h, i) => h - lo[i]) } }
const TRUE = [0.14 * K, H, 0.098 * K]

describe('silhouettes : prises de vue', () => {
  it('téléphone debout face au nord : la caméra du dos regarde devant, droite à droite, haut en haut', () => {
    const b = cameraBasis(0, 90, 0)
    ;[1, 0, 0, 0, 1, 0, 0, 0, -1].forEach((v, i) => expect(b[i]).toBeCloseTo(v, 6))
  })
  it('posé à plat écran vers le haut : la caméra regarde le sol', () => { const b = cameraBasis(30, 0, 0); expect(b[7]).toBeCloseTo(-1, 6) })
  it('en paysage, la droite de l’image suit l’écran, pas l’appareil', () => {
    const b = cameraBasis(0, 90, 0, 90)
    expect(b[1]).toBeCloseTo(-1, 6); expect(b[3]).toBeCloseTo(1, 6); expect(b[8]).toBeCloseTo(-1, 6)   // droite = bas de l'appareil, haut = son bord droit
  })
  it('repère toujours orthonormé et direct', () => {
    for (const b of [cameraBasis(40, 70, 15), cameraBasis(200, 110, -30, 270), ringBasis(3, 12, 25), ringBasis(5, 9, 40, -1)]) {
      const r = b.slice(0, 3), u = b.slice(3, 6), f = b.slice(6, 9), c = cross(r, u)
      expect(Math.hypot(...r)).toBeCloseTo(1, 6); expect(r[0] * u[0] + r[1] * u[1] + r[2] * u[2]).toBeCloseTo(0, 6)
      c.forEach((v, i) => expect(v).toBeCloseTo(-f[i], 6))
    }
  })
  it('tour régulier : la caméra regarde le centre, de plus haut que lui', () => { const b = ringBasis(0, 8, 30); expect(b[7]).toBeCloseTo(-0.5, 6); expect(b[6]).toBeLessThan(0) })
})

describe('silhouettes : contours', () => {
  it('adoucit sans déplacer : aire et centre gardés', () => {
    const w = 40, h = 30, bin = new Uint8Array(w * h)
    for (let y = 10; y < 20; y++) for (let x = 12; x < 28; x++) bin[y * w + x] = 1
    const st = maskStats(softMask(bin, w, h), w, h)
    expect(st.cx).toBeCloseTo(20, 1); expect(st.cy).toBeCloseTo(15, 1); expect(st.area).toBeCloseTo(160 / 1200, 1); expect(st.bottom).toBe(20); expect(st.cut).toBe(false)
  })
  it('signale un objet coupé par le bord de l’image, et une image vide', () => {
    const w = 40, h = 30, bin = new Uint8Array(w * h)
    for (let y = 0; y < h; y++) for (let x = 0; x < 15; x++) bin[y * w + x] = 1
    expect(maskStats(bin, w, h).cut).toBe(true)
    expect(maskStats(new Uint8Array(w * h), w, h).area).toBe(0)
  })
  it('nombre de vues qui peuvent se tromper', () => { expect(dissent(8, 0.05)).toBe(0); expect(dissent(24, 0.05)).toBe(1); expect(dissent(40, 0.05)).toBe(2); expect(dissent(400, 0.05)).toBe(3) })
})

describe('silhouettes : reconstruction du vase', () => {
  it('prises de vue exactes : dimensions à 6 %, table trouvée, couleurs à leur place', async () => {
    const views = rings(0), r = await reconstruct(views, { res: 64, tol: 0.05 })
    const { d, lo } = size(r.mesh.positions)
    expect(Math.abs(d[1] / TRUE[1] - 1)).toBeLessThan(0.06)
    expect(Math.abs(d[0] / TRUE[0] - 1)).toBeLessThan(0.08); expect(Math.abs(d[2] / TRUE[2] - 1)).toBeLessThan(0.1)
    expect(r.table).toBe(true); expect(Math.abs(lo[1] + H / 2)).toBeLessThan(0.02)           // pied à plat, à la hauteur de la table
    expect(r.coherence).toBeGreaterThan(0.85); expect(r.views).toBe(24)
    // rouge en haut, bleu en bas
    const p = r.mesh.positions, c = r.mesh.colors!
    let top = 0, bot = 0, nt = 0, nb = 0
    for (let i = 0; i < p.length / 3; i++) { if (p[i * 3 + 1] > H * 0.2) { top += c[i * 3] - c[i * 3 + 2]; nt++ } else if (p[i * 3 + 1] < -H * 0.2) { bot += c[i * 3 + 2] - c[i * 3]; nb++ } }
    expect(top / nt).toBeGreaterThan(0.3); expect(bot / nb).toBeGreaterThan(0.3)
    // faces vers l'extérieur
    const ix = r.mesh.indices; let vol = 0
    for (let t = 0; t < ix.length; t += 3) { const a = ix[t] * 3, b = ix[t + 1] * 3, cc = ix[t + 2] * 3; vol += p[a] * (p[b + 1] * p[cc + 2] - p[b + 2] * p[cc + 1]) + p[a + 1] * (p[b + 2] * p[cc] - p[b] * p[cc + 2]) + p[a + 2] * (p[b] * p[cc + 1] - p[b + 1] * p[cc]) }
    expect(vol / 6).toBeGreaterThan(0)
  }, 60_000)

  it('prises de vue imprécises (visée, distance, cap) : le recalage tient les dimensions à 12 %', async () => {
    seed = 11
    const views = rings(1), before = views.map((v) => ({ ...v }))
    const r = await reconstruct(views, { res: 64, tol: 0.05 }), { d } = size(r.mesh.positions)
    expect(Math.abs(d[1] / TRUE[1] - 1)).toBeLessThan(0.12); expect(Math.abs(d[0] / TRUE[0] - 1)).toBeLessThan(0.14)
    expect(r.coherence).toBeGreaterThan(0.8)
    // sans recalage, les mêmes vues s'accordent moins bien
    const b = boundOf(before), raw = reproject(before, carve(before, 48, b), 48, b).reduce((s, f) => s + f.iou, 0) / before.length
    expect(r.coherence).toBeGreaterThan(raw)
  }, 60_000)

  it('une seule hauteur de prise de vue : pas de table trouvée, et c’est dit', async () => {
    const views = Array.from({ length: 12 }, (_, i) => shot(2 * Math.PI * i / 12, 25))
    expect(tableHeight(views)).toBeNull()
    expect((await reconstruct(views, { res: 48, tol: 0.05 })).table).toBe(false)
  }, 60_000)

  it('refuse moins de quatre vues, et des silhouettes qui ne se recoupent pas', async () => {
    await expect(reconstruct(rings(0).slice(0, 3))).rejects.toThrow(/quatre/)
    const empty = Array.from({ length: 6 }, (_, i) => makeView(new Uint8Array(120 * 160), 120, 160, ringBasis(i, 6, 20)))
    await expect(reconstruct(empty, { res: 32, tol: 0.05 })).rejects.toThrow()
  }, 60_000)
})

describe('silhouettes : contrôle du détourage', () => {
  const W = 40, H = 60, paint = (boxes: number[][]) => { const b = new Uint8Array(W * H); for (const [x0, y0, x1, y1] of boxes) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) b[y * W + x] = 1; return b }
  it('ne garde que la tache du centre', () => {
    const out = centralBlob(paint([[15, 20, 25, 40], [0, 0, 4, 4]]), W, H)
    expect(out[30 * W + 20]).toBe(1); expect(out[1 * W + 1]).toBe(0)
    expect(out.reduce((s, v) => s + v, 0)).toBe(10 * 20)
    expect(centralBlob(new Uint8Array(W * H), W, H).some(Boolean)).toBe(false)
  })
  it('juge une silhouette vide, envahissante, coupée ou bonne', () => {
    expect(judge(new Uint8Array(W * H), W, H).flag).toBe('rien au centre')
    expect(judge(paint([[1, 1, W - 1, H - 1]]), W, H).flag).toBe('détourage raté')
    expect(judge(paint([[15, 30, 25, H]]), W, H).flag).toBe('objet coupé par le bord')
    expect(judge(paint([[15, 20, 25, 40]]), W, H).flag).toBe('')
  })
})

describe('silhouettes : ce que l’on sait de la forme remplace des photos', () => {
  it('le cap lu à l’envers est le même tour, fait dans l’autre sens ; la hauteur se lit sur la gravité', () => {
    for (const i of [0, 3, 7]) yawFlip(ringBasis(i, 12, 25, 1)).forEach((v, k) => expect(v).toBeCloseTo(ringBasis(i, 12, 25, -1)[k], 9))
    expect(elevationOf(ringBasis(5, 12, 25))).toBeCloseTo(25, 6)
    expect(SHAPES.map((x) => x.min)).toEqual([8, 4, 1])
  })
  it('objet de révolution : une seule photo de côté suffit', async () => {
    const one = [shot(0.4, 8, 1, [0, 0, 0], 120, 160, ROUND)], x = revolve(one, 36)
    expect(x.views.length).toBe(36); expect(new Set(x.owner)).toEqual(new Set([0]))
    const r = await reconstruct(x.views, { res: 64, tol: 0.05 }), { d } = size(r.mesh.positions)
    expect(d[0] / (0.14 * K)).toBeGreaterThan(0.93); expect(d[0] / (0.14 * K)).toBeLessThan(1.07)
    expect(d[2] / d[0]).toBeGreaterThan(0.97); expect(d[2] / d[0]).toBeLessThan(1.03)          // rond
    expect(d[1] / H).toBeGreaterThan(0.97); expect(d[1] / H).toBeLessThan(1.12)                  // dessous en léger cône : 8° de plongée
    expect(r.coherence).toBeGreaterThan(0.9)
  }, 60_000)
  it('une seule hauteur de prise de vue : le cône sous le pied et sur le dessus est retiré', async () => {
    // une photo à 25° de plongée, objet de révolution : sans correction la hauteur sortirait 20 % trop grande
    const r = await reconstruct(revolve([shot(1.1, 25, 1, [0, 0, 0], 120, 160, ROUND)], 36).views, { res: 96, tol: 0.05, color: false }), { d } = size(r.mesh.positions)
    expect(d[1] / H).toBeGreaterThan(0.93); expect(d[1] / H).toBeLessThan(1.07)
    expect(d[0] / (0.14 * K)).toBeGreaterThan(0.93); expect(d[0] / (0.14 * K)).toBeLessThan(1.07)
  }, 60_000)
  it('objet symétrique : un demi-tour vaut un tour', async () => {
    // six photos de la face (azimut 0) au dos, vase ovale : symétrique par rapport au plan qui contient la visée de face
    const half = Array.from({ length: 6 }, (_, i) => shot(Math.PI * i / 5, i % 2 ? 45 : 15)), x = mirror(half, half[0].f)
    expect(x.views.length).toBe(12); expect(x.owner).toEqual([0, 1, 2, 3, 4, 5, 0, 1, 2, 3, 4, 5])
    // la jumelle regarde depuis l'autre côté du plan : même hauteur, azimut opposé
    expect(x.views[7].f[1]).toBeCloseTo(half[1].f[1], 9); expect(x.views[7].f[2]).toBeCloseTo(-half[1].f[2], 9); expect(x.views[7].f[0]).toBeCloseTo(half[1].f[0], 9)
    const alone = await reconstruct(half.map((v) => ({ ...v })), { res: 48, tol: 0.05, color: false }), both = await reconstruct(x.views, { res: 48, tol: 0.05, color: false })
    const a = size(alone.mesh.positions).d, b = size(both.mesh.positions).d
    // avec les jumelles, la profondeur (z) est bornée des deux côtés : plus proche de la vérité que le demi-tour seul
    expect(Math.abs(b[2] / TRUE[2] - 1)).toBeLessThanOrEqual(Math.abs(a[2] / TRUE[2] - 1) + 0.01)
    expect(b[0] / TRUE[0]).toBeGreaterThan(0.9); expect(b[0] / TRUE[0]).toBeLessThan(1.12)
    expect(b[2] / TRUE[2]).toBeGreaterThan(0.9); expect(b[2] / TRUE[2]).toBeLessThan(1.15)
    expect(both.coherence).toBeGreaterThan(0.85)
    // photo « de face » prise du dessus : pas de plan de symétrie, rien n'est ajouté
    expect(mirror(half, [0, -1, 0]).views.length).toBe(6)
  }, 60_000)
})

describe('silhouettes : table tournante', () => {
  // écart à la première image au fil d'un tour : il monte, reste haut, puis retombe quand le sujet revient
  const film = (period: number, frames: number, noise = 1) => Array.from({ length: frames }, (_, i) => { const a = 2 * Math.PI * (i % period) / period; return i ? Math.max(0, 20 * Math.min(1, Math.min(a, 2 * Math.PI - a) / 0.5) + noise * rnd()) : 0 })
  it('le tour est refermé à l’image qui ressemble de nouveau à la première, pas avant', () => {
    for (let n = 10; n < 60; n++) expect(turnEnd(film(60, n))).toBeNull()
    expect(Math.abs(turnEnd(film(60, 64))! - 60)).toBeLessThanOrEqual(1)
    expect(Math.abs(turnEnd(film(150, 160, 2))! - 150)).toBeLessThanOrEqual(1)
  })
  it('la courbe hésite avant son creux (mesuré dans la page) : c’est le creux qui est rendu, pas l’hésitation', () => {
    const seen = [0, 4, 7.7, 11.2, 14.8, 17.6, 20.2, 22.4, 22.9, 23.5, 24.2, 24.5, 23.8, 23.3, 21.5, 18.9, 16.4, 14.3, 11.2, 8, 5.1, 4.4, 5.5, 5.3, 1.9, 2.5, 6.3, 9.9, 13.5]
    expect(turnEnd(seen.slice(0, 26))).toBeNull()
    expect(turnEnd(seen)).toBe(24)
    // autre film mesuré : un palier à 11,5 (20 % du maximum) une seconde avant le retour n'est pas la fin du tour
    const flat = [0, 6.1, 11.9, 15.1, 21.6, 28.4, 32.8, 35.9, 40.4, 41.5, 43.8, 45.1, 45.8, 46.5, 47, 47, 47.8, 49.1, 50.1, 50.8, 51.2, 51.3, 51.2, 51.3, 51, 51.3, 52.2, 52.4, 52.9, 51.5, 50, 47.9, 45.5, 43.6, 40.1, 35.3, 30.4, 24.1, 18.8, 14, 12.7, 11.5, 11.5, 11.7, 12, 12.2]
    expect(turnEnd(flat)).toBeNull()
    expect(turnEnd([...flat, 9, 4.2, 1.1, 5.8, 11, 15, 21])).toBe(flat.length + 2)
    // troisième film mesuré : palier à 8 quand le premier pas valait 6,1 ; le retour est à 0, quatre images plus loin
    const tail = [0, 6.1, 9.8, 14, 22, 31, 40, 47, 51, 52, 51, 48, 42, 35, 29.6, 23.5, 18.6, 13.3, 11.5, 8.9, 7.9, 8, 8.4, 8.6]
    expect(turnEnd(tail)).toBeNull()
    expect(turnEnd([...tail, 6.5, 3.1, 0.4, 4, 7, 9, 9])).toBe(tail.length + 2)
  })
  it('table à l’arrêt (rien que du bruit) : jamais de tour ; arrêt à la main : la fin, ou le meilleur retour s’il est net', () => {
    const still = Array.from({ length: 80 }, (_, i) => (i ? 1.5 + rnd() : 0))
    expect(turnEnd(still)).toBeNull()
    expect(turnEnd(still, true)).toBe(80)
    expect(turnEnd(film(60, 40), true)).toBe(40)                             // arrêté avant la fin du tour : tout le film
    expect(Math.abs(turnEnd(film(60, 62), true)! - 60)).toBeLessThanOrEqual(1) // arrêté juste après : l'image du retour
  })
  it('images gardées à intervalles de temps égaux, avec leur vraie part de tour', () => {
    const times = Array.from({ length: 101 }, (_, i) => 1000 + i * 200 + (i % 3) * 30)   // cadence irrégulière
    const { ids, turns } = pickTurn(times, 100, 36)
    expect(ids).toHaveLength(36); expect(ids[0]).toBe(0); expect(new Set(ids).size).toBe(36)
    turns.forEach((t, k) => { expect(Math.abs(t - k / 36)).toBeLessThan(0.006); expect(t).toBeCloseTo((times[ids[k]] - times[0]) / (times[100] - times[0]), 9) })
    expect(pickTurn([0, 100, 200], 3, 36).turns).toEqual([0, 1 / 3, 2 / 3])  // film court, arrêté sans image de retour
    expect(pickTurn([], 0, 36).ids).toEqual([])
  })
  it('le repère de l’appareil fixe, tourné autour de la verticale, garde sa hauteur et reste orthonormé', () => {
    const b0 = cameraBasis(40, 70, 8), b = turnBasis(b0, 1.3)
    expect(elevationOf(b)).toBeCloseTo(elevationOf(b0), 6); expect(b[4]).toBeCloseTo(b0[4], 6)
    const r = b.slice(0, 3), u = b.slice(3, 6), f = b.slice(6, 9)
    expect(Math.hypot(...f)).toBeCloseTo(1, 6); expect(cross(r, u).map((v, i) => v + f[i]).reduce((s, v) => s + Math.abs(v), 0)).toBeLessThan(1e-6)
  })
  it('un tour de table, sujet décentré de 3 cm sur le plateau : dimensions à 8 % (le recalage le ramène au centre)', async () => {
    // le sujet tourne devant l'appareil fixe = l'appareil tourne autour d'un sujet posé à 3 cm de l'axe
    const off = POINTS.map((v, i) => (i % 3 === 0 ? v + 0.03 * K : v)), n = 24
    const turn = () => Array.from({ length: n }, (_, i) => shot(2 * Math.PI * i / n, 25, 1, [0, 0, 0], 120, 160, off))
    const r = await reconstruct(turn(), { res: 64, tol: 0.05 }), d = size(r.mesh.positions).d
    d.forEach((v, i) => expect(Math.abs(v / TRUE[i] - 1)).toBeLessThan(0.08))
    expect(r.coherence).toBeGreaterThan(0.85)
  })
  it('décor appris d’une image à l’autre : le plateau pris avec le sujet dans quelques images est retiré, le sujet reste entier', () => {
    const W = 48, Hh = 64, n = 12, plate = (x: number, y: number) => y >= 44 && y < 54 && x >= 6 && x < 42
    const cuts: Cut[] = Array.from({ length: n }, (_, i) => {
      const half = 6 + 5 * Math.abs(Math.cos(Math.PI * i / n)), bin = new Uint8Array(W * Hh), rgb = new Uint8ClampedArray(W * Hh * 4)
      for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) {
        const q = y * W + x, obj = y >= 20 && y < 44 && Math.abs(x - 24) < half
        const c = obj ? [200 + ((x + i * 3) % 5) * 8, 150, 60] : plate(x, y) ? [245, 245, 245] : [40, 50, 70 + (x % 3)]
        rgb.set([...c, 255], q * 4); bin[q] = obj || (i % 4 === 1 && plate(x, y)) ? 1 : 0      // une image sur quatre avale le plateau
      }
      return { w: W, h: Hh, bin, cw: W, ch: Hh, rgb, ...judge(bin, W, Hh) }
    })
    const out = steady(cuts)
    out.forEach((c, i) => {
      const half = 6 + 5 * Math.abs(Math.cos(Math.PI * i / n))
      let wrong = 0
      for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) if (c.bin[y * W + x] !== (y >= 20 && y < 44 && Math.abs(x - 24) < half ? 1 : 0)) wrong++
      expect(wrong).toBe(0)
    })
    expect(cuts[1].bin[48 * W + 10]).toBe(1)                                   // les silhouettes d'origine ne sont pas modifiées
    expect(steady(cuts.slice(0, 4))).toHaveLength(4)                          // trop peu d'images pour apprendre un décor : rendues telles quelles
  })
  it('bouche les trous d’une silhouette sans toucher au dehors', () => {
    const w = 9, h = 9, bin = new Uint8Array(w * h)
    for (let y = 2; y < 7; y++) for (let x = 2; x < 7; x++) bin[y * w + x] = y === 4 && x === 4 ? 0 : 1
    const out = fillHoles(bin, w, h)
    expect(out[4 * w + 4]).toBe(1); expect(out[0]).toBe(0); expect(out.reduce((s, v) => s + v, 0)).toBe(25)
  })
})
