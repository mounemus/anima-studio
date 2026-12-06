import { describe, it, expect, vi, beforeEach } from 'vitest'
import { parse, parseHello, parseView, padRect, padToView, moveCursor } from './protocol'
import { addressKinds, advice, roomOf, relayLink } from './link'
import { pairUrl, codeFromSearch } from './Qr'

describe('liaison : adresses annoncées par un appareil', () => {
  const line = (addr: string, typ: string) => `a=candidate:1 1 udp 2113937151 ${addr} 54321 typ ${typ} generation 0`
  it('distingue l\'adresse locale en clair, l\'adresse cachée derrière un nom, et l\'adresse publique', () => {
    const sdp = ['v=0', line('192.168.2.44', 'host'), line('192.168.2.44', 'host tcptype passive'), line('3f1c9a52-7b1e-4c0d-9d8e-2f0a6b7c8d9e.local', 'host'), line('203.0.113.7', 'srflx raddr 0.0.0.0 rport 0'), line('198.51.100.9', 'relay raddr 0.0.0.0 rport 0'), 'a=ice-ufrag:abcd'].join('\r\n')
    expect(addressKinds(sdp)).toEqual({ ip: 2, name: 1, pub: 1, relay: 1, local: ['192.168.2.44'] })
    expect(addressKinds('v=0\r\n')).toEqual({ ip: 0, name: 0, pub: 0, relay: 0, local: [] })
  })
  it('échec complet : le conseil ne parle du réglage du site que si le navigateur a refusé le réseau local', () => {
    expect(advice('denied')).toContain('Paramètres du site')
    for (const lan of ['prompt', 'granted', '?']) { expect(advice(lan)).toContain('secours par le serveur'); expect(advice(lan)).not.toContain('Appareils à proximité') }
  })
  it('QR code : l\'adresse porte le code, et la page ne le relit que s\'il a six chiffres', () => {
    const url = pairUrl('https://exemple.test', '048213')
    expect(url).toBe('https://exemple.test/remote?code=048213')
    expect(codeFromSearch(new URL(url).search)).toBe('048213')
    for (const bad of ['', '?code=12345', '?code=1234567', '?code=12ab56', '?autre=123456']) expect(codeFromSearch(bad)).toBe('')
  })
})

