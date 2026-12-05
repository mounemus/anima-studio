/**
 * Prise de vue pour la photogrammétrie (`/capture`) : le téléphone photographie l'objet sous tous ses angles et
 * envoie chaque photo à l'atelier « Acquisition 3D » ouvert sur le PC, par la liaison de la télécommande.
 * Déclenchement à la main, ou tout seul : une photo chaque fois que l'appareil a tourné d'un dixième de quart
 * de tour et qu'il est stable (gyroscope), pour ne pas garder de photo floue.
 */
import { useEffect, useRef, useState } from 'react'
import { joinLink, type Link, type LinkState } from '../remote/link'
import { codeFromSearch } from '../remote/Qr'
import { angleDiff, devicePose } from '../spatial/tablet'
import { sendPhoto } from './photo'
import { AtelierMenu } from '../ui/ateliers'

const ACCENT = '#35e0c8'
const SECTORS = 36
/** Réglages à ajuster sur de vrais appareils : côté le plus long d'une photo (px), pas entre deux photos (rad),
 *  vitesse de rotation au-delà de laquelle l'appareil « bouge » (°/s), et temps de calme exigé avant de déclencher (ms). */
const LONG_SIDE = 2400, STEP = Math.PI / 18, MOVING = 14, CALM_MS = 280, MIN_GAP_MS = 700

const draw = (src: CanvasImageSource, w: number, h: number, max: number, q: number) => new Promise<Blob | null>((res) => {
  const k = Math.min(1, max / Math.max(w, h)), c = document.createElement('canvas')
  c.width = Math.round(w * k); c.height = Math.round(h * k)
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height)
  c.toBlob(res, 'image/jpeg', q)
})

