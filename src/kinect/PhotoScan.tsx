/**
 * Acquisition 3D — scan par photogrammétrie, côté PC : recevoir les photos du téléphone (ou en choisir sur le
 * disque), les confier au pont local qui lance COLMAP, suivre le calcul, puis mettre le maillage en place.
 */
import { useEffect, useRef, useState } from 'react'
import { hostLink, type Link, type LinkState } from '../remote/link'
import { Qr } from '../remote/Qr'
import type { Mesh } from './core'
import { PHOTO_BRIDGE, PLACEMENT, frameFromPoses, parseBridge, photoInbox, placeScan, plyToMesh, type BridgeState, type Frame, type Placement } from './photo'

type SliderProps = { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void; onCommit?: () => void }
interface Ui { btn: React.CSSProperties; hint: React.CSSProperties; accent: string; Slider: (p: SliderProps) => React.ReactNode; Check: (p: { label: string; checked: boolean; onChange: (v: boolean) => void }) => React.ReactNode }

// durées mesurées avec COLMAP 4.2.1 sur une RTX 4070, 36 photos de 1 600 × 1 200 : 2 min 43 s et 5 min 50 s
const QUALITY = [['low', 'Rapide (aperçu : des parties peuvent manquer)'], ['medium', 'Normale (quelques minutes)'], ['high', 'Fine (long, carte graphique chargée)']]
const mmss = (s: number) => `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`