describe('télécommande : messages reçus par le PC', () => {
  it('pointeur : remis dans le cadre, pression bornée, sans stylet = −1', () => {
    expect(parse({ t: 'ptr', x: 0.25, y: 0.5, d: true, p: 0.8 })).toEqual({ t: 'ptr', x: 0.25, y: 0.5, d: true, p: 0.8, c: false, e: false, tx: 0, ty: 0 })
    expect(parse(JSON.stringify({ t: 'ptr', x: 7, y: -3, d: 1, p: 9 }))).toEqual({ t: 'ptr', x: 1, y: 0, d: false, p: 1, c: false, e: false, tx: 0, ty: 0 })   // `d: 1` n'est pas `true`
    expect(parse({ t: 'ptr', x: 0.1, y: 0.1, d: false, c: true })).toEqual({ t: 'ptr', x: 0.1, y: 0.1, d: false, p: -1, c: true, e: false, tx: 0, ty: 0 })
    expect(parse({ t: 'ptr', x: 0.1, y: 0.1, d: true, p: 0.4, e: true })).toMatchObject({ e: true }); expect(parse({ t: 'ptr', x: 0.1, y: 0.1, d: true, e: 1 })).toMatchObject({ e: false })   // bouton du stylet : gomme, seulement si c'est bien vrai
  })
  it('refuse ce qui n\'est pas un message : texte quelconque, nombres absents ou infinis, type inconnu', () => {
    for (const bad of [null, 42, 'bonjour', '{"t":"ptr"}', { t: 'ptr', x: NaN, y: 0 }, { t: 'ptr', x: '0.5', y: 0.5 }, { t: 'tap', x: Infinity, y: 0 }, { t: 'eval', code: 'alert(1)' }, 'x'.repeat(500)]) expect(parse(bad)).toBeNull()
  })
  it('manier l\'espace : valeurs absentes = ne rien faire, valeurs folles = bornées', () => {
    expect(parse({ t: 'nav' })).toEqual({ t: 'nav', dx: 0, dy: 0, s: 1, r: 0, yaw: 0, pitch: 0, cx: 0.5, cy: 0.5, end: false })
    const wild = parse({ t: 'nav', dx: 99, s: 1000, r: -50, yaw: 1e9, end: true })!
    expect(wild).toMatchObject({ dx: 1, s: 2, r: -1, yaw: 1, end: true })
  })
  it('commandes : seulement celles de la liste, avec des données du bon type', () => {
    expect(parse({ t: 'cmd', name: 'undo' })).toEqual({ t: 'cmd', name: 'undo' })
    expect(parse({ t: 'cmd', name: 'plane', data: 'top' })).toEqual({ t: 'cmd', name: 'plane', data: 'top' })
    expect(parse({ t: 'cmd', name: 'zoom', data: 50 })).toEqual({ t: 'cmd', name: 'zoom', data: 2 })
    expect(parse({ t: 'cmd', name: 'orbit', data: [0.2, -9] })).toEqual({ t: 'cmd', name: 'orbit', data: [0.2, -1.6] })
    expect(parse({ t: 'cmd', name: 'depth', data: 1 })).toEqual({ t: 'cmd', name: 'depth', data: 1 }); expect(parse({ t: 'cmd', name: 'depth', data: -99 })).toEqual({ t: 'cmd', name: 'depth', data: -5 }); expect(parse({ t: 'cmd', name: 'depth' })).toBeNull()   // plan avancé ou reculé, en pas entiers bornés
    for (const bad of [{ t: 'cmd', name: 'clearAll' }, { t: 'cmd', name: 'load', data: {} }, { t: 'cmd', name: 'tool', data: '__proto__' }, { t: 'cmd', name: 'tool', data: 7 }, { t: 'cmd', name: 'orbit', data: 'x' }, { t: 'cmd', name: 'zoom' }]) expect(parse(bad)).toBeNull()
  })
  it('stylet : inclinaison bornée à ±90°, nulle si elle manque', () => {
    expect(parse({ t: 'ptr', x: 0.5, y: 0.5, d: true, p: 0.5, tx: 30, ty: -200 })).toMatchObject({ tx: 30, ty: -90 })
    expect(parse({ t: 'ptr', x: 0.5, y: 0.5, d: true, p: 0.5, tx: 'penché' })).toMatchObject({ tx: 0, ty: 0 })
  })
  it('réglages du trait et plan sur l\'objet : couleur en #rrggbb, épaisseur de 1 à 40, noms simples', () => {
    expect(parse({ t: 'cmd', name: 'color', data: '#FF2D78' })).toEqual({ t: 'cmd', name: 'color', data: '#ff2d78' })
    for (const bad of ['rouge', '#fff', '#12345g', 'url(x)', 7]) expect(parse({ t: 'cmd', name: 'color', data: bad })).toBeNull()
    expect(parse({ t: 'cmd', name: 'size', data: 12.4 })).toEqual({ t: 'cmd', name: 'size', data: 12 }); expect(parse({ t: 'cmd', name: 'size', data: 999 })).toEqual({ t: 'cmd', name: 'size', data: 40 }); expect(parse({ t: 'cmd', name: 'size' })).toBeNull()
    expect(parse({ t: 'cmd', name: 'section', data: 'ribbon' })).toEqual({ t: 'cmd', name: 'section', data: 'ribbon' }); expect(parse({ t: 'cmd', name: 'mat', data: '<b>' })).toBeNull()
    expect(parse({ t: 'cmd', name: 'onobj' })).toEqual({ t: 'cmd', name: 'onobj' })
    expect(parse({ t: 'cmd', name: 'apply' })).toEqual({ t: 'cmd', name: 'apply' })   // les réglages du trait donnés à l'objet choisi
    // le curseur de profondeur : valeur bornée, arrondie au centième, refusée si ce n'est pas un nombre
    expect(parse({ t: 'cmd', name: 'depthto', data: 0.4567 })).toEqual({ t: 'cmd', name: 'depthto', data: 0.46 }); expect(parse({ t: 'cmd', name: 'depthto', data: -40 })).toEqual({ t: 'cmd', name: 'depthto', data: -3 }); expect(parse({ t: 'cmd', name: 'depthto', data: '1' })).toBeNull()
  })
  it('symétrie et vues mémorisées : valeurs de la liste, rangs et répétitions bornés', () => {
    expect(parse({ t: 'cmd', name: 'sym', data: 'mirror' })).toEqual({ t: 'cmd', name: 'sym', data: 'mirror' })
    for (const bad of ['miroir', '__proto__', 3, undefined]) expect(parse({ t: 'cmd', name: 'sym', data: bad })).toBeNull()
    expect(parse({ t: 'cmd', name: 'symn', data: 6.4 })).toEqual({ t: 'cmd', name: 'symn', data: 6 }); expect(parse({ t: 'cmd', name: 'symn', data: 900 })).toEqual({ t: 'cmd', name: 'symn', data: 24 }); expect(parse({ t: 'cmd', name: 'symn', data: 0 })).toEqual({ t: 'cmd', name: 'symn', data: 2 })
    expect(parse({ t: 'cmd', name: 'mem' })).toEqual({ t: 'cmd', name: 'mem' })
    expect(parse({ t: 'cmd', name: 'view', data: 2 })).toEqual({ t: 'cmd', name: 'view', data: 2 }); expect(parse({ t: 'cmd', name: 'view', data: 99 })).toEqual({ t: 'cmd', name: 'view', data: 11 }); expect(parse({ t: 'cmd', name: 'view' })).toBeNull()
    expect(parse({ t: 'cmd', name: 'forget', data: -4 })).toEqual({ t: 'cmd', name: 'forget', data: 0 }); expect(parse({ t: 'cmd', name: 'forget', data: 'toutes' })).toBeNull()
  })
  it('vidéo de la scène : la tablette dit si elle la reçoit, par oui ou par non', () => {
    expect(parse({ t: 'vid', on: true })).toEqual({ t: 'vid', on: true }); expect(parse({ t: 'vid', on: 1 })).toEqual({ t: 'vid', on: false }); expect(parse({ t: 'vid' })).toEqual({ t: 'vid', on: false })
  })
  it('gyroscope : une pose complète ou rien ; « coupé » passe toujours', () => {
    expect(parse({ t: 'gyro', on: true, h: 1.2, tilt: 0.4 })).toEqual({ t: 'gyro', on: true, h: 1.2, tilt: 0.4 })
    expect(parse({ t: 'gyro', on: true, h: 1.2 })).toBeNull()
    expect(parse({ t: 'gyro', on: false })).toEqual({ t: 'gyro', on: false, h: 0, tilt: 0 })
  })
  it('annonce du PC lue par la télécommande', () => {
    const h = parseHello(JSON.stringify({ t: 'hello', aspect: 1.6, tool: 'stroke', tools: [{ id: 'stroke', icon: '✏️', label: 'Trait' }, { id: 5 }, null] }))!
    expect(h.aspect).toBe(1.6); expect(h.tools).toEqual([{ id: 'stroke', icon: '✏️', label: 'Trait' }])
    expect(h).toMatchObject({ sym: 'none', symN: 6, views: 0 })                                   // un PC d'avant ces réglages : rien d'enclenché
    expect(parseHello({ t: 'hello', aspect: 1.6, sym: 'radial', symN: 8, views: 3 })).toMatchObject({ sym: 'radial', symN: 8, views: 3 })
    expect(parseHello({ t: 'hello', aspect: 1.6, sym: 'spirale', symN: 400, views: -2 })).toMatchObject({ sym: 'none', symN: 24, views: 0 })
    expect(h).toMatchObject({ color: '#00f0ff', size: 8, section: 'round', mat: 'matte', sections: [], mats: [], swatches: [] })   // réglages du trait absents : valeurs de départ
    const full = parseHello({ t: 'hello', aspect: 1.6, color: '#FFD200', size: 99, section: 'ribbon', mat: 'neon', sections: [{ id: 'round', label: 'Tube rond' }, { id: 'x y', label: 'refusé' }], mats: [{ id: 'neon', label: 'Néon' }, null], swatches: ['#00F0FF', 'javascript:alert(1)', '#ff2d78'] })!
    expect(full).toMatchObject({ color: '#ffd200', size: 40, section: 'ribbon', mat: 'neon', sections: [{ id: 'round', label: 'Tube rond' }], mats: [{ id: 'neon', label: 'Néon' }], swatches: ['#00f0ff', '#ff2d78'] })
    expect(parseHello({ t: 'hello' })).toBeNull(); expect(parseHello('pas du json')).toBeNull()
    // profondeur du plan et objet choisi : annoncés par le PC, bornés ici
    expect(parseHello({ t: 'hello', aspect: 1.6, depth: 0.45, sel: true })).toMatchObject({ depth: 0.45, sel: true })
    expect(parseHello({ t: 'hello', aspect: 1.6, depth: 99, sel: 'oui' })).toMatchObject({ depth: 12, sel: false })
    // plan de travail : le choix et le plan en vigueur ; un PC d'avant ce réglage dessine face à l'écran
    expect(parseHello({ t: 'hello', aspect: 1.6, wp: 'auto', wax: 1 })).toMatchObject({ wp: 'auto', wax: 1 })
    expect(parseHello({ t: 'hello', aspect: 1.6, wp: 'ailleurs', wax: 9 })).toMatchObject({ wp: 'screen', wax: 3 })
    expect(parse({ t: 'cmd', name: 'wplane', data: 'floor' })).toEqual({ t: 'cmd', name: 'wplane', data: 'floor' })
    expect(parse({ t: 'cmd', name: 'wplane', data: 'next' })).toEqual({ t: 'cmd', name: 'wplane', data: 'next' })
    expect(parse({ t: 'cmd', name: 'wplane', data: '__proto__' })).toBeNull()
    expect(parse({ t: 'cmd', name: 'raise' })).toEqual({ t: 'cmd', name: 'raise' })
    expect(parseHello({ t: 'hello', aspect: 1.6 })).toMatchObject({ depth: 0, sel: false })
  })
  it('aperçu de la scène : seulement une petite image JPEG en URL de données', () => {
    const img = 'data:image/jpeg;base64,' + 'A'.repeat(4000)
    expect(parseView(JSON.stringify({ t: 'view', img }))).toBe(img)
    for (const bad of [{ t: 'view', img: 'https://exemple.test/x.jpg' }, { t: 'view', img: 'data:text/html;base64,AAAA' }, { t: 'view', img: 'data:image/jpeg;base64,AA"onerror="x' }, { t: 'view', img: 'data:image/jpeg;base64,' + 'A'.repeat(15_000) }, { t: 'hello', img }, { t: 'view' }]) expect(parseView(JSON.stringify(bad))).toBeNull()
    expect(parseView('pas du json')).toBeNull()
  })
})

