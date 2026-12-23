/**
 * D'une image à un bas-relief : la silhouette (ce qui n'est pas le fond) et une carte de hauteurs, rangées dans une
 * petite grille d'octets (0 : vide ; 1 à 255 : hauteur). Le calcul est pur ; seule `lireImage` touche au navigateur.
 */
export const RELIEFS = { ia: 'Profondeur estimée par IA', clarte: 'Clair = haut', bombe: 'Bombé simple (silhouette seule)' } as const
export type ModeRelief = keyof typeof RELIEFS
export interface Relief { nom: string; w: number; h: number; d: string }       // d : la grille en base64
export interface ReliefO { seuil: number; lisse: number; inverse: boolean }    // seuil et lisse : 0 à 1
export const COTE = 256

const b64 = (u: Uint8Array) => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s) }
const vus = new Map<string, Uint8Array>()
export function grille(r: Relief): Uint8Array {
  let g = vus.get(r.d)
  if (!g) { const s = atob(r.d); g = new Uint8Array(r.w * r.h); for (let i = 0; i < g.length && i < s.length; i++) g[i] = s.charCodeAt(i); if (vus.size > 6) vus.clear(); vus.set(r.d, g) }
  return g
}

/** Le sujet : par la transparence si l'image en a, sinon par l'écart à la couleur du bord. La plus grande tache seule. */
export function silhouette(px: ArrayLike<number>, w: number, h: number, seuil: number): Uint8Array {
  const n = w * h, on = new Uint8Array(n)
  let clair = 0; for (let i = 0; i < n; i++) if (px[i * 4 + 3] < 128) clair++
  if (clair > n * 0.02) for (let i = 0; i < n; i++) on[i] = px[i * 4 + 3] >= 128 ? 1 : 0
  else {
    const bord: number[][] = [[], [], []]
    for (let x = 0; x < w; x++) for (const y of [0, 1, h - 2, h - 1]) for (let c = 0; c < 3; c++) bord[c].push(px[(y * w + x) * 4 + c])
    for (let y = 0; y < h; y++) for (const x of [0, 1, w - 2, w - 1]) for (let c = 0; c < 3; c++) bord[c].push(px[(y * w + x) * 4 + c])
    const fond = bord.map((v) => v.sort((a, b) => a - b)[v.length >> 1]), t = 14 + seuil * 110
    for (let i = 0; i < n; i++) on[i] = Math.hypot(px[i * 4] - fond[0], px[i * 4 + 1] - fond[1], px[i * 4 + 2] - fond[2]) > t ? 1 : 0
  }
  // La plus grande tache, puis ses trous de moins d'un demi pour cent rebouchés (reflets pris pour du fond).
  const tache = (val: number, garde: (aire: number, touche: boolean) => boolean, pose: number) => {
    const id = new Int32Array(n).fill(-1), pile: number[] = []; let best = -1, bestA = 0; const aires: number[] = [], bords: boolean[] = []
    for (let s = 0; s < n; s++) { if (on[s] !== val || id[s] >= 0) continue; const k = aires.length; let a = 0, t = false; id[s] = k; pile.push(s)
      while (pile.length) { const q = pile.pop()!, x = q % w, y = (q - x) / w; a++; if (!x || !y || x === w - 1 || y === h - 1) t = true
        if (x && on[q - 1] === val && id[q - 1] < 0) { id[q - 1] = k; pile.push(q - 1) } if (x < w - 1 && on[q + 1] === val && id[q + 1] < 0) { id[q + 1] = k; pile.push(q + 1) }
        if (y && on[q - w] === val && id[q - w] < 0) { id[q - w] = k; pile.push(q - w) } if (y < h - 1 && on[q + w] === val && id[q + w] < 0) { id[q + w] = k; pile.push(q + w) } }
      aires.push(a); bords.push(t); if (a > bestA) { bestA = a; best = k } }
    for (let i = 0; i < n; i++) if (on[i] === val && !garde(aires[id[i]], bords[id[i]]) && !(val === 1 && id[i] === best)) on[i] = pose
  }
  tache(1, () => false, 0)
  tache(0, (a, touche) => touche || a > n * 0.005, 1)
  return on
}