/** `onMesh` : le maillage mis en place, à afficher comme un nouveau scan. */
export function PhotoScan({ ui, onMesh }: { ui: Ui; onMesh: (m: Mesh) => void }) {
  const { btn, hint, accent, Slider, Check } = ui
  const photos = useRef<Blob[]>([]), seen = useRef(new Set<number>()), link = useRef<Link | null>(null)
  const raw = useRef<{ mesh: Mesh; frame: Frame | null } | null>(null)
  const [count, setCount] = useState({ n: 0, mb: 0, thumb: '' })
  const [phone, setPhone] = useState<{ state: LinkState; code?: string; note?: string }>({ state: 'off' })
  const [st, setSt] = useState<BridgeState | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState('')
  const [quality, setQuality] = useState('medium')
  const [place, setPlace] = useState<Placement>(PLACEMENT)
  const [placed, setPlaced] = useState(false)
  const placeNow = useRef(place); placeNow.current = place

  const add = (list: Blob[]) => {
    photos.current.push(...list)
    setCount((c) => { if (c.thumb) URL.revokeObjectURL(c.thumb); const last = photos.current[photos.current.length - 1]; return { n: photos.current.length, mb: photos.current.reduce((s, b) => s + b.size, 0) / 1e6, thumb: last ? URL.createObjectURL(last) : '' } })
  }
  const clear = () => { photos.current = []; seen.current.clear(); add([]); link.current?.send({ t: 'recu', total: 0 }) }
  useEffect(() => () => link.current?.close(), [])

  // ───────── le téléphone ─────────
  const pair = () => {
    if (phone.state !== 'off') { link.current?.close(); return }
    setPhone({ state: 'waiting' })
    const inbox = photoInbox((n, photo) => { if (!seen.current.has(n)) { seen.current.add(n); add([photo]) } link.current?.send({ t: 'recu', total: seen.current.size }) })
    void hostLink({
      onCode: (code) => setPhone((p) => ({ ...p, code })),
      onState: (state, n) => { if (state === 'off') setPhone({ state, note: n }); else setPhone((p) => ({ ...p, state })); if (state === 'on') link.current?.send({ t: 'recu', total: seen.current.size }) },
      onMsg: (m) => { inbox.msg(m) }, onBin: inbox.bin,
    }).then((l) => { link.current = l })
  }

  // ───────── le pont ─────────
  const ask = async (path: string, init?: RequestInit) => {
    const r = await fetch(PHOTO_BRIDGE + path, init), j = r.headers.get('content-type')?.includes('json') ? await r.json().catch(() => null) : null
    if (!r.ok) throw new Error(j?.error ?? `le pont a répondu ${r.status}`)
    return j
  }
  const refresh = async (): Promise<BridgeState | null> => {
    try { const s = parseBridge(await ask('/etat')); setSt(s); if (!s) setNote('Autre chose que le pont répond sur ce port.'); return s }
    catch { setSt(null); setNote('Pont de photogrammétrie introuvable sur ce PC.'); return null }
  }
  // pendant un calcul, l'état est relu toutes les secondes et demie ; à la fin, le maillage est chargé
  const computing = st?.phase === 'calcul'
  useEffect(() => {
    if (!computing) return
    const t = setInterval(async () => { const s = await refresh(); if (s?.phase === 'fini') void load(s) }, 1500)
    return () => clearInterval(t)
  }, [computing])

  const rebuild = async () => {
    setNote(''); setBusy('Recherche du pont…')
    try {
      const s = await refresh()
      if (!s) return
      if (!s.moteur) { setNote('Le pont tourne, mais sans COLMAP : voir sa fenêtre.'); return }
      await ask('/nouveau', { method: 'POST' })
      for (let i = 0; i < photos.current.length; i++) { setBusy(`Envoi des photos au pont : ${i + 1} / ${photos.current.length}`); await ask(`/photo?n=${i}`, { method: 'POST', body: photos.current[i] }) }
      await ask(`/lancer?qualite=${quality}`, { method: 'POST' })
      raw.current = null; setPlaced(false); await refresh()
    } catch (e: any) { setNote(`Refusé : ${e?.message ?? e}`) } finally { setBusy('') }
  }
  const load = async (s: BridgeState) => {
    setBusy('Chargement du maillage…')
    try {
      const r = await fetch(`${PHOTO_BRIDGE}/maillage`)
      if (!r.ok) throw new Error(`le pont a répondu ${r.status}`)
      raw.current = { mesh: plyToMesh(await r.arrayBuffer()), frame: frameFromPoses(s.poses) }
      if (!raw.current.frame) setNote('Position des photos inconnue : le maillage est montré entier, sans redressement.')
      apply(placeNow.current)
    } catch (e: any) { setNote(`Maillage illisible : ${e?.message ?? e}`); setBusy('') }
  }
  const apply = (p: Placement) => {
    const src = raw.current
    if (!src) return
    setBusy('Mise en place…')
    setTimeout(() => { onMesh(placeScan(src.mesh, src.frame, p)); setPlaced(true); setBusy('') }, 30)   // laisser l'écran afficher le message
  }
  const stop = async () => { try { await ask('/arreter', { method: 'POST' }); await refresh() } catch { /* pont parti */ } }

  const on = phone.state === 'on', tris = raw.current ? raw.current.mesh.indices.length / 3 : 0
  return (
    <>
      <p style={hint}>Photogrammétrie : 30 à 60 photos nettes prises tout autour de l'objet, à trois hauteurs, chacune recouvrant la précédente aux deux tiers. Objet et éclairage immobiles ; une surface mate et à motifs marche bien, une surface lisse, brillante ou transparente marche mal.</p>
      <button onClick={pair} aria-pressed={on} style={{ ...btn, background: on ? accent : btn.background, color: on ? '#000' : '#fff' }}>
        📱 {on ? 'Téléphone relié (couper)' : phone.state === 'waiting' ? 'Annuler le code' : 'Relier le téléphone'}
      </button>
      {phone.state === 'waiting' && phone.code && (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', margin: '8px 0' }}>
          <Qr text={`${location.origin}/capture?code=${phone.code}`} size={104} />
          <div style={{ fontSize: 12, lineHeight: 1.45 }}>Scanne ce code avec le téléphone, ou ouvre <code>/capture</code> et tape le code<div style={{ fontSize: 22, letterSpacing: 3, color: '#fff', fontWeight: 700 }}>{phone.code.slice(0, 3)} {phone.code.slice(3)}</div></div>
        </div>
      )}
      {phone.note && <div role="status" style={{ ...hint, color: '#ffb86b' }}>{phone.note}</div>}
      <label style={{ ...btn, display: 'flex', marginTop: 6, fontWeight: 400 }}>
        … ou choisir des photos sur ce PC
        <input type="file" accept="image/jpeg,image/png" multiple hidden onChange={(e) => { add([...(e.target.files ?? [])].filter((f) => /^image\/(jpeg|png)$/.test(f.type))); e.target.value = '' }} />
      </label>
      {count.n > 0 && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '8px 0' }}>
          {count.thumb && <img src={count.thumb} alt="Dernière photo reçue" style={{ width: 64, height: 48, objectFit: 'cover', borderRadius: 6 }} />}
          <div role="status" style={{ flex: 1, fontSize: 12, color: '#7ddc9a' }}>{count.n} photo{count.n > 1 ? 's' : ''} · {count.mb.toFixed(1)} Mo</div>
          <button onClick={clear} disabled={!!busy || computing} style={{ ...btn, width: 'auto', padding: '6px 10px' }}>Vider</button>
        </div>
      )}
      <label style={{ fontSize: 11, color: '#aaa', display: 'block', marginTop: 8 }}>Qualité du calcul
        <select value={quality} onChange={(e) => setQuality(e.target.value)} disabled={computing} style={{ ...btn, fontWeight: 400, marginTop: 3 }}>
          {QUALITY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </label>
      {computing ? <>
        <div role="status" style={{ ...hint, color: '#7ddc9a' }}>{st!.etape} · {st!.pct} % · {mmss(st!.secondes)}</div>
        <div style={{ height: 6, borderRadius: 3, background: 'rgba(255,255,255,0.12)', overflow: 'hidden' }}><div style={{ width: `${st!.pct}%`, height: '100%', background: accent, transition: 'width 0.6s' }} /></div>
        <button onClick={stop} style={{ ...btn, marginTop: 6 }}>Arrêter le calcul</button>
      </> : <button onClick={rebuild} disabled={!!busy || count.n < 5} style={{ ...btn, background: accent, color: '#000', marginTop: 6 }}>{busy || `Reconstruire en 3D (${count.n} photo${count.n > 1 ? 's' : ''})`}</button>}
      {note && <div role="status" style={{ ...hint, color: '#ffd200' }}>{note}</div>}
      {st?.phase === 'erreur' && <div role="status" style={{ ...hint, color: '#ff6b6b' }}>{st.note}</div>}
      {st?.phase === 'fini' && <div style={{ ...hint, color: '#7ddc9a' }}>{st.moteur} : {st.note}, en {mmss(st.secondes)}.{tris ? ` Maillage brut : ${tris.toLocaleString('fr')} triangles.` : ''}</div>}
      {st ? st.sim && <div style={{ ...hint, color: '#ffd200' }}>Moteur simulé : le résultat est un objet d'essai, pas celui des photos.</div>
        : <p style={hint}>Le calcul se fait sur ce PC, par le pont : double-clic sur <code>bridge\photo\lancer.cmd</code> dans le dossier de DigiArt. Il lui faut COLMAP (libre) ; sa fenêtre dit où le poser. Chrome demandera l'accès au réseau local, comme pour le Kinect.</p>}
      {placed && <>
        <div style={{ fontSize: 11, color: '#aaa', marginTop: 10 }}>Mise en place de l'objet</div>
        <Slider label="Garder autour du point visé" value={place.rayon} min={0.15} max={1.5} step={0.05} unit=" × la distance" onChange={(v) => setPlace({ ...place, rayon: v })} onCommit={() => apply(place)} />
        <Slider label="Plus grande dimension réelle" value={place.taille} min={10} max={2000} step={5} unit=" mm" onChange={(v) => setPlace({ ...place, taille: v })} onCommit={() => apply(place)} />
        <Check label="Retirer la table sous l'objet" checked={place.support} onChange={(v) => { const p = { ...place, support: v }; setPlace(p); apply(p) }} />
        <p style={hint}>La photogrammétrie ne connaît ni l'échelle ni la verticale : l'objet est redressé d'après la tenue du téléphone, et mis à la dimension donnée ici. Mesurer l'objet pour un export juste.</p>
      </>}
    </>
  )
}
