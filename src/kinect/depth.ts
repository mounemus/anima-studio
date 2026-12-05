/**
 * Acquisition 3D — profondeur d'après une seule photo, par un réseau de neurones qui tourne sur l'appareil.
 *
 * Modèle : Depth Anything V2 Small (Apache 2.0), exporté en ONNX par la communauté (onnx-community, Hugging Face).
 * Moteur : onnxruntime-web (MIT), chargé à la demande depuis jsDelivr, comme le sont déjà les fichiers de MediaPipe :
 * rien n'entre dans le premier fichier du site, et rien n'est téléchargé tant que le relief n'est pas demandé.
 * Carte graphique (WebGPU) si le navigateur en donne une, sinon processeur (WebAssembly, modèle allégé).
 * Rien ne quitte l'appareil : la photo n'est envoyée nulle part.
 */
import type { DepthMap } from './relief'

// Version figée : le fichier .wasm que le moteur va chercher à côté de lui doit être de la même version.
const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/'
const HUB = 'https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/main/onnx/'
/** Côté de l'image donnée au modèle (multiple de 14, la taille de ses pavés). Plus grand = plus fin et plus lent. */
export const DEPTH_SIDE = 392

interface Tensor { data: Float32Array; dims: readonly number[] }
interface Session { inputNames: string[]; outputNames: string[]; run(feeds: Record<string, unknown>): Promise<Record<string, Tensor>> }
interface Ort { InferenceSession: { create(model: Uint8Array, o: object): Promise<Session> }; Tensor: new (type: 'float32', data: Float32Array, dims: number[]) => unknown }
export type DepthEngine = 'carte graphique' | 'processeur'

/** Le modèle pèse 27 à 50 Mo : gardé par le navigateur (Cache Storage) après le premier téléchargement. */
async function model(url: string): Promise<Uint8Array> {
  const store = await caches.open('digiart-modeles').catch(() => null), hit = await store?.match(url)
  if (hit) return new Uint8Array(await hit.arrayBuffer())
  const r = await fetch(url)
  if (!r.ok) throw new Error(`modèle de profondeur injoignable (${r.status})`)
  await store?.put(url, r.clone()).catch(() => {})
  return new Uint8Array(await r.arrayBuffer())
}

let ready: Promise<{ ort: Ort; s: Session; engine: DepthEngine }> | null = null
const open = () => (ready ??= (async () => {
  const tries: [string, string, string, DepthEngine][] = [['ort.wasm.bundle.min.mjs', 'model_quantized.onnx', 'wasm', 'processeur']]
  if ('gpu' in navigator) tries.unshift(['ort.webgpu.bundle.min.mjs', 'model_fp16.onnx', 'webgpu', 'carte graphique'])
  let last: unknown
  for (const [lib, file, ep, engine] of tries) {
    try {
      const ort = await import(/* @vite-ignore */ ORT + lib) as Ort
      return { ort, s: await ort.InferenceSession.create(await model(HUB + file), { executionProviders: [ep] }), engine }
    } catch (e) { last = e }
  }
  throw last instanceof Error ? last : new Error(String(last))
})().catch((e) => { ready = null; throw e }))

const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225]
const done = new WeakMap<Blob, { key: string; p: Promise<DepthMap> }>()

/** Une photo et le cadre de son sujet (`cropBox`) → sa profondeur relative. Gardée tant que la photo existe. */
export function depthOf(photo: Blob, box: { x0: number; y0: number; x1: number; y1: number }): Promise<DepthMap> {
  const key = [box.x0, box.y0, box.x1, box.y1].map((v) => v.toFixed(3)).join(), old = done.get(photo)
  if (old?.key === key) return old.p
  const p = run(photo, box); done.set(photo, { key, p }); p.catch(() => done.delete(photo))
  return p
}
export const depthEngine = () => open().then((x) => x.engine)

async function run(photo: Blob, box: { x0: number; y0: number; x1: number; y1: number }): Promise<DepthMap> {
  const { ort, s } = await open(), bmp = await createImageBitmap(photo), S = DEPTH_SIDE
  const c = document.createElement('canvas'); c.width = c.height = S
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.fillStyle = '#808080'; g.fillRect(0, 0, S, S)          // le cadre peut dépasser de la photo : gris neutre autour
  g.drawImage(bmp, box.x0 * bmp.width, box.y0 * bmp.height, (box.x1 - box.x0) * bmp.width, (box.y1 - box.y0) * bmp.height, 0, 0, S, S); bmp.close()
  const px = g.getImageData(0, 0, S, S).data, x = new Float32Array(3 * S * S)
  for (let i = 0; i < S * S; i++) for (let k = 0; k < 3; k++) x[k * S * S + i] = (px[i * 4 + k] / 255 - MEAN[k]) / STD[k]
  const out = (await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', x, [1, 3, S, S]) }))[s.outputNames[0]]
  const h = out.dims[out.dims.length - 2], w = out.dims[out.dims.length - 1]
  return { w, h, d: Float32Array.from(out.data), ...box }
}
