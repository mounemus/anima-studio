/**
 * Art islamique — muqarnas (voûte à stalactites) : des rangs de cellules en encorbellement, chacun en saillie
 * sur le précédent. Chaque rang va d'une ligne brisée (ou festonnée) à la suivante, décalée d'une demi-cellule,
 * en suivant un profil (facette verticale puis courbe) : là où une pointe du rang du dessus surplombe un creux
 * du rang du dessous, on obtient une niche. Quatre emplois : coupole, demi-coupole (niche de portail, mihrab),
 * trompe d'angle, corniche droite. Sortie : maillage en millimètres (z vers le haut), tracé en plan, mesures.
 * Modèle paramétrique : il ne reconstruit pas un plan historique cellule par cellule.
 */
export type MuqType = 'dome' | 'demi' | 'trompe' | 'corniche'
export type MuqWave = 'pointe' | 'arc' | 'lobe'
export type MuqProfile = 'quart' | 'ogive' | 'facette' | 'gradin'
export type MuqEnvelope = 'sphere' | 'ogive' | 'cone' | 'cloche'
export type MuqVolume = 'coque' | 'bloc' | 'noyau'

export interface MuqParams {
  type: MuqType
  cells: number        // cellules du premier rang sur toute l'ouverture
  tiers: number        // nombre de rangs
  rayon: number        // coupoles : rayon à la naissance ; corniche : saillie totale (mm)
  hauteur: number      // hauteur de l'ensemble des rangs (mm)
  longueur: number     // corniche : longueur (mm)
  silhouette: MuqEnvelope
  relief: number       // 0 à 1 : profondeur des cellules par rapport à la saillie du rang
  onde: MuqWave        // forme du bord d'un rang, vu en plan
  profil: MuqProfile   // coupe verticale d'une cellule
  facette: number      // part de la hauteur d'un rang qui reste verticale (0 à 0.7)
  alterne: boolean     // un rang sur deux décalé d'une demi-cellule
  reduction: boolean   // moitié moins de cellules quand elles deviennent trop étroites vers le sommet
  volume: MuqVolume    // coque : la surface seule ; bloc : la matière au-dessus (à tailler, imprimer) ; noyau : le vide (contre-moule)
  paroi: number        // épaisseur de matière autour du bloc (mm)
}
export const MUQ_DEFAULTS: MuqParams = { type: 'demi', cells: 12, tiers: 7, rayon: 900, hauteur: 1100, longueur: 2400, silhouette: 'sphere', relief: 0.85, onde: 'pointe', profil: 'quart', facette: 0.3, alterne: true, reduction: true, volume: 'coque', paroi: 60 }

export interface MuqMesh {
  positions: Float32Array
  indices: Uint32Array
  tier: Uint16Array          // par triangle : numéro du rang (le chapeau = nombre de rangs), 65535 pour les faces de fermeture
  plan: number[][]           // polylignes du tracé en plan, à plat [x0, y0, x1, y1, …]
  cellsPerTier: number[]
  section: number[]          // coupe au bord de l'ouverture, à plat [rayon ou saillie, hauteur, …], du bas vers le sommet
  stats: { cellules: number; surface: number; volume: number; hauteurRang: number; largeurCellule: number; hauteurTotale: number; triangles: number; ferme: boolean }
}

const SPAN: Record<MuqType, number> = { dome: 2 * Math.PI, demi: Math.PI, trompe: Math.PI / 2, corniche: 0 }
const RMIN = 0.1   // rayon laissé au dernier rang d'une coupole, fermé par un chapeau

const env = (k: MuqEnvelope, u: number) => 0.35 * u + 0.65 * (k === 'sphere' ? 1 - Math.sqrt(Math.max(0, 1 - u * u)) : k === 'ogive' ? u ** 1.6 : k === 'cloche' ? 0.5 - 0.5 * Math.cos(Math.PI * u) : u)
const frac = (x: number) => x - Math.floor(x)
/** 0 au creux, 1 à la pointe ; cassures aux demi-périodes. */
export const wave = (k: MuqWave, x: number) => { const f = frac(x); return k === 'pointe' ? 1 - Math.abs(2 * f - 1) : k === 'arc' ? 1 - Math.abs(Math.sin(Math.PI * (f - 0.5))) : Math.abs(Math.sin(Math.PI * f)) }

/** Coupe d'une cellule : points (avancée, montée) de (0, 0) à (1, 1). */
export function profile(k: MuqProfile, facette: number, n = 7): [number, number][] {
  const phi = k === 'gradin' ? 0 : Math.max(0, Math.min(0.7, facette)), out: [number, number][] = [[0, 0]]
  if (phi > 1e-3) out.push([0, phi])
  if (k === 'gradin') return [[0, 0], [0, 1], [1, 1]]
  for (let i = 1; i <= n; i++) {
    const c = i / n, a = Math.PI / 3
    const [f, g] = k === 'quart' ? [1 - Math.cos((c * Math.PI) / 2), Math.sin((c * Math.PI) / 2)] : k === 'ogive' ? [(1 - Math.cos(c * a)) / (1 - Math.cos(a)), Math.sin(c * a) / Math.sin(a)] : [c, c]
    out.push([f, phi + (1 - phi) * g])
  }
  return out
}

