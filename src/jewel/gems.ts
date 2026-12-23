/** UbJewel — pierres : contours des tailles, maillage à facettes, poids estimé. Unités : mm, rondiste au plan z = 0, table vers +z. */
export type Taille = 'rond' | 'ovale' | 'poire' | 'marquise' | 'emeraude' | 'princesse' | 'coussin' | 'baguette' | 'coeur' | 'cabochon'
export const TAILLES: Record<Taille, { nom: string; n: number; ratio: number; pas?: boolean }> = {
  rond: { nom: 'Brillant rond', n: 32, ratio: 1 }, ovale: { nom: 'Ovale', n: 32, ratio: 1.35 }, poire: { nom: 'Poire', n: 32, ratio: 1.5 }, marquise: { nom: 'Marquise', n: 32, ratio: 2 },
  emeraude: { nom: 'Émeraude', n: 8, ratio: 1.35, pas: true }, princesse: { nom: 'Princesse', n: 4, ratio: 1, pas: true }, coussin: { nom: 'Coussin', n: 32, ratio: 1.1 }, baguette: { nom: 'Baguette', n: 4, ratio: 2.4, pas: true },
  coeur: { nom: 'Cœur', n: 36, ratio: 1 }, cabochon: { nom: 'Cabochon', n: 40, ratio: 1.2 },
}
/** Couleur, indice de réfraction et densité (valeurs gemmologiques courantes). */
export const GEMMES: Record<string, { nom: string; couleur: string; ior: number; densite: number; opaque?: boolean }> = {
  diamant: { nom: 'Diamant', couleur: '#f4f9ff', ior: 2.42, densite: 3.52 }, rubis: { nom: 'Rubis', couleur: '#d0103a', ior: 1.77, densite: 4.0 }, saphir: { nom: 'Saphir', couleur: '#1a43c8', ior: 1.77, densite: 4.0 },
  emeraude: { nom: 'Émeraude', couleur: '#0c9a5b', ior: 1.58, densite: 2.72 }, amethyste: { nom: 'Améthyste', couleur: '#8a3fd1', ior: 1.55, densite: 2.65 }, topaze: { nom: 'Topaze', couleur: '#6cc4ee', ior: 1.62, densite: 3.53 },
  zircone: { nom: 'Zircone', couleur: '#fbfbff', ior: 2.17, densite: 5.8 }, onyx: { nom: 'Onyx', couleur: '#0b0b0e', ior: 1.54, densite: 2.6, opaque: true }, turquoise: { nom: 'Turquoise', couleur: '#38b8b4', ior: 1.61, densite: 2.75, opaque: true },
  opale: { nom: 'Opale', couleur: '#dfe9ea', ior: 1.45, densite: 2.1, opaque: true }, perle: { nom: 'Perle', couleur: '#f3e9dc', ior: 1.6, densite: 2.7, opaque: true },
}

/** Contour [x, y, …] d'une pierre de largeur `d`, dans le sens direct, centré. */
export function outline(t: Taille, d: number): number[] {
  const { n, ratio } = TAILLES[t], o: number[] = [], sp = (v: number, e: number) => Math.sign(v) * Math.abs(v) ** e
  if (t === 'emeraude') { const a = 0.5, b = ratio / 2, c = 0.16; o.push(a, -b + c, a, b - c, a - c, b, -a + c, b, -a, b - c, -a, -b + c, -a + c, -b, a - c, -b) }
  else if (t === 'princesse' || t === 'baguette') { const b = ratio / 2; o.push(0.5, -b, 0.5, b, -0.5, b, -0.5, -b) }
  else for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n, c = Math.cos(a), s = Math.sin(a)
    if (t === 'poire') o.push(-s * Math.sin(a / 2) ** 1.15, c)
    else if (t === 'marquise') { const u = a / Math.PI, up = u < 1 ? 1 - 2 * u : 2 * u - 3; o.push((u < 1 ? -1 : 1) * (1 - Math.abs(up) ** 1.75), up) }
    else if (t === 'coussin') o.push(sp(c, 0.62), sp(s, 0.62))
    else if (t === 'coeur') o.push(16 * s ** 3 * -1, 13 * c - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a))
    else o.push(c, s)
  }
  let x0 = 9, x1 = -9, y0 = 99, y1 = -99
  for (let i = 0; i < o.length; i += 2) { x0 = Math.min(x0, o[i]); x1 = Math.max(x1, o[i]); y0 = Math.min(y0, o[i + 1]); y1 = Math.max(y1, o[i + 1]) }
  const kx = d / (x1 - x0), ky = (d * ratio) / (y1 - y0), out: number[] = []
  for (let i = 0; i < o.length; i += 2) out.push((o[i] - (x0 + x1) / 2) * kx, (o[i + 1] - (y0 + y1) / 2) * ky)
  return out
}

export const CULASSE = 0.43, COURONNE = 0.16                              // profondeurs en part de la largeur

/** Triangles de la pierre (positions à plat, non indexées : chaque facette garde son arête vive). */
export function gemMesh(t: Taille, d: number): number[] {
  const base = outline(t, d), n = base.length / 2, step = !!TAILLES[t].pas, pos: number[] = []
  const ring = (k: number, z: number, half: boolean) => { const r: number[][] = []; for (let i = 0; i < n; i++) { const j = (i + 1) % n, x = half ? (base[i * 2] + base[j * 2]) / 2 : base[i * 2], y = half ? (base[i * 2 + 1] + base[j * 2 + 1]) / 2 : base[i * 2 + 1]; r.push([x * k, y * k, z * d]) } return r }
  const rings = t === 'cabochon'
    ? [...[0.97, 0.88, 0.74, 0.55, 0.3].reverse().map((k) => ring(k, 0.02 + 0.4 * Math.sqrt(1 - k * k), false)), ring(1, 0.02, false), ring(1, -0.04, false), ring(0.9, -0.1, false)]
    : [ring(0.57, COURONNE, false), ring(0.8, 0.105, !step), ring(1, 0.015, false), ring(1, -0.015, false), ring(0.52, -0.225, !step)]
  const top = [0, 0, t === 'cabochon' ? (0.02 + 0.4) * d : COURONNE * d], bot = [0, 0, t === 'cabochon' ? -0.1 * d : -CULASSE * d]
  const tri = (a: number[], b: number[], c: number[]) => pos.push(...a, ...b, ...c)
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; tri(top, rings[0][i], rings[0][j]); tri(bot, rings[rings.length - 1][j], rings[rings.length - 1][i]) }
  for (let r = 0; r + 1 < rings.length; r++) {
    const A = rings[r], B = rings[r + 1], ha = !step && t !== 'cabochon' && (r === 1 || r === 4), hb = !step && t !== 'cabochon' && (r + 1 === 1 || r + 1 === 4)
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      if (hb && !ha) { tri(A[i], B[i], A[j]); tri(A[j], B[i], B[j]) }        // B décalé d'une demi-facette : étoiles et losanges
      else if (ha && !hb) { tri(A[i], B[i], B[j]); tri(A[i], B[j], A[j]) }
      else { tri(A[i], B[i], B[j]); tri(A[i], B[j], A[j]) }
    }
  }
  return pos
}

/** Poids estimé en carats, d'après les formules usuelles du brillant (0,0061 × d² × profondeur), corrigé de l'allongement et de la densité. */
export const carats = (t: Taille, d: number, gemme: string) => 0.0061 * d * d * (CULASSE + COURONNE + 0.03) * d * TAILLES[t].ratio * ((GEMMES[gemme]?.densite ?? 3.52) / 3.52)
