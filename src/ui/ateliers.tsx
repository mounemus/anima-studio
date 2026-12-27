/**
 * La liste des ateliers de DigiArt, à un seul endroit : la page d'accueil et le menu « Ateliers »
 * de chaque atelier la lisent tous les deux. Pour ajouter un atelier : une ligne ici, une route dans main.tsx.
 */
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation } from 'react-router-dom'
import { canOpen, type Access } from '../lib/access'
import { Aperture, Atom, Disc3, Flower2, Gem, Grid3x3, Guitar, Hexagon, House, LayoutGrid, PenTool, Projector, Radar, Settings, Shapes, Smartphone, Workflow, X, type LucideIcon } from 'lucide-react'

export interface Atelier { path: string; name: string; desc: string; icon: LucideIcon; color: string }

export const FAMILIES: { title: string; items: Atelier[] }[] = [
  { title: 'Scène et projection', items: [
    { path: '/mapping', name: 'Mapping', icon: Projector, color: '#00ffa3', desc: 'Organismes vivants, zones de projection, capteurs et sortie vers le projecteur' },
    { path: '/mandala', name: 'Mandala', icon: Aperture, color: '#ff7ad9', desc: 'Dessin kaléidoscopique tracé par les mains' },
    { path: '/kinect', name: 'Acquisition 3D', icon: Radar, color: '#7ddc9a', desc: 'Kinect et téléphone : nuage de points, squelettes, masque de présence, scan 3D et photogrammétrie' },
  ] },
  { title: 'Dessin dans l’espace', items: [
    { path: '/spatial', name: 'Esquisse spatiale', icon: Shapes, color: '#00d4ff', desc: 'Dessin et modelage 3D aux mains, au stylet ou à la télécommande' },
    { path: '/sketch', name: 'Sketch AR', icon: PenTool, color: '#00f0ff', desc: 'Traits 3D tracés du bout des doigts dans l’image de la caméra' },
    { path: '/music', name: 'Lutherie d’air', icon: Guitar, color: '#ffd200', desc: 'Composer en dessinant cordes, tambours et clochettes' },
  ] },
  { title: 'Volume et fabrication', items: [
    { path: '/sculpt', name: 'Sculpture', icon: Atom, color: '#ff9d5c', desc: 'Formes génératives, reliefs, ajours, mesures et moules' },
    { path: '/pottery', name: 'Poterie', icon: Disc3, color: '#e0a070', desc: 'Tour de potier, argile tournée aux deux mains, émaux' },
    { path: '/pattern', name: 'Motifs', icon: Grid3x3, color: '#fa8060', desc: 'Rubans, solides impossibles, figures emboîtées à la Escher, spirales et tuiles raccordables' },
    { path: '/islamic', name: 'Art islamique', icon: Hexagon, color: '#5ad1c8', desc: 'Motifs géométriques, arabesques, calligraphie et muqarnas' },
    { path: '/jewel', name: 'UbJewel', icon: Gem, color: '#d6b477', desc: 'Bijoux calligraphiques : de l’écriture au métal, tressage, pierres, masse et fichiers de fabrication' },
    { path: '/kinetic', name: 'Sculptures cinétiques', icon: Flower2, color: '#c79bff', desc: 'Fleurs et vagues mécaniques à imprimer' },
    { path: '/morpho', name: 'Morphogenèse', icon: Workflow, color: '#8fb4ff', desc: 'Atelier nodal : champs, surfaces minimales, Voronoï' },
  ] },
  { title: 'Outils', items: [
    { path: '/remote', name: 'Télécommande', icon: Smartphone, color: '#9aa3b8', desc: 'Piloter l’Esquisse spatiale du PC depuis une tablette ou un téléphone' },
    { path: '/admin', name: 'Administration', icon: Settings, color: '#9aa3b8', desc: 'Compte et clés des services d’IA' },
  ] },
]

export const ATELIERS = FAMILIES.flatMap((f) => f.items)

/** Droits du compte connecté, posés par `FrontGate` avant d'afficher quoi que ce soit. `null` = tout ouvert. */
let access: Access | null = null
export const setAccess = (a: Access | null) => { access = a }
export const getAccess = () => access
/** Les familles réduites aux ateliers que le compte peut ouvrir. */
const visibleFamilies = () => FAMILIES.map((f) => ({ ...f, items: f.items.filter((a) => canOpen(a.path, access)) })).filter((f) => f.items.length)

const LAST = 'digiart:dernier-atelier'
/** Le dernier atelier ouvert, pour le bouton « Reprendre » de l'accueil. */
export const lastAtelier = () => { try { return ATELIERS.find((a) => a.path === localStorage.getItem(LAST) && a.path !== '/admin' && canOpen(a.path, access)) } catch { return undefined } }

/** À poser une fois sous le routeur : retient le dernier atelier ouvert. */
export function RememberAtelier() {
  const { pathname } = useLocation()
  useEffect(() => { if (ATELIERS.some((a) => a.path === pathname)) try { localStorage.setItem(LAST, pathname) } catch { /* stockage refusé : pas de « Reprendre » */ } }, [pathname])
  return null
}

/** Les cartes des ateliers, rangées par famille. `onPick` ferme le menu qui les contient. */
export function AtelierGrid({ onPick, compact = false }: { onPick?: () => void; compact?: boolean }) {
  const { pathname } = useLocation()
  return (
    <>
      {visibleFamilies().map((f) => (
        <section key={f.title} className="atelier-family">
          <h2>{f.title}</h2>
          <div className={`atelier-grid ${compact ? 'atelier-grid--compact' : ''}`}>
            {f.items.map((a) => (
              <Link key={a.path} to={a.path} onClick={onPick} className={`atelier-card ${a.path === pathname ? 'current' : ''}`} style={{ '--c': a.color } as React.CSSProperties} aria-current={a.path === pathname ? 'page' : undefined}>
                <span className="atelier-icon"><a.icon size={compact ? 18 : 22} /></span>
                <span className="atelier-text"><strong>{a.name}</strong>{!compact && <small>{a.desc}</small>}</span>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </>
  )
}

/**
 * Bouton « Ateliers » commun : ouvre la liste des ateliers par-dessus l'atelier en cours.
 * Rendu dans `document.body` pour ne pas être coupé par un panneau qui défile.
 */
export function AtelierMenu({ label = true }: { label?: boolean }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open])
  return (
    <>
      <button type="button" className="atelier-menu-btn" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-expanded={open} title="Changer d'atelier ou revenir à l'accueil">
        <LayoutGrid size={15} />{label && <span>Ateliers</span>}
      </button>
      {open && createPortal(
        <div className="atelier-sheet" role="dialog" aria-modal="true" aria-label="Ateliers" onPointerDown={(e) => { if (e.target === e.currentTarget) setOpen(false) }}>
          <div className="atelier-sheet-card">
            <div className="atelier-sheet-head">
              <Link to="/" onClick={() => setOpen(false)} className="atelier-home"><House size={15} /> Accueil</Link>
              <button type="button" className="ghost icon" onClick={() => setOpen(false)} aria-label="Fermer"><X size={18} /></button>
            </div>
            <AtelierGrid compact onPick={() => setOpen(false)} />
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
