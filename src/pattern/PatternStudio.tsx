/**
 * Atelier Motifs (`/pattern`) — rubans, isométrie, géométrie et pavages inspirés des procédés d'Escher.
 * On part d'une planche, on règle, on dessine sa propre figure emboîtée ; sorties PNG, tuile raccordable, SVG, DXF, STL.
 */
import { Suspense, lazy, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { AtelierMenu } from '../ui/ateliers'
import { usePhone } from '../ui/phone'
import { dxf } from '../islamic/draw'
import { reliefSolid } from '../islamic/trace'
import { PLANCHES, askAssist, localAssist, planche } from './assist'
import { CREATURES, DECORS, DEFAUTS, PALETTES, STYLES, SYMS, SYM_INFO, baseEdges, crosses, hyperbolic, outlineOf, paint, periodic, place, sanitise, svg, tileParams, toEdge, toWorld, type Creature, type Decor, type P2, type Params, type Sym } from './motifs'

const Relief = lazy(() => import('./Relief').then((m) => ({ default: m.Relief })))   // three.js n'est chargé qu'à la première vue 3D

const ACCENT = '#fa8060', KEY = 'digiart:pattern'
const btn: React.CSSProperties = { padding: '8px 10px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.18)', background: 'rgba(255,255,255,0.06)', color: '#fff', fontSize: 12, fontWeight: 600, cursor: 'pointer', justifyContent: 'center' }
const on = (a: boolean): React.CSSProperties => (a ? { ...btn, background: ACCENT, color: '#140a06' } : btn)
const hint: React.CSSProperties = { fontSize: 11, color: '#9a9aa5', lineHeight: 1.45, margin: '6px 0' }
const row: React.CSSProperties = { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }

function Slider({ label, value, min, max, step = 1, unit = '', onChange }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <label style={{ display: 'block', fontSize: 11, color: '#aaa', margin: '8px 0 2px' }}>
      <span style={{ display: 'flex', justifyContent: 'space-between' }}><span>{label}</span><span style={{ color: '#fff' }}>{step < 1 ? value.toFixed(step < 0.1 ? 2 : 1) : Math.round(value)}{unit}</span></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} style={{ width: '100%', accentColor: ACCENT }} />
    </label>
  )
}
const Section = ({ title, children, open = false }: { title: string; children: React.ReactNode; open?: boolean }) => (
  <details open={open} style={{ borderTop: '1px solid rgba(255,255,255,0.12)', padding: '8px 0' }}><summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600, color: '#fff' }}>{title}</summary>{children}</details>
)

const P = PALETTES

function save(data: BlobPart, name: string, type: string) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000) }
function render(p: Params, w: number, hauteurs = false) {
  const c = document.createElement('canvas'), s = w / p.largeur; c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(p.hauteur * s))
  paint(c.getContext('2d', { willReadFrequently: hauteurs })!, p, place(p).shapes, s, hauteurs); return c
}

/** Le bas-relief du motif : une grille de `side` points sur le grand côté. `teinte` : les couleurs du dessin, pour la vue 3D. */
export function reliefOf(p: Params, depth: number, side: number) {
  const w = p.largeur >= p.hauteur ? side : (side * p.largeur) / p.hauteur, read = (h: boolean) => { const c = render(p, w, h); return { w: c.width, h: c.height, px: c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data } }
  const im = read(true), h = new Float32Array(im.w * im.h)
  // Moyenne des voisins : sans elle, les flancs en biais sortent en dents de scie.
  for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w; x++) { let s = 0, n = 0; for (let j = Math.max(0, y - 1); j <= Math.min(im.h - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(im.w - 1, x + 1); i++) { s += im.px[(j * im.w + i) * 4]; n++ } h[y * im.w + x] = s / n / 255 }
  return { solid: reliefSolid(h, im.w, im.h, p.largeur, p.hauteur, depth, Math.max(1, depth / 2)), teinte: () => read(false).px, top: im.w * im.h }
}

/** Vignette d'une planche : dessinée une seule fois, dans un moment de repos. */
function Vignette({ nom, o, onPick }: { nom: string; o: unknown; onPick: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => { const t = setTimeout(() => { const c = ref.current; if (c) { const p = planche(o); paint(c.getContext('2d')!, p, place(p).shapes, c.width / p.largeur) } }, 0); return () => clearTimeout(t) }, [o])
  return (
    <button onClick={onPick} title={nom} style={{ ...btn, padding: 4, display: 'block', textAlign: 'center', minWidth: 0 }}>
      <canvas ref={ref} width={168} height={168} style={{ width: '100%', borderRadius: 6, display: 'block' }} />
      <span style={{ display: 'block', fontSize: 10.5, fontWeight: 500, marginTop: 4, whiteSpace: 'normal', lineHeight: 1.2 }}>{nom}</span>
    </button>
  )
}

