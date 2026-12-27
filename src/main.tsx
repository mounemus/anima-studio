import { StrictMode, Suspense, lazy, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import './index.css'
import { Home } from './Home'
import { RememberAtelier } from './ui/ateliers'
import { registerServiceWorker } from './ui/install'
import { ErrorBoundary } from './ui/ErrorBoundary'
import { FrontGate } from './FrontGate'

registerServiceWorker()

// Chaque atelier est chargé à la demande : l'accueil s'ouvre sans three.js ni MediaPipe, ce qui compte sur un téléphone.
// Après une mise en ligne, une page restée ouverte demande des fichiers qui n'existent plus : on recharge une fois.
const RELOADED = 'digiart:recharge'
const page = (load: () => Promise<ComponentType>) => lazy(() => load().then(
  (c) => { sessionStorage.removeItem(RELOADED); return { default: c } },
  (e) => { if (!sessionStorage.getItem(RELOADED)) { sessionStorage.setItem(RELOADED, '1'); location.reload() } throw e },
))
const Mapping = page(() => import('./App').then((m) => m.App))
const Mandala = page(() => import('./mandala/MandalaStudio').then((m) => m.MandalaStudio))
const Sketch = page(() => import('./sketch/SketchStudio').then((m) => m.SketchStudio))
const Pottery = page(() => import('./pottery/PotteryStudio').then((m) => m.PotteryStudio))
const Sculpt = page(() => import('./sculpt/SculptStudio').then((m) => m.SculptStudio))
const Spatial = page(() => import('./spatial/SpatialStudio').then((m) => m.SpatialStudio))
const Music = page(() => import('./music/MusicStudio').then((m) => m.MusicStudio))
const Remote = page(() => import('./remote/RemotePage').then((m) => m.RemotePage))
const Morpho = page(() => import('./morpho/MorphogenesisStudio').then((m) => m.MorphogenesisStudio))
const Kinetic = page(() => import('./kinetic/KineticStudio').then((m) => m.KineticStudio))
const Kinect = page(() => import('./kinect/KinectStudio').then((m) => m.KinectStudio))
const Capture = page(() => import('./kinect/CapturePage').then((m) => m.CapturePage))
const Islamic = page(() => import('./islamic/IslamicStudio').then((m) => m.IslamicStudio))
const Jewel = page(() => import('./jewel/JewelStudio').then((m) => m.JewelStudio))
const Pattern = page(() => import('./pattern/PatternStudio').then((m) => m.PatternStudio))
const Admin = page(() => import('./admin/AdminPage').then((m) => m.AdminPage))

const gated = (C: ComponentType) => <FrontGate><C /></FrontGate>
const loading = <div className="admin-shell"><div className="admin-card"><div className="admin-title">DigiArt</div><p>Chargement…</p></div></div>

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <RememberAtelier />
        <Suspense fallback={loading}>
          <Routes>
            <Route path="/" element={gated(Home)} />
            <Route path="/mapping" element={gated(Mapping)} />
            <Route path="/mandala" element={gated(Mandala)} />
            <Route path="/sketch" element={gated(Sketch)} />
            <Route path="/pottery" element={gated(Pottery)} />
            <Route path="/sculpt" element={gated(Sculpt)} />
            <Route path="/spatial" element={gated(Spatial)} />
            <Route path="/music" element={gated(Music)} />
            <Route path="/remote" element={gated(Remote)} />
            <Route path="/morpho" element={gated(Morpho)} />
            <Route path="/kinetic" element={gated(Kinetic)} />
            <Route path="/kinect" element={gated(Kinect)} />
            <Route path="/capture" element={gated(Capture)} />
            <Route path="/islamic" element={gated(Islamic)} />
            <Route path="/jewel" element={gated(Jewel)} />
            <Route path="/pattern" element={gated(Pattern)} />
            <Route path="/admin" element={<Admin />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>,
)
