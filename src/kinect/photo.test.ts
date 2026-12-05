import { describe, it, expect } from 'vitest'
import { frameFromPoses, placeScan, plyToMesh, photoInbox, sendPhoto, parseBridge, PLACEMENT, SLOW_CHUNK, type Pose } from './photo'
import type { Mesh } from './core'
import type { Link } from '../remote/link'

const norm = (a: number[]) => { const l = Math.hypot(...a); return a.map((x) => x / l) }
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
/** Pose COLMAP d'un appareil en C qui vise `at`, le haut de l'image vers `up`. */
function lookAt(C: number[], at: number[], up: number[]): Pose {
  const fw = norm(at.map((v, i) => v - C[i])), right = norm(cross(fw, up)), down = cross(fw, right), m = [right, down, fw]
  const t = m.map((r) => -(r[0] * C[0] + r[1] * C[1] + r[2] * C[2]))
  const w = Math.sqrt(Math.max(0, 1 + m[0][0] + m[1][1] + m[2][2])) / 2
  // toutes les poses d'essai ont w loin de zéro
  return [w, (m[2][1] - m[1][2]) / (4 * w), (m[0][2] - m[2][0]) / (4 * w), (m[1][0] - m[0][1]) / (4 * w), t[0], t[1], t[2]]
}
/** Tour de photos autour de `o`, verticale = z. */
const ring = (o: number[], r: number, h: number, n = 12) => Array.from({ length: n }, (_, k) => { const a = 0.3 + (k / n) * 2 * Math.PI; return lookAt([o[0] + r * Math.cos(a), o[1] + r * Math.sin(a), o[2] + h], o, [0, 0, 1]) })

/** Une boîte (2 × 1 × 4, la plus longue selon z) posée sur une grande table fine, verticale = z. */
function boxOnTable(o: number[]): Mesh {
  const pos: number[] = [], idx: number[] = [], col: number[] = []
  const grid = (n: number, at: (u: number, v: number) => number[], c: number[]) => {
    const b = pos.length / 3
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { pos.push(...at(i / n, j / n)); col.push(...c) }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = b + j * (n + 1) + i; idx.push(a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1) }
  }
  const [x, y, z] = o
  grid(8, (u, v) => [x - 1 + 2 * u, y - 0.5, z + 4 * v], [1, 0, 0]); grid(8, (u, v) => [x - 1 + 2 * u, y + 0.5, z + 4 * v], [1, 0, 0])
  grid(8, (u, v) => [x - 1, y - 0.5 + u, z + 4 * v], [1, 0, 0]); grid(8, (u, v) => [x + 1, y - 0.5 + u, z + 4 * v], [1, 0, 0])
  grid(8, (u, v) => [x - 1 + 2 * u, y - 0.5 + v, z + 4], [0, 0, 1])
  grid(60, (u, v) => [x - 30 + 60 * u, y - 30 + 60 * v, z - 0.2], [0.5, 0.5, 0.5])   // la table, détachée de la boîte
  return { positions: new Float32Array(pos), colors: new Float32Array(col), indices: new Uint32Array(idx) }
}

describe('photogrammétrie : cadre tiré des photos', () => {
  it('retrouve le point visé, la verticale et la distance', () => {
    const o = [5, -2, 1], f = frameFromPoses([...ring(o, 3, 1), ...ring(o, 3, 2.5)])!
    for (let i = 0; i < 3; i++) expect(f.centre[i]).toBeCloseTo(o[i], 4)
    expect(f.haut[2]).toBeGreaterThan(0.999)
    expect(f.distance).toBeGreaterThan(3.1); expect(f.distance).toBeLessThan(4)
  })
  it('ne dit rien avec moins de trois photos', () => expect(frameFromPoses(ring([0, 0, 0], 2, 1, 2))).toBeNull())
  it('des axes parallèles ne font pas exploser le calcul', () => {
    const f = frameFromPoses([0, 1, 2].map((k) => lookAt([k, 0, 0], [k, 5, 0], [0, 0, 1])))!
    expect(f.centre.every(Number.isFinite)).toBe(true); expect(Number.isFinite(f.distance)).toBe(true)
  })
})

