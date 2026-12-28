/** Interface du modelage à la main : colonne d'outils, réglettes, cube de vue, onglets du panneau. */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { SPECS, type Brush, type Clay, type Sym } from './clay'
import type { VoxelOp } from './voxel'
import { ALPHAS, RENDERS, SHAPES, alphaOf, shape, thumb, type Alpha, type Render } from './clayKit'
import { FALLS, height, type ToolSet } from './toolset'

export type TexTool = 'stipple' | 'cells' | 'groove'
export type Tool = Brush | TexTool | 'gizmo' | 'couper' | 'lasso'
export const TEX_TOOLS: Tool[] = ['stipple', 'cells', 'groove']
export const LASSOS: Tool[] = ['couper', 'lasso']
const C = { ajout: '#f1e6d8', tirer: '#b7b0ff', plan: '#a5e86a', prot: '#d9b48a', coul: '#f4ee9a', obj: '#8fd8ff', tex: '#ffb27d' }
export const TOOLS: { kind: Tool; icon: string; label: string; c: string; hint: string }[] = [
  { kind: 'argile', icon: '🧱', label: 'Argile', c: C.ajout, hint: 'Ajoute de la matière par bandes, comme des boudins aplatis. Inverser : creuse.' },
  { kind: 'brosse', icon: '〽️', label: 'Brosse', c: C.ajout, hint: 'Soulève la surface d’un bloc. Inverser : enfonce.' },
  { kind: 'deplacer', icon: '✊', label: 'Déplacer', c: C.tirer, hint: 'Attrape une zone et la déplace : idéal pour la silhouette.' },
  { kind: 'etirer', icon: '🪝', label: 'Étirer', c: C.tirer, hint: 'Tire une corne, un bras, une mèche, tant que le geste dure. Avec « Topologie dynamique », la matière ne se déchire pas.' },
  { kind: 'elastique', icon: '🪢', label: 'Élastique', c: C.tirer, hint: 'Déplace en entraînant tout le voisinage, comme du caoutchouc.' },
  { kind: 'lisser', icon: '🧽', label: 'Lisser', c: C.ajout, hint: 'Adoucit et égalise. Aussi en tenant Maj avec un autre outil.' },
  { kind: 'gonfler', icon: '🎈', label: 'Gonfler', c: C.ajout, hint: 'Chaque point sort selon sa propre direction. Inverser : dégonfle.' },
  { kind: 'pli', icon: '🔪', label: 'Pli', c: C.ajout, hint: 'Trace un sillon net et resserré : paupières, rides, coutures. Inverser : arête en relief.' },
  { kind: 'pincer', icon: '🤏', label: 'Pincer', c: C.tirer, hint: 'Resserre la surface vers le trait : affine une arête. Inverser : écarte.' },
  { kind: 'couche', icon: '📃', label: 'Couche', c: C.ajout, hint: 'Pose une épaisseur constante, même en repassant dans le même geste.' },
  { kind: 'aplatir', icon: '➖', label: 'Aplatir', c: C.plan, hint: 'Ramène bosses et creux au même plan. Inverser : accentue.' },
  { kind: 'racler', icon: '🪒', label: 'Racler', c: C.plan, hint: 'Rabote seulement ce qui dépasse : facettes et arêtes dures.' },
  { kind: 'combler', icon: '🥣', label: 'Combler', c: C.plan, hint: 'Remplit seulement les creux.' },
  { kind: 'pousser', icon: '👉', label: 'Pousser', c: C.tirer, hint: 'Fait glisser la matière le long de la surface, dans le sens du geste.' },
  { kind: 'tampon', icon: '🔖', label: 'Tampon', c: C.ajout, hint: 'Appuie puis tire : le motif grandit avec le geste. Choisis le motif, ou ton image, ci-dessous.' },
  { kind: 'masque', icon: '🛡️', label: 'Masque', c: C.prot, hint: 'Protège une zone (assombrie) : aucun outil n’y touche. Inverser : libère. Aussi en tenant Ctrl.' },
  { kind: 'lasso', icon: '➰', label: 'Lasso', c: C.prot, hint: 'Entoure une zone à l’écran : tout ce qui est dessous, devant comme derrière, est masqué. Inverser : libère.' },
  { kind: 'peindre', icon: '🖌️', label: 'Peindre', c: C.coul, hint: 'Peint sur la surface. Inverser : gomme et retrouve la matière. La finesse dépend du nombre de sommets.' },
  { kind: 'estomper', icon: '🌫️', label: 'Estomper', c: C.coul, hint: 'Fond les couleurs voisines.' },
  { kind: 'couper', icon: '✂️', label: 'Couper', c: C.plan, hint: 'Entoure ce qu’il faut retirer : la coupe traverse l’objet et se referme. La surface est remaillée.' },
  { kind: 'gizmo', icon: '✥', label: 'Placer', c: C.obj, hint: 'Déplace, tourne ou redimensionne l’objet actif avec les poignées. La partie masquée ne bouge pas.' },
  { kind: 'stipple', icon: '⋮⋮', label: 'Pointiller', c: C.tex, hint: 'Grave des points dans la texture (à l’affichage seulement, pas dans le maillage exporté).' },
  { kind: 'cells', icon: '🪨', label: 'Alvéoles', c: C.tex, hint: 'Grave des alvéoles dans la texture (à l’affichage seulement).' },
  { kind: 'groove', icon: '🪵', label: 'Strier', c: C.tex, hint: 'Grave des rainures dans la texture (à l’affichage seulement).' },
]