export function CapturePage() {
  const [state, setState] = useState<LinkState>('off')
  const [note, setNote] = useState('')
  const [code, setCode] = useState(() => codeFromSearch(location.search))
  const [cam, setCam] = useState<'off' | 'on' | 'refus'>('off')
  const [res, setRes] = useState('')
  const [shot, setShot] = useState(0), [got, setGot] = useState(0)
  const [auto, setAuto] = useState(false)
  const [slow, setSlow] = useState(false)
  const [ring, setRing] = useState<number[]>(() => Array(SECTORS).fill(0))
  const [here, setHere] = useState(-1)       // secteur vers lequel l'appareil est tourné
  const [flash, setFlash] = useState(false)
  const video = useRef<HTMLVideoElement>(null), link = useRef<Link | null>(null)
  const g = useRef({ n: 0, queue: [] as { n: number; blob: Blob }[], pumping: false, heading: NaN, lastHeading: NaN, lastShot: 0, fastAt: 0, sensed: false, busy: false, auto: false }).current
  g.auto = auto

  const handlers = {
    onState: (s: LinkState, n?: string) => { setState(s); if (s === 'off') setNote(n ?? '') },
    onMsg: (raw: string) => { try { const m = JSON.parse(raw); if (m?.t === 'recu' && Number.isInteger(m.total)) setGot(m.total) } catch { /* pas pour nous */ } },
  }
  const join = async () => { if (code.length === 6 && state !== 'waiting') { setNote(''); link.current = await joinLink(code, handlers) } }
  // arrivé par le QR code : la liaison part toute seule, et le code quitte l'adresse (il ne sert qu'une fois)
  const scanned = useRef(false)
  useEffect(() => { if (code.length === 6 && !scanned.current) { scanned.current = true; history.replaceState(null, '', location.pathname); void join() } }, [])
  useEffect(() => () => link.current?.close(), [])

  // ───────── appareil photo (celui du dos), à la plus haute définition que le navigateur accorde ─────────
  useEffect(() => {
    if (state !== 'on') return
    let stream: MediaStream | null = null, dead = false, lock: any
    navigator.mediaDevices?.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } } }).then((s) => {
      if (dead) { s.getTracks().forEach((t) => t.stop()); return }
      stream = s; setCam('on')
      const v = video.current; if (v) { v.srcObject = s; void v.play().catch(() => { /* lancée au premier toucher */ }) }
    }, () => setCam('refus'))
    ;(navigator as any).wakeLock?.request('screen').then((l: any) => { lock = l }).catch(() => { /* refusé : l'écran pourra s'éteindre */ })
    return () => { dead = true; stream?.getTracks().forEach((t) => t.stop()); setCam('off'); lock?.release?.().catch(() => { /* déjà relâché */ }) }
  }, [state])

  // ───────── envoi, une photo à la fois ─────────
  const pump = async () => {
    if (g.pumping) return
    g.pumping = true
    while (g.queue.length && link.current) {
      const { n, blob } = g.queue.shift()!
      const how = await sendPhoto(link.current, n, blob, async () => { const bmp = await createImageBitmap(blob); const b = await draw(bmp, bmp.width, bmp.height, 1280, 0.72); bmp.close(); return b ?? blob })
      setSlow(how === 'lente')
    }
    g.pumping = false
  }
  const shoot = async () => {
    const v = video.current
    if (!v?.videoWidth || g.busy) return
    g.busy = true
    // ponytail: image tirée du flux vidéo (nette et droite partout) ; `ImageCapture.takePhoto()` donnerait la pleine
    // définition du capteur là où il existe, au prix d'une demi-seconde par photo et d'une orientation à corriger.
    const blob = await draw(v, v.videoWidth, v.videoHeight, LONG_SIDE, 0.9)
    g.busy = false
    if (!blob) return
    g.lastShot = performance.now(); g.lastHeading = g.heading
    g.queue.push({ n: g.n++, blob }); setShot(g.n); void pump()
    if (Number.isFinite(g.heading)) { const s = sector(g.heading); setRing((r) => r.map((c, i) => (i === s ? c + 1 : c))) }
    navigator.vibrate?.(25); setFlash(true); setTimeout(() => setFlash(false), 90)
  }
  const sector = (h: number) => ((Math.floor(((h + Math.PI) / (2 * Math.PI)) * SECTORS) % SECTORS) + SECTORS) % SECTORS

  // ───────── gyroscope : cap de l'appareil (anneau) et déclenchement automatique ─────────
  useEffect(() => {
    if (cam !== 'on') return
    const turn = (e: DeviceOrientationEvent) => {
      if (e.alpha === null || e.beta === null || e.gamma === null) return
      g.sensed = true
      g.heading = devicePose(e.alpha, e.beta, e.gamma, screen.orientation?.angle ?? 0).heading
      setHere(sector(g.heading))
      const now = performance.now()
      if (g.auto && now - g.fastAt > CALM_MS && now - g.lastShot > MIN_GAP_MS && (!Number.isFinite(g.lastHeading) || Math.abs(angleDiff(g.heading, g.lastHeading)) >= STEP)) void shoot()
    }
    const move = (e: DeviceMotionEvent) => { const r = e.rotationRate; if (r && Math.hypot(r.alpha ?? 0, r.beta ?? 0, r.gamma ?? 0) > MOVING) g.fastAt = performance.now() }
    window.addEventListener('deviceorientation', turn); window.addEventListener('devicemotion', move)
    return () => { window.removeEventListener('deviceorientation', turn); window.removeEventListener('devicemotion', move) }
  }, [cam])
  const toggleAuto = async () => {
    if (auto) { setAuto(false); return }
    // iPhone et iPad : l'accès au gyroscope se demande, depuis un toucher
    for (const E of [(window as any).DeviceOrientationEvent, (window as any).DeviceMotionEvent]) try { await E?.requestPermission?.() } catch { /* refusé : dit plus bas */ }
    setAuto(true)
    setTimeout(() => { if (!g.sensed) { setAuto(false); setNote('Pas de gyroscope sur cet appareil : déclenche à la main.') } }, 1500)
  }

  const btn: React.CSSProperties = { background: 'rgba(20,22,32,0.78)', border: '1px solid rgba(255,255,255,0.25)', color: '#fff', borderRadius: 12, padding: '10px 14px', fontSize: 14, fontWeight: 600, justifyContent: 'center', cursor: 'pointer' }
  const shell: React.CSSProperties = { position: 'fixed', inset: 0, background: '#05060d', color: '#ddd', fontFamily: 'system-ui', overflow: 'hidden' }

  if (state !== 'on') return (
    <div style={{ ...shell, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ width: 'min(360px, 100%)', display: 'grid', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><strong style={{ color: '#fff', fontSize: 18 }}>Prise de vue 3D</strong><AtelierMenu /></div>
        <p style={{ fontSize: 13, lineHeight: 1.5, margin: 0 }}>Sur le PC : atelier Acquisition 3D → Scan 3D → Téléphone → « Relier le téléphone ». Scanne son QR code, ou tape ici le code à six chiffres.</p>
        <input inputMode="numeric" autoComplete="one-time-code" aria-label="Code à six chiffres affiché sur le PC" placeholder="000000" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          onKeyDown={(e) => { if (e.key === 'Enter') void join() }} style={{ fontSize: 30, letterSpacing: 8, textAlign: 'center', padding: 10, borderRadius: 12, border: '1px solid rgba(255,255,255,0.25)', background: '#0e1018', color: '#fff' }} />
        <button onClick={join} disabled={code.length !== 6 || state === 'waiting'} style={{ ...btn, background: ACCENT, color: '#000', opacity: code.length === 6 ? 1 : 0.5 }}>{state === 'waiting' ? 'Liaison…' : 'Relier au PC'}</button>
        {note && <div role="status" style={{ fontSize: 13, color: '#ffb86b', lineHeight: 1.45 }}>{note}</div>}
      </div>
    </div>
  )

  return (
    <div style={shell}>
      <video ref={video} playsInline muted autoPlay onLoadedMetadata={(e) => setRes(`${e.currentTarget.videoWidth} × ${e.currentTarget.videoHeight}`)} onClick={() => void video.current?.play()}
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', background: '#000' }} />
      {flash && <div style={{ position: 'absolute', inset: 0, background: '#fff', opacity: 0.55, pointerEvents: 'none' }} />}
      <div style={{ position: 'absolute', top: 0, left: 0, right: 0, padding: '10px 12px', display: 'flex', gap: 10, alignItems: 'flex-start', justifyContent: 'space-between', background: 'linear-gradient(rgba(0,0,0,0.65), transparent)' }}>
        <div role="status" style={{ fontSize: 13, lineHeight: 1.4, color: '#fff', textShadow: '0 1px 3px #000' }}>
          <strong style={{ fontSize: 16 }}>{shot} photo{shot > 1 ? 's' : ''}</strong> · {got} reçue{got > 1 ? 's' : ''} par le PC
          <div style={{ color: '#cfd3dc', fontSize: 12 }}>{cam === 'refus' ? 'Appareil photo refusé : l’autoriser pour ce site (cadenas de la barre d’adresse), puis recharger.'
            : slow ? 'Liaison lente (par le serveur) : les photos partent réduites à 1280 px.' : `Tourne autour de l’objet, à trois hauteurs. 30 à 60 photos.${res ? ` Image ${res}.` : ''}`}</div>
          {note && <div style={{ color: '#ffd200', fontSize: 12 }}>{note}</div>}
        </div>
        <button onClick={() => link.current?.close()} style={{ ...btn, padding: '8px 12px', flexShrink: 0 }}>Quitter</button>
      </div>
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: '14px 16px calc(18px + env(safe-area-inset-bottom))', display: 'grid', gridTemplateColumns: '1fr auto 1fr', gap: 12, alignItems: 'center', justifyItems: 'center', background: 'linear-gradient(transparent, rgba(0,0,0,0.7))' }}>
        <button onClick={toggleAuto} aria-pressed={auto} style={{ ...btn, minWidth: 96, background: auto ? ACCENT : btn.background, color: auto ? '#000' : '#fff' }}>{auto ? 'Auto : oui' : 'Auto'}</button>
        <button onClick={() => void shoot()} disabled={cam !== 'on'} aria-label="Prendre une photo" style={{ position: 'relative', width: 104, height: 104, borderRadius: '50%', border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', justifyContent: 'center' }}>
          {/* l'anneau : un secteur par dixième de quart de tour, allumé quand une photo y a été prise ; le trait blanc = où l'appareil est tourné */}
          <svg viewBox="-52 -52 104 104" width={104} height={104} aria-hidden style={{ position: 'absolute', inset: 0 }}>
            {ring.map((c, i) => { const a = (i / SECTORS) * 2 * Math.PI - Math.PI / 2, b = ((i + 0.8) / SECTORS) * 2 * Math.PI - Math.PI / 2
              return <path key={i} d={`M${48 * Math.cos(a)} ${48 * Math.sin(a)}A48 48 0 0 1 ${48 * Math.cos(b)} ${48 * Math.sin(b)}`} fill="none" strokeWidth={i === here ? 8 : 6} stroke={i === here ? '#fff' : c ? ACCENT : 'rgba(255,255,255,0.22)'} /> })}
            <circle r={36} fill={cam === 'on' ? '#fff' : '#666'} />
          </svg>
        </button>
        <div style={{ maxWidth: 120, fontSize: 12, lineHeight: 1.35, color: '#cfd3dc', textAlign: 'center' }}>{auto ? 'Avance un peu, arrête-toi : la photo part seule.' : `${ring.filter(Boolean).length} / ${SECTORS} du tour`}</div>
      </div>
    </div>
  )
}
