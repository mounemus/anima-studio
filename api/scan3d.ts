/**
 * Acquisition 3D — reconstruction par IA générative : quelques photos détourées d'un tour → un objet 3D texturé,
 * par un modèle « plusieurs images → 3D » hébergé chez fal.ai. L'atelier recale ensuite ce modèle sur les
 * silhouettes des photos et note l'accord (`src/kinect/gen.ts`) : la fidélité est mesurée, pas promise.
 *
 * Payant à chaque essai (clé FAL_KEY de l'administration, jamais envoyée au navigateur). Trois opérations, parce
 * qu'un calcul dure une à trois minutes et qu'une fonction ne peut pas attendre si longtemps :
 *   { op: 'start', model, images: [data:image/jpeg;base64,…] } → { id }
 *   { op: 'status', model, id } → { state: 'attente' | 'calcul' | 'fini' | 'erreur', note? }
 *   { op: 'file', model, id } → le fichier .glb (l'adresse vient de fal, jamais du navigateur)
 */
import { getSetting } from './_lib/settings'
import { guard, readJsonCapped } from './_lib/guard'

export const config = { runtime: 'edge' }

// Liste fermée : le navigateur ne choisit ni l'adresse ni les réglages. Prix lus sur fal.ai le 2026-12-05.
const MODELS: Record<string, { fal: string; max: number; input: (images: string[]) => Record<string, unknown> }> = {
  // Trellis multi-images : environ 0,02 $ ; jusqu'à 8 vues, sans ordre imposé
  trellis: { fal: 'fal-ai/trellis/multi', max: 8, input: (image_urls) => ({ image_urls, texture_size: 2048 }) },
  // Meshy 6 multi-images : 1,20 $ avec texture ; 1 à 4 vues, sans ordre imposé
  meshy: { fal: 'fal-ai/meshy/v6/multi-image-to-3d', max: 4, input: (image_urls) => ({ image_urls, should_texture: true, target_polycount: 100000 }) },
}
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })
const IMAGE = /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/]+=*$/, ID = /^[A-Za-z0-9-]{8,80}$/
/** Les adresses de suivi n'emploient que les deux premiers segments du modèle (règle de la file de fal). */
const app = (fal: string) => fal.split('/').slice(0, 2).join('/')

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })
  const gate = await guard(req, { bucket: 'scan3d', perMin: 40 })   // le suivi interroge toutes les 4 s
  if (gate instanceof Response) return gate
  const body = await readJsonCapped<{ op?: string; model?: string; id?: string; images?: unknown }>(req, 4 * 1024 * 1024)
  if (body instanceof Response) return body
  const m = MODELS[String(body.model)]
  if (!m || !Object.hasOwn(MODELS, String(body.model))) return json({ error: 'modèle inconnu' }, 400)
  const key = await getSetting('FAL_KEY')
  if (!key) return json({ error: 'Clé fal.ai absente : la poser dans l’administration (/admin).' }, 500)
  const auth = { Authorization: `Key ${key}` }

  try {
    if (body.op === 'start') {
      const paid = await guard(req, { bucket: 'scan3d-start', perMin: 3 })   // chaque départ est facturé
      if (paid instanceof Response) return paid
      const images = Array.isArray(body.images) ? body.images : []
      if (!images.length || images.length > m.max || !images.every((s) => typeof s === 'string' && IMAGE.test(s))) return json({ error: `1 à ${m.max} images JPEG ou PNG attendues` }, 400)
      const r = await fetch(`https://queue.fal.run/${m.fal}`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(m.input(images as string[])) })
      const j = await r.json().catch(() => null) as { request_id?: string; detail?: unknown } | null
      if (!r.ok || !j?.request_id) { console.error('[api/scan3d] start', r.status, JSON.stringify(j).slice(0, 400)); return json({ error: r.status === 401 || r.status === 403 ? 'fal.ai refuse la clé (ou le crédit est épuisé)' : `fal.ai a refusé la demande (${r.status})` }, 502) }
      return json({ id: j.request_id })
    }
    if (!ID.test(String(body.id))) return json({ error: 'numéro de demande invalide' }, 400)
    const base = `https://queue.fal.run/${app(m.fal)}/requests/${body.id}`
    const result = async (): Promise<string | null> => {
      const r = await fetch(base, { headers: auth }), j = await r.json().catch(() => null) as { model_mesh?: { url?: string }; model_glb?: { url?: string } } | null
      const url = j?.model_mesh?.url ?? j?.model_glb?.url
      if (!url) console.error('[api/scan3d] result', r.status, JSON.stringify(j).slice(0, 400))
      return typeof url === 'string' && url.startsWith('https://') ? url : null
    }
    if (body.op === 'status') {
      const r = await fetch(`${base}/status`, { headers: auth }), j = await r.json().catch(() => null) as { status?: string; error?: unknown; queue_position?: number } | null
      if (!r.ok || !j?.status) return json({ state: 'erreur', note: `fal.ai ne retrouve pas la demande (${r.status})` })
      if (j.status !== 'COMPLETED') return json({ state: j.status === 'IN_QUEUE' ? 'attente' : 'calcul', file: j.queue_position ?? 0 })
      if (j.error) { console.error('[api/scan3d] failed', JSON.stringify(j.error).slice(0, 400)); return json({ state: 'erreur', note: 'le modèle a échoué sur ces images' }) }
      return json((await result()) ? { state: 'fini' } : { state: 'erreur', note: 'le modèle n’a rendu aucun objet' })
    }
    if (body.op === 'file') {
      const url = await result()
      if (!url) return json({ error: 'aucun objet à télécharger' }, 502)
      const f = await fetch(url)
      if (!f.ok || !f.body) return json({ error: `objet illisible (${f.status})` }, 502)
      return new Response(f.body, { headers: { 'content-type': 'model/gltf-binary', 'cache-control': 'no-store' } })
    }
    return json({ error: 'opération inconnue' }, 400)
  } catch (e) {
    console.error('[api/scan3d]', e)
    return json({ error: 'fal.ai injoignable' }, 502)
  }
}
