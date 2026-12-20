/**
 * Appairage d'une tablette ou d'un téléphone avec l'application ouverte sur le PC.
 *
 * Les deux appareils se parlent ensuite en direct (WebRTC) ; cette fonction ne sert qu'à l'échange de départ,
 * sous un code à six chiffres qui expire. Le PC dépose son offre et reçoit le code ; la tablette la retire avec
 * le code (une seule fois) et dépose sa réponse ; le PC la récupère. Rien d'autre ne passe par le serveur.
 *
 *   POST { op: 'ice' }                → { iceServers, relay }   (serveurs de liaison ; `relay` : un relais est configuré)
 *   POST { op: 'offer',  sdp }        → { code }
 *   POST { op: 'take',   code }       → { offer }            (404 : code inconnu, expiré ou déjà pris)
 *   POST { op: 'answer', code, sdp }  → { ok: true }
 *   POST { op: 'wait',   code }       → { answer | null }
 *
 * Liaison de secours, quand les deux appareils ne se joignent pas en direct et qu'aucun relais TURN n'existe
 * (Android 17 coupe Chrome du Wi-Fi local, réseau « invité », deux réseaux différents) : les messages passent
 * alors par ici, publiés sur un canal du stockage que l'autre appareil écoute en flux. `room` est l'empreinte
 * de l'offre, connue des deux appareils seulement. Appels faits sur `/api/pair?relais` (limite plus haute).
 *   POST { op: 'push',   room, to, data }  → { ok, heard }   (`heard` : appareils à l'écoute)
 *   POST { op: 'stream', room, me }        → flux d'évènements (« data: message,<canal>,<data> »)
 */
import { guard, readJsonCapped } from './_lib/guard'
import { jsonResponse } from './_lib/auth'
import { kv, kvConfigured, kvRest } from './_lib/kv'

export const config = { runtime: 'edge' }

const TTL = 300, MAX_SDP = 20_000   // avec un relais, la description annonce bien plus d'adresses
const offerKey = (code: string) => `anima:pair:${code}:o`, answerKey = (code: string) => `anima:pair:${code}:a`
const okSdp = (s: unknown): s is string => typeof s === 'string' && s.length <= MAX_SDP && s.startsWith('v=0')
const okCode = (c: unknown): c is string => typeof c === 'string' && /^\d{6}$/.test(c)
const okRoom = (r: unknown): r is string => typeof r === 'string' && /^[0-9a-f]{64}$/.test(r)
const okSide = (s: unknown): s is 'pc' | 'tel' => s === 'pc' || s === 'tel'
const channel = (room: string, side: string) => `anima:relay:${room}:${side}`

/** Serveurs de liaison. Sans relais, deux appareils ne se joignent que si le réseau les laisse se parler en direct ;
 *  avec un relais TURN (Cloudflare Realtime, variables TURN_KEY_ID et TURN_KEY_API_TOKEN), ils passent par lui quand
 *  le direct échoue. Les identifiants du relais sont à durée limitée et fabriqués ici : la clé ne quitte pas le serveur.
 *  Autre possibilité, pour un relais à identifiants fixes (ExpressTURN, Metered, un coturn à soi) : TURN_URLS (adresses
 *  séparées par des virgules), TURN_USERNAME et TURN_CREDENTIAL ; ils sont alors remis tels quels aux deux appareils. */