/** Silhouette et hauteurs (0 à 1, n'importe quelle échelle : elles sont étalées) → la grille, recadrée sur le sujet. */
export function faireRelief(on: Uint8Array, haut: ArrayLike<number> | null, w: number, h: number, o: ReliefO): { w: number; h: number; g: Uint8Array } | null {
  let x0 = w, y0 = h, x1 = -1, y1 = -1, aire = 0
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (on[y * w + x]) { aire++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
  if (aire < 60 || aire > w * h * 0.985) return null
  let z = new Float32Array(w * h)
  if (haut) {
    const v: number[] = []; for (let i = 0; i < z.length; i++) if (on[i]) v.push(haut[i])
    v.sort((a, b) => a - b); const lo = v[Math.floor(v.length * 0.02)], hi = v[Math.floor(v.length * 0.98)], e = hi - lo || 1
    for (let i = 0; i < z.length; i++) if (on[i]) { const t = Math.min(1, Math.max(0, (haut[i] - lo) / e)); z[i] = o.inverse ? 1 - t : t }
    // Lissage borné à la silhouette : le fond ne tire pas les bords vers le bas.
    for (let tour = Math.round(o.lisse * 6); tour > 0; tour--) { const q = new Float32Array(z.length); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (!on[i]) continue; let s = 0, c = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < w && Y < h && on[Y * w + X]) { s += z[Y * w + X]; c++ } } q[i] = s / c } z = q }
  }
  const W = x1 - x0 + 1, H = y1 - y0 + 1, g = new Uint8Array(W * H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y + y0) * w + x + x0; if (on[i]) g[y * W + x] = 1 + Math.round(z[i] * 254) }
  return { w: W, h: H, g }
}
export const emballer = (nom: string, r: { w: number; h: number; g: Uint8Array }): Relief => ({ nom: nom.slice(0, 80), w: r.w, h: r.h, d: b64(r.g) })

/** L'image choisie → son relief. La profondeur par IA tourne sur l'appareil ; si elle échoue, la clarté la remplace et `note` le dit. */
export async function lireImage(f: Blob, nom: string, mode: ModeRelief, o: ReliefO): Promise<{ relief: Relief; note: string } | null> {
  const bmp = await createImageBitmap(f), k = Math.min(1, COTE / Math.max(bmp.width, bmp.height)), w = Math.max(8, Math.round(bmp.width * k)), h = Math.max(8, Math.round(bmp.height * k))
  const c = document.createElement('canvas'); c.width = w; c.height = h
  const ctx = c.getContext('2d', { willReadFrequently: true })!; ctx.drawImage(bmp, 0, 0, w, h); bmp.close()
  const px = ctx.getImageData(0, 0, w, h).data, on = silhouette(px, w, h, o.seuil)
  let haut: Float32Array | null = null, note = 'silhouette bombée'
  if (mode !== 'bombe') {
    haut = new Float32Array(w * h); note = 'relief d’après la clarté'
    for (let i = 0; i < haut.length; i++) haut[i] = (0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]) / 255
    if (mode === 'ia') try {
      const { depthOf, depthEngine } = await import('../kinect/depth'), m = await depthOf(f, { x0: 0, y0: 0, x1: 1, y1: 1 })
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const u = ((x + 0.5) / w - m.x0) / (m.x1 - m.x0), v = ((y + 0.5) / h - m.y0) / (m.y1 - m.y0); haut[y * w + x] = m.d[Math.min(m.h - 1, Math.max(0, Math.floor(v * m.h))) * m.w + Math.min(m.w - 1, Math.max(0, Math.floor(u * m.w)))] }
      note = `profondeur estimée par IA (${await depthEngine()})`
    } catch (e) { note = `modèle de profondeur indisponible (${String((e as Error)?.message ?? e).slice(0, 60)}) : relief d’après la clarté` }
  }
  const r = faireRelief(on, haut, w, h, o)
  return r ? { relief: emballer(nom, r), note } : null
}