type Tool = 'points' | 'oeil' | 'trait' | 'gomme'
/** L'établi : une seule tuile, dont on tire les bords. Les côtés copiés par la symétrie suivent tout seuls. */
function Etabli({ cr, couleur, onLive, onCommit }: { cr: Creature; couleur: string; onLive: (c: Creature) => void; onCommit: () => void }) {
  const [tool, setTool] = useState<Tool>('points'), svgRef = useRef<SVGSVGElement>(null), drag = useRef<{ k: number; i: number } | 'trait' | null>(null)
  const E = baseEdges(cr.sym), out = outlineOf(cr), big = cr.sym === 'tiers'
  const vb = big ? [-1.75, -1.75, 3.5] : cr.sym === 'demi' ? [-0.5, -0.65, 2] : [-0.6, -0.6, 2.2], u = vb[2] / 100
  const at = (e: React.PointerEvent): P2 => { const m = svgRef.current!.getScreenCTM()!.inverse(), q = new DOMPoint(e.clientX, e.clientY).matrixTransform(m); return [q.x, q.y] }
  const near = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1])
  const down = (e: React.PointerEvent) => {
    const q = at(e); e.currentTarget.setPointerCapture(e.pointerId)
    if (tool === 'oeil') { onLive({ ...cr, yeux: [...cr.yeux, [q[0], q[1], big ? 0.06 : 0.04]] }); onCommit(); return }
    if (tool === 'trait') { drag.current = 'trait'; onLive({ ...cr, traits: [...cr.traits, [q]] }); return }
    if (tool === 'gomme') { const r = u * 5; onLive({ ...cr, yeux: cr.yeux.filter((y) => near([y[0], y[1]], q) > r), traits: cr.traits.filter((l) => !l.some((z) => near(z, q) < r)) }); onCommit(); return }
    let best = { d: u * 5, k: -1, i: -1 }
    cr.bords.forEach((l, k) => l.forEach((z, i) => { const d = near(toWorld(E[k], z), q); if (d < best.d) best = { d, k, i } }))
    if (best.k >= 0 && (e.button === 2 || e.altKey)) { onLive({ ...cr, bords: cr.bords.map((l, k) => (k === best.k ? l.filter((_, i) => i !== best.i) : l)) }); onCommit(); return }
    if (best.k < 0) {
      // Rien sous le doigt : un nouveau point, sur le tronçon libre le plus proche.
      let hit = { d: u * 6, k: -1, i: 0 }
      cr.bords.forEach((l, k) => { const w = [[0, 0] as P2, ...l, [1, 0] as P2].map((z) => toWorld(E[k], z)); for (let i = 0; i < w.length - 1; i++) { const dx = w[i + 1][0] - w[i][0], dy = w[i + 1][1] - w[i][1], t = Math.max(0, Math.min(1, ((q[0] - w[i][0]) * dx + (q[1] - w[i][1]) * dy) / (dx * dx + dy * dy || 1))), d = near([w[i][0] + dx * t, w[i][1] + dy * t], q); if (d < hit.d) hit = { d, k, i } } })
      if (hit.k < 0) return
      onLive({ ...cr, bords: cr.bords.map((l, k) => (k === hit.k ? [...l.slice(0, hit.i), toEdge(E[k], q), ...l.slice(hit.i)] : l)) }); best = { d: 0, k: hit.k, i: hit.i }
    }
    drag.current = { k: best.k, i: best.i }
  }
  const move = (e: React.PointerEvent) => {
    const g = drag.current; if (!g) return; const q = at(e)
    if (g === 'trait') { const l = cr.traits[cr.traits.length - 1]; if (l && near(l[l.length - 1], q) > u * 1.5) onLive({ ...cr, traits: [...cr.traits.slice(0, -1), [...l, q]] }) }
    else onLive({ ...cr, bords: cr.bords.map((l, k) => (k === g.k ? l.map((z, i) => (i === g.i ? toEdge(E[k], q) : z)) : l)) })
  }
  const up = () => { if (drag.current) { drag.current = null; onCommit() } }
  const d = (l: P2[]) => l.map((z, i) => `${i ? 'L' : 'M'}${z[0]} ${z[1]}`).join('')
  return (
    <>
      <div role="toolbar" aria-label="Outils de la figure" style={{ ...row, flexWrap: 'nowrap' }}>
        {([['points', 'Bords'], ['oeil', 'Œil'], ['trait', 'Trait'], ['gomme', 'Gomme']] as [Tool, string][]).map(([t, l]) => <button key={t} aria-pressed={tool === t} onClick={() => setTool(t)} style={{ ...on(tool === t), flex: 1, padding: '7px 4px' }}>{l}</button>)}
      </div>
      <svg ref={svgRef} viewBox={`${vb[0]} ${vb[1]} ${vb[2]} ${vb[2]}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onContextMenu={(e) => e.preventDefault()} aria-label="Tuile à déformer"
        style={{ width: '100%', aspectRatio: '1', marginTop: 8, background: '#f4f0e6', borderRadius: 10, touchAction: 'none', cursor: tool === 'points' ? 'pointer' : 'crosshair', display: 'block' }}>
        <path d={`${d(out.map((q) => q.f))}Z`} fill={couleur} stroke="#1d1a17" strokeWidth={u * 0.8} strokeLinejoin="round" />
        <path d={`${d(out.map((q) => q.b))}Z`} fill="none" stroke="#2a6fdb" strokeWidth={u * 0.4} strokeDasharray={`${u * 2} ${u * 2}`} />
        {cr.traits.map((l, i) => <path key={i} d={d(l)} fill="none" stroke="#1d1a17" strokeWidth={0.022} strokeLinecap="round" />)}
        {cr.yeux.map(([x, y, r], i) => <g key={i}><circle cx={x} cy={y} r={r} fill="#fff" /><circle cx={x} cy={y} r={r / 2} fill="#1d1a17" /></g>)}
        {tool === 'points' && cr.bords.map((l, k) => <g key={k}>
          <path d={d([[0, 0] as P2, ...l, [1, 0] as P2].map((z) => toWorld(E[k], z)))} fill="none" stroke="#2a6fdb" strokeWidth={u * 0.5} />
          {l.map((z, i) => { const [x, y] = toWorld(E[k], z); return <circle key={i} cx={x} cy={y} r={u * 2.2} fill="#fff" stroke="#2a6fdb" strokeWidth={u * 0.8} /> })}
        </g>)}
      </svg>
      <p style={hint}>{SYM_INFO[cr.sym].aide} {tool === 'points' ? 'Tirer un rond bleu ; toucher la ligne bleue pour ajouter un point ; clic droit (ou Alt) pour l’ôter.' : tool === 'gomme' ? 'Toucher un œil ou un trait pour l’effacer.' : 'Ce qui est dessiné ici se répète sur toutes les figures.'}</p>
    </>
  )
}

const REGLES: Partial<Record<keyof Params, [string, number, number, number]>> = {
  epais: ['Épaisseur des rubans', 0.2, 0.95, 0.01], brins: ['Brins par ruban', 1, 5, 1], melange: ['Lignes droites', 0, 1, 0.05], croix: ['Croisements dessus-dessous', 0, 1, 0.05], coupes: ['Coupures', 0, 0.8, 0.02],
  desordre: ['Désordre', 0, 1, 0.02], jeu: ['Vide entre les pièces', 0, 0.4, 0.01], niveaux: ['Subdivision', 2, 7, 1], hp: ['Figures autour du centre', 3, 8, 1], hq: ['Polygones par sommet', 3, 8, 1],
}
/** Le même réglage porte un autre nom selon le style. */
const NOMS_BLOBS: Partial<Record<keyof Params, string>> = { epais: 'Part de plein', desordre: 'Formes inégales', coupes: 'Morceaux séparés', brins: 'Anneaux', jeu: 'Vide entre les galets' }
const DECOR_NOMS: Record<Decor, string> = { aucun: 'Sans', lisere: 'Liseré', pois: 'Confettis', grille: 'Quadrillage' }

export function PatternStudio() {
  const [p, setP] = useState<Params>(() => { try { return sanitise(JSON.parse(localStorage.getItem(KEY) ?? 'null')) } catch { return DEFAUTS } })
  const [past, setPast] = useState<Params[]>([]), [next, setNext] = useState<Params[]>([]), stable = useRef(p)
  const { phone } = usePhone(), [panel, setPanel] = useState(!phone), [relief, setRelief] = useState(6), [note, setNote] = useState(''), [vue3d, setVue3d] = useState(false)
  const [ai, setAi] = useState({ prompt: '', image: null as string | null, busy: false, msg: '', conseil: '' })
  const box = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null), [size, setSize] = useState<P2>([800, 600])
  const live = useDeferredValue(p), drawn = useMemo(() => place(live), [live]), st = STYLES[p.style], has = (k: keyof Params) => st.regles.includes(k)

  // Une étape d'annulation = un arrêt d'une demi-seconde : un curseur tiré n'en fait qu'une.
  useEffect(() => {
    const t = setTimeout(() => { if (stable.current !== p) { const old = stable.current; setPast((l) => [...l.slice(-60), old]); setNext([]); stable.current = p } try { localStorage.setItem(KEY, JSON.stringify(p)) } catch { /* stockage plein ou refusé */ } }, 500)
    return () => clearTimeout(t)
  }, [p])
  const go = (dir: 'undo' | 'redo') => {
    if (dir === 'undo' && stable.current !== p) { setNext((l) => [...l, p]); setP(stable.current); return }
    const from = dir === 'undo' ? past : next, q = from[from.length - 1]; if (!q) return
    ;(dir === 'undo' ? setPast : setNext)((l) => l.slice(0, -1)); (dir === 'undo' ? setNext : setPast)((l) => [...l, p]); stable.current = q; setP(q)
  }
  const goRef = useRef(go); goRef.current = go
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (!(e.ctrlKey || e.metaKey) || (e.target as HTMLElement).matches?.('input[type=text],input[type=number],textarea')) return; const z = e.key.toLowerCase(); if (z === 'z' || z === 'y') { e.preventDefault(); goRef.current(z === 'y' || e.shiftKey ? 'redo' : 'undo') } }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [])
  useEffect(() => { const o = new ResizeObserver(([e]) => setSize([e.contentRect.width, e.contentRect.height])); o.observe(box.current!); return () => o.disconnect() }, [])

  const fit = Math.max(0.01, Math.min((size[0] - 24) / live.largeur, (size[1] - 24) / live.hauteur)), cw = live.largeur * fit, ch = live.hauteur * fit
  useEffect(() => { const c = cv.current; if (!c) return; const dpr = Math.min(2, devicePixelRatio || 1); c.width = Math.max(1, Math.round(cw * dpr)); c.height = Math.max(1, Math.round(ch * dpr)); paint(c.getContext('2d')!, live, drawn.shapes, c.width / live.largeur) }, [live, drawn, cw, ch])

  const set = (o: Partial<Params>) => setP((q) => ({ ...q, ...o }))
  const setCr = (creature: Creature) => set({ creature })
  const setSym = (sym: Sym) => { const c = p.creature, n = SYM_INFO[sym].bords; setCr({ ...c, sym, bords: Array.from({ length: n }, (_, k) => c.bords[k] ?? c.bords[0] ?? []), yeux: [], traits: [] }) }
  const dice = () => {
    const pick = <T,>(l: T[]) => l[Math.floor(Math.random() * l.length)], q = planche(pick(PLANCHES)[1], p), names = Object.keys(P)
    const base = q.style === 'poule' || q.style === 'damier' ? ['Gravure', 'Nuit et jour', 'Riso', 'Cuivre'] : q.style === 'limite' ? ['Lézards', 'Gravure', 'Riso', 'Menthe'] : names.filter((n) => n !== 'Encre')
    setP(sanitise({ ...q, ...P[pick(base)], seed: Math.floor(Math.random() * 1e6), module: q.module * (0.7 + Math.random() * 0.8), brins: 1 + Math.floor(Math.random() * 3), croix: pick([0, 0, 0.3, 0.6]) }))
  }
  const attach = (file?: File) => {
    if (!file) return
    const img = new Image(), url = URL.createObjectURL(file)
    img.onload = () => { const k = Math.min(1, 1024 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k)); const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); setAi((a) => ({ ...a, image: c.toDataURL('image/jpeg', 0.85), msg: '' })) }
    img.onerror = () => { URL.revokeObjectURL(url); setAi((a) => ({ ...a, msg: 'Image illisible.' })) }
    img.src = url
  }
  const ask = async () => {
    if (ai.busy || (!ai.prompt.trim() && !ai.image)) return
    setAi((a) => ({ ...a, busy: true, msg: '', conseil: '' }))
    try { const a = await askAssist(ai.prompt, ai.image?.split(',')[1] ?? null, p); setP(a.params); setAi((q) => ({ ...q, busy: false, msg: a.explication, conseil: a.conseil })) }
    catch (e) {
      const l = localAssist(ai.prompt, p), why = `Modèle injoignable (${(e as Error).message}).`
      if (l) setP(l.params)
      setAi((q) => ({ ...q, busy: false, msg: `${why} ${l ? `Réglé par mots-clés, sans IA. ${l.explication}` : 'Aucun mot reconnu par l’atelier : rien n’a changé.'}${q.image ? ' L’image n’a pas été lue.' : ''}` }))
    }
  }
  const tile = periodic(p) && p.deform === 'plat' ? tileParams(p) : null
  const out = (k: 'png' | 'tuile' | 'svg' | 'dxf' | 'stl' | 'json') => {
    const name = `motif-${p.style}`; setNote('')
    try {
      if (k === 'json') return save(JSON.stringify(p), `${name}.motif.json`, 'application/json')
      if (k === 'svg') return save(svg(p, place(p).shapes), `${name}.svg`, 'image/svg+xml')
      // Un ruban n'est coupé que sur ses deux rives : ses bouts se raccordent au tronçon suivant.
      if (k === 'dxf') { const s = place(p).shapes; return save(dxf(s.map((q) => (q.line ? q.pts : [...q.pts, q.pts[0], q.pts[1]])), p.hauteur, false), `${name}.dxf`, 'application/dxf') }
      if (k === 'stl') {
        const { solid: s } = reliefOf(p, relief, 480)
        return save(stl(s.positions, s.indices), `${name}.stl`, 'model/stl')
      }
      const q = k === 'tuile' ? tile! : p, w = k === 'tuile' ? Math.min(2048, (2048 * q.largeur) / Math.max(q.largeur, q.hauteur)) : Math.min(4096, (4096 * q.largeur) / q.hauteur)
      render(q, w).toBlob((b) => (b ? save(b, `${name}${k === 'tuile' ? '-tuile' : ''}.png`, 'image/png') : setNote('Image trop grande pour ce navigateur.')))
    } catch (e) { setNote(`Export impossible : ${(e as Error).message}`) }
  }
  const open = async (f?: File) => { if (!f) return; try { setP(sanitise(JSON.parse(await f.text()))); setNote('') } catch { setNote('Ce fichier n’est pas un motif enregistré.') } }
  const familles = [...new Set(Object.values(STYLES).map((s) => s.famille))]

  return (
    <div style={{ position: 'fixed', inset: 0, display: 'flex', flexDirection: phone ? 'column-reverse' : 'row', background: '#0b0c11', color: '#ccc' }}>
      {panel && (
        <aside style={{ boxSizing: 'border-box', width: phone ? '100%' : 320, height: phone ? '55%' : '100%', flexShrink: 0, overflowY: 'auto', padding: 14, background: '#11121a', borderRight: '1px solid rgba(255,255,255,0.1)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <strong style={{ color: '#fff', fontSize: 15 }}>Motifs</strong>
            <span style={{ display: 'flex', gap: 8 }}><AtelierMenu /><button onClick={() => setPanel(false)} aria-label="Replier le panneau" style={btn}>«</button></span>
          </div>
          <Section title="Assistant IA" open>
            <textarea value={ai.prompt} rows={3} maxLength={2000} aria-label="Décrire le motif" placeholder="Ex. : des chats emboîtés en noir et crème · un labyrinthe de rubans bleus et or, en spirale · un tas de cubes au soleil couchant"
              onChange={(e) => { const prompt = e.target.value; setAi((a) => ({ ...a, prompt })) }} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void ask() }}
              style={{ ...btn, width: '100%', boxSizing: 'border-box', marginTop: 8, fontWeight: 400, fontFamily: 'inherit', lineHeight: 1.4, resize: 'vertical', cursor: 'text' }} />
            <button onClick={() => void ask()} disabled={ai.busy || (!ai.prompt.trim() && !ai.image)} style={{ ...on(true), width: '100%', marginTop: 6, opacity: ai.busy ? 0.6 : 1 }}>{ai.busy ? 'Un instant…' : 'Proposer un motif'}</button>
            <div style={{ ...row, alignItems: 'center' }}>
              {ai.image && <img src={ai.image} alt="Image de référence" style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 6 }} />}
              <label style={{ ...btn, display: 'inline-flex', fontWeight: 400 }}>{ai.image ? 'Changer l’image' : 'Joindre une image de référence'}<input type="file" accept="image/*" onChange={(e) => { attach(e.target.files?.[0]); e.target.value = '' }} style={{ display: 'none' }} /></label>
              {ai.image && <button onClick={() => setAi((a) => ({ ...a, image: null }))} style={btn}>Retirer</button>}
            </div>
            {ai.msg && <div role="status" style={{ ...hint, color: '#cfe8ff' }}>{ai.msg}</div>}
            {ai.conseil && <div style={{ ...hint, color: '#ffe2a6' }}>{ai.conseil}</div>}
          </Section>
          <Section title="Planches" open>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6, marginTop: 8, maxHeight: 330, overflowY: 'auto' }}>
              {PLANCHES.map(([n, o]) => <Vignette key={n} nom={n} o={o} onPick={() => setP(planche(o, p))} />)}
            </div>
          </Section>
          <Section title="Motif" open>
            <label style={{ fontSize: 11, color: '#aaa', display: 'block', marginTop: 8 }}>Style
              <select value={p.style} onChange={(e) => set({ style: e.target.value })} style={{ ...btn, width: '100%', marginTop: 3, colorScheme: 'dark', background: '#1a1b25' }}>
                {familles.map((f) => <optgroup key={f} label={f} style={{ color: '#f2f2f5', background: '#16171f' }}>{Object.entries(STYLES).filter(([, s]) => s.famille === f).map(([k, s]) => <option key={k} value={k} style={{ color: '#f2f2f5', background: '#16171f' }}>{s.nom}</option>)}</optgroup>)}
              </select>
            </label>
            {(Object.keys(REGLES) as (keyof Params)[]).filter(has).map((k) => { const [l, a, b, s] = REGLES[k]!; return <Slider key={k} label={(st.famille === 'Blobs' && NOMS_BLOBS[k]) || l} min={a} max={b} step={s} value={p[k] as number} onChange={(v) => set({ [k]: v })} /> })}
            {p.style === 'limite' && !hyperbolic(p.hp, p.hq) && <p style={{ ...hint, color: '#ffd200' }}>Avec {p.hp} et {p.hq}, le pavage est plat ou fermé sur lui-même : le nombre de polygones par sommet est relevé au plus petit qui convient.</p>}
            {has('figure') && <div style={row}>{(['poissons', 'triangles'] as const).map((f) => <button key={f} aria-pressed={p.figure === f} onClick={() => set({ figure: f })} style={{ ...on(p.figure === f), flex: 1 }}>{f === 'poissons' ? 'Poissons' : 'Triangles'}</button>)}</div>}
            {has('figure') && p.figure === 'poissons' && <Slider label="Courbure des poissons" min={0} max={0.95} step={0.01} value={p.force} onChange={(force) => set({ force })} />}
            {has('decor') && <div style={row} role="group" aria-label="Décor">{DECORS.map((d) => <button key={d} aria-pressed={p.decor === d} onClick={() => set({ decor: d })} style={{ ...on(p.decor === d), flex: 1 }}>{DECOR_NOMS[d]}</button>)}</div>}
            {has('coeurs') && <label style={{ display: 'flex', gap: 6, fontSize: 12, margin: '8px 0' }}><input type="checkbox" checked={p.coeurs} onChange={(e) => set({ coeurs: e.target.checked })} style={{ accentColor: ACCENT }} />Pastilles et petits triangles</label>}
            {has('seed') && <button onClick={() => set({ seed: Math.floor(Math.random() * 1e6) })} style={{ ...btn, width: '100%', marginTop: 8 }}>Autre tirage</button>}
          </Section>
          {p.style === 'creature' && <Section title="Dessiner la figure" open>
            <div style={row}>{Object.entries(CREATURES).map(([n, c]) => <button key={n} onClick={() => setCr(c)} style={{ ...btn, padding: '5px 8px' }}>{n}</button>)}
              <button onClick={() => setCr({ ...p.creature, bords: p.creature.bords.map(() => []), yeux: [], traits: [] })} style={{ ...btn, padding: '5px 8px' }}>Tuile nue</button></div>
            <Etabli cr={p.creature} couleur={p.couleurs[0]} onLive={setCr} onCommit={() => { /* l'annulation suit l'arrêt du geste */ }} />
            {crosses(p.creature) && <p role="status" style={{ ...hint, color: '#ffd200' }}>Les bords se croisent : les figures se chevauchent. Écarter les points ou annuler.</p>}
            <div style={{ fontSize: 11, color: '#aaa' }}>Symétrie</div>
            <div style={{ ...row, marginTop: 4 }}>{SYMS.map((s) => <button key={s} aria-pressed={p.creature.sym === s} title={SYM_INFO[s].aide} onClick={() => p.creature.sym !== s && setSym(s)} style={{ ...on(p.creature.sym === s), padding: '5px 8px' }}>{SYM_INFO[s].nom}</button>)}</div>
            <div style={row}>{([true, false]).map((l) => <button key={String(l)} aria-pressed={p.creature.lisse === l} onClick={() => setCr({ ...p.creature, lisse: l })} style={{ ...on(p.creature.lisse === l), flex: 1 }}>{l ? 'Bords courbes' : 'Bords anguleux'}</button>)}</div>
            <div style={{ fontSize: 11, color: '#aaa', marginTop: 10 }}>Métamorphose, du polygone à la figure</div>
            <div style={{ ...row, marginTop: 4 }}>{([['non', 'Non'], ['x', '→'], ['y', '↓'], ['centre', 'Au centre']] as const).map(([v, l]) => <button key={v} aria-pressed={p.morphe === v} aria-label={v === 'x' ? 'De gauche à droite' : v === 'y' ? 'De haut en bas' : l} onClick={() => set({ morphe: v })} style={{ ...on(p.morphe === v), flex: 1 }}>{l}</button>)}</div>
          </Section>}
          {p.style !== 'limite' && <Section title="Espace" open>
            <div style={row}>{([['plat', 'Plat'], ['spirale', 'Spirale'], ['bulle', 'Bulle'], ['vague', 'Houle']] as const).map(([v, l]) => <button key={v} aria-pressed={p.deform === v} onClick={() => set({ deform: v })} style={{ ...on(p.deform === v), flex: 1, padding: '7px 4px' }}>{l}</button>)}</div>
            {p.deform === 'spirale' ? (periodic(p) ? <><Slider label="Répétitions autour du centre" min={1} max={24} value={p.tours} onChange={(tours) => set({ tours })} /><Slider label="Bras de la spirale (0 : anneaux)" min={-8} max={8} value={p.bras} onChange={(bras) => set({ bras })} /></> : <p style={{ ...hint, color: '#ffd200' }}>Une métamorphose ne se répète pas : elle ne peut pas se refermer en spirale et reste à plat.</p>)
              : <Slider label="Taille du module" min={6} max={300} unit=" mm" value={p.module} onChange={(module) => set({ module })} />}
            {(p.deform === 'bulle' || p.deform === 'vague') && <Slider label="Force" min={0} max={0.95} step={0.01} value={p.force} onChange={(force) => set({ force })} />}
            <Slider label="Rotation" min={-180} max={180} unit="°" value={p.rotation} onChange={(rotation) => set({ rotation })} />
          </Section>}
          <Section title="Couleurs" open>
            <div style={row}>{Object.entries(P).map(([n, q]) => <button key={n} title={n} aria-label={`Palette ${n}`} onClick={() => set({ ...q })} style={{ ...btn, padding: 0, overflow: 'hidden', width: 64, height: 26, display: 'flex' }}>{[q.fond, ...q.couleurs].slice(0, 6).map((c, i) => <span key={i} style={{ flex: 1, height: '100%', background: c }} />)}</button>)}</div>
            <div style={{ ...row, alignItems: 'center' }}>
              {p.couleurs.map((c, i) => <input key={i} type="color" value={c} aria-label={`Couleur ${i + 1}`} onChange={(e) => set({ couleurs: p.couleurs.map((q, k) => (k === i ? e.target.value : q)) })} style={{ width: 28, height: 28, padding: 0, border: 'none', background: 'none' }} />)}
              <button onClick={() => p.couleurs.length < 12 && set({ couleurs: [...p.couleurs, '#8888ff'] })} aria-label="Ajouter une couleur" style={{ ...btn, padding: '4px 9px' }}>+</button>
              <button onClick={() => p.couleurs.length > 1 && set({ couleurs: p.couleurs.slice(0, -1) })} aria-label="Retirer la dernière couleur" style={{ ...btn, padding: '4px 9px' }}>−</button>
            </div>
            <div style={{ ...row, fontSize: 12 }}>
              <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="color" value={p.fond} onChange={(e) => set({ fond: e.target.value })} style={{ width: 28, height: 28, padding: 0, border: 'none', background: 'none' }} />Fond</label>
              <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="color" value={p.trait} onChange={(e) => set({ trait: e.target.value })} style={{ width: 28, height: 28, padding: 0, border: 'none', background: 'none' }} />Contour</label>
            </div>
            <Slider label="Épaisseur du contour" min={0} max={12} step={0.1} unit=" mm" value={p.contour} onChange={(contour) => set({ contour })} />
          </Section>
          <Section title="Format et relief">
            <Slider label="Largeur" min={50} max={3000} step={10} unit=" mm" value={p.largeur} onChange={(largeur) => set({ largeur })} />
            <Slider label="Hauteur" min={50} max={3000} step={10} unit=" mm" value={p.hauteur} onChange={(hauteur) => set({ hauteur })} />
            <Slider label="Hauteur du relief (STL)" min={1} max={40} step={0.5} unit=" mm" value={relief} onChange={setRelief} />
            <p style={hint}>Dans le STL, la première couleur est la plus haute, les suivantes descendent, le fond et les contours sont au plus bas.</p>
            <div style={row}><button onClick={() => out('json')} style={btn}>Enregistrer le motif</button>
              <label style={{ ...btn, display: 'inline-flex' }}>Ouvrir<input type="file" accept=".json" onChange={(e) => { void open(e.target.files?.[0]); e.target.value = '' }} style={{ display: 'none' }} /></label></div>
          </Section>
        </aside>
      )}
      <main style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        <div ref={box} style={{ flex: 1, minHeight: 0, display: 'grid', placeItems: 'center', overflow: 'hidden' }}
          onWheel={(e) => { if (!vue3d && p.style !== 'limite' && p.deform !== 'spirale') set({ module: Math.min(300, Math.max(6, p.module * Math.exp(-e.deltaY / 900))) }) }}>
          {vue3d && <Suspense fallback={<span>Chargement de la vue 3D…</span>}><Relief p={live} depth={relief} /></Suspense>}
          <canvas ref={cv} hidden={vue3d} aria-label={`Motif : ${st.nom}`} style={{ display: vue3d ? 'none' : 'block', width: cw, height: ch, boxShadow: '0 10px 50px rgba(0,0,0,0.6)' }} />
        </div>
        {(note || drawn.plein) && <div role="status" style={{ padding: '4px 14px', fontSize: 12, color: '#ffd200' }}>{note || 'Trop de formes pour ce format : le motif est incomplet. Agrandir le module.'}</div>}
        <div style={{ display: 'flex', gap: 6, padding: 10, flexWrap: 'wrap', borderTop: '1px solid rgba(255,255,255,0.1)' }}>
          {!panel && <button onClick={() => setPanel(true)} style={btn}>» Réglages</button>}{!panel && <AtelierMenu label={!phone} />}
          <button onClick={() => go('undo')} disabled={!past.length && stable.current === p} aria-label="Annuler" title="Annuler (Ctrl+Z)" style={btn}>↶</button>
          <button onClick={() => go('redo')} disabled={!next.length} aria-label="Rétablir" title="Rétablir (Ctrl+Y)" style={btn}>↷</button>
          <button onClick={dice} title="Une planche au hasard, recolorée" style={btn}>Surprise</button>
          <button onClick={() => setVue3d((v) => !v)} aria-pressed={vue3d} style={on(vue3d)}>Relief 3D</button>
          {vue3d && <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>Hauteur<input type="range" min={1} max={40} step={0.5} value={relief} onChange={(e) => setRelief(Number(e.target.value))} style={{ width: 90, accentColor: ACCENT }} />{relief} mm</label>}
          <span style={{ flex: 1 }} />
          <button onClick={() => out('png')} style={btn}>PNG</button>
          <button onClick={() => out('tuile')} disabled={!tile} title={tile ? `Une période du motif, qui se raccorde sur ses quatre côtés (${Math.round(tile.largeur)} × ${Math.round(tile.hauteur)} mm)` : 'Seulement à plat et sans métamorphose'} style={{ ...btn, opacity: tile ? 1 : 0.4 }}>Tuile raccordable</button>
          <button onClick={() => out('svg')} style={btn}>SVG</button><button onClick={() => out('dxf')} style={btn}>DXF</button><button onClick={() => out('stl')} style={btn}>STL</button>
        </div>
      </main>
    </div>
  )
}

/** STL binaire, en mm. */
function stl(pos: Float32Array, idx: Uint32Array): ArrayBuffer {
  const n = idx.length / 3, b = new ArrayBuffer(84 + n * 50), v = new DataView(b); v.setUint32(80, n, true)
  for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) for (let a = 0; a < 3; a++) v.setFloat32(84 + t * 50 + 12 + k * 12 + a * 4, pos[idx[t * 3 + k] * 3 + a], true)
  return b
}
