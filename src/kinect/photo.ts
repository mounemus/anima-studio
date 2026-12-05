/**
 * Acquisition 3D — photogrammétrie : des photos prises au téléphone deviennent un objet 3D.
 * Le calcul lui-même (COLMAP : position des photos, profondeur, maillage) se fait dans le pont local
 * `bridge/photo/pont.mjs`. Ici, ce qui se calcule sans écran : le transport des photos du téléphone au PC,
 * la lecture de l'état du pont, et la mise en place du maillage (droit, recadré sur l'objet, à l'échelle).
 */
import * as THREE from 'three'
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js'
import type { Mesh } from './core'
import { compact, decimate, keepLargest, removeSupport } from './refine'
import type { Link } from '../remote/link'

// ───────── transport des photos (téléphone → PC) ─────────

/** Liaison lente (par le serveur) : la photo part réduite, en morceaux de texte de cette taille. */
export const SLOW_CHUNK = 12_000
const MAX_PHOTO = 40 * 1024 * 1024, MAX_PARTS = 400
const isImage = (b: Uint8Array) => (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) || (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47)

/**
 * Envoie une photo. Liaison directe ou relais : les octets tels quels, après une annonce `{ t: 'photo', n, size }`.
 * Sinon (secours par le serveur) : la version réduite rendue par `small`, en texte, `{ t: 'part', n, i, k, d }`.
 */
export async function sendPhoto(link: Link, n: number, blob: Blob, small: () => Promise<Blob>): Promise<'rapide' | 'lente'> {
  if (link.sendBin) {
    link.send({ t: 'photo', n, size: blob.size })
    if (await link.sendBin(await blob.arrayBuffer())) return 'rapide'
  }
  const u = new Uint8Array(await (await small()).arrayBuffer())
  let s = ''
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000))
  const b64 = btoa(s), k = Math.ceil(b64.length / SLOW_CHUNK)
  for (let i = 0; i < k; i++) link.send({ t: 'part', n, i, k, d: b64.slice(i * SLOW_CHUNK, (i + 1) * SLOW_CHUNK) })
  return 'lente'
}

/** Côté PC : recolle les photos reçues. Une photo incomplète est jetée dès que la suivante s'annonce. */
export function photoInbox(onPhoto: (n: number, photo: Blob) => void) {
  let bin: { n: number; size: number; got: number; parts: ArrayBuffer[] } | null = null
  let txt: { n: number; k: number; parts: string[] } | null = null
  const done = (n: number, bytes: Uint8Array) => { if (bytes.length > 3 && isImage(bytes)) onPhoto(n, new Blob([bytes as BlobPart], { type: bytes[0] === 0xff ? 'image/jpeg' : 'image/png' })) }
  const okN = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) < 10_000
  return {
    /** `true` si le message était pour nous. */
    msg(raw: string): boolean {
      let m: any
      try { m = JSON.parse(raw) } catch { return false }
      if (m?.t === 'photo') {
        bin = okN(m.n) && Number.isInteger(m.size) && m.size > 0 && m.size <= MAX_PHOTO ? { n: m.n, size: m.size, got: 0, parts: [] } : null
        return true
      }
      if (m?.t === 'part') {
        if (!okN(m.n) || !Number.isInteger(m.k) || m.k < 1 || m.k > MAX_PARTS || typeof m.d !== 'string' || m.d.length > SLOW_CHUNK) { txt = null; return true }
        if (m.i === 0) txt = { n: m.n, k: m.k, parts: [] }
        if (!txt || txt.n !== m.n || txt.k !== m.k || m.i !== txt.parts.length) { txt = null; return true }
        txt.parts.push(m.d)
        if (txt.parts.length === txt.k) {
          const t = txt; txt = null
          try { const s = atob(t.parts.join('')), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); done(t.n, u) } catch { /* texte abîmé : photo perdue */ }
        }
        return true
      }
      return false
    },
    bin(buf: ArrayBuffer) {
      if (!bin) return
      bin.parts.push(buf); bin.got += buf.byteLength
      if (bin.got < bin.size) return
      const b = bin; bin = null
      if (b.got !== b.size) return
      const u = new Uint8Array(b.size); let o = 0
      for (const p of b.parts) { u.set(new Uint8Array(p), o); o += p.byteLength }
      done(b.n, u)
    },
  }
}

// ───────── le pont local ─────────