describe('télécommande : de la surface tactile à l\'écran du PC', () => {
  it('le cadre garde les proportions du PC, centré dans la surface', () => {
    expect(padRect(400, 800, 2)).toEqual({ x: 0, y: 300, w: 400, h: 200 })       // téléphone debout, PC large : bandes en haut et en bas
    expect(padRect(1000, 500, 1)).toEqual({ x: 250, y: 0, w: 500, h: 500 })      // tablette couchée, fenêtre carrée : bandes sur les côtés
  })
  it('coins et centre du cadre = coins et centre de l\'écran ; hors du cadre = collé au bord', () => {
    const r = padRect(400, 800, 2)
    expect(padToView(0, 300, r)).toEqual({ x: 0, y: 0 }); expect(padToView(400, 500, r)).toEqual({ x: 1, y: 1 }); expect(padToView(200, 400, r)).toEqual({ x: 0.5, y: 0.5 })
    expect(padToView(200, 10, r)).toEqual({ x: 0.5, y: 0 })
  })
  it('un cercle tracé sur la tablette reste un cercle sur le PC', () => {
    const r = padRect(400, 800, 2), W = 1600, H = 800   // écran du PC, mêmes proportions que le cadre
    const a = padToView(200, 400, r), bx = padToView(260, 400, r), by = padToView(200, 460, r)
    expect((bx.x - a.x) * W).toBeCloseTo((by.y - a.y) * H)                       // 60 px de côté = la même distance à l'écran, en large comme en haut
  })
  it('souris : le curseur avance de la même distance à l\'écran dans les deux sens, et s\'arrête aux bords', () => {
    const aspect = 2, W = 1600, H = 800, c = moveCursor({ x: 0.5, y: 0.5 }, 40, 40, 400, aspect)
    expect((c.x - 0.5) * W).toBeCloseTo((c.y - 0.5) * H); expect(c.x).toBeCloseTo(0.65)
    expect(moveCursor({ x: 0.98, y: 0.02 }, 500, -500, 400, aspect)).toEqual({ x: 1, y: 0 })
  })
})

