/**
 * Acquisition 3D — IA générative, de bout en bout : quelques photos détourées du tour partent chez fal.ai (par la
 * route `api/scan3d.ts`, clé de l'administration), un modèle rend un objet 3D texturé, puis l'atelier le pose sur
 * les silhouettes de TOUTES les photos et note l'accord (`gen.ts`). Payant à chaque essai ; les photos envoyées
 * quittent l'appareil. Ce que les photos ne montrent pas est inventé par le modèle : plausible, pas mesuré.
 */
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { Mesh } from './core'
import type { View } from './hull'
import { cropBox, inPhoto, type Box } from './relief'
import { applyPose, bounds, fitPose, genModelOf, pickViews, refineUv, sampleColors, silhouetteScore, weld, type GenModel } from './gen'

const SIDE = 768                     // côté des images envoyées : assez pour le modèle, quatre tiennent dans une requête
const WAIT_MS = 4000, PATIENCE_MS = 8 * 60 * 1000
/** Triangles visés après affinage : la couleur est portée par les sommets. */
const WANT_TRIS = 300_000

export interface GenResult { mesh: Mesh; score: number; scores: number[]; model: GenModel; sent: number; seconds: number }

/** La photo recadrée en carré sur le sujet, le décor remplacé par du blanc d'après la silhouette de la vue. */
async function shot(photo: Blob, v: View, crop: Box | undefined): Promise<string> {
  const bmp = await createImageBitmap(photo), box = cropBox(v.mask, v.w, v.h, 0.12), src = inPhoto(crop, box)   // `box` : dans la vue ; `src` : dans la photo
  const c = document.createElement('canvas'); c.width = c.height = SIDE
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.fillStyle = '#fff'; g.fillRect(0, 0, SIDE, SIDE)
  g.drawImage(bmp, src.x0 * bmp.width, src.y0 * bmp.height, (src.x1 - src.x0) * bmp.width, (src.y1 - src.y0) * bmp.height, 0, 0, SIDE, SIDE)
  bmp.close()
  const img = g.getImageData(0, 0, SIDE, SIDE), d = img.data
  for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) {
    // le même point dans la silhouette (adoucie : le bord fond dans le blanc au lieu de faire des marches)
    const mx = (box.x0 + (x + 0.5) / SIDE * (box.x1 - box.x0)) * v.w - 0.5, my = (box.y0 + (y + 0.5) / SIDE * (box.y1 - box.y0)) * v.h - 0.5
    const x0 = Math.floor(mx), y0 = Math.floor(my), fx = mx - x0, fy = my - y0
    const at = (i: number, j: number) => (i < 0 || j < 0 || i >= v.w || j >= v.h ? 0 : v.mask[j * v.w + i])
    const m = (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy
    const a = Math.max(0, Math.min(1, (m - 0.3) / 0.4)), o = (y * SIDE + x) * 4
    d[o] = d[o] * a + 255 * (1 - a); d[o + 1] = d[o + 1] * a + 255 * (1 - a); d[o + 2] = d[o + 2] * a + 255 * (1 - a)
  }
  g.putImageData(img, 0, 0)
  return c.toDataURL('image/jpeg', 0.9)
}

