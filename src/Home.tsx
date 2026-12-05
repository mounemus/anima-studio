import { Link, Navigate } from 'react-router-dom'
import { MonitorDown, Play } from 'lucide-react'
import { AtelierGrid, lastAtelier } from './ui/ateliers'
import { useInstall } from './ui/install'
import { isOutputWindow } from './lib/multiDisplay'

/** Page d'accueil : tous les ateliers, rangés par famille. */
export function Home() {
  const install = useInstall()
  // Une fenêtre de sortie ouverte par une ancienne version visait « /?output=1 » : elle appartient au Mapping.
  if (isOutputWindow()) return <Navigate to={`/mapping${window.location.search}`} replace />
  const last = lastAtelier()
  return (
    <div className="home">
      <header className="home-head">
        <div className="home-brand">
          <img src="/favicon.svg" alt="" width={40} height={40} />
          <div>
            <h1>DigiArt</h1>
            <p>Ateliers d’art interactif : projection, dessin dans l’espace, volume et fabrication.</p>
          </div>
        </div>
        <div className="home-actions">
          {last && <Link to={last.path} className="home-resume"><Play size={14} /> Reprendre : {last.name}</Link>}
          {install && <button onClick={install} title="Installer DigiArt sur cet appareil (fenêtre à part, icône sur l'écran d'accueil)"><MonitorDown size={14} /> Installer</button>}
        </div>
      </header>
      <main><AtelierGrid /></main>
    </div>
  )
}