describe('photogrammétrie : mise en place du maillage', () => {
  const o = [5, -2, 1], frame = frameFromPoses(ring([o[0], o[1], o[2] + 2], 14, 6))!
  it('redresse, recadre, retire la table et met à l’échelle', () => {
    const m = placeScan(boxOnTable(o), frame, { rayon: 0.6, taille: 400, support: true })
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < m.positions.length; i++) { lo[i % 3] = Math.min(lo[i % 3], m.positions[i]); hi[i % 3] = Math.max(hi[i % 3], m.positions[i]) }
    expect(hi[1] - lo[1]).toBeCloseTo(0.4, 3)                       // la longueur de la boîte (4) est debout, et fait 400 mm
    // la boîte est deux fois moins large que haute ; le retrait de la table lui mange au plus une rangée du bas
    const wide = Math.max(hi[0] - lo[0], hi[2] - lo[2]); expect(wide).toBeGreaterThan(0.19); expect(wide).toBeLessThan(0.21)   // 0,229 avec la tolérance du Kinect : le pied était rogné
    expect((lo[2] + hi[2]) / 2).toBeCloseTo(1, 5); expect((lo[0] + hi[0]) / 2).toBeCloseTo(0, 5)
    // le dessus de la boîte (bleu) est en haut ; plus de gris : la table est partie
    let blueTop = false
    for (let v = 0; v < m.positions.length / 3; v++) { if (m.colors![v * 3 + 2] === 1) { blueTop = true; expect(m.positions[v * 3 + 1]).toBeCloseTo(hi[1], 4) }; expect(m.colors![v * 3 + 1]).toBe(0) }
    expect(blueTop).toBe(true)
  })
  it('garde la main droite (pas de miroir)', () => {
    // trois points (1,0,0), (0,1,0), (0,0,1) autour de l'origine : leur volume orienté garde son signe
    const tri: Mesh = { positions: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]), colors: null, indices: new Uint32Array([0, 1, 2]) }
    const f = { centre: [0, 0, 0] as [number, number, number], haut: norm([0.3, 0.2, 0.9]) as [number, number, number], distance: 10 }
    const p = placeScan(tri, f, { rayon: 1, taille: 1000, support: false }).positions
    const a = [p[3] - p[0], p[4] - p[1], p[5] - p[2]], b = [p[6] - p[0], p[7] - p[1], p[8] - p[2]], n = cross(a, b)
    const c = [(p[0] + p[3] + p[6]) / 3, (p[1] + p[4] + p[7]) / 3, (p[2] + p[5] + p[8]) / 3 - 1]
    // la normale du triangle d'origine (1,1,1) tournée doit rester du côté de l'ancien « haut » : on vérifie par l'angle avec y
    expect(Math.hypot(...n)).toBeGreaterThan(0)
    expect(n[1] / Math.hypot(...n)).toBeCloseTo((0.3 + 0.2 + 0.9) / Math.sqrt(3) / Math.hypot(0.3, 0.2, 0.9), 4)
    expect(c.every(Number.isFinite)).toBe(true)
  })
  it('rien dans le rayon : maillage vide, sans erreur', () => {
    const far = { ...frame, centre: [500, 500, 500] as [number, number, number] }
    expect(placeScan(boxOnTable(o), far, PLACEMENT).indices.length).toBe(0)
  })
  it('sans cadre : seulement centré et mis à l’échelle', () => {
    const m = placeScan(boxOnTable(o), null, { rayon: 0.6, taille: 600, support: true })
    expect(m.indices.length).toBeGreaterThan(0)
  })
})