export interface Info { verts: number; tris: number; pieces: { id: number; name: string; on: boolean; verts: number }[]; cur: number; layers: { id: number; name: string; w: number; on: boolean }[]; layer: number; undo: number; redo: number }
export const NO_INFO: Info = { verts: 0, tris: 0, pieces: [], cur: 0, layers: [], layer: 0, undo: 0, redo: 0 }
export interface Opts {
  sym: Sym; share: boolean; paint: string; dyn: boolean; dynFine: number; voxRes: number; cutShape: 'libre' | 'rect' | 'ligne'
  gizmo: 'translate' | 'rotate' | 'scale'; wire: boolean; xray: boolean; grid: boolean; render: Render; thick: number
}
export const OPTS: Opts = { sym: { x: true, y: false, z: false, radial: 1 }, share: false, paint: '#d8483a', dyn: false, dynFine: 0.5, voxRes: 90, cutShape: 'libre', gizmo: 'translate', wire: false, xray: false, grid: false, render: 'matiere', thick: 0.08 }
export type Run = (f: (c: Clay) => string | void) => void

const btn: CSSProperties = { width: '100%', background: 'rgba(255,255,255,0.1)', border: '1px solid rgba(255,255,255,0.2)', color: 'white', padding: 7, borderRadius: 6, fontSize: 11, cursor: 'pointer', fontFamily: 'inherit', justifyContent: 'center' }
const lit = (on: boolean): CSSProperties => (on ? { background: 'rgba(255,140,60,0.32)', border: '1px solid rgba(255,140,60,0.7)' } : {})
const box: CSSProperties = { background: 'rgba(12,9,8,0.88)', border: '1px solid rgba(255,140,60,0.22)', borderRadius: 14, boxShadow: '0 8px 24px rgba(0,0,0,0.45)' }
const small: CSSProperties = { color: '#9a8a78', fontSize: 10, margin: '4px 0 8px', lineHeight: 1.4 }
const two: CSSProperties = { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5, marginBottom: 8 }
const range: CSSProperties = { width: '100%', accentColor: '#ff8c3c' }
const Box = ({ t, children }: { t: string; children: ReactNode }) => <div style={{ marginBottom: 12 }}><div style={{ fontSize: 11, color: '#ff8c3c', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6 }}>{t}</div>{children}</div>
const n = (v: number) => v.toLocaleString('fr-FR')

/** Colonne des outils, à droite. */
export function ToolColumn({ tool, setTool, narrow }: { tool: Tool; setTool: (t: Tool) => void; narrow: boolean }) {
  return <div role="toolbar" aria-label="Outils de sculpture" aria-orientation="vertical" style={{ ...box, position: 'absolute', zIndex: 9, right: narrow ? 6 : 16, top: narrow ? 66 : 72, maxHeight: `calc(100vh - ${narrow ? 150 : 90}px)`, overflowY: 'auto', overflowX: 'hidden', padding: 5, display: 'grid', gridTemplateColumns: narrow ? '54px' : '58px 58px', gap: 3, boxSizing: 'border-box' }}>
    {TOOLS.map((t) => <button key={t.kind} onClick={() => setTool(t.kind)} title={t.hint} aria-pressed={tool === t.kind} style={{ background: tool === t.kind ? 'rgba(255,255,255,0.24)' : 'transparent', border: `1px solid ${tool === t.kind ? 'rgba(255,255,255,0.4)' : 'transparent'}`, borderRadius: 9, color: t.c, padding: '4px 0', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 1, fontFamily: 'inherit', minHeight: 44 }}>
      <span style={{ fontSize: 17, lineHeight: 1.1 }}>{t.icon}</span><span style={{ fontSize: 10 }}>{t.label}</span></button>)}
  </div>
}

