/**
 * Acquisition 3D — scan d'après photos : les recevoir du téléphone (ou en prendre / en choisir sur cet appareil),
 * puis reconstruire l'objet, par l'un de deux moteurs :
 * - « sur cet appareil » (`segment.ts`, `hull.ts`) : silhouettes détourées par MediaPipe puis volume sculpté par
 *   calcul. Rien à installer, marche sur le téléphone lui-même ; forme approchée (creux comblés) ;
 * - « COLMAP » (`photo.ts`) : photogrammétrie par le pont local d'un PC. Mesure fidèle, mais il faut le pont.
 */
import { useEffect, useRef, useState } from 'react'
import { hostLink, type Link, type LinkState } from '../remote/link'
import { Qr } from '../remote/Qr'
import type { Mesh } from './core'
import type { Origin } from './advice'
import { takePhotos } from './handoff'
import { CAPTURES, RELIEFS, SHAPES, SUBJECTS, captureOf, shapeOf, subjectOf, type Capture, type Relief, type Shape, type Subject } from './hull'
import { PHOTO_BRIDGE, PLACEMENT, frameFromPoses, parseBridge, photoInbox, placeScan, plyToMesh, type BridgeState, type Frame, type Placement } from './photo'
import type { ScanResult } from './segment'
import { GEN_MODELS, genModelOf, type GenModel } from './gen'
import type { GenResult } from './genscan'

type SliderProps = { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void; onCommit?: () => void }
/** `phone` : affichage téléphone (le sujet d'abord, un seul geste : scanner ; ni liaison ni pont de PC).
 *  `onCapture` : cet appareil a un appareil photo au dos, il peut photographier lui-même (page de prise de vue). */
interface Ui { btn: React.CSSProperties; hint: React.CSSProperties; accent: string; Slider: (p: SliderProps) => React.ReactNode; Check: (p: { label: string; checked: boolean; onChange: (v: boolean) => void }) => React.ReactNode
  phone?: boolean; onCapture?: (sujet: Subject, forme: Shape, prise: Capture) => void }

// durées mesurées avec COLMAP 4.2.1 sur une RTX 4070, 36 photos de 1 600 × 1 200 : 2 min 43 s et 5 min 50 s
const QUALITY = [['low', 'Rapide (aperçu : des parties peuvent manquer)'], ['medium', 'Normale (quelques minutes)'], ['high', 'Fine (long, carte graphique chargée)']]
/** Finesse de la grille du moteur sur l'appareil (cases par côté). */
const FINESSE = [['64', 'Rapide'], ['96', 'Normale'], ['128', 'Fine']]
const mmss = (s: number) => `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`
const okPose = (b: unknown): b is number[] => Array.isArray(b) && b.length === 9 && b.every((v) => typeof v === 'number' && Number.isFinite(v))
type Engine = 'ici' | 'colmap'