export const PHOTO_BRIDGE = 'http://127.0.0.1:8188'
/** Position d'une photo selon COLMAP (repère du monde → repère de la caméra) : qw qx qy qz tx ty tz. */
export type Pose = [number, number, number, number, number, number, number]
export type Phase = 'attente' | 'calcul' | 'fini' | 'erreur'
export interface BridgeState { moteur: string; cuda: boolean; sim: boolean; photos: number; phase: Phase; etape: string; pct: number; note: string; poses: Pose[]; secondes: number }

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')
/** L'état rendu par le pont, borné. `null` si ce n'est pas lui qui répond. */
export function parseBridge(j: any): BridgeState | null {
  if (!j || j.pont !== 'photo') return null
  const phase: Phase = ['attente', 'calcul', 'fini', 'erreur'].includes(j.phase) ? j.phase : 'attente'
  const poses = (Array.isArray(j.poses) ? j.poses : []).filter((p: any) => Array.isArray(p) && p.length === 7 && p.every((x: any) => Number.isFinite(x))).slice(0, 1000) as Pose[]
  const num = (v: unknown, max: number) => (Number.isFinite(v) ? Math.max(0, Math.min(max, v as number)) : 0)
  return { moteur: text(j.moteur, 60), cuda: j.cuda === true, sim: j.sim === true, photos: Math.round(num(j.photos, 10_000)), phase, etape: text(j.etape, 80), pct: num(j.pct, 100), note: text(j.note, 240), poses, secondes: Math.round(num(j.secondes, 1e6)) }
}

// ───────── mise en place du maillage ─────────

/** Ce que les photos disent de la scène : le point que l'appareil visait, la verticale, et la distance de prise de vue. */
export interface Frame { centre: [number, number, number]; haut: [number, number, number]; distance: number }

/**
 * Le point visé est celui qui est le plus près de tous les axes de visée (moindres carrés) ; la verticale est la
 * moyenne des « hauts » des photos (un téléphone tenu normalement a le haut de l'image vers le ciel).
 * `null` avec moins de trois photos placées.
 */
export function frameFromPoses(poses: Pose[]): Frame | null {
  if (poses.length < 3) return null
  const C: number[][] = [], D: number[][] = [], up = [0, 0, 0]
  for (const [w0, x0, y0, z0, tx, ty, tz] of poses) {
    const n = Math.hypot(w0, x0, y0, z0) || 1, w = w0 / n, x = x0 / n, y = y0 / n, z = z0 / n
    const r0 = [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)]
    const r1 = [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)]
    const r2 = [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)]
    C.push([0, 1, 2].map((j) => -(r0[j] * tx + r1[j] * ty + r2[j] * tz)))   // centre de la caméra : −Rᵀt
    D.push(r2)                                                              // axe de visée dans le monde
    for (let j = 0; j < 3; j++) up[j] -= r1[j]                              // l'axe y de l'image pointe vers le bas
  }
  // Σ (I − d dᵀ) p = Σ (I − d dᵀ) c
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0]
  for (let i = 0; i < C.length; i++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    const m = (r === c ? 1 : 0) - D[i][r] * D[i][c]
    A[r][c] += m; b[r] += m * C[i][c]
  }
  const det3 = (m: number[][]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
  const det = det3(A)
  let centre: [number, number, number]
  if (Math.abs(det) > 1e-6 * C.length ** 3) centre = [0, 1, 2].map((k) => det3(A.map((row, r) => row.map((v, c) => (c === k ? b[r] : v)))) / det) as [number, number, number]
  else centre = [0, 1, 2].map((j) => C.reduce((s, c) => s + c[j], 0) / C.length) as [number, number, number]   // axes parallèles : pas de point visé
  const dist = C.map((c) => Math.hypot(c[0] - centre[0], c[1] - centre[1], c[2] - centre[2])).sort((p, q) => p - q)
  const ul = Math.hypot(up[0], up[1], up[2])
  return { centre, haut: ul > 1e-6 ? [up[0] / ul, up[1] / ul, up[2] / ul] : [0, 1, 0], distance: dist[dist.length >> 1] }
}

/** Réglages de la mise en place. `rayon` : ce qu'on garde autour du point visé, en part de la distance de prise de
 *  vue. `taille` : plus grande dimension réelle de l'objet, en mm (la photogrammétrie ne connaît pas l'échelle). */