const STUN = [{ urls: ['stun:stun.l.google.com:19302'] }]
const env = (name: string): string | undefined => (globalThis as any).process?.env?.[name]
async function iceServers(): Promise<{ iceServers: { urls: string[]; username?: string; credential?: string }[]; relay: boolean }> {
  const id = env('TURN_KEY_ID'), token = env('TURN_KEY_API_TOKEN')
  if (!id || !token) {
    const urls = (env('TURN_URLS') ?? '').split(',').map((u) => u.trim()).filter((u) => /^turns?:[^\s]+$/.test(u) && !/:53(\?|$)/.test(u)).slice(0, 8)
    const username = env('TURN_USERNAME'), credential = env('TURN_CREDENTIAL')
    return urls.length && username && credential ? { iceServers: [...STUN, { urls, username, credential }], relay: true } : { iceServers: STUN, relay: false }
  }
  try {
    const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(id)}/credentials/generate-ice-servers`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ ttl: 43200 }),
    })
    if (!r.ok) throw new Error(String(r.status))
    const list = ((await r.json() as any).iceServers ?? [])
      .map((s: any) => ({ ...s, urls: ([] as string[]).concat(s.urls ?? []).filter((u) => !/:53(\?|$)/.test(u)) }))   // le port 53 est bloqué par les navigateurs
      .filter((s: any) => s.urls.length)
    if (!list.some((s: any) => s.credential)) throw new Error('pas de relais dans la réponse')
    return { iceServers: list, relay: true }
  } catch (e) { console.warn('[pair] relais indisponible', e); return { iceServers: STUN, relay: false } }
}
const newCode = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0')

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonResponse({ error: 'POST seulement' }, { status: 405 })
  // session ouverte sur les deux appareils ; le PC interroge toutes les 1,5 s en attendant la tablette
  // la liaison de secours envoie un paquet de messages plusieurs fois par seconde : compteur à part, plus large
  const relais = new URL(req.url).searchParams.has('relais')
  const gate = await guard(req, relais ? { bucket: 'relais', perMin: 1200, paid: false } : { bucket: 'pair', perMin: 90, paid: false })
  if (gate instanceof Response) return gate
  if (!kvConfigured()) return jsonResponse({ error: 'Stockage non configuré : appairage indisponible.' }, { status: 503 })
  const body = await readJsonCapped<{ op?: unknown; code?: unknown; sdp?: unknown; room?: unknown; to?: unknown; me?: unknown; data?: unknown }>(req, 24_000)
  if (body instanceof Response) return body
  const { op, code, sdp, room, to, me, data } = body ?? {}

  if (op === 'ice') return jsonResponse(await iceServers())
  if (op === 'push') {
    if (!okRoom(room) || !okSide(to) || typeof data !== 'string' || data.length > 20_000 || /[\r\n]/.test(data)) return jsonResponse({ error: 'envoi invalide' }, { status: 400 })
    return jsonResponse({ ok: true, heard: await kv().publish(channel(room, to), data) })
  }
  if (op === 'stream') {
    if (!okRoom(room) || !okSide(me)) return jsonResponse({ error: 'écoute invalide' }, { status: 400 })
    const { url, token } = kvRest()
    const up = await fetch(`${url}/subscribe/${encodeURIComponent(channel(room, me))}`, { headers: { authorization: `Bearer ${token}`, accept: 'text/event-stream' }, signal: req.signal })
    if (!up.ok || !up.body) return jsonResponse({ error: 'Relais du serveur indisponible.' }, { status: 502 })
    return new Response(up.body, { headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' } })
  }
  if (op === 'offer') {
    if (!okSdp(sdp)) return jsonResponse({ error: 'offre invalide' }, { status: 400 })
    for (let i = 0; i < 5; i++) {   // un code déjà en attente n'est jamais réattribué
      const c = newCode()
      if (await kv().set(offerKey(c), sdp, { nx: true, ex: TTL })) return jsonResponse({ code: c })
    }
    return jsonResponse({ error: 'Pas de code libre, réessaie.' }, { status: 503 })
  }
  if (!okCode(code)) return jsonResponse({ error: 'Le code a six chiffres.' }, { status: 400 })
  if (op === 'take') {
    const offer = await kv().getdel<string>(offerKey(code))
    return offer ? jsonResponse({ offer }) : jsonResponse({ error: 'Code inconnu ou expiré.' }, { status: 404 })
  }
  if (op === 'answer') {
    if (!okSdp(sdp)) return jsonResponse({ error: 'réponse invalide' }, { status: 400 })
    await kv().set(answerKey(code), sdp, { ex: 60 })
    return jsonResponse({ ok: true })
  }
  if (op === 'wait') return jsonResponse({ answer: (await kv().getdel<string>(answerKey(code))) ?? null })
  return jsonResponse({ error: 'opération inconnue' }, { status: 400 })
}