/** Met tous les triangles dans le même sens (de proche en proche), puis vers l'extérieur si le volume est fermé. */
function orient(pos: Float32Array, idx: Uint32Array): { closed: boolean; volume: number } {
  const nt = idx.length / 3, edges = new Map<number, number[]>(), nv = pos.length / 3
  const key = (a: number, b: number) => (a < b ? a * nv + b : b * nv + a)
  for (let t = 0; t < nt; t++) for (let e = 0; e < 3; e++) { const k = key(idx[t * 3 + e], idx[t * 3 + ((e + 1) % 3)]); const l = edges.get(k); if (l) l.push(t); else edges.set(k, [t]) }
  let closed = true
  for (const l of edges.values()) if (l.length !== 2) { closed = false; break }
  const done = new Uint8Array(nt)
  const has = (t: number, a: number, b: number) => { for (let e = 0; e < 3; e++) if (idx[t * 3 + e] === a && idx[t * 3 + ((e + 1) % 3)] === b) return true; return false }
  for (let s = 0; s < nt; s++) {
    if (done[s]) continue
    done[s] = 1
    for (const q = [s]; q.length;) {
      const t = q.pop()!
      for (let e = 0; e < 3; e++) {
        const a = idx[t * 3 + e], b = idx[t * 3 + ((e + 1) % 3)]
        for (const o of edges.get(key(a, b))!) { if (done[o]) continue; if (has(o, a, b)) { const x = idx[o * 3 + 1]; idx[o * 3 + 1] = idx[o * 3 + 2]; idx[o * 3 + 2] = x } done[o] = 1; q.push(o) }
      }
    }
  }
  let v = 0
  for (let t = 0; t < nt; t++) {
    const a = idx[t * 3] * 3, b = idx[t * 3 + 1] * 3, c = idx[t * 3 + 2] * 3
    v += pos[a] * (pos[b + 1] * pos[c + 2] - pos[b + 2] * pos[c + 1]) + pos[a + 1] * (pos[b + 2] * pos[c] - pos[b] * pos[c + 2]) + pos[a + 2] * (pos[b] * pos[c + 1] - pos[b + 1] * pos[c])
  }
  v /= 6
  if (closed && v < 0) { for (let t = 0; t < nt; t++) { const x = idx[t * 3 + 1]; idx[t * 3 + 1] = idx[t * 3 + 2]; idx[t * 3 + 2] = x } v = -v }
  return { closed, volume: closed ? v : 0 }
}