/** Réglettes de taille et de force, inverser, symétrie, annuler : sous la main gauche. */
export function SideBar({ left, top, q, put, o, set, run, info }: { left: number; top: number; q: ToolSet; put: (v: Partial<ToolSet>) => void; o: Opts; set: (p: Partial<Opts>) => void; run: Run; info: Info }) {
  const v: CSSProperties = { writingMode: 'vertical-lr', direction: 'rtl', height: 'min(120px, 16vh)', width: 24, accentColor: '#e0605a', margin: 0 }
  const b: CSSProperties = { ...btn, padding: '6px 0', fontSize: 10, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 }
  const lab: CSSProperties = { fontSize: 10, color: '#cdbfae' }
  const symOn = o.sym.x || o.sym.y || o.sym.z || o.sym.radial > 1
  return <div style={{ ...box, position: 'absolute', zIndex: 9, left, top, width: 58, padding: 6, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
    <button style={{ ...b, ...lit(symOn) }} aria-pressed={symOn} title="Symétrie : coupe tout, ou remet le miroir gauche / droite" onClick={() => set({ sym: symOn ? { x: false, y: false, z: false, radial: 1 } : { x: true, y: false, z: false, radial: 1 } })}><span>🦋</span>Sym</button>
    <input type="range" aria-label="Taille de la brosse" title="Taille ( [ et ] )" min={6} max={260} value={q.size} onChange={(e) => put({ size: +e.target.value })} style={v} /><span style={lab}>◎ {q.size}</span>
    <input type="range" aria-label="Force de la brosse" title="Force" min={0.05} max={1} step={0.01} value={q.force} onChange={(e) => put({ force: +e.target.value })} style={v} /><span style={lab}>⚡{Math.round(q.force * 100)}</span>
    <button style={{ ...b, ...lit(q.neg) }} aria-pressed={q.neg} title="Inverser l'outil : creuser au lieu d'ajouter (ou tenir Alt)" onClick={() => put({ neg: !q.neg })}><span>⇅</span>Inverser</button>
    <button style={{ ...b, opacity: info.undo ? 1 : 0.4 }} title="Annuler (Ctrl+Z)" onClick={() => run((c) => (c.undo() ? '↶ Annulé.' : 'Rien à annuler.'))}><span>↶</span>{info.undo}</button>
    <button style={{ ...b, opacity: info.redo ? 1 : 0.4 }} title="Rétablir (Ctrl+Y)" onClick={() => run((c) => (c.redo() ? '↷ Rétabli.' : 'Rien à rétablir.'))}><span>↷</span>{info.redo}</button>
  </div>
}

const FACES: { t: string; css: string; bg: string; az: number; po: number }[] = [
  { t: 'Face', css: '', bg: '#7f97ef', az: 0, po: Math.PI / 2 }, { t: 'Dos', css: 'rotateY(180deg)', bg: '#5a6cb4', az: Math.PI, po: Math.PI / 2 },
  { t: 'Droite', css: 'rotateY(90deg)', bg: '#d8615c', az: Math.PI / 2, po: Math.PI / 2 }, { t: 'Gauche', css: 'rotateY(-90deg)', bg: '#a94844', az: -Math.PI / 2, po: Math.PI / 2 },
  { t: 'Dessus', css: 'rotateX(90deg)', bg: '#7fd487', az: 0, po: 0.001 }, { t: 'Dessous', css: 'rotateX(-90deg)', bg: '#4c9355', az: 0, po: Math.PI - 0.001 },
]
/** Cube de vue et bascules d'affichage. `cube` est tourné par la boucle d'affichage. */
export function ViewBox({ cube, look, fit, o, set, narrow }: { cube: RefObject<HTMLDivElement | null>; look: (az: number, po: number) => void; fit: () => void; o: Opts; set: (p: Partial<Opts>) => void; narrow: boolean }) {
  const b = (on: boolean): CSSProperties => ({ ...btn, ...lit(on), width: 34, height: 30, padding: 0, fontSize: 14, background: on ? 'rgba(255,140,60,0.55)' : 'rgba(12,9,8,0.72)' })
  return <div style={{ position: 'absolute', zIndex: 8, right: narrow ? 88 : 158, top: narrow ? 72 : 80, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
    <div style={{ width: 50, height: 50, perspective: 220, margin: 12 }}><div ref={cube} style={{ width: 50, height: 50, position: 'relative', transformStyle: 'preserve-3d' }}>{FACES.map((f) => <button key={f.t} title={`Vue : ${f.t.toLowerCase()}`} onClick={() => look(f.az, f.po)} style={{ position: 'absolute', inset: 0, width: 50, height: 50, transform: `${f.css} translateZ(25px)`, backfaceVisibility: 'hidden', background: f.bg, border: '1px solid rgba(0,0,0,0.35)', borderRadius: 5, color: '#0c0c12', fontSize: 10.5, fontWeight: 700, padding: 0, cursor: 'pointer', fontFamily: 'inherit', justifyContent: 'center' }}>{f.t}</button>)}</div></div>
    <div style={{ display: 'grid', gridTemplateColumns: '34px 34px', gap: 4 }}>
      <button style={b(false)} title="Tout voir (F)" onClick={fit}>⛶</button>
      <button style={b(false)} title="Vue de trois quarts" onClick={() => look(0.45, 1.2)}>⌂</button>
      <button style={b(o.wire)} aria-pressed={o.wire} title="Fil de fer (W)" onClick={() => set({ wire: !o.wire })}>🕸</button>
      <button style={b(o.xray)} aria-pressed={o.xray} title="Rayons X (X)" onClick={() => set({ xray: !o.xray })}>👓</button>
      <button style={b(o.grid)} aria-pressed={o.grid} title="Grille au sol (G)" onClick={() => set({ grid: !o.grid })}>▦</button>
    </div>
  </div>
}

type Tab = 'outil' | 'topo' | 'scene' | 'calques' | 'matiere'
const TABS: { k: Tab; i: string; l: string }[] = [{ k: 'outil', i: '🖐️', l: 'Outil' }, { k: 'topo', i: '🕸', l: 'Maillage' }, { k: 'scene', i: '🧩', l: 'Objets' }, { k: 'calques', i: '📚', l: 'Calques' }, { k: 'matiere', i: '🎨', l: 'Matière' }]

/** Une réglette : libellé, valeur, retour à l'origine. */
function Row({ l, v, min, max, step = 0.01, show, def, on, title }: { l: string; v: number; min: number; max: number; step?: number; show?: string; def: number; on: (v: number) => void; title?: string }) {
  return <div style={{ marginBottom: 7 }} title={title}><div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, color: '#cdbfae' }}><span>{l}</span><span>{show ?? (max <= 2 ? `${Math.round(v * 100)} %` : n(v))}{Math.abs(v - def) > 1e-6 && <button aria-label={`${l} : valeur d'origine`} title="Valeur d'origine" onClick={() => on(def)} style={{ background: 'none', border: 'none', color: '#ff8c3c', cursor: 'pointer', padding: '0 0 0 6px', fontSize: 12 }}>↺</button>}</span></div><input type="range" aria-label={l} min={min} max={max} step={step} value={v} onChange={(e) => on(+e.target.value)} style={{ ...range, margin: 0 }} /></div>
}
const Check = ({ l, v, on, title }: { l: string; v: boolean; on: (v: boolean) => void; title: string }) => <label title={title} style={{ display: 'flex', gap: 8, fontSize: 11.5, color: '#ece2d8', cursor: 'pointer', marginBottom: 7 }}><input type="checkbox" checked={v} onChange={(e) => on(e.target.checked)} style={{ accentColor: '#ff8c3c' }} />{l}</label>
function Pick<T extends string>({ v, all, on, cols }: { v: T; all: readonly (readonly [T, string, string])[]; on: (v: T) => void; cols?: number }) {
  return <div style={{ display: 'grid', gridTemplateColumns: `repeat(${cols ?? all.length}, 1fr)`, gap: 4, marginBottom: 9 }}>{all.map(([k, l, t]) => <button key={k} title={t} aria-pressed={v === k} onClick={() => on(k)} style={{ ...btn, padding: '6px 2px', fontSize: 10.5, ...lit(v === k) }}>{l}</button>)}</div>
}
/** Profil de la brosse, du centre au bord ; en « Dessiné », ses cinq points se tirent. */
function Profile({ q, put }: { q: ToolSet; put: (v: Partial<ToolSet>) => void }) {
  const W = 260, H = 96, drag = useRef(-1), X = (u: number) => W / 2 + (u * W) / 2, Y = (h: number) => H - 6 - h * (H - 14)
  const line = Array.from({ length: 65 }, (_, i) => { const u = i / 32 - 1; return `${X(u).toFixed(1)},${Y(height(q, Math.abs(u))).toFixed(1)}` }).join(' ')
  const at = (e: React.PointerEvent<SVGSVGElement>) => { if (drag.current < 0) return; const r = e.currentTarget.getBoundingClientRect(), h = Math.max(0, Math.min(1, (H - 6 - ((e.clientY - r.top) / r.height) * H) / (H - 14))); put({ pts: q.pts.map((v, i) => (i === drag.current ? Math.round(h * 100) / 100 : v)) }) }
  return <svg viewBox={`0 0 ${W} ${H}`} aria-label="Profil de la brosse" style={{ width: '100%', background: 'rgba(255,255,255,0.06)', borderRadius: 8, marginBottom: 8, touchAction: 'none', display: 'block' }} onPointerMove={at} onPointerUp={() => { drag.current = -1 }}>
    <polygon points={`0,${H - 6} ${line} ${W},${H - 6}`} fill="rgba(255,140,60,0.25)" stroke="#ff8c3c" strokeWidth="1.5" /><line x1={W / 2} x2={W / 2} y1="0" y2={H} stroke="rgba(255,255,255,0.2)" />
    {q.fall === 'perso' && q.pts.map((v, i) => <circle key={i} cx={Math.min(W - 6, X(i / (q.pts.length - 1)))} cy={Y(v)} r="6" fill="#fff" stroke="#ff8c3c" strokeWidth="2" style={{ cursor: 'ns-resize' }} onPointerDown={(e) => { drag.current = i; e.currentTarget.ownerSVGElement?.setPointerCapture(e.pointerId) }} />)}
  </svg>
}
type Page = 'trait' | 'motif' | 'profil' | 'filtre' | 'pression'
/** Réglages de l'outil en main : trait, motif, profil, filtre, pression. */
function BrushSettings({ tool, q, d, put, putAll, image, onAlpha }: { tool: Tool; q: ToolSet; d: ToolSet; put: (v: Partial<ToolSet>) => void; putAll: (v: Partial<ToolSet>) => void; image: Alpha | null; onAlpha: (f: File) => void }) {
  const [page, setPage] = useState<Page>('trait')
  const grab = tool === 'deplacer' || tool === 'elastique', drags = grab || tool === 'etirer' || tool === 'pousser', tex = TEX_TOOLS.includes(tool), paint = ['masque', 'peindre', 'estomper'].includes(tool), at = (v: Partial<ToolSet['at']>) => put({ at: { ...q.at, ...v } })
  const pages = ([['trait', '〰 Trait', 'Rayon, espacement, stabilisation'], ['motif', '▦ Motif', 'Motif imprimé par la brosse'], ['profil', '⌓ Profil', 'Du centre au bord'], ['filtre', '⛛ Filtre', 'Ce que la brosse a le droit de toucher'], ['pression', '✒ Stylet', 'Effet de la pression']] as const).filter(([k]) => (tex ? k === 'trait' || k === 'pression' : grab ? k !== 'motif' : true))
  const cur = pages.some(([k]) => k === page) ? page : 'trait'
  return <>
    <Pick v={cur} all={pages} on={setPage} />
    {cur === 'trait' && <>
      <Pick v={q.space} all={[['ecran', '🖥 Rayon écran', 'Même taille à l’écran : zoomer donne une brosse plus fine'], ['objet', '🧊 Rayon objet', 'Même taille sur l’objet, quel que soit le zoom']]} on={(space) => put({ space })} />
      {!drags && !tex && <Pick v={q.mode} all={[['points', '• • Touches', 'Touches répétées le long du geste'], ['rouler', '🗞 Rouler', 'Le motif se déroule le long du trait, comme une roulette'], ['rayon', '◎ Tirer la taille', 'Une seule touche : tirer règle sa taille'], ['force', '⚡ Tirer la force', 'Une seule touche : tirer règle sa force']]} on={(mode) => put({ mode })} cols={2} />}
      {!grab && (q.mode === 'points' || q.mode === 'rouler' || drags || tex) && <>
        <Row l="Espacement des touches" v={q.gap} min={0.03} max={2} def={d.gap} on={(gap) => put({ gap })} title="En part du rayon. Grand : des touches séparées, utile avec un motif" />
        <Check l="Force compensée selon l’espacement" v={q.even} on={(even) => put({ even })} title="Serrer les touches ne rend pas le trait plus fort" /></>}
      <Row l="Corde (stabilisateur)" v={q.rope} min={0} max={120} step={1} def={0} show={`${q.rope} px`} on={(rope) => put({ rope })} title="La brosse est tirée au bout d’une corde : lignes longues et nettes" />
      <Row l="Lissage du geste" v={q.smooth} min={0} max={1} def={0} on={(smooth) => put({ smooth })} title="Efface les tremblements de la main" />
    </>}
    {cur === 'motif' && <>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 5, marginBottom: 8 }}>{ALPHAS.filter((a) => a.kind !== 'image' || image).map((a) => { const m = a.kind === 'image' ? image : alphaOf(a.kind); return <button key={a.kind} title={a.label} aria-label={a.label} aria-pressed={q.alpha === a.kind} onClick={() => put({ alpha: a.kind })} style={{ ...btn, padding: 2, height: 46, ...lit(q.alpha === a.kind) }}>{m ? <img alt="" src={thumb(m)} style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 4, display: 'block' }} /> : '○'}</button> })}</div>
      <label style={{ ...btn, display: 'block', textAlign: 'center', boxSizing: 'border-box', marginBottom: 8 }} title="Le clair ressort, le noir et le transparent ne font rien">🖼 Prendre une image<input type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; if (f) onAlpha(f); e.currentTarget.value = '' }} /></label>
      {q.alpha !== 'aucun' && <>
        <Pick v={q.at.proj} all={[['surface', 'Surface', 'Posé à plat sur la surface touchée'], ['ecran', 'Écran', 'Projeté depuis l’œil'], ['objet', 'Objet', 'Collé à l’objet : le motif se raccorde d’un trait à l’autre']]} on={(proj) => at({ proj })} />
        <Row l="Échelle" v={q.at.scale} min={0.1} max={3} step={0.05} def={1} show={`× ${q.at.scale.toFixed(2)}`} on={(scale) => at({ scale })} />
        <Row l="Répétition" v={q.at.tile} min={1} max={8} step={1} def={1} show={`${q.at.tile}`} on={(tile) => at({ tile })} />
        <Row l="Rotation" v={Math.round((q.at.rot * 180) / Math.PI)} min={-180} max={180} step={1} def={0} show={`${Math.round((q.at.rot * 180) / Math.PI)}°`} on={(v) => at({ rot: (v * Math.PI) / 180 })} />
        <Row l="Rotation au hasard" v={q.spin} min={0} max={1} def={0} on={(spin) => put({ spin })} title="Chaque touche tourne le motif : évite l’effet de répétition" />
        <Check l="Retourner" v={q.at.flip} on={(flip) => at({ flip })} title="Gauche et droite échangées" /><Check l="Négatif" v={q.at.inv} on={(inv) => at({ inv })} title="Échange clair et sombre" />
        <p style={small}>Un motif fin demande beaucoup de sommets : subdivise d’abord (onglet Maillage).</p></>}
    </>}
    {cur === 'profil' && <>
      <Profile q={q} put={put} />
      <Pick v={q.fall} all={FALLS.map((f) => [f.kind, f.label, f.kind === 'outil' ? 'Le profil prévu pour cet outil' : f.kind === 'perso' ? 'Tire les points blancs' : f.label] as const)} on={(fall) => put({ fall })} cols={3} />
      <Row l="Décalage vers le bord" v={q.shift} min={-1} max={1} def={0} on={(shift) => put({ shift })} title="Négatif : pointu ; positif : large" />
      <Pick v={q.cyl ? 'cyl' : 'sph'} all={[['sph', '● Boule', 'Touche ce qui est à moins d’un rayon'], ['cyl', '⬤ Cylindre', 'Traverse l’objet dans l’axe du regard, devant comme derrière']]} on={(v) => put({ cyl: v === 'cyl' })} />
    </>}
    {cur === 'filtre' && <>
      {!grab && tool !== 'lisser' && tool !== 'estomper' && tool !== 'couche' && tool !== 'tampon' && !drags && <Check l="Accumuler dans un même trait" v={!q.flat} on={(v) => put({ flat: !v })} title="Coché : repasser ajoute encore. Décoché : le trait garde une épaisseur, ou une opacité, constante" />}
      <Check l="Faces visibles seulement" v={q.front} on={(front) => put({ front })} title="Ne modifie que les sommets tournés vers toi : l’arrière d’une paroi mince reste intact" />
      <Check l="Surface reliée seulement" v={q.linked} on={(linked) => put({ linked })} title="Ne touche pas un doigt voisin ou l’autre lèvre" />
      {!paint && tool !== 'elastique' && <Check l="Autoriser la topologie dynamique" v={q.dyn} on={(dyn) => put({ dyn })} title="Sans effet tant que « Affiner là où je sculpte » est éteint" />}
      {tool !== 'masque' && <Check l="Respecter le masque" v={q.mask} on={(mask) => put({ mask })} title="Décoché : l’outil travaille aussi la zone protégée" />}
      <button onClick={() => putAll({ front: q.front, linked: q.linked, dyn: q.dyn, mask: q.mask })} style={{ ...btn, width: '100%', marginBottom: 10 }}>⇉ Ce filtre pour tous les outils</button>
      {!grab && !paint && <>
        {tool !== 'lisser' && <Row l="Lissage automatique" v={q.auto} min={0} max={1} def={0} on={(auto) => put({ auto })} title="Adoucit après chaque touche" />}
        <Row l="Lecture de l’orientation" v={q.normR} min={0.05} max={1} def={0.6} on={(normR) => put({ normR })} title="Part du rayon où la brosse lit dans quel sens est la surface. Petit : elle épouse les détails" />
        <Row l="Lecture du plan" v={q.posR} min={0.05} max={1} def={0.6} on={(posR) => put({ posR })} title="Part du rayon où la brosse lit la hauteur moyenne (Argile, Aplatir, Racler, Combler)" />
        <Check l="Garder l’orientation du départ" v={q.lock} on={(lock) => put({ lock })} title="Tout le trait pousse dans la direction de la première touche : facettes planes" /></>}
    </>}
    {cur === 'pression' && <>
      <Row l="Effet sur la force" v={q.pForce} min={0} max={1} def={1} on={(pForce) => put({ pForce })} /><Row l="Effet sur la taille" v={q.pSize} min={0} max={1} def={0} on={(pSize) => put({ pSize })} />
      <Row l="Courbe" v={q.pCurve} min={0.3} max={3} step={0.05} def={1} show={q.pCurve < 0.95 ? 'répond tôt' : q.pCurve > 1.05 ? 'demande d’appuyer' : 'directe'} on={(pCurve) => put({ pCurve })} />
      <p style={small}>Pour le stylet et pour la pince des mains filmées. La souris appuie toujours pareil.</p>
    </>}
  </>
}