/** `onMesh` : le maillage mis en place, à afficher comme un nouveau scan. */
export function PhotoScan({ ui, onMesh }: { ui: Ui; onMesh: (m: Mesh, origine: Origin) => void }) {
  const { btn, hint, accent, Slider, Check } = ui
  const photos = useRef<Blob[]>([]), bases = useRef<(number[] | null)[]>([]), seen = useRef(new Set<number>()), poseOf = useRef(new Map<number, number[]>()), link = useRef<Link | null>(null)
  const raw = useRef<{ mesh: Mesh; frame: Frame | null; hull: boolean } | null>(null)
  const [count, setCount] = useState({ n: 0, mb: 0, thumb: '', posed: 0 })
  const [phone, setPhone] = useState<{ state: LinkState; code?: string; note?: string }>({ state: 'off' })
  const [engine, setEngine] = useState<Engine>('ici')
  const [st, setSt] = useState<BridgeState | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState('')
  const [quality, setQuality] = useState('medium')
  const [res, setRes] = useState('96'), [elev, setElev] = useState(25), [cut, setCut] = useState(0)
  const [subject, setSubject] = useState<Subject>('objet'), [shape, setShape] = useState<Shape>('libre')
  const [skip, setSkip] = useState<ReadonlySet<number>>(new Set())      // photos écartées à la main, sur la planche de contrôle
  const [prise, setPrise] = useState<Capture>('main')                    // à la main, ou table tournante (appareil fixe)
  const turns = useRef<number[] | undefined>(undefined)                  // part de tour de chaque image d'un tour filmé
  const [relief, setRelief] = useState<Relief>(() => RELIEFS.find((x) => x.id === localStorage.getItem('digiart:scan:relief'))?.id ?? '')                             // relief par IA : la profondeur estimée de chaque photo creuse l'enveloppe
  const now = useRef({ subject, shape, skip, table: prise === 'table', relief }); now.current = { subject, shape, skip, table: prise === 'table', relief }
  const [prog, setProg] = useState<{ label: string; t: number } | null>(null)
  const [report, setReport] = useState<ScanResult | null>(null)
  // IA générative : un modèle refait l'objet d'après quelques photos, l'atelier le recale et le note sur les silhouettes
  const [gen, setGen] = useState<GenModel>(() => genModelOf(localStorage.getItem('digiart:scan:ia')).id), [ai, setAi] = useState<GenResult | null>(null)
  const hullMesh = useRef<Mesh | null>(null)
  const [place, setPlace] = useState<Placement>(PLACEMENT)
  const [placed, setPlaced] = useState(false)
  const placeNow = useRef(place); placeNow.current = place
  // téléphone : le résultat d'abord. Le rapport du scan remonte en tête du panneau dès qu'il arrive.
  const reportBox = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!report || !ui.phone) return
    const t = setTimeout(() => reportBox.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 250)   // après la mise en place : ce qui suit le rapport doit exister pour qu'il puisse monter
    return () => clearTimeout(t)
  }, [report])

  const add = (list: Blob[], poses: (number[] | null)[] = []) => {
    photos.current.push(...list); bases.current.push(...list.map((_, i) => poses[i] ?? null))
    setCount((c) => { if (c.thumb) URL.revokeObjectURL(c.thumb); const last = photos.current[photos.current.length - 1]; return { n: photos.current.length, mb: photos.current.reduce((s, b) => s + b.size, 0) / 1e6, thumb: last ? URL.createObjectURL(last) : '', posed: bases.current.filter(Boolean).length } })
  }
  const clear = () => { photos.current = []; bases.current = []; turns.current = undefined; seen.current.clear(); poseOf.current.clear(); add([]); setReport(null); setSkip(new Set()); link.current?.send({ t: 'recu', total: 0 }) }
  useEffect(() => () => link.current?.close(), [])

  // ───────── le téléphone ─────────
  const pair = () => {
    if (phone.state !== 'off') { link.current?.close(); return }
    setPhone({ state: 'waiting' })
    const inbox = photoInbox((n, photo) => { if (!seen.current.has(n)) { seen.current.add(n); add([photo], [poseOf.current.get(n) ?? null]) } link.current?.send({ t: 'recu', total: seen.current.size }) })
    // l'orientation de l'appareil précède chaque photo : elle sert au moteur « sur cet appareil »
    const pose = (m: string) => { try { const j = JSON.parse(m); if (j?.t === 'pose' && Number.isInteger(j.n) && okPose(j.b)) poseOf.current.set(j.n, j.b) } catch { /* pas pour nous */ } }
    void hostLink({
      onCode: (code) => setPhone((p) => ({ ...p, code })),
      onState: (state, n) => { if (state === 'off') setPhone({ state, note: n }); else setPhone((p) => ({ ...p, state })); if (state === 'on') link.current?.send({ t: 'recu', total: seen.current.size }) },
      onMsg: (m) => { if (!inbox.msg(m)) pose(m) }, onBin: inbox.bin,
    }).then((l) => { link.current = l })
  }

  // ───────── moteur sur cet appareil : silhouettes ─────────
  const scanHere = async (trim = cut) => {
    setNote(''); setReport(null); setProg({ label: 'Chargement du détourage (6 Mo, une fois)', t: 0 })
    try {
      const { silhouetteScan } = await import('./segment')   // MediaPipe n'est chargé que si l'on s'en sert
      const r = await silhouetteScan(photos.current, bases.current, { res: Number(res), elev, cut: trim, ...now.current, turns: turns.current?.length === photos.current.length ? turns.current : undefined, onStep: (label, t) => setProg({ label, t }) })
      raw.current = { mesh: r.mesh, frame: null, hull: true }; hullMesh.current = r.mesh; setAi(null); setReport(r); apply(placeNow.current)
    } catch (e: any) { setNote(`Reconstruction impossible : ${e?.message ?? e}`) } finally { setProg(null) }
  }
  const scanAi = async () => {
    if (!report || !hullMesh.current) return
    setNote(''); setProg({ label: 'IA générative', t: 0 })
    try {
      const { aiScan } = await import('./genscan')
      const r = await aiScan(photos.current, report.cams, report.owner, report.crops, hullMesh.current, gen, (label, t) => setProg({ label, t }))
      raw.current = { mesh: r.mesh, frame: null, hull: true }; setAi(r); apply(placeNow.current)
    } catch (e: any) { setNote(`IA générative : ${e?.message ?? e}`) } finally { setProg(null) }
  }
  const backToHull = () => { if (hullMesh.current) { raw.current = { mesh: hullMesh.current, frame: null, hull: true }; setAi(null); apply(placeNow.current) } }
  // arrivé de la page de prise de vue sur ce même appareil : les photos sont là, on reconstruit tout de suite
  useEffect(() => {
    const p = takePhotos()
    if (!p?.photos.length) return
    const sub = subjectOf(p.sujet).id, sh = shapeOf(p.forme).id, pr = captureOf(p.prise).id
    setSubject(sub); setShape(sh); setPrise(pr); turns.current = p.tours; now.current = { ...now.current, subject: sub, shape: sh, table: pr === 'table' }; add(p.photos, p.bases); void scanHere()
  }, [])

  // ───────── moteur COLMAP : le pont d'un PC ─────────
  const ask = async (path: string, init?: RequestInit) => {
    const r = await fetch(PHOTO_BRIDGE + path, init), j = r.headers.get('content-type')?.includes('json') ? await r.json().catch(() => null) : null
    if (!r.ok) throw new Error(j?.error ?? `le pont a répondu ${r.status}`)
    return j
  }
  const refresh = async (): Promise<BridgeState | null> => {
    try { const s = parseBridge(await ask('/etat')); setSt(s); if (!s) setNote('Autre chose que le pont répond sur ce port.'); return s }
    catch { setSt(null); setNote('Pont COLMAP introuvable sur ce PC : le lancer, ou choisir le moteur « Sur cet appareil », qui n’en a pas besoin.'); return null }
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
      raw.current = null; setPlaced(false); setReport(null); await refresh()
    } catch (e: any) { setNote(`Refusé : ${e?.message ?? e}`) } finally { setBusy('') }
  }
  const load = async (s: BridgeState) => {
    setBusy('Chargement du maillage…')
    try {
      const r = await fetch(`${PHOTO_BRIDGE}/maillage`)
      if (!r.ok) throw new Error(`le pont a répondu ${r.status}`)
      raw.current = { mesh: plyToMesh(await r.arrayBuffer()), frame: frameFromPoses(s.poses), hull: false }
      if (!raw.current.frame) setNote('Position des photos inconnue : le maillage est montré entier, sans redressement.')
      else if (s.poses.length < s.photos * 0.8) setNote(`Seulement ${s.poses.length} photos sur ${s.photos} ont trouvé leur place : l'objet peut être incomplet. Refaire des photos qui se recouvrent davantage.`)
      apply(placeNow.current)
    } catch (e: any) { setNote(`Maillage illisible : ${e?.message ?? e}`); setBusy('') }
  }
  const apply = (p: Placement) => {
    const src = raw.current
    if (!src) return
    setBusy('Mise en place…')
    // le volume sculpté est déjà droit (la verticale est celle du gyroscope) et sans table : seule l'échelle reste à donner
    setTimeout(() => { onMesh(placeScan(src.mesh, src.frame, src.hull ? { ...p, support: false } : p), src.hull ? 'silhouettes' : 'photogrammetrie'); setPlaced(true); setBusy('') }, 30)   // laisser l'écran afficher le message
  }
  const stop = async () => { try { await ask('/arreter', { method: 'POST' }); await refresh() } catch { /* pont parti */ } }

  const on = phone.state === 'on', here = engine === 'ici' || !!ui.phone, tris = raw.current ? raw.current.mesh.indices.length / 3 : 0, working = !!busy || computing || !!prog
  const form = shapeOf(shape), need = here ? form.min : 5, allPosed = count.n > 0 && count.posed === count.n
  // toutes les photos prises du même endroit : l'appareil n'a pas tourné autour du sujet, c'est donc le sujet qui tournait
  const still = prise !== 'table' && count.n > 3 && allPosed && bases.current.every((b) => b![6] * bases.current[0]![6] + b![7] * bases.current[0]![7] + b![8] * bases.current[0]![8] > 0.98)
  const toggle = (i: number) => setSkip((old) => { const n = new Set(old); if (!n.delete(i)) n.add(i); return n })
  const sel: React.CSSProperties = { ...btn, fontWeight: 400, marginTop: 3, colorScheme: 'dark' }, opt: React.CSSProperties = { color: '#f2f2f5', background: '#16171f' }
  const pick = (id: Engine, label: string, title: string) => <button onClick={() => setEngine(id)} aria-pressed={engine === id} title={title} disabled={working} style={{ ...btn, padding: '8px 4px', fontSize: 12, background: engine === id ? accent : btn.background, color: engine === id ? '#000' : '#fff' }}>{label}</button>
  const bad = report ? report.flags.filter((f) => f && f !== 'objet coupé par le bord').length : 0, cropped = report ? report.flags.filter((f) => f === 'objet coupé par le bord').length : 0
  const level = !report ? '' : report.coherence >= 0.85 ? 'bon' : report.coherence >= 0.7 ? 'moyen' : report.coherence >= 0.6 ? 'faible' : 'échec'
  // le sujet et sa forme : en tête sur téléphone (on choisit, puis on photographie), avec le moteur sur PC
  const subjectForm = <>
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 6 }}>
      <label style={{ fontSize: 11, color: '#aaa' }}>Sujet
        <select value={subject} onChange={(e) => setSubject(e.target.value as Subject)} disabled={working} style={sel}>{SUBJECTS.map((x) => <option key={x.id} value={x.id} style={opt}>{x.label}</option>)}</select>
      </label>
      <label style={{ fontSize: 11, color: '#aaa' }}>Forme
        <select value={shape} onChange={(e) => setShape(e.target.value as Shape)} disabled={working} style={sel}>{SHAPES.map((x) => <option key={x.id} value={x.id} style={opt}>{x.label}</option>)}</select>
      </label>
    </div>
    <label style={{ fontSize: 11, color: '#aaa', display: 'block', marginTop: 6 }}>Prise de vue
      <select value={prise} onChange={(e) => setPrise(e.target.value as Capture)} disabled={working} style={sel}>{CAPTURES.map((x) => <option key={x.id} value={x.id} style={opt}>{x.label}</option>)}</select>
    </label>
    <p style={hint}><strong style={{ color: '#fff' }}>{prise === 'table' ? captureOf(prise).hint : form.hint}</strong> {subjectOf(subject).hint} {prise === 'table' ? 'Des photos déjà prises sur une table tournante doivent couvrir un tour complet, à intervalles réguliers.' : 'Plus la forme est connue d’avance, moins il faut de photos.'} Calcul sur l'appareil ; les creux que les contours ne montrent pas sont comblés.</p>
  </>
  return (
    <>
      {!ui.phone && <p style={hint}>Des photos du sujet, gardé seul au centre de l'image, toujours à la même distance. Sujet et éclairage immobiles, fond dégagé.</p>}
      {ui.phone && subjectForm}
      {ui.onCapture && <button onClick={() => ui.onCapture!(subject, shape, prise)} disabled={working} style={{ ...btn, background: accent, color: '#000', marginBottom: 6, ...(ui.phone ? { fontSize: 16, padding: 15 } : null) }}>{prise === 'table' ? '⏺' : '📷'} {count.n ? (prise === 'table' ? 'Refilmer un tour' : 'Refaire les photos') : prise === 'table' ? 'Filmer un tour de table' : `Scanner avec ${ui.phone ? 'ce téléphone' : 'cet appareil'}`}</button>}
      {!ui.phone && <>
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
      </>}
      <label style={{ ...btn, display: 'flex', marginTop: 6, fontWeight: 400 }}>
        {ui.phone ? '… ou choisir des photos déjà prises' : '… ou prendre / choisir des photos sur cet appareil'}
        <input type="file" accept="image/jpeg,image/png" multiple hidden onChange={(e) => { add([...(e.target.files ?? [])].filter((f) => /^image\/(jpeg|png)$/.test(f.type))); e.target.value = '' }} />
      </label>
      {count.n > 0 && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '8px 0' }}>
          {count.thumb && <img src={count.thumb} alt="Dernière photo reçue" style={{ width: 64, height: 48, objectFit: 'cover', borderRadius: 6 }} />}
          <div role="status" style={{ flex: 1, fontSize: 12, color: '#7ddc9a' }}>{count.n} photo{count.n > 1 ? 's' : ''} · {count.mb.toFixed(1)} Mo</div>
          <button onClick={clear} disabled={working} style={{ ...btn, width: 'auto', padding: '6px 10px' }}>Vider</button>
        </div>
      )}
      {!ui.phone && <>
        <div style={{ fontSize: 11, color: '#aaa', marginTop: 8 }}>Moteur de reconstruction</div>
        <div style={{ display: 'flex', gap: 6, margin: '4px 0 6px' }}>
          {pick('ici', 'Sur cet appareil', 'Silhouettes : calcul dans le navigateur, téléphone compris. Rien à installer.')}
          {pick('colmap', 'COLMAP (pont du PC)', 'Photogrammétrie par le pont local : mesure fidèle, demande un PC avec le pont lancé.')}
        </div>
      </>}
      {here ? <>
        {!ui.phone && subjectForm}
        {shape !== 'revolution' && <>
          <label style={{ fontSize: 11, color: '#aaa', display: 'block' }}>Relief par IA (expérimental)
            <select value={relief} onChange={(e) => { const v = e.target.value as Relief; setRelief(v); localStorage.setItem('digiart:scan:relief', v) }} disabled={working} style={sel}>{RELIEFS.map((x) => <option key={x.id} value={x.id} style={opt}>{x.label}</option>)}</select>
          </label>
          {relief && <p style={{ ...hint, marginTop: 0 }}>Un modèle de profondeur estime le relief de chaque photo et creuse la forme. Il tourne sur l'appareil ; 40 à 80 Mo sont téléchargés la première fois, puis gardés. {relief === 'marque' ? 'Marqué : plus de relief, mais les parties minces et les bords peuvent être rognés.' : 'Prudent : ne creuse que ce dont le modèle est sûr ; effet souvent faible.'} Relief plausible, pas une mesure.</p>}
        </>}
        {(!ui.phone || count.n > 0) && <label style={{ fontSize: 11, color: '#aaa', display: 'block' }}>Finesse
          <select value={res} onChange={(e) => setRes(e.target.value)} disabled={working} style={sel}>{FINESSE.map(([v, l]) => <option key={v} value={v} style={opt}>{l}</option>)}</select>
        </label>}
        {count.n > 0 && !allPosed && <>
          <Slider label="Hauteur des prises de vue" value={elev} min={0} max={60} step={5} unit="°" onChange={setElev} />
          <p style={hint}>Ces photos n'ont pas l'orientation de l'appareil (prises hors de la page de prise de vue) : {prise === 'table' ? 'on suppose l’appareil posé à cette hauteur au-dessus du sujet.' : shape === 'revolution' ? 'on suppose qu’elles sont prises à cette hauteur.' : shape === 'symetrique' ? 'on suppose un demi-tour régulier, de la face au dos, à cette hauteur.' : 'on suppose un tour complet et régulier autour de l’objet, à cette hauteur.'}</p>
        </>}
      </> : <label style={{ fontSize: 11, color: '#aaa', display: 'block' }}>Qualité du calcul
        <select value={quality} onChange={(e) => setQuality(e.target.value)} disabled={computing} style={{ ...btn, fontWeight: 400, marginTop: 3 }}>
          {QUALITY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </label>}
      {prog ? <>
        <div role="status" style={{ ...hint, color: '#7ddc9a' }}>{prog.label} · {Math.round(prog.t * 100)} %</div>
        <div style={{ height: 6, borderRadius: 3, background: 'rgba(255,255,255,0.12)', overflow: 'hidden' }}><div style={{ width: `${prog.t * 100}%`, height: '100%', background: accent, transition: 'width 0.3s' }} /></div>
      </> : computing ? <>
        <div role="status" style={{ ...hint, color: '#7ddc9a' }}>{st!.etape} · {st!.pct} % · {mmss(st!.secondes)}</div>
        <div style={{ height: 6, borderRadius: 3, background: 'rgba(255,255,255,0.12)', overflow: 'hidden' }}><div style={{ width: `${st!.pct}%`, height: '100%', background: accent, transition: 'width 0.6s' }} /></div>
        <button onClick={stop} style={{ ...btn, marginTop: 6 }}>Arrêter le calcul</button>
      </> : (!ui.phone || count.n > 0) && <button onClick={() => void (here ? scanHere() : rebuild())} disabled={!!busy || count.n < need} style={{ ...btn, background: accent, color: '#000', marginTop: 6 }}>{busy || `Reconstruire en 3D (${count.n} photo${count.n > 1 ? 's' : ''})`}</button>}
      {!working && count.n > 0 && count.n < need && <div style={hint}>Il en faut au moins {need}.</div>}
      {note && <div role="status" style={{ ...hint, color: '#ffd200' }}>{note}</div>}
      {here && report && (
        <div ref={reportBox} role="status" style={{ fontSize: 11, lineHeight: 1.5, scrollMarginTop: 10, background: level === 'échec' ? 'rgba(255,107,107,0.1)' : 'rgba(53,224,200,0.08)', border: `1px solid ${level === 'échec' ? 'rgba(255,107,107,0.5)' : 'rgba(53,224,200,0.3)'}`, borderRadius: 8, padding: 8, margin: '6px 0' }}>
          <div style={{ color: level === 'bon' ? '#7ddc9a' : level === 'moyen' ? '#ffd200' : '#ff6b6b', fontWeight: 600, fontSize: 12 }}>
            {level === 'échec' ? `Reconstruction non fiable : accord des silhouettes ${Math.round(report.coherence * 100)} %` : `Accord des silhouettes : ${Math.round(report.coherence * 100)} % · ${level}`}
          </div>
          {level === 'échec' && <div style={{ color: '#ffb86b' }}>Les photos ne désignent pas un même objet : regarder les vignettes ci-dessous. La partie claire est ce que le moteur a pris pour le sujet ; si c'est le décor, refaire les photos avec le sujet seul, sur un fond dégagé, bien au centre.</div>}
          <div>{report.views} photo{report.views > 1 ? 's' : ''} utilisée{report.views > 1 ? 's' : ''} sur {report.flags.length}{bad ? ` ; ${bad} écartée${bad > 1 ? 's' : ''}` : ''}{cropped ? ` ; ${cropped} où le cadre coupe le sujet` : ''}.</div>
          {still ? <div style={{ color: '#ffd200' }}>L'appareil n'a pas tourné autour du sujet : les angles sont devinés. Si le sujet est sur une table tournante, choisir « Table tournante » dans « Prise de vue » et filmer un tour.</div>
            : level !== 'échec' && level !== 'bon' && <div style={{ color: '#ffb86b' }}>Pour mieux faire : sujet au centre du cercle, même distance, fond dégagé.</div>}
          {report.relief ? <div>Relief par IA : profondeur de {report.relief.views} photos, {Math.round(report.relief.carved * 100)} % du volume retiré ({report.relief.engine}).</div> : report.reliefNote && <div style={{ color: '#ffb86b' }}>Relief par IA non appliqué : {report.reliefNote}.</div>}
          <div>Orientation : {report.pose === 'tour régulier' ? (allPosed ? 'le gyroscope ne s’accordait pas avec les photos, tour régulier supposé.' : 'pas de gyroscope, tour régulier supposé.') : `${report.pose}.`} {report.table ? 'Table trouvée : dessous à plat.' : 'Une seule hauteur de prise de vue : le cône sous le pied est retiré quand il est reconnu ; sinon, réglage ci-dessous ou une photo de plus haut.'}</div>
          {level !== 'échec' && !prog && (
            <div style={{ fontSize: 11, lineHeight: 1.5, border: '1px solid rgba(255,210,0,0.35)', borderRadius: 8, padding: 8, margin: '6px 0' }}>
              <div style={{ color: '#ffd200', fontWeight: 600, fontSize: 12 }}>Pour un objet fidèle : IA générative (fal.ai)</div>
              {ai && <div role="status" style={{ color: ai.score >= 0.8 ? '#7ddc9a' : ai.score >= 0.65 ? '#ffd200' : '#ff6b6b' }}>{genModelOf(ai.model).label} : accord avec les {report.cams.length} silhouettes {Math.round(ai.score * 100)} % (enveloppe : {Math.round(report.coherence * 100)} %), {ai.sent} photos envoyées, {ai.seconds} s.{ai.score < 0.65 ? ' Le modèle s’écarte des photos : essayer l’autre modèle, ou revenir à l’enveloppe.' : ''}</div>}
              <label style={{ color: '#aaa', display: 'block', marginTop: 4 }}>Modèle
                <select value={gen} onChange={(e) => { const v = e.target.value as GenModel; setGen(v); localStorage.setItem('digiart:scan:ia', v) }} disabled={working} style={sel}>{GEN_MODELS.map((x) => <option key={x.id} value={x.id} style={opt}>{x.label} · {x.prix} l'essai</option>)}</select>
              </label>
              <button onClick={() => void scanAi()} disabled={working} style={{ ...btn, background: '#ffd200', color: '#000', marginTop: 6 }}>✨ {ai ? 'Refaire' : 'Reconstruire'} par IA ({genModelOf(gen).prix})</button>
              {ai && <button onClick={backToHull} disabled={working} style={{ ...btn, marginTop: 6 }}>Revenir à l'enveloppe</button>}
              <p style={{ ...hint, marginBottom: 0 }}>Un modèle génératif refait la forme et la texture d'après {genModelOf(gen).views} photos du tour, détourées ; l'atelier pose ensuite son objet sur toutes vos silhouettes et note l'accord. Payant à chaque essai (clé fal.ai de l'administration) ; ces photos quittent l'appareil. Ce que les photos ne montrent pas est inventé : plausible, pas une mesure.</p>
            </div>
          )}
          <div style={{ color: '#aaa', marginTop: 6 }}>Contrôle des détourages (toucher une vignette pour l'écarter ou la reprendre, puis reconstruire) :</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(52px, 1fr))', gap: 4, marginTop: 4 }}>
            {report.previews.map((src, i) => { const f = report.flags[i], off = skip.has(i), out = off || (f && f !== 'objet coupé par le bord')
              return <button key={i} onClick={() => toggle(i)} aria-pressed={!off} title={`Photo ${i + 1}${off ? ' : écartée à la main' : f ? ` : ${f}` : ''}`}
                style={{ padding: 0, border: `2px solid ${off ? '#888' : out ? '#ff6b6b' : f ? '#ffd200' : 'transparent'}`, borderRadius: 6, overflow: 'hidden', background: '#000', cursor: 'pointer', opacity: off ? 0.35 : 1, aspectRatio: '3 / 4' }}>
                {src ? <img src={src} alt={`Détourage de la photo ${i + 1}`} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} /> : <span style={{ fontSize: 10, color: '#ff6b6b' }}>raté</span>}
              </button> })}
          </div>
          {skip.size > 0 && <div style={{ color: '#ffd200', marginTop: 4 }}>{skip.size} écartée{skip.size > 1 ? 's' : ''} à la main : relancer « Reconstruire ».</div>}
        </div>
      )}
      {!here && st?.phase === 'erreur' && <div role="status" style={{ ...hint, color: '#ff6b6b' }}>{st.note}</div>}
      {!here && st?.phase === 'fini' && <div style={{ ...hint, color: '#7ddc9a' }}>{st.moteur} : {st.note}, en {mmss(st.secondes)}.{tris ? ` Maillage brut : ${tris.toLocaleString('fr')} triangles.` : ''}</div>}
      {!here && (st ? st.sim && <div style={{ ...hint, color: '#ffd200' }}>Moteur simulé : le résultat est un objet d'essai, pas celui des photos.</div>
        : <p style={hint}>Le calcul se fait sur un PC, par le pont : double-clic sur <code>bridge\photo\lancer.cmd</code> dans le dossier de DigiArt. Il lui faut COLMAP (libre) ; sa fenêtre dit où le poser. Chrome demandera l'accès au réseau local, comme pour le Kinect.</p>)}
      {placed && <>
        <div style={{ fontSize: 11, color: '#aaa', marginTop: 10 }}>Mise en place de l'objet</div>
        {raw.current?.hull ? (report && !report.table && !ai && <Slider label="Couper le dessous" value={Math.round(cut * 100)} min={0} max={40} step={2} unit=" % de la hauteur" onChange={(v) => setCut(v / 100)} onCommit={() => void scanHere(cut)} />)
          : <Slider label="Garder autour du point visé" value={place.rayon} min={0.15} max={1.5} step={0.05} unit=" × la distance" onChange={(v) => setPlace({ ...place, rayon: v })} onCommit={() => apply(place)} />}
        <Slider label="Plus grande dimension réelle" value={place.taille} min={10} max={2000} step={5} unit=" mm" onChange={(v) => setPlace({ ...place, taille: v })} onCommit={() => apply(place)} />
        {!raw.current?.hull && <Check label="Retirer la table sous l'objet" checked={place.support} onChange={(v) => { const p = { ...place, support: v }; setPlace(p); apply(p) }} />}
        <p style={hint}>Des photos ne donnent pas l'échelle : l'objet est mis à la dimension donnée ici. Mesurer l'objet pour un export juste.</p>
      </>}
    </>
  )
}
