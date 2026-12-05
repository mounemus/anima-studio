/**
 * Liaison entre la tablette (ou le téléphone) et le PC : un canal WebRTC, ouvert après un échange de départ par
 * `/api/pair` sous un code à six chiffres. Les deux appareils se parlent en direct quand le réseau le permet, sinon
 * à travers un relais si le serveur en distribue un (voir `api/pair.ts`) ; le contenu est alors chiffré de bout en bout.
 * Si ni l'un ni l'autre n'aboutit, les messages passent par le serveur de DigiArt (`relayLink`) : plus lent, mais
 * indépendant du réseau local, et lisible par le serveur.
 */

export type LinkState = 'waiting' | 'on' | 'off'
/** `sendBin` : un bloc d'octets (une photo), par la liaison directe ou le relais seulement ; `false` s'il n'a pas pu partir en entier. */
export interface Link { send(m: object): void; close(): void; sendBin?(buf: ArrayBuffer): Promise<boolean> }
/** `onVideo` : côté tablette, l'image de la scène du PC arrive en vidéo (liaison directe ou relais seulement). */
interface Handlers { onState(s: LinkState, note?: string): void; onMsg(raw: string): void; onVideo?(stream: MediaStream): void; onBin?(buf: ArrayBuffer): void }

/** Une seule série d'adresses pour les messages et la vidéo : l'offre reste courte. */
const peer = (config: RTCConfiguration) => new RTCPeerConnection({ ...config, bundlePolicy: 'max-bundle' })

const STUN: RTCConfiguration = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function signal(body: object): Promise<any> {
  const r = await fetch('/api/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(r.status === 401 ? "Session fermée sur cet appareil : connecte-toi d'abord à DigiArt." : j.error ?? `Appairage indisponible (${r.status}).`)
  return j
}

/** Les serveurs de liaison distribués par le serveur, et s'il y a un relais parmi eux. */
async function network(): Promise<{ config: RTCConfiguration; relay: boolean }> {
  const j = await signal({ op: 'ice' })
  return Array.isArray(j.iceServers) && j.iceServers.length ? { config: { iceServers: j.iceServers }, relay: j.relay === true } : { config: STUN, relay: false }
}

/** L'offre part d'un bloc, une fois les adresses réseau trouvées (au plus 4 s : un serveur injoignable ne bloque pas). */
const gathered = (pc: RTCPeerConnection) => new Promise<void>((res) => {
  if (pc.iceGatheringState === 'complete') return res()
  const t = setTimeout(res, 4000)
  pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); res() } })
})

/** Les adresses qu'une description annonce : locales en clair (avec leur liste, sans doublon), locales cachées
 *  derrière un nom « .local », publiques, et relais. */
export function addressKinds(sdp: string) {
  const k = { ip: 0, name: 0, pub: 0, relay: 0, local: [] as string[] }
  for (const l of sdp.split(/\r?\n/)) {
    if (!l.startsWith('a=candidate')) continue
    const p = l.split(' ')
    if (p[7] === 'relay') k.relay++
    else if (p[7] !== 'host') k.pub++
    else if (p[4].endsWith('.local')) k.name++
    else { k.ip++; if (!k.local.includes(p[4])) k.local.push(p[4]) }
  }
  return k
}

/** Sans accès à la caméra ou au micro, Chrome cache l'adresse locale de l'appareil derrière un nom « .local » que
 *  l'autre appareil ne sait pas toujours retrouver. L'accès accordé, elle est donnée en clair.
 *  Le micro n'est pas écouté : il est relâché aussitôt. */
async function revealLocalAddress(): Promise<boolean> {
  try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach((t) => t.stop()); return true }
  catch { return false }
}

/** Version d'Android de cet appareil (0 ailleurs). Chrome écrit « Android 10 » dans son nom sur tous les téléphones :
 *  la vraie version se demande à part. */
export async function androidMajor(): Promise<number> {
  try {
    const d = (navigator as any).userAgentData
    if (d?.platform !== 'Android') return 0
    return parseInt((await d.getHighEntropyValues(['platformVersion'])).platformVersion, 10) || 0
  } catch { return 0 }
}