describe('photogrammétrie : fichier du pont', () => {
  it('lit un .ply binaire à sommets colorés, couleurs inchangées', () => {
    const head = new TextEncoder().encode('ply\nformat binary_little_endian 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nelement face 1\nproperty list uchar int vertex_indices\nend_header\n')
    const body = new DataView(new ArrayBuffer(3 * 15 + 13)), xyz = [0, 0, 0, 1, 0, 0, 0, 2, 0], rgb = [255, 0, 0, 0, 128, 0, 0, 0, 51]
    for (let v = 0; v < 3; v++) for (let d = 0; d < 3; d++) { body.setFloat32(v * 15 + d * 4, xyz[v * 3 + d], true); body.setUint8(v * 15 + 12 + d, rgb[v * 3 + d]) }
    body.setUint8(45, 3); [0, 1, 2].forEach((i) => body.setInt32(46 + i * 4, i, true))
    const buf = new Uint8Array(head.length + body.byteLength); buf.set(head); buf.set(new Uint8Array(body.buffer), head.length)
    const m = plyToMesh(buf.buffer)
    expect([...m.indices]).toEqual([0, 1, 2]); expect(m.positions[7]).toBe(2)
    expect(m.colors![0]).toBe(1); expect(m.colors![4]).toBeCloseTo(128 / 255, 5); expect(m.colors![8]).toBeCloseTo(0.2, 5)
  })
  it('refuse un nuage de points', () => {
    const txt = 'ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nproperty float y\nproperty float z\nend_header\n0 0 0\n'
    expect(() => plyToMesh(new TextEncoder().encode(txt).buffer as ArrayBuffer)).toThrow()
  })
  it('borne l’état du pont', () => {
    expect(parseBridge({ pont: 'autre' })).toBeNull(); expect(parseBridge(null)).toBeNull()
    const s = parseBridge({ pont: 'photo', moteur: 'x'.repeat(500), phase: '__proto__', pct: 1e9, photos: -4, poses: [[1, 0, 0, 0, 1, 2, 3], [1, 2], 'x', [1, 0, 0, 0, 1, 2, NaN]], note: 12 })!
    expect(s.moteur.length).toBe(60); expect(s.phase).toBe('attente'); expect(s.pct).toBe(100); expect(s.photos).toBe(0); expect(s.poses.length).toBe(1); expect(s.note).toBe('')
  })
})

describe('photogrammétrie : transport des photos', () => {
  const jpeg = (n: number) => { const u = new Uint8Array(n); u.set([0xff, 0xd8, 0xff, 0xe0]); for (let i = 4; i < n; i++) u[i] = (i * 7) & 255; return u }
  const bytes = async (b: Blob) => new Uint8Array(await b.arrayBuffer())
  /** Une liaison de test : tout ce qui part arrive dans la boîte de réception, dans l'ordre. */
  const pair = (direct: boolean) => {
    const got: { n: number; photo: Blob }[] = [], inbox = photoInbox((n, photo) => got.push({ n, photo }))
    const link: Link = { send: (m) => { inbox.msg(JSON.stringify(m)) }, close() { /* rien */ }, sendBin: async (buf) => { if (!direct) return false; for (let o = 0; o < buf.byteLength; o += 1000) inbox.bin(buf.slice(o, o + 1000)); return true } }
    return { got, inbox, link }
  }
  it('liaison directe : les octets arrivent tels quels', async () => {
    const { got, link } = pair(true), src = jpeg(25_300)
    expect(await sendPhoto(link, 3, new Blob([src]), async () => new Blob([jpeg(10)]))).toBe('rapide')
    expect(got.length).toBe(1); expect(got[0].n).toBe(3); expect(await bytes(got[0].photo)).toEqual(src)
  })
  it('liaison lente : la version réduite arrive en morceaux de texte', async () => {
    const { got, link } = pair(false), small = jpeg(SLOW_CHUNK * 2 + 77)
    expect(await sendPhoto(link, 8, new Blob([jpeg(90_000)]), async () => new Blob([small]))).toBe('lente')
    expect(got.length).toBe(1); expect(got[0].n).toBe(8); expect(await bytes(got[0].photo)).toEqual(small)
  })
  it('jette ce qui n’est pas une image, une photo coupée, un numéro piégé', async () => {
    const { got, inbox } = pair(true)
    inbox.msg(JSON.stringify({ t: 'photo', n: 1, size: 8 })); inbox.bin(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer)   // pas une image
    inbox.msg(JSON.stringify({ t: 'photo', n: 2, size: 5000 })); inbox.bin(jpeg(100).buffer as ArrayBuffer)             // coupée…
    inbox.msg(JSON.stringify({ t: 'photo', n: 3, size: 100 })); inbox.bin(jpeg(100).buffer as ArrayBuffer)              // …la suivante passe
    inbox.msg(JSON.stringify({ t: 'photo', n: '__proto__', size: 100 })); inbox.bin(jpeg(100).buffer as ArrayBuffer)
    inbox.msg(JSON.stringify({ t: 'part', n: 4, i: 1, k: 2, d: 'AAAA' }))                                                 // morceau sans début
    inbox.bin(jpeg(100).buffer as ArrayBuffer)                                                                           // octets sans annonce
    expect(got.map((g) => g.n)).toEqual([3])
    expect(inbox.msg('{"t":"hello"}')).toBe(false); expect(inbox.msg('pas du json')).toBe(false)
  })
})