// ───────── la liaison de secours, avec un serveur simulé qui fait suivre ce qui est publié ─────────
describe('liaison de secours par le serveur', () => {
  it('le canal est l\'empreinte de l\'offre', () => {
    const fp = Array.from({ length: 32 }, (_, i) => (i + 160).toString(16).toUpperCase()).join(':')
    expect(roomOf(`v=0\r\na=fingerprint:sha-256 ${fp}\r\na=setup:actpass\r\n`)).toBe(fp.replace(/:/g, '').toLowerCase())
    expect(roomOf('v=0\r\n')).toBeNull()
  })
  it('deux appareils se saluent, puis leurs messages arrivent dans l\'ordre, une seule fois ; partir prévient l\'autre', async () => {
    const subs = new Map<string, Set<ReadableStreamDefaultController<Uint8Array>>>(), enc = new TextEncoder(), sent: [string, string][] = []
    const deliver = (chan: string, data: string) => subs.get(chan)?.forEach((c) => c.enqueue(enc.encode(`data: message,${chan},${data}\n\n`)))
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url: any, init: any) => {
      const b = JSON.parse(init.body)
      if (b.op === 'push') { const chan = `c:${b.to}`; sent.push([chan, b.data]); deliver(chan, b.data); return new Response(JSON.stringify({ ok: true })) }
      const chan = `c:${b.me}`, set = subs.get(chan) ?? subs.set(chan, new Set()).get(chan)!
      let ctl!: ReadableStreamDefaultController<Uint8Array>
      const body = new ReadableStream<Uint8Array>({ start(c) { ctl = c; set.add(c); c.enqueue(enc.encode(`data: subscribe,${chan},1\n\n`)) } })
      init.signal.addEventListener('abort', () => { set.delete(ctl); try { ctl.error(new Error('coupée')) } catch { /* déjà fermée */ } })
      return new Response(body)
    })
    const got = { pc: [] as string[], tel: [] as string[] }; let ready = 0, lost = 0
    let back = 0
    const side = (me: 'pc' | 'tel') => relayLink('ab'.repeat(32), me, { msg: (m) => got[me].push(m), ready: () => ready++, lost: () => lost++, back: () => { if (me === 'pc') back++ } })
    try {
      const tel = side('tel')                                   // le téléphone écoute d'abord : son salut ne trouve personne
      await vi.waitFor(() => expect(sent.length).toBe(1))
      const pc = side('pc')
      await vi.waitFor(() => expect(ready).toBe(2))
      tel.send('a'); tel.send('b'); tel.send('c'); pc.send('bonjour')
      await vi.waitFor(() => { expect(got.pc).toEqual(['a', 'b', 'c']); expect(got.tel).toEqual(['bonjour']) })
      const again = sent.filter(([c, d]) => c === 'c:pc' && d.includes('"n"')).pop()!
      deliver(again[0], again[1]); await new Promise((r) => setTimeout(r, 30))   // le même paquet une seconde fois
      expect(got.pc).toEqual(['a', 'b', 'c'])
      // deux aperçus de 12 000 caractères ne partent pas dans le même envoi (le serveur refuse au-delà de 20 000)
      const big = 'x'.repeat(12_000), before = sent.length
      pc.send(big + '1'); pc.send(big + '2'); pc.send('petit')
      await vi.waitFor(() => expect(got.tel.slice(-3)).toEqual([big + '1', big + '2', 'petit']))
      expect(sent.slice(before).every(([, d]) => d.length <= 20_000)).toBe(true)
      // la page du téléphone est rechargée : une liaison neuve sur le même canal, dont les paquets repartent de 1
      const backBefore = back, tel2 = side('tel')
      await vi.waitFor(() => expect(back).toBe(backBefore + 1))                  // le PC sait qu'il doit tout lui redire
      tel2.send('après rechargement')
      await vi.waitFor(() => expect(got.pc.at(-1)).toBe('après rechargement'))   // et il n'écarte pas ses paquets comme déjà reçus
      tel.close()
      await vi.waitFor(() => expect(lost).toBeGreaterThanOrEqual(1))
      tel2.close()
      pc.close()
    } finally { spy.mockRestore() }
  })
})