export function muqarnas(p: MuqParams): MuqMesh {
  const T = Math.max(1, Math.round(p.tiers)), span = SPAN[p.type], round = p.type !== 'corniche', full = p.type === 'dome'
  const minM = full ? 4 : p.type === 'demi' ? 2 : 1, M0 = Math.max(minM, Math.round(p.cells))
  const R = Math.max(1, p.rayon), H = Math.max(1, p.hauteur), L = Math.max(1, p.longueur), th = Math.max(1, p.paroi)
  const reach = round ? R * (1 - RMIN) : R
  const P = Array.from({ length: T + 1 }, (_, k) => reach * env(p.silhouette, k / T)), Z = P.map((_, k) => (H * k) / T)
  // Cellules par rang : on divise par deux quand elles sont devenues deux fois plus étroites qu'à la base.
  const M: number[] = [M0]
  for (let k = 1; k <= T; k++) {
    let m = M[k - 1]
    if (round && p.reduction) while (m % 2 === 0 && m / 2 >= minM && (R - P[k]) / m < (0.5 * R) / M0) m /= 2
    M.push(m)
  }
  const relief = Math.max(0, Math.min(1, p.relief))
  const depth = P.map((_, k) => (k === 0 ? 0 : relief * (k < T ? P[k + 1] - P[k] : Math.min(P[T] - P[T - 1], round ? 0.6 * (R - P[T]) : Infinity))))
  const phase = P.map((_, k) => (p.alterne && k % 2 ? 0.5 : 0))
  const ring = (k: number, s: number) => P[k] + depth[k] * wave(p.onde, M[k] * s + phase[k])

  const q = Math.max(2, Math.min(8, Math.round(96 / M0))), A = 2 * M0 * q, cols = full ? A : A + 1
  const place = (s: number, proj: number, z: number, out: number[]) => {
    if (round) { const r = R - proj, a = s * span; out.push(r * Math.cos(a), r * Math.sin(a), z) } else out.push(s * L, proj, z)
  }
  const prof = profile(p.profil, p.facette), pos: number[] = [], tri: number[] = [], tierOf: number[] = []
  // Rangées de la surface : pour chaque rang, les points de son profil (le dernier est le premier du rang suivant).
  const rows: number[][] = []
  const addRow = (fn: (s: number) => [number, number]) => { const row: number[] = []; for (let i = 0; i < cols; i++) { const [pr, z] = fn(i / A); row.push(pos.length / 3); place(i / A, pr, z, pos) } rows.push(row) }
  const rowTier: number[] = []
  for (let k = 0; k < T; k++) for (let j = 0; j < prof.length - 1; j++) { const [f, g] = prof[j]; rowTier.push(k); addRow((s) => { const a = ring(k, s); return [a + (ring(k + 1, s) - a) * f, Z[k] + (Z[k + 1] - Z[k]) * g] }) }
  rowTier.push(T); addRow((s) => [ring(T, s), Z[T]])
  let zTop = Z[T]
  if (round) {
    // Chapeau : du dernier rang jusqu'à l'axe, en un point.
    const capH = (H / T) * 0.8, cap = profile('quart', 0)
    for (let j = 1; j < cap.length - 1; j++) { const [f, g] = cap[j]; rowTier.push(T); addRow((s) => { const a = ring(T, s); return [a + (R - a) * f, Z[T] + capH * g] }) }
    zTop = Z[T] + capH
    const apex = pos.length / 3; pos.push(0, 0, zTop); rows.push(new Array(cols).fill(apex)); rowTier.push(T)
  }
  // Colonnes : la surface, puis les points qui ferment le volume.
  const single = (x: number, y: number, z: number) => { const i = pos.length / 3; pos.push(x, y, z); return new Array<number>(cols).fill(i) }
  const line = (proj: number, z: number) => { const row: number[] = []; for (let i = 0; i < cols; i++) { row.push(pos.length / 3); place(i / A, proj, z, pos) } return row }
  const extra: number[][] = []
  let pivot = -1
  if (p.volume === 'bloc') {
    if (round) extra.push(single(0, 0, zTop + th)); const top = round ? zTop + th : zTop
    extra.push(line(-th, top), line(-th, 0)); pivot = rows.length + extra.length - 2
  } else if (p.volume === 'noyau') {
    if (round) extra.push(single(0, 0, 0)); else extra.push(line(P[T] + depth[T] + th, zTop), line(P[T] + depth[T] + th, 0))
    pivot = rows.length + extra.length - 1
  }
  const all = [...rows, ...extra], n = all.length, cyc = p.volume !== 'coque'
  const push = (a: number, b: number, c: number, t: number) => { if (a !== b && b !== c && a !== c) { tri.push(a, b, c); tierOf.push(t) } }
  for (let i = 0; i < (full ? A : A); i++) {
    const i2 = full ? (i + 1) % A : i + 1
    for (let r = 0; r < (cyc ? n : n - 1); r++) {
      const r2 = (r + 1) % n, t = r < rows.length - 1 ? rowTier[r] : 65535
      push(all[r][i], all[r2][i], all[r2][i2], t); push(all[r][i], all[r2][i2], all[r][i2], t)
    }
  }
  if (cyc && !full) for (const i of [0, A]) for (let r = 0; r < n; r++) { const r2 = (r + 1) % n; if (r !== pivot && r2 !== pivot) push(all[pivot][i], all[r][i], all[r2][i], 65535) }

  const positions = new Float32Array(pos), indices = new Uint32Array(tri), tier = new Uint16Array(tierOf)
  const o = orient(positions, indices)
  let surface = 0
  for (let t = 0; t < tier.length; t++) {
    if (tier[t] === 65535) continue
    const a = indices[t * 3] * 3, b = indices[t * 3 + 1] * 3, c = indices[t * 3 + 2] * 3
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2]
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2]
    surface += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2
  }
  // Tracé en plan : le bord de chaque rang, et les arêtes qui relient les cassures de deux rangs voisins.
  const plan: number[][] = [], xy = (s: number, proj: number) => { const o3: number[] = []; place(s, proj, 0, o3); return [o3[0], o3[1]] }
  for (let k = 0; k <= T; k++) { const l: number[] = []; for (let i = 0; i <= A; i++) l.push(...xy(i / A, ring(k, i / A))); plan.push(l) }
  for (let k = 0; k < T; k++) {
    const stops = new Set<number>()
    for (const m of [M[k], M[k + 1]]) for (let i = 0; i <= 2 * m; i++) stops.add(Math.round((i / (2 * m)) * 1e6) / 1e6)
    for (const s of stops) if (s < 1 || !full) plan.push([...xy(s, ring(k, s)), ...xy(s, ring(k + 1, s))])
  }
  return {
    positions, indices, tier, plan, cellsPerTier: M.slice(0, T),
    section: rows.flatMap((r) => [round ? positions[r[0] * 3] : positions[r[0] * 3 + 1], positions[r[0] * 3 + 2]]),
    stats: {
      cellules: M.slice(0, T).reduce((a, b) => a + b, 0), surface, volume: o.volume, hauteurRang: H / T,
      largeurCellule: round ? (span * R) / M0 : L / M0, hauteurTotale: zTop, triangles: tier.length, ferme: o.closed,
    },
  }
}
