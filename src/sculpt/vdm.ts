/** Tampons en volume (VDM) : chaque point du motif porte trois déplacements, donc cornes et surplombs. */
import type { Vdm } from './clay'

export type VdmKind = 'corne' | 'crochet' | 'tentacule' | 'champignon' | 'perle' | 'ecaille' | 'image'
export const VDMS: { kind: VdmKind; label: string }[] = [{ kind: 'corne', label: 'Corne' }, { kind: 'crochet', label: 'Crochet' }, { kind: 'tentacule', label: 'Tentacule' }, { kind: 'champignon', label: 'Champignon' }, { kind: 'perle', label: 'Perle' }, { kind: 'ecaille', label: 'Écaille' }, { kind: 'image', label: 'Mon fichier' }]
/** Un disque tiré le long d'un chemin : au temps `t` (0 au bord, 1 au centre), son centre et son rayon. */
const PATHS: Record<Exclude<VdmKind, 'image'>, (t: number) => [number, number, number]> = {
  corne: (t) => [0.5 * t * t, 1.7 * t, (1 - t) ** 1.6],
  crochet: (t) => { const a = t * 3.6; return [0.55 * (1 - Math.cos(a)), 0.55 * Math.sin(a) + 0.9 * t, (1 - t) ** 1.35 * (1 - 0.45 * Math.min(1, t * 3))] },
  tentacule: (t) => [0.42 * Math.sin(t * 6.2) * t, 2.4 * t, (1 - t) ** 0.8 * (1 - 0.6 * Math.min(1, t * 4))],
  champignon: (t) => (t < 0.35 ? [0, 0.8 * (t / 0.35) ** 1.3, 1 - 0.74 * Math.min(1, t / 0.2) ** 0.7] : (() => { const a = ((t - 0.35) / 0.65) * Math.PI; return [0, 0.8 + (a < 1.1 ? -0.12 * Math.sin((a / 1.1) * Math.PI / 2) : -0.12 + 0.5 * Math.sin(((a - 1.1) / (Math.PI - 1.1)) * Math.PI / 2)), a < 1.1 ? 0.26 + 0.5 * (a / 1.1) : 0.76 * Math.cos(((a - 1.1) / (Math.PI - 1.1)) * Math.PI / 2)] as [number, number, number] })()),
  perle: (t) => { if (t < 0.25) return [0, 0.12 * (t / 0.25), 1 - 0.7 * (t / 0.25) ** 0.7]; const a = -1.0 + ((t - 0.25) / 0.75) * (Math.PI / 2 + 1.0); return [0, 0.12 + 0.55 * (Math.sin(a) + Math.sin(1)), 0.55 * Math.cos(a)] },
  ecaille: (t) => [-0.75 * t ** 1.4, 0.5 * Math.sin(t * Math.PI * 0.62), 1 - t],
}
const cache = new Map<VdmKind, Vdm>()
export function vdmOf(kind: VdmKind): Vdm | null {
  if (kind === 'image') return null
  const old = cache.get(kind); if (old) return old
  const n = 129, d = new Float32Array(n * n * 3), path = PATHS[kind]
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1, y = (j / (n - 1)) * 2 - 1, r = Math.hypot(x, y); if (r >= 1) continue
    const t = 1 - r, [s, h, q] = path(t), e = Math.min(1, t * 8), k = e * e * (3 - 2 * e), u = r > 1e-6 ? x / r : 0, v = r > 1e-6 ? y / r : 0, o = (i + j * n) * 3
    d[o] = (u * q - x) * k; d[o + 1] = (s + v * q - y) * k; d[o + 2] = h * k
  }
  const a = { w: n, h: n, d }; cache.set(kind, a); return a
}
/** Fichier .exr : rouge, vert, bleu = droite, haut, dehors (convention de ZBrush, Blender et Nomad). */
export function vdmFromPixels(w: number, h: number, data: ArrayLike<number>, channels: number): Vdm {
  if (channels < 3) throw new Error('il faut trois couches (rouge, vert, bleu)')
  const k = Math.max(1, Math.ceil(Math.max(w, h) / 512)), W = Math.floor(w / k), H = Math.floor(h / k), d = new Float32Array(W * H * 3); let top = 0
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) for (let q = 0; q < 3; q++) { const v = data[(i * k + j * k * w) * channels + q]; d[(i + j * W) * 3 + q] = Number.isFinite(v) ? v : 0; top = Math.max(top, Math.abs(Number.isFinite(v) ? v : 0)) }
  if (!(top > 0)) throw new Error('fichier vide')
  for (let i = 0; i < d.length; i++) d[i] *= 1.2 / top          // les échelles varient d'un logiciel à l'autre : le plus grand déplacement vaut 1,2 rayon
  return { w: W, h: H, d, square: true }
}
export async function vdmFromFile(f: Blob): Promise<Vdm> {
  const [{ EXRLoader }, { FloatType }] = await Promise.all([import('three/examples/jsm/loaders/EXRLoader.js'), import('three')]), e = new EXRLoader().setDataType(FloatType).parse(await f.arrayBuffer()) as unknown as { width: number; height: number; data: Float32Array }
  return vdmFromPixels(e.width, e.height, e.data, Math.round(e.data.length / (e.width * e.height)))
}
/** Vue de côté du motif, pour le choisir à l'œil. */
export function vdmThumb(a: Vdm, side = 64): string {
  const c = document.createElement('canvas'); c.width = c.height = side; const x = c.getContext('2d')!; x.fillStyle = '#26211d'; x.fillRect(0, 0, side, side); x.strokeStyle = 'rgba(255,190,130,0.55)'; x.lineWidth = 0.7
  const at = (i: number, j: number) => { const o = (i + j * a.w) * 3, u = (i / (a.w - 1)) * 2 - 1 + a.d[o], v = (j / (a.h - 1)) * 2 - 1 + a.d[o + 1], h = a.d[o + 2]; return [side * (0.42 + v * 0.27 + u * 0.1), side * (0.86 - h * 0.3 - u * 0.07)] }
  const s = Math.max(1, Math.floor(a.w / 20)); for (let i = 0; i < a.w; i += s) { x.beginPath(); for (let j = 0; j < a.h; j += 2) { const [p, q] = at(i, j); if (j) x.lineTo(p, q); else x.moveTo(p, q) } x.stroke() }
  for (let j = 0; j < a.h; j += s) { x.beginPath(); for (let i = 0; i < a.w; i += 2) { const [p, q] = at(i, j); if (i) x.lineTo(p, q); else x.moveTo(p, q) } x.stroke() }
  return c.toDataURL()
}