// ───────── la fonction serveur d'appairage, avec un stockage en mémoire ─────────
const store = new Map<string, string>(), published: [string, string][] = []
vi.mock('../../api/_lib/kv', () => ({
  kvConfigured: () => true,
  kvRest: () => ({ url: 'https://kv.test', token: 'jeton-kv' }),
  kv: () => ({
    publish: async (c: string, d: string) => { published.push([c, d]); return 1 },
    set: async (k: string, v: string, o?: { nx?: boolean }) => { if (o?.nx && store.has(k)) return null; store.set(k, v); return 'OK' },
    getdel: async (k: string) => { const v = store.get(k) ?? null; store.delete(k); return v },
  }),
}))
vi.mock('../../api/_lib/guard', async (orig) => ({ ...(await orig<typeof import('../../api/_lib/guard')>()), guard: async () => ({ sub: 'admin', email: 'a@b.c' }) }))

describe('appairage : échange de départ par le serveur', () => {
  beforeEach(() => store.clear())
  const call = async (body: unknown, method = 'POST') => {
    const { default: handler } = await import('../../api/pair')
    const res = await handler(new Request('https://x.test/api/pair', { method, ...(method === 'POST' ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) }))
    return { status: res.status, json: await res.json() as any }
  }
  const sdp = (tag: string) => `v=0\r\no=- ${tag} 2 IN IP4 127.0.0.1\r\n`

  it('le PC dépose son offre, la tablette la retire avec le code et répond, le PC récupère la réponse', async () => {
    const { json: { code } } = await call({ op: 'offer', sdp: sdp('pc') })
    expect(code).toMatch(/^\d{6}$/)
    expect((await call({ op: 'wait', code })).json.answer).toBeNull()             // la tablette n'a pas encore répondu
    expect((await call({ op: 'take', code })).json.offer).toBe(sdp('pc'))
    expect((await call({ op: 'answer', code, sdp: sdp('tablette') })).json.ok).toBe(true)
    expect((await call({ op: 'wait', code })).json.answer).toBe(sdp('tablette'))
    expect((await call({ op: 'wait', code })).json.answer).toBeNull()             // la réponse ne sert qu'une fois
  })
  it('un code ne sert qu\'une fois : un second appareil ne peut pas prendre la place', async () => {
    const { json: { code } } = await call({ op: 'offer', sdp: sdp('pc') })
    expect((await call({ op: 'take', code })).status).toBe(200)
    expect((await call({ op: 'take', code })).status).toBe(404)
  })
  it('refuse un code mal formé ou inconnu, une offre qui n\'en est pas une, une offre énorme, une autre méthode', async () => {
    expect((await call({ op: 'take', code: '12ab56' })).status).toBe(400)
    expect((await call({ op: 'take', code: '000000' })).status).toBe(404)
    expect((await call({ op: 'offer', sdp: '<script>' })).status).toBe(400)
    expect((await call({ op: 'offer', sdp: 'v=0' + 'a'.repeat(21_000) })).status).toBe(400)
    expect((await call({ op: 'offer', sdp: 'v=0' + 'a'.repeat(30_000) })).status).toBe(413)
    expect((await call({ op: 'answer', code: '123456', sdp: 42 })).status).toBe(400)
    expect((await call({ op: 'danse', code: '123456' })).status).toBe(400)
    expect((await call(null, 'GET')).status).toBe(405)
  })

  it('liaison de secours : le serveur publie sur le canal de l\'autre appareil et fait suivre l\'écoute du stockage', async () => {
    const room = 'ab'.repeat(32), data = '{"n":1,"m":["x"]}'
    published.length = 0
    expect((await call({ op: 'push', room, to: 'pc', data })).json).toEqual({ ok: true, heard: 1 })
    expect(published).toEqual([[`anima:relay:${room}:pc`, data]])
    for (const bad of [{ room: 'xyz', to: 'pc', data }, { room, to: 'autre', data }, { room, to: 'pc', data: 42 }, { room, to: 'pc', data: 'a\nb' }, { room, to: 'pc', data: 'a'.repeat(20_001) }]) expect((await call({ op: 'push', ...bad })).status).toBe(400)
    expect((await call({ op: 'stream', room, me: 'ailleurs' })).status).toBe(400)
    let asked: any = null
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, init: any) => { asked = { url: String(url), auth: init.headers.authorization }; return new Response('data: subscribe,c,1\n\n') })
    try {
      const { default: handler } = await import('../../api/pair')
      const res = await handler(new Request('https://x.test/api/pair?relais', { method: 'POST', body: JSON.stringify({ op: 'stream', room, me: 'tel' }), headers: { 'content-type': 'application/json' } }))
      expect(res.headers.get('content-type')).toContain('text/event-stream'); expect(await res.text()).toBe('data: subscribe,c,1\n\n')
      expect(asked).toEqual({ url: `https://kv.test/subscribe/${encodeURIComponent(`anima:relay:${room}:tel`)}`, auth: 'Bearer jeton-kv' })
    } finally { spy.mockRestore() }
  })

  describe('serveurs de liaison', () => {
    const P = (globalThis as any).process
    const cloudflare = { iceServers: [{ urls: ['stun:stun.cloudflare.com:3478'] }, { urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turn:turn.cloudflare.com:53?transport=udp', 'turns:turn.cloudflare.com:443?transport=tcp'], username: 'u', credential: 'c' }] }
    const withKeys = async (fetchImpl: any, run: () => Promise<void>) => {
      P.env.TURN_KEY_ID = 'id'; P.env.TURN_KEY_API_TOKEN = 'jeton'
      const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(fetchImpl)
      try { await run() } finally { delete P.env.TURN_KEY_ID; delete P.env.TURN_KEY_API_TOKEN; spy.mockRestore() }
      return spy
    }
    it('sans relais configuré : le serveur public de découverte, et `relay` faux', async () => {
      const { json } = await call({ op: 'ice' })
      expect(json.relay).toBe(false); expect(json.iceServers).toEqual([{ urls: ['stun:stun.l.google.com:19302'] }])
    })
    it('relais configuré : identifiants à durée limitée demandés avec la clé, port 53 retiré, la clé ne sort pas', async () => {
      let asked: any = null
      await withKeys(async (url: string, init: any) => { asked = { url, auth: init.headers.authorization, body: JSON.parse(init.body) }; return new Response(JSON.stringify(cloudflare), { status: 201 }) }, async () => {
        const { json } = await call({ op: 'ice' })
        expect(json.relay).toBe(true)
        expect(json.iceServers[1]).toEqual({ urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turns:turn.cloudflare.com:443?transport=tcp'], username: 'u', credential: 'c' })
        expect(JSON.stringify(json)).not.toContain('jeton')
      })
      expect(asked.url).toBe('https://rtc.live.cloudflare.com/v1/turn/keys/id/credentials/generate-ice-servers')
      expect(asked.auth).toBe('Bearer jeton'); expect(asked.body.ttl).toBeGreaterThan(3600)
    })
    it('relais à identifiants fixes (ExpressTURN, Metered, coturn) : remis tels quels, adresses douteuses écartées', async () => {
      P.env.TURN_URLS = 'turn:relais.exemple.test:3478, turns:relais.exemple.test:443?transport=tcp, http://pas-un-relais, turn:relais.exemple.test:53'; P.env.TURN_USERNAME = 'nom'; P.env.TURN_CREDENTIAL = 'secret'
      try {
        const { json } = await call({ op: 'ice' })
        expect(json.relay).toBe(true)
        expect(json.iceServers.at(-1)).toEqual({ urls: ['turn:relais.exemple.test:3478', 'turns:relais.exemple.test:443?transport=tcp'], username: 'nom', credential: 'secret' })
        delete P.env.TURN_CREDENTIAL
        expect((await call({ op: 'ice' })).json.relay).toBe(false)              // incomplet : pas de relais annoncé
      } finally { delete P.env.TURN_URLS; delete P.env.TURN_USERNAME; delete P.env.TURN_CREDENTIAL }
    })
    it('relais en panne ou clé refusée : on retombe sur la liaison directe, sans erreur pour l\'utilisateur', async () => {
      for (const impl of [async () => new Response('non', { status: 401 }), async () => { throw new Error('réseau') }, async () => new Response(JSON.stringify({ iceServers: [{ urls: ['stun:stun.cloudflare.com:3478'] }] }), { status: 201 })]) {
        await withKeys(impl, async () => { const { status, json } = await call({ op: 'ice' }); expect(status).toBe(200); expect(json.relay).toBe(false); expect(json.iceServers[0].urls[0]).toContain('stun:') })
      }
    })
  })
})