/** Quoi faire quand ni le direct ni le secours par le serveur n'ont abouti. `lan` : autorisation « réseau local »
 *  que le navigateur donne au site. (Sur Android 17, autoriser « Appareils à proximité » à Chrome n'a pas débloqué
 *  le direct lors de l'essai réel du 2026-11-30 : ne pas le conseiller.) */
export function advice(lan: string): string {
  if (lan === 'denied') return "Ce site n'a pas le droit de joindre les appareils du réseau local : cadenas à gauche de l'adresse → Paramètres du site → Accès au réseau local → Autoriser, puis recharge."
  return "Ni la liaison directe ni le secours par le serveur n'ont abouti : vérifie la connexion Internet des deux appareils, puis redemande un code."
}

export interface Tally { sent: number; got: number; heard: number }
/** Essais de liaison partis, revenus et reçus jusqu'ici (le navigateur efface ces compteurs au moment de l'échec). */
async function tally(pc: RTCPeerConnection, t: Tally) {
  let sent = 0, got = 0, heard = 0
  try { (await pc.getStats()).forEach((s: any) => { if (s.type === 'candidate-pair') { sent += s.requestsSent ?? 0; got += s.responsesReceived ?? 0; heard += s.requestsReceived ?? 0 } }) } catch { return }
  t.sent = Math.max(t.sent, sent); t.got = Math.max(t.got, got); t.heard = Math.max(t.heard, heard)
}

/** Pourquoi la liaison a échoué, en une ligne à recopier : adresses annoncées de chaque côté, essais partis et revenus,
 *  état de l'autorisation « appareils du réseau local » du navigateur. */
function diagnose(pc: RTCPeerConnection, { sent, got, heard }: Tally, lan: string, android = 0): string {
  const f = (sdp?: string) => { const k = addressKinds(sdp ?? ''); return `ip${k.ip}${k.local.length ? ` (${k.local.slice(0, 4).join(', ')})` : ''} nom${k.name} pub${k.pub} relais${k.relay}` }
  return `[ici ${f(pc.localDescription?.sdp)} · en face ${f(pc.remoteDescription?.sdp)} · ${sent} envois, ${got} réponses, ${heard} reçus · réseau local : ${lan}${android ? ` · Android ${android}` : ''}]`
}

export type Side = 'pc' | 'tel'