export function ClayPanel(p: { tool: Tool; q: ToolSet; d: ToolSet; put: (v: Partial<ToolSet>) => void; putAll: (v: Partial<ToolSet>) => void; reinit: () => void; image: Alpha | null; o: Opts; set: (q: Partial<Opts>) => void; run: Run; info: Info; busy: number | null; voxel: (op: VoxelOp) => void; onAlpha: (f: File) => void; matiere: ReactNode; texture: ReactNode; store: { list: string[]; save: (name: string) => void; open: (name: string) => void; drop: (name: string) => void }; reset: () => void }) {
  const { tool, q, d, put, o, set, run, info } = p, [tab, setTab] = useState<Tab>('outil'), [name, setName] = useState('')
  const t = TOOLS.find((x) => x.kind === tool)!, sliding = useRef(false)
  useEffect(() => { const up = () => { sliding.current = false }; window.addEventListener('pointerup', up); window.addEventListener('keyup', up); return () => { window.removeEventListener('pointerup', up); window.removeEventListener('keyup', up) } }, [])
  const busy = p.busy !== null, many = info.pieces.filter((x) => x.on && x.id !== info.cur).length > 0
  const act = (label: string, f: () => void, title = '', off = false) => <button style={{ ...btn, opacity: off ? 0.45 : 1 }} disabled={off} title={title} onClick={f}>{label}</button>
  const lin = (hex: string): [number, number, number] => [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }) as [number, number, number]
  return <>
    <div role="tablist" style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 3, marginBottom: 10 }}>{TABS.map((x) => <button key={x.k} role="tab" aria-selected={tab === x.k} onClick={() => setTab(x.k)} style={{ ...btn, ...lit(tab === x.k), padding: '5px 0', fontSize: 9.5, display: 'flex', flexDirection: 'column', alignItems: 'center' }}><span style={{ fontSize: 14 }}>{x.i}</span>{x.l}{x.k === 'calques' && info.layers.length ? '●' : ''}</button>)}</div>
    {busy && <div role="status" style={{ ...small, color: '#ffcf9a' }}>⏳ Maillage en cours : {p.busy} %</div>}

    {tab === 'outil' && <>
      <Box t={`${t.icon} ${t.label}`}><p style={{ ...small, color: '#cdbfae', fontSize: 11 }}>{t.hint}</p></Box>
      {(SPECS[tool as Brush] ?? []).map((x, i) => <Row key={tool + i} l={x.label} title={x.hint} v={q.k[i]} min={x.min} max={x.max} step={x.step} def={x.def} on={(v) => put({ k: q.k.map((w, j) => (j === i ? v : w)) })} />)}
      {['peindre', 'estomper'].includes(tool) && <Box t="Peinture">
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginBottom: 6 }}><input type="color" aria-label="Couleur du pinceau" value={o.paint} onChange={(e) => set({ paint: e.target.value })} style={{ width: 40, height: 28, border: 'none', background: 'none', cursor: 'pointer' }} />{['#d8483a', '#f2a93b', '#f4e04d', '#4fae62', '#2f8fc4', '#5b4bb0', '#f5efe6', '#1d1a18'].map((c) => <button key={c} aria-label={`Couleur ${c}`} onClick={() => set({ paint: c })} style={{ width: 24, height: 24, borderRadius: 12, background: c, border: o.paint === c ? '2px solid #ff8c3c' : '1px solid rgba(255,255,255,0.3)', cursor: 'pointer', padding: 0 }} />)}</div>
        <div style={two}>{act('🪣 Tout remplir', () => run((c) => c.fill(lin(o.paint))), 'Peint tout ce qui n’est pas masqué')}{act('🧼 Tout retirer', () => run((c) => c.fill(null)), 'Retire la peinture hors du masque')}</div>
      </Box>}
      {['masque', 'lasso'].includes(tool) && <Box t="Masque">
        <div style={two}>{act('Effacer', () => run((c) => c.mask('effacer')))}{act('Inverser', () => run((c) => c.mask('inverser')))}{act('Adoucir', () => run((c) => c.mask('adoucir')))}{act('Durcir', () => run((c) => c.mask('nettete')))}</div>
        <label style={small}>Épaisseur de l’extrait : {o.thick.toFixed(2)}<input type="range" min={0.02} max={0.4} step={0.01} value={o.thick} onChange={(e) => set({ thick: +e.target.value })} style={range} /></label>
        {act('🧥 Extraire en nouvel objet', () => run((c) => (c.extract(o.thick) ? 'La partie masquée est devenue un objet : vêtement, coque, casque.' : 'Peins d’abord un masque.')), 'La partie masquée devient une coque fermée, posée sur la surface')}
      </Box>}
      {LASSOS.includes(tool) && <Box t="Forme du tracé"><div style={{ ...two, gridTemplateColumns: '1fr 1fr 1fr' }}>{([['libre', '➰ Libre'], ['rect', '▭ Cadre'], ['ligne', '╱ Ligne']] as const).map(([k, l]) => <button key={k} style={{ ...btn, ...lit(o.cutShape === k) }} aria-pressed={o.cutShape === k} onClick={() => set({ cutShape: k })}>{l}</button>)}</div>{o.cutShape === 'ligne' && <p style={small}>Prend tout ce qui est du côté hachuré.</p>}</Box>}
      {tool === 'gizmo' && <Box t="Poignées"><div style={{ ...two, gridTemplateColumns: '1fr 1fr 1fr' }}>{([['translate', '✥ Bouger'], ['rotate', '🔄 Tourner'], ['scale', '⤢ Taille']] as const).map(([k, l]) => <button key={k} style={{ ...btn, ...lit(o.gizmo === k) }} aria-pressed={o.gizmo === k} onClick={() => set({ gizmo: k })}>{l}</button>)}</div></Box>}
      {!LASSOS.includes(tool) && tool !== 'gizmo' && <Box t="Réglages de cet outil">
        <BrushSettings tool={tool} q={q} d={d} put={put} putAll={p.putAll} image={p.image} onAlpha={p.onAlpha} />
        <Check l="Même taille pour tous les outils" v={o.share} on={(share) => set({ share })} title="Sinon chaque outil garde sa taille" />
        {act('↺ Réglages d’origine de l’outil', p.reinit)}
      </Box>}
      <Box t="Symétrie">
        <div style={{ ...two, gridTemplateColumns: '1fr 1fr 1fr' }}>{(['x', 'y', 'z'] as const).map((a) => <button key={a} style={{ ...btn, ...lit(o.sym[a]) }} aria-pressed={o.sym[a]} title={{ x: 'Gauche / droite', y: 'Haut / bas', z: 'Avant / arrière' }[a]} onClick={() => set({ sym: { ...o.sym, [a]: !o.sym[a] } })}>Miroir {a.toUpperCase()}</button>)}</div>
        <label style={small}>Radiale : {o.sym.radial === 1 ? 'aucune' : `× ${o.sym.radial}`}<input type="range" min={1} max={16} value={o.sym.radial} onChange={(e) => set({ sym: { ...o.sym, radial: +e.target.value } })} style={range} /></label>
        {act('🪞 Recopier la droite à gauche', () => p.voxel('symetriser'), 'Refait un objet parfaitement symétrique à partir de son côté droit (x positif)', busy)}
      </Box>
      <Box t="Topologie dynamique">
        <label style={{ display: 'flex', gap: 8, fontSize: 12, color: '#ece2d8', cursor: 'pointer' }}><input type="checkbox" checked={o.dyn} onChange={(e) => set({ dyn: e.target.checked })} style={{ accentColor: '#ff8c3c' }} /> Affiner là où je sculpte</label>
        {o.dyn && <label style={small}>Finesse : {Math.round(o.dynFine * 100)} %<input type="range" min={0} max={1} step={0.05} value={o.dynFine} onChange={(e) => set({ dynFine: +e.target.value })} style={range} /></label>}
        <p style={small}>À la fin de chaque geste, les triangles étirés ou trop grands pour la brosse sont coupés.</p>
      </Box>
      <details><summary style={{ ...small, cursor: 'pointer' }}>Raccourcis</summary><p style={small}>Maj : lisser · Ctrl : masquer · Alt : inverser · [ ] : taille · Ctrl+Z / Ctrl+Y · F : tout voir · W, X, G : fil de fer, rayons X, grille.<br />Glisser dans le vide ou clic droit : tourner · clic du milieu ou Maj + clic droit : déplacer la vue · molette : zoom. Un stylet dose la force par sa pression.</p></details>
    </>}

    {tab === 'topo' && <>
      <Box t="Objet actif"><p style={{ ...small, color: '#ece2d8', fontSize: 12 }}><b>{n(info.verts)}</b> sommets · <b>{n(info.tris)}</b> triangles</p></Box>
      <Box t="Subdiviser">{act('◬ Subdiviser (× 4)', () => run((c) => (c.subdivide() ? `${n(c.V)} sommets.` : 'Trop de sommets : remaille d’abord plus grossier.')), 'Quatre fois plus de triangles, forme adoucie, calques conservés', busy)}<div style={{ height: 5 }} />{act('🛡️ Affiner la partie masquée', () => run((c) => (c.refineMask() ? `${n(c.V)} sommets.` : 'Peins d’abord un masque sur la zone à affiner.')), 'Coupe en quatre les seuls triangles masqués', busy)}</Box>
      <Box t={`Remailler — résolution ${o.voxRes}`}>
        <input type="range" aria-label="Résolution du remaillage" min={20} max={150} value={o.voxRes} onChange={(e) => set({ voxRes: +e.target.value })} style={range} />
        {act('🧊 Remailler', () => p.voxel('remailler'), 'Peau neuve et régulière : répare les zones étirées et réunit ce qui se recouvre', busy)}
        <p style={small}>Une peau neuve, fermée et régulière. À faire quand la matière est trop étirée, ou pour alléger. Les détails plus fins que la maille s’arrondissent ; les calques sont fondus.</p>
      </Box>
      <Box t="Toute la surface">{act('🧽 Lisser tout', () => run((c) => c.smoothAll()), 'Hors du masque')}</Box>
    </>}

    {tab === 'scene' && <>
      <Box t="Ajouter"><div style={two}>{SHAPES.map((s) => <button key={s.kind} style={btn} onClick={() => run((c) => { c.add(shape(s.kind), s.label.slice(s.label.indexOf(' ') + 1)); return 'Objet ajouté au centre : place-le avec l’outil Placer.' })}>{s.label}</button>)}</div></Box>
      <Box t={`Objets (${info.pieces.length})`}>{info.pieces.map((q) => <div key={q.id} style={{ display: 'flex', gap: 4, marginBottom: 4 }}>
        <button style={{ ...btn, ...lit(q.id === info.cur), textAlign: 'left', justifyContent: 'flex-start', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', opacity: q.on ? 1 : 0.5 }} title="Rendre actif (double-clic : renommer)" onClick={() => run((c) => c.select(q.id))} onDoubleClick={() => { const v = window.prompt('Nom de l’objet', q.name)?.trim(); if (v) run((c) => c.set(q.id, { name: v.slice(0, 40) })) }}>{q.name} · {n(q.verts)}</button>
        <button style={{ ...btn, width: 32 }} aria-label={q.on ? 'Cacher' : 'Montrer'} title={q.on ? 'Cacher' : 'Montrer'} onClick={() => run((c) => c.set(q.id, { on: !q.on }))}>{q.on ? '👁' : '🚫'}</button>
        <button style={{ ...btn, width: 32, opacity: info.pieces.length < 2 ? 0.4 : 1 }} disabled={info.pieces.length < 2} aria-label="Supprimer" title="Supprimer" onClick={() => run((c) => c.remove(q.id))}>✕</button>
      </div>)}
      <div style={two}>{act('⧉ Dupliquer', () => run((c) => c.clone()))}{act('🔗 Grouper', () => run((c) => { if (c.pieces.filter((x) => x.on).length < 2) return 'Il faut deux objets visibles.'; c.join() }), 'Un seul objet, sans fusionner les surfaces', !many)}</div></Box>
      <Box t="Opérations booléennes"><div style={{ ...two, gridTemplateColumns: '1fr 1fr 1fr' }}>{act('∪ Unir', () => p.voxel('unir'), 'Actif + tous les autres visibles', busy || !many)}{act('∖ Percer', () => p.voxel('soustraire'), 'Actif moins tous les autres visibles', busy || !many)}{act('∩ Croiser', () => p.voxel('croiser'), 'Partie commune', busy || !many)}</div>
        <p style={small}>Entre l’objet actif et les autres objets visibles, à la résolution {o.voxRes} (onglet Maillage).</p></Box>
      <Box t="Mes sculptures">
        <div style={{ display: 'flex', gap: 5, marginBottom: 6 }}><input value={name} onChange={(e) => setName(e.target.value)} placeholder="nom" aria-label="Nom de la sculpture" style={{ ...btn, cursor: 'text', minWidth: 0 }} /><button style={{ ...btn, width: 'auto', opacity: name.trim() ? 1 : 0.45 }} disabled={!name.trim()} onClick={() => p.store.save(name.trim())}>💾</button></div>
        {p.store.list.map((k) => <div key={k} style={{ display: 'flex', gap: 4, marginBottom: 4 }}><button style={{ ...btn, textAlign: 'left', justifyContent: 'flex-start' }} onClick={() => { p.store.open(k); setName(k) }}>📂 {k}</button><button style={{ ...btn, width: 32 }} aria-label={`Supprimer ${k}`} onClick={() => { if (window.confirm(`Supprimer « ${k} » ?`)) p.store.drop(k) }}>✕</button></div>)}
        <p style={small}>Gardées dans ce navigateur, avec objets, masques, peinture et calques. La sculpture en cours est reprise toute seule à l’ouverture.</p>
        {act('⟲ Recommencer sur une boule', p.reset, 'Réversible par Annuler')}
      </Box>
    </>}

    {tab === 'calques' && <Box t="Calques de sculpture">
      {act('＋ Nouveau calque', () => run((c) => { c.addLayer(); return 'Ce que tu sculptes maintenant va dans ce calque.' }))}
      <div style={{ height: 8 }} />
      {[...info.layers].reverse().map((l) => <div key={l.id} style={{ border: '1px solid rgba(255,255,255,0.15)', borderRadius: 8, padding: 6, marginBottom: 6, ...lit(l.id === info.layer) }}>
        <div style={{ display: 'flex', gap: 4 }}><button style={{ ...btn, textAlign: 'left', justifyContent: 'flex-start' }} onClick={() => run((c) => c.pickLayer(l.id))}>{l.name}</button>
          <button style={{ ...btn, width: 32 }} aria-label={l.on ? 'Éteindre' : 'Allumer'} onClick={() => run((c) => c.setLayer(l.id, { on: !l.on }))}>{l.on ? '👁' : '🚫'}</button>
          <button style={{ ...btn, width: 32 }} title="Fondre dans la base" aria-label="Fondre dans la base" onClick={() => run((c) => c.dropLayer(l.id, true))}>⤓</button>
          <button style={{ ...btn, width: 32 }} title="Supprimer avec ce qu’il contient" aria-label="Supprimer le calque" onClick={() => run((c) => c.dropLayer(l.id, false))}>✕</button></div>
        <label style={{ ...small, margin: '4px 0 0', display: 'block' }}>Force : {Math.round(l.w * 100)} %<input type="range" min={-1} max={2} step={0.05} value={l.w} onChange={(e) => { const w = +e.target.value, fine = sliding.current; sliding.current = true; run((c) => c.setLayer(l.id, { w }, fine)) }} style={range} /></label>
      </div>)}
      <button style={{ ...btn, ...lit(info.layer === 0), textAlign: 'left', justifyContent: 'flex-start' }} onClick={() => run((c) => c.pickLayer(0))}>Base</button>
      <p style={small}>Un calque garde ses coups de brosse à part : on dose sa force (même négative), on l’éteint, on le retire. Peinture et masque n’en font pas partie. Subdiviser les garde ; remailler, couper et fusionner les fondent.</p>
    </Box>}

    {tab === 'matiere' && <>
      <Box t="Rendu"><select value={o.render} onChange={(e) => set({ render: e.target.value as Render })} style={{ ...btn, background: '#1c1815' }}>{RENDERS.map((r) => <option key={r.kind} value={r.kind}>{r.label}</option>)}</select></Box>
      {p.matiere}
      <details><summary style={{ ...small, cursor: 'pointer', color: '#6fe0c8' }}>Texture gravée</summary>{p.texture}</details>
    </>}
  </>
}