async function call(body: Record<string, unknown>): Promise<Response> {
  const r = await fetch('/api/scan3d', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (r.ok) return r
  const j = await r.json().catch(() => null)
  throw new Error(j?.error ?? (r.status === 401 ? 'session expirée : se reconnecter à DigiArt' : r.status === 404 ? 'service absent (il n’existe que sur le site en ligne)' : `le service a répondu ${r.status}`))
}

interface Part { positions: Float32Array; uvs: Float32Array | null; indices: Uint32Array; tex: { w: number; h: number; data: Uint8ClampedArray } | null; tint: [number, number, number] }
/** Le .glb du modèle → ses morceaux, sommets dans le repère du fichier, avec leur texture lue en points d'image. */
async function readGlb(buf: ArrayBuffer): Promise<Part[]> {
  const gltf = await new Promise<{ scene: THREE.Object3D }>((ok, ko) => new GLTFLoader().parse(buf, '', ok, () => ko(new Error('objet rendu illisible (.glb compressé ou abîmé)'))))
  gltf.scene.updateMatrixWorld(true)
  const parts: Part[] = [], pixels = new Map<unknown, Part['tex']>()
  gltf.scene.traverse((o) => {
    const mesh = o as THREE.Mesh, geo = mesh.geometry as THREE.BufferGeometry | undefined
    if (!mesh.isMesh || !geo?.getAttribute('position')) return
    const pos = geo.getAttribute('position').clone().applyMatrix4(mesh.matrixWorld), n = pos.count, uv = geo.getAttribute('uv')
    const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial | undefined, image = mat?.map?.image as (CanvasImageSource & { width: number; height: number }) | undefined
    let tex: Part['tex'] = null
    if (uv && image?.width) {
      if (!pixels.has(image)) { const c = document.createElement('canvas'); c.width = image.width; c.height = image.height; const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(image, 0, 0); pixels.set(image, { w: c.width, h: c.height, data: g.getImageData(0, 0, c.width, c.height).data }) }
      tex = pixels.get(image)!
    }
    const col = mat?.color ? mat.color.clone().convertLinearToSRGB() : null
    parts.push({ positions: Float32Array.from(pos.array as ArrayLike<number>), uvs: uv ? Float32Array.from(uv.array as ArrayLike<number>).slice(0, n * 2) : null, indices: geo.index ? Uint32Array.from(geo.index.array as ArrayLike<number>) : Uint32Array.from({ length: n }, (_, i) => i), tex, tint: tex || !col ? [0.72, 0.72, 0.72] : [col.r, col.g, col.b] })
  })
  if (!parts.length) throw new Error('le modèle n’a rendu aucune surface')
  return parts
}

/**
 * `cams`, `owner` : les vues du scan par silhouettes (recalées) et la photo de chacune ; `hull` : l'enveloppe déjà
 * sculptée, qui donne le départ de l'échelle et de la position. Rend l'objet du modèle posé dans le même repère,
 * couleurs aux sommets, avec sa note : recouvrement moyen de son contour et des silhouettes, sur toutes les vues.
 */
export async function aiScan(photos: Blob[], cams: View[], owner: number[], crops: (Box | undefined)[], hull: Mesh, model: GenModel, onStep?: (label: string, t: number) => void): Promise<GenResult> {
  const spec = genModelOf(model), t0 = Date.now(), picks = pickViews(cams, owner, spec.views)
  if (!picks.length) throw new Error('aucune photo à envoyer')
  onStep?.(`Préparation de ${picks.length} photo${picks.length > 1 ? 's' : ''}`, 0.02)
  const images: string[] = []
  for (const k of picks) images.push(await shot(photos[owner[k]], cams[k], crops[k]))
  onStep?.(`Envoi à ${spec.label}`, 0.06)
  const { id } = await (await call({ op: 'start', model, images })).json() as { id: string }
  for (;;) {
    await new Promise((ok) => setTimeout(ok, WAIT_MS))
    const waited = Date.now() - t0
    if (waited > PATIENCE_MS) throw new Error('le modèle n’a pas répondu en 8 minutes')
    const s = await (await call({ op: 'status', model, id })).json() as { state: string; note?: string; file?: number }
    if (s.state === 'erreur') throw new Error(s.note ?? 'le modèle a échoué')
    if (s.state === 'fini') break
    onStep?.(`${spec.label} : ${s.state === 'attente' ? `file d’attente${s.file ? ` (${s.file} avant)` : ''}` : 'calcul de l’objet'} · ${Math.round(waited / 1000)} s`, 0.08 + 0.6 * Math.min(1, waited / 120000))
  }
  onStep?.('Téléchargement de l’objet', 0.7)
  const parts = await readGlb(await (await call({ op: 'file', model, id })).arrayBuffer())

  onStep?.('Recalage sur les silhouettes', 0.78); await new Promise((ok) => setTimeout(ok, 30))
  const total = parts.reduce((s, p) => s + p.positions.length, 0), all = new Float32Array(total), tris: number[] = []
  let at = 0
  for (const p of parts) { all.set(p.positions, at); for (const i of p.indices) tris.push(i + at / 3); at += p.positions.length }
  const box = bounds(hull.positions), fit = fitPose(all, cams, { c: box.c, height: box.size[1] })
  const scores = silhouetteScore(applyPose(all, fit.pose), tris, cams)

  onStep?.('Couleur', 0.92); await new Promise((ok) => setTimeout(ok, 30))
  const passes = Math.max(0, Math.min(3, Math.ceil(Math.log(WANT_TRIS / Math.max(1, tris.length / 3)) / Math.log(4))))
  const P: Float32Array[] = [], C: Float32Array[] = [], I: number[] = []
  let nv = 0
  for (const p of parts) {
    const fine = p.uvs && p.tex ? refineUv(p.positions, p.uvs, p.indices, passes) : { positions: p.positions, uvs: null, indices: p.indices }
    P.push(applyPose(fine.positions, fit.pose))
    C.push(fine.uvs && p.tex ? sampleColors(fine.uvs, p.tex) : Float32Array.from({ length: fine.positions.length }, (_, i) => p.tint[i % 3]))
    for (const i of fine.indices) I.push(i + nv)
    nv += fine.positions.length / 3
  }
  const positions = new Float32Array(nv * 3), colors = new Float32Array(nv * 3)
  let o = 0
  P.forEach((p, k) => { positions.set(p, o); colors.set(C[k], o); o += p.length })
  return { mesh: weld({ positions, colors, indices: Uint32Array.from(I) }), score: scores.reduce((s, v) => s + v, 0) / scores.length, scores, model, sent: picks.length, seconds: Math.round((Date.now() - t0) / 1000) }
}