/** Le canal de secours des deux appareils : l'empreinte de l'offre, qu'eux seuls connaissent. */
export function roomOf(sdp: string): string | null {
  const m = /a=fingerprint:sha-256 ((?:[0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2})/.exec(sdp)
  return m ? m[1].replace(/:/g, '').toLowerCase() : null
}

/** Liaison de secours par le serveur. Chaque appareil écoute son canal en flux et publie sur celui de l'autre.
 *  Les messages partent par paquets numérotés, un envoi à la fois : l'ordre est gardé, un paquet renvoyé ou reçu
 *  deux fois est ignoré. Prête dès que l'autre appareil a été entendu.
 *  Elle survit à une absence : un appareil silencieux (page à l'arrière-plan, réseau coupé) n'est déclaré parti
 *  qu'après dix minutes, et un appareil qui revient après un rechargement de sa page est repris tel quel (`back`).
 *  ponytail: un message publié pendant que l'écoute de l'autre est coupée (panne de réseau) est perdu ;
 *  passer à une file avec accusé de réception si des traits restent accrochés. */
export function relayLink(room: string, me: Side, on: { msg(raw: string): void; ready(): void; lost(): void; back?(): void }) {
  const to: Side = me === 'pc' ? 'tel' : 'pc', out: string[] = [], open = new Set<AbortController>()
  let dead = false, ready = false, greeted = false, busy = false, seq = 0, last = 0, fails = 0, heardAt = Date.now(), cur: AbortController | null = null
  const post = (body: object, signal?: AbortSignal) => fetch('/api/pair?relais', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
  const push = (data: object) => post({ op: 'push', room, to, data: JSON.stringify(data) })
  const say = (data: object) => { void push(data).catch(() => { /* réseau : le prochain passera */ }) }
  const flush = async () => {
    if (busy || dead || !out.length) return
    busy = true
    // un paquet tient dans un envoi : 80 messages au plus, et pas plus de 15 000 caractères (un aperçu en fait 12 000)
    const m: string[] = []
    for (let size = 0; out.length && m.length < 80 && (!m.length || size + out[0].length <= 15_000);) { size += out[0].length; m.push(out.shift()!) }
    const batch = { n: ++seq, m }
    for (let i = 0; i < 3 && !dead; i++) {
      try { if ((await push(batch)).ok) break } catch { /* réseau : on réessaie */ }
      await sleep(200)
    }
    busy = false; void flush()
  }
  const take = (data: string) => {
    let b: any
    try { b = JSON.parse(data) } catch { return }
    if (!b || dead) return
    heardAt = Date.now()
    if (b.bye) return on.lost()
    if (b.hi === 1) {                                           // l'autre vient d'arriver : il saura qu'on l'entend
      if (ready) { last = 0; on.back?.() }                      // il était déjà là : sa page a été rechargée, ses paquets repartent de 1
      say({ hi: 2 })
    }
    if (!ready) { ready = true; on.ready() }
    if (typeof b.n !== 'number' || b.n <= last) return          // salut, battement, ou paquet déjà reçu
    last = b.n
    for (const m of Array.isArray(b.m) ? b.m : []) if (typeof m === 'string') on.msg(m)
  }
  const listen = async () => {
    const ac = new AbortController(); open.add(ac)
    let renew: ReturnType<typeof setTimeout> | undefined
    try {
      const r = await post({ op: 'stream', room, me }, ac.signal)
      if (!r.ok || !r.body) throw new Error(String(r.status))
      const rd = r.body.getReader(), dec = new TextDecoder()
      for (let buf = ''; ;) {
        const { value, done } = await rd.read()
        if (done) break
        buf += dec.decode(value, { stream: true })
        for (let i = 0; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
          const line = buf.slice(0, i)
          if (line.startsWith('data: subscribe,')) {
            const old = cur; cur = ac; old?.abort(); fails = 0    // la nouvelle écoute est en place : l'ancienne s'arrête
            renew = setTimeout(() => void listen(), 100_000)      // le serveur coupe une écoute longue : la suivante la recouvre
            if (!greeted) { greeted = true; say({ hi: 1 }) }
          } else if (line.startsWith('data: message,')) take(line.slice(line.indexOf(',', 14) + 1))
        }
      }
    } catch { /* coupée, refusée, ou remplacée */ }
    clearTimeout(renew); open.delete(ac)
    if (dead || (cur && cur !== ac)) return                       // une autre écoute a pris la suite
    cur = null; await sleep(Math.min(15_000, 600 * 2 ** fails++))     // serveur en panne : on insiste de moins en moins
    if (!dead && !cur) void listen()
  }
  // un battement toutes les 20 s ; long silence = écoute peut-être morte (on la refait) ; dix minutes = appareil parti
  const beat = setInterval(() => {
    const quiet = Date.now() - heardAt
    if (ready && quiet > 600_000) return on.lost()
    if (ready && quiet > 45_000) cur?.abort()
    say({ k: 1 })
  }, 20_000)
  // la page revient au premier plan : son écoute a pu être gelée entre-temps, on la refait tout de suite
  const wake = () => { if (!dead && ready && document.visibilityState === 'visible') { cur?.abort(); say({ k: 1 }) } }
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', wake)
  void listen()
  return {
    ready: () => ready,
    send: (raw: string) => { out.push(raw); void flush() },
    close: () => { if (dead) return; dead = true; clearInterval(beat); if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', wake); open.forEach((a) => a.abort()); say({ bye: 1 }) },
  }
}

const ROOM_KEY = 'digiart:remote-salon'
const remember = (room: string | null) => { try { if (room) sessionStorage.setItem(ROOM_KEY, room); else sessionStorage.removeItem(ROOM_KEY) } catch { /* stockage fermé : pas de reprise */ } }
const savedRoom = (): string | null => { try { const r = sessionStorage.getItem(ROOM_KEY); return r && /^[0-9a-f]{64}$/.test(r) ? r : null } catch { return null } }

/** Côté tablette, quand sa page a été rechargée : reprend la liaison par le serveur, sans nouveau code, si le PC
 *  écoute encore (il répond en quelques dixièmes de seconde ; sans réponse au bout de 8 s, retour à l'appairage).
 *  `null` s'il n'y a rien à reprendre. */
export function resumeLink(h: Handlers): Link | null {
  const room = savedRoom(); if (!room) return null
  let dead = false, on = false
  const close = (note?: string) => { if (dead) return; dead = true; via.close(); remember(null); h.onState('off', note) }
  h.onState('waiting')
  const via = relayLink(room, 'tel', { msg: h.onMsg, ready: () => { if (!dead && !on) { on = true; h.onState('on') } }, lost: () => close('Liaison coupée.') })
  setTimeout(() => { if (!on) close('') }, 8000)
  return { send: (m) => { if (via.ready()) via.send(JSON.stringify(m)) }, close: () => close() }
}

function wire(pc: RTCPeerConnection, h: Handlers, me: Side) {
  let ch: RTCDataChannel | null = null, dead = false, on = false, failed = '', lan = '?', android = 0
  let via: ReturnType<typeof relayLink> | null = null
  void androidMajor().then((v) => { android = v })
  const seen: Tally = { sent: 0, got: 0, heard: 0 }
  const watch = setInterval(() => { if (pc.connectionState === 'connected') clearInterval(watch); else void tally(pc, seen) }, 1500)
  navigator.permissions?.query({ name: 'local-network' as PermissionName }).then((s) => { lan = s.state }, () => { /* navigateur sans cette autorisation */ })
  const close = (note?: string) => { if (dead) return; dead = true; if (me === 'tel') remember(null); clearInterval(watch); via?.close(); try { ch?.close() } catch { /* déjà fermé */ } try { pc.close() } catch { /* déjà fermé */ } h.onState('off', note) }
  const up = () => { if (!dead && !on) { on = true; h.onState('on') } }   // par le direct ou par le serveur, le premier prêt
  const attach = (c: RTCDataChannel) => {
    ch = c
    c.binaryType = 'arraybuffer'
    c.onopen = up
    c.onclose = () => { if (via?.ready()) ch = null; else close('Liaison coupée.') }   // le serveur relaie encore : il dira si l'autre est parti
    c.onmessage = (e) => { if (typeof e.data === 'string') h.onMsg(e.data); else h.onBin?.(e.data) }
  }
  /** Côté PC : la scène part en vidéo sur la liaison. Réglée pour un dessin : netteté d'abord, 1280 px de large au
   *  plus, 2,5 Mbit/s au plus (un relais Cloudflare en laisse passer bien davantage). */
  const senders: RTCRtpSender[] = []
  const video = (stream: MediaStream) => {
    for (const t of stream.getVideoTracks()) { try { t.contentHint = 'detail'; senders.push(pc.addTrack(t, stream)) } catch { /* pas de vidéo : l'image fixe reste */ } }
  }
  const tune = () => senders.forEach((s) => {
    try {
      const p = s.getParameters(); if (!p.encodings?.length) return
      Object.assign(p.encodings[0], { maxBitrate: 2_500_000, maxFramerate: 30, scaleResolutionDownBy: Math.max(1, (s.track?.getSettings().width ?? 1280) / 1280) })
      ;(p as any).degradationPreference = 'maintain-resolution'
      void s.setParameters(p).catch(() => { /* réglages refusés : ceux du navigateur restent */ })
    } catch { /* idem */ }
  })
  pc.addEventListener('connectionstatechange', () => {
    if (pc.connectionState === 'connected') tune()
    if (pc.connectionState !== 'failed') return
    failed = `${advice(lan)} ${diagnose(pc, seen, lan, android)}`
    if (!via) close(failed)   // sinon le secours par le serveur tient la liaison, ou a jusqu'à son délai pour l'établir
  })
  /** Ouvre le secours par le serveur, en même temps que l'essai direct. Sans liaison au bout de 25 s : échec. */
  const backup = (room: string | null) => {
    if (!room || dead || via) return
    via = relayLink(room, me, { msg: h.onMsg, ready: up, lost: () => close('Liaison coupée.'), back: () => { if (!dead && on) h.onState('on') } })   // l'autre a rechargé sa page : on lui redit tout
    if (me === 'tel') remember(room)
    setTimeout(() => { if (!on) close(failed || advice(lan)) }, 25_000)
  }
  /** Octets par morceaux de 60 ko, sans noyer le canal : on attend qu'il se vide au-delà de 1 Mo en file. */
  const sendBin = async (buf: ArrayBuffer) => {
    const c = ch
    if (c?.readyState !== 'open') return false
    try {
      for (let o = 0; o < buf.byteLength; o += 60_000) {
        while (c.bufferedAmount > 1 << 20) { await sleep(20); if (c.readyState !== 'open') return false }
        c.send(buf.slice(o, o + 60_000))
      }
      return true
    } catch { return false }
  }
  const link: Link = { send: (m) => { const s = JSON.stringify(m); if (ch?.readyState === 'open') ch.send(s); else if (via?.ready()) via.send(s) }, close: () => close(), sendBin }
  return { link, attach, close, backup, video, isDead: () => dead, isOn: () => on }
}

const NONE: Link = { send() { /* pas de liaison */ }, close() { /* pas de liaison */ } }

/** Côté PC : obtient un code, puis attend la tablette (5 min au plus). `scene` : l'image de la scène, envoyée en
 *  vidéo à la tablette quand la liaison directe ou le relais aboutit (jamais par le secours du serveur). */
export async function hostLink(h: Handlers & { onCode(code: string): void }, scene?: MediaStream): Promise<Link> {
  let w: ReturnType<typeof wire> | null = null
  try {
    const net = await network(), pc = peer(net.config)
    w = wire(pc, h, 'pc')
    w.attach(pc.createDataChannel('digiart'))
    if (scene) w.video(scene)
    await pc.setLocalDescription(await pc.createOffer()); await gathered(pc)
    const { code } = await signal({ op: 'offer', sdp: pc.localDescription!.sdp })
    if (w.isDead()) return w.link
    h.onCode(code); h.onState('waiting')
    const live = w
    void (async () => {
      const t0 = Date.now()
      while (!live.isDead() && Date.now() - t0 < 290_000) {
        await sleep(1500); if (live.isDead()) return
        try { const { answer } = await signal({ op: 'wait', code }); if (answer) { await pc.setRemoteDescription({ type: 'answer', sdp: answer }); live.backup(roomOf(pc.localDescription!.sdp)); return } }
        catch { /* coupure passagère : on réessaie au tour suivant */ }
      }
      live.close('Code expiré : redemande-en un.')
    })()
    return w.link
  } catch (e: any) {
    const note = e?.message ?? String(e)
    if (w) w.close(note); else h.onState('off', note)
    return w?.link ?? NONE
  }
}

/** Côté tablette : rejoint le PC avec le code affiché sur son écran. */
export async function joinLink(code: string, h: Handlers): Promise<Link> {
  h.onState('waiting')
  let w: ReturnType<typeof wire> | null = null
  try {
    const net = await network()
    const { offer } = await signal({ op: 'take', code })
    const answerTo = async () => {
      const pc = peer(net.config)
      pc.ontrack = (e) => h.onVideo?.(e.streams[0] ?? new MediaStream([e.track]))   // annoncée dès la lecture de l'offre
      await pc.setRemoteDescription({ type: 'offer', sdp: offer }); await pc.setLocalDescription(await pc.createAnswer()); await gathered(pc)
      return pc
    }
    let pc = await answerTo()
    // sans relais, adresse locale cachée : on demande au navigateur de la donner, puis on refait la réponse avec elle
    const k = addressKinds(pc.localDescription!.sdp)
    if (!net.relay && k.ip === 0 && k.name > 0 && await revealLocalAddress()) { pc.close(); pc = await answerTo() }
    const live = pc, lw = w = wire(live, h, 'tel'); live.ondatachannel = (e) => lw.attach(e.channel)
    await signal({ op: 'answer', code, sdp: live.localDescription!.sdp })
    lw.backup(roomOf(offer))
    setTimeout(() => { if (!lw.isOn()) lw.close('Le PC ne répond pas : son code est-il toujours affiché ?') }, 30_000)
    return w.link
  } catch (e: any) {
    const note = e?.message ?? String(e)
    if (w) w.close(note); else h.onState('off', note)
    return w?.link ?? NONE
  }
}