export interface Placement { rayon: number; taille: number; support: boolean }
export const PLACEMENT: Placement = { rayon: 0.6, taille: 200, support: true }
/** Épaisseur prise pour la table, en part de la distance de prise de vue (2,75 mm à 55 cm). Mesuré avec COLMAP 4.2.1
 *  sur un objet d'essai : table bruitée de 0,1 mm, congé de 5 mm au pied de l'objet. À élargir si des miettes de table
 *  restent sur de vraies photos, à resserrer si le pied de l'objet est rogné. */
export const SUPPORT_TOL = 0.005
/** Au-delà, le maillage est allégé : la finition se fait dans le fil d'affichage. */
export const MAX_TRIS = 800_000

/**
 * Redresse le maillage (verticale des photos vers le haut), ne garde que ce qui entoure le point visé, retire la
 * table et les débris, puis met l'objet à sa taille réelle, centré à un mètre devant l'origine (là où l'atelier
 * regarde). Sans `frame` (photos non placées), le maillage est seulement centré et mis à l'échelle.
 */
export function placeScan(m: Mesh, frame: Frame | null, o: Placement): Mesh {
  let out: Mesh = { positions: Float32Array.from(m.positions), colors: m.colors, indices: m.indices }
  const p = out.positions, nv = p.length / 3
  if (frame) {
    const [ux, uy, uz] = frame.haut, [cx, cy, cz] = frame.centre
    // rotation qui amène la verticale des photos sur +y (Rodrigues ; verticale opposée : demi-tour autour de x)
    const vx = -uz, vz = ux, k = 1 / (1 + uy), flip = uy < -0.9999
    const r2 = (o.rayon * frame.distance) ** 2, inside = new Uint8Array(nv)
    for (let i = 0; i < nv; i++) {
      const x = p[i * 3] - cx, y = p[i * 3 + 1] - cy, z = p[i * 3 + 2] - cz
      inside[i] = x * x + y * y + z * z <= r2 ? 1 : 0
      if (flip) { p[i * 3] = x; p[i * 3 + 1] = -y; p[i * 3 + 2] = -z; continue }
      const ax = -vz * y, ay = vz * x - vx * z, az = vx * y                    // v × p, avec v = (vx, 0, vz)
      p[i * 3] = x + ax + k * (-vz * ay); p[i * 3 + 1] = y + ay + k * (vz * ax - vx * az); p[i * 3 + 2] = z + az + k * (vx * ay)
    }
    const keep = new Uint8Array(out.indices.length / 3)
    for (let t = 0; t < keep.length; t++) keep[t] = inside[out.indices[t * 3]] & inside[out.indices[t * 3 + 1]] & inside[out.indices[t * 3 + 2]]
    out = compact(out, keep)
  }
  if (o.support) out = removeSupport(out, 1, frame ? frame.distance * SUPPORT_TOL : undefined)
  out = decimate(keepLargest(out), MAX_TRIS)
  const q = out.positions, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < q.length; i++) { const d = i % 3; if (q[i] < lo[d]) lo[d] = q[i]; if (q[i] > hi[d]) hi[d] = q[i] }
  const size = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2])
  if (!out.indices.length || !(size > 0)) return { positions: new Float32Array(0), colors: null, indices: new Uint32Array(0) }
  const s = o.taille / 1000 / size
  for (let i = 0; i < q.length; i++) { const d = i % 3; q[i] = (q[i] - (lo[d] + hi[d]) / 2) * s + (d === 2 ? 1 : 0) }
  return out
}

/** Le fichier .ply du pont → maillage de l'atelier (couleurs de 0 à 1, telles qu'elles sont dans le fichier). */
export function plyToMesh(buf: ArrayBuffer): Mesh {
  const cm = THREE.ColorManagement.enabled
  THREE.ColorManagement.enabled = false   // sinon le chargeur convertit les couleurs, et l'atelier le referait
  let g: THREE.BufferGeometry
  try { g = new PLYLoader().parse(buf) } finally { THREE.ColorManagement.enabled = cm }
  const idx = g.getIndex(), pos = g.getAttribute('position'), col = g.getAttribute('color')
  if (!idx?.count || !pos) throw new Error('le pont a rendu un nuage de points, sans faces')
  return { positions: Float32Array.from(pos.array as ArrayLike<number>), colors: col ? Float32Array.from(col.array as ArrayLike<number>) : null, indices: Uint32Array.from(idx.array as ArrayLike<number>) }
}
