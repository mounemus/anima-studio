import { Link, Navigate } from 'react-router-dom'
import { LogOut, MonitorDown, Play } from 'lucide-react'
import { AtelierGrid, lastAtelier, getAccess } from './ui/ateliers'
import { logout } from './FrontGate'
import { useInstall } from './ui/install'
import { isOutputWindow } from './lib/multiDisplay'

/** Page d'accueil : tous les ateliers, rangés par famille. */
export function Home() {
  const install = useInstall()
  // Une fenêtre de sortie ouverte par une ancienne version visait « /?output=1 » : elle appartient au Mapping.
  if (isOutputWindow()) return <Navigate to={`/mapping${window.location.search}`} replace />
  const last = lastAtelier()
  const user = getAccess()?.role === 'user'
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
          {getAccess() && <button onClick={logout} title="Fermer la session pour se connecter avec un autre compte"><LogOut size={14} /> {user ? 'Déconnexion' : 'Changer de compte'}</button>}
          {install && <button onClick={install} title="Installer DigiArt sur cet appareil (fenêtre à part, icône sur l'écran d'accueil)"><MonitorDown size={14} /> Installer</button>}
        </div>
      </header>
      <main>
        <AtelierGrid />
        {user && getAccess()!.ateliers!.length === 0 && <p style={{ color: 'var(--text-dim)', textAlign: 'center', marginTop: 40 }}>Aucun atelier n'est encore ouvert à ce compte. Demande l'accès à l'administrateur.</p>}
      </main>
    </div>
  )
}
