import { useEffect, useRef, useState, useMemo } from 'react'
import { Stage } from './ui/Stage'
import { SceneList } from './ui/SceneList'
import { ParamPanel } from './ui/ParamPanel'
import { SenseMonitor } from './ui/SenseMonitor'
import { TopBar } from './ui/TopBar'
import { MappingOverlay } from './ui/MappingOverlay'
import { ObstaclesOverlay } from './ui/ObstaclesOverlay'
import { AIChat } from './ui/AIChat'
import { MirrorView } from './ui/MirrorView'
import { TimelinePanel } from './ui/TimelinePanel'

function MirrorVisibility({ mirrorMode, videoRef }: { mirrorMode: boolean; videoRef: React.RefObject<HTMLVideoElement> }) {
  // Hide the full-screen mirror background when mapping wants to clip AR to zones
  // (the webcam still shows inside the zones via per-shape webcam content)
  const clipped = useSceneStore((s) => {
    const sc = s.scenes.find((x) => x.id === s.currentId)
    return !!(sc?.mapping.enabled && sc?.mapping.arClipToZones)
  })
  return <MirrorView videoRef={videoRef} active={mirrorMode && !clipped} />
}
import { PoseOverlay } from './ui/PoseOverlay'
import { HandsOverlay } from './ui/HandsOverlay'
import { SilhouetteOverlay } from './ui/SilhouetteOverlay'
import { useSceneStore } from './store/sceneStore'
import type { Engine } from './engine/Engine'
import { Eye, AlertTriangle, Pipette, Layers, SlidersHorizontal, MessageCircle, MonitorOff, Pause } from 'lucide-react'
import { enterFullscreen } from './lib/recorder'
import { isOutputWindow, serveOutput, setOutputMode as setProjector, stageRatio, useOutput } from './lib/multiDisplay'
import { OutputMirror, useOutputLink, useWakeLock } from './ui/OutputMirror'
import { pickColorAt, resetTracker, trackerStates } from './engine/ColorTracker'

/** La fenêtre du projecteur affiche l'image de l'atelier qui l'a ouverte ; partout ailleurs, l'atelier. */
export function App() {
  const link = useOutputLink(useMemo(() => isOutputWindow(), []))
  return link ? <OutputMirror state={link} /> : <Workshop />
}

function Workshop() {
  const load = useSceneStore((s) => s.load)
  const ready = useSceneStore((s) => s.scenes.length > 0)
  const dbStatus = useSceneStore((s) => s.dbStatus)
  const dbError = useSceneStore((s) => s.dbError)
  const [aiOpen, setAiOpen] = useState(false)
  const [timelineOpen, setTimelineOpen] = useState(false)
  // Sur téléphone, les scènes et les réglages sont des tiroirs ouverts depuis la barre du bas (sans effet sur grand écran).
  const [sheet, setSheet] = useState<'left' | 'right' | null>(null)
  const openSheet = (which: 'left' | 'right') => { setAiOpen(false); setSheet((x) => (x === which ? null : which)) }
  const isOutput = useMemo(() => isOutputWindow(), [])
  const [outputMode, setOutputMode] = useState(isOutput)
  const [mirrorMode, setMirrorMode] = useState(false)
  const [selectedObstacle, setSelectedObstacle] = useState<string | null>(null)
  const [pickingForObstacle, setPickingForObstacle] = useState<string | null>(null)
  const [pickFlash, setPickFlash] = useState<{ x: number; y: number; color: string } | null>(null)
  // Ce que le moteur signale : image en échec, scène relancée, carte graphique revenue.
  const [renderNote, setRenderNote] = useState<{ message: string; ok: boolean } | null>(null)
  useEffect(() => {
    let timer = 0
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ message: string; ok: boolean }>).detail
      clearTimeout(timer)
      setRenderNote(d)
      if (d.ok) timer = window.setTimeout(() => setRenderNote(null), 5000)
    }
    window.addEventListener('anima:render-state', on)
    return () => { window.removeEventListener('anima:render-state', on); clearTimeout(timer) }
  }, [])
  // Sortie reliée (projecteur) : l'atelier lui prête son image et prend ses proportions.
  const { out, mode: outMode, format } = useOutput()
  const ratio = stageRatio(format, out)
  useEffect(() => { if (!isOutput) return serveOutput() }, [isOutput])
  const [fullscreen, setFullscreen] = useState(!!document.fullscreenElement)
  useEffect(() => {
    const on = () => setFullscreen(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', on)
    return () => document.removeEventListener('fullscreenchange', on)
  }, [])
  const addObstacle = useSceneStore((s) => s.addObstacle)
  const updateObstacle = useSceneStore((s) => s.updateObstacle)
  const updateMappingShape = useSceneStore((s) => s.updateMappingShape)
  const currentSceneId = useSceneStore((s) => s.currentId)

  // Listen for the pipette request from the obstacle UI
  useEffect(() => {
    const onPick = (e: Event) => {
      const id = (e as CustomEvent<string>).detail
      setPickingForObstacle(id)
      if (!mirrorMode) setMirrorMode(true)
    }
    window.addEventListener('anima:pick-color', onPick)
    return () => window.removeEventListener('anima:pick-color', onPick)
  }, [mirrorMode])
  useEffect(() => {
    const onSelect = (e: Event) => setSelectedObstacle((e as CustomEvent<string | null>).detail)
    window.addEventListener('anima:obstacle-select', onSelect)
    return () => window.removeEventListener('anima:obstacle-select', onSelect)
  }, [])
  const engineRef = useRef<Engine | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null!)
  const stageRef = useRef<HTMLDivElement>(null!)
  const fpsRef = useRef(0)

  useEffect(() => { load() }, [load])

  useEffect(() => {
    const id = setInterval(() => {
      if (engineRef.current) fpsRef.current = engineRef.current.getStats().fps
    }, 200)
    return () => clearInterval(id)
  }, [])

  // Keyboard shortcuts: F = output mode, Esc = exit output mode / cancel color pick
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (isOutput) return   // la fenêtre du projecteur ne quitte jamais le mode sortie par une touche égarée
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (out && (e.key === 'b' || e.key === 'B')) { e.preventDefault(); setProjector(outMode === 'black' ? 'live' : 'black'); return }
      if (out && (e.key === 'g' || e.key === 'G')) { e.preventDefault(); setProjector(outMode === 'freeze' ? 'live' : 'freeze'); return }
      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault()
        setOutputMode((x) => !x)
      } else if (e.key === 'Escape') {
        if (pickingForObstacle) { setPickingForObstacle(null); return }
        if (outputMode) {
          setOutputMode(false)
          if (document.fullscreenElement) document.exitFullscreen()
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [outputMode, pickingForObstacle, isOutput, out, outMode])

  // En sortie, ou quand un projecteur suit cette fenêtre, l'écran ne doit pas se mettre en veille.
  useWakeLock(outputMode || !!out)

  // Enter/exit fullscreen alongside output mode (best-effort, may be blocked by browser)
  useEffect(() => {
    if (outputMode && stageRef.current && !document.fullscreenElement) {
      enterFullscreen(stageRef.current.parentElement ?? stageRef.current)
    } else if (!outputMode && document.fullscreenElement) {
      document.exitFullscreen().catch(() => {})
    }
  }, [outputMode])

  // Mirror mode → renderer transparency
  useEffect(() => {
    if (engineRef.current) engineRef.current.setTransparent(mirrorMode)
  }, [mirrorMode])

  // Pointer handler for the stage:
  // - if a color-pick is pending → sample the webcam pixel and update the tracker obstacle
  // - else: Alt+click to place a new attract circle
  const onStageClick = (e: React.PointerEvent) => {
    if (!mirrorMode || !stageRef.current || !currentSceneId) return
    const target = e.target as HTMLElement
    const onCanvas = target.tagName === 'CANVAS' || target === stageRef.current ||
      target.classList.contains('mirror-bg') || target.classList.contains('canvas-wrap')
    // Allow Alt+click anywhere inside the stage so the user can place obstacles
    // even when overlays (SVG mapping shapes, obstacle handles) cover the view —
    // BUT skip when the click hit an interactive control (drag handle, button,
    // input) so the user can still operate those without accidentally spawning
    // an obstacle on top of them.
    const isInteractiveControl =
      target.tagName === 'BUTTON' ||
      target.tagName === 'INPUT' ||
      target.tagName === 'SELECT' ||
      target.closest('[data-drag-handle]') !== null
    const isAltPlace = e.altKey && stageRef.current.contains(target) && !isInteractiveControl
    if (!onCanvas && !isAltPlace) return
    const r = stageRef.current.getBoundingClientRect()
    const x = (e.clientX - r.left) / r.width
    const y = (e.clientY - r.top) / r.height

    // Color picker active?
    if (pickingForObstacle) {
      const hsv = pickColorAt(videoRef.current, x, y)
      if (hsv) {
        const scene = useSceneStore.getState().scenes.find((s) => s.id === currentSceneId)
        const flash = () => {
          setPickFlash({ x, y, color: `hsl(${Math.round(hsv.h * 360)} ${Math.round(hsv.s * 100)}% ${Math.round(hsv.v * 100)}%)` })
          setTimeout(() => setPickFlash(null), 700)
        }
        if (pickingForObstacle.startsWith('shape:')) {
          // Chroma-key color pick for a mapping zone
          const sid = pickingForObstacle.slice(6)
          const shape = scene?.mapping?.shapes?.find((sh) => sh.id === sid)
          const prev = (shape as any)?.chromaKey ?? { tolerance: 0.25, feather: 0.08, invert: false }
          updateMappingShape(sid, { chromaKey: { ...prev, h: hsv.h, s: hsv.s, v: hsv.v } } as any)
          flash()
        } else {
          const obs = scene?.obstacles?.find((o) => o.id === pickingForObstacle)
          if (obs?.tracker) {
            updateObstacle(pickingForObstacle, {
              tracker: { ...obs.tracker, h: hsv.h, s: hsv.s, v: hsv.v },
            })
            // Reset spatial lock then pre-seed at the click point so the search window
            // starts centered on what the user actually selected.
            resetTracker(pickingForObstacle)
            trackerStates.set(pickingForObstacle, { x, y, vx: 0, vy: 0, confidence: 0.5, size: 0.1, lastSeen: performance.now() })
            flash()
          }
        }
      } else {
        console.warn('pickColorAt returned null — camera not ready?')
      }
      setPickingForObstacle(null)
      return
    }

    if (!e.altKey) return                       // require Alt to place
    addObstacle('circle', {
      circle: { cx: x, cy: y, r: 0.08 },
      interaction: 'attract',
      margin: 0.12,
      strength: 1.2,
    })
  }

  return (
    <div className={`app ${outputMode ? 'app--output' : ''} ${aiOpen && !outputMode ? 'app--ai' : ''} ${sheet ? `app--sheet-${sheet}` : ''}`}>
      <TopBar
        videoRef={videoRef}
        fpsRef={fpsRef}
        onToggleAI={() => { setSheet(null); setAiOpen((x) => !x) }}
        onToggleOutput={() => setOutputMode((x) => !x)}
        outputMode={outputMode}
        onToggleMirror={() => setMirrorMode((x) => !x)}
        mirrorMode={mirrorMode}
        onToggleTimeline={() => setTimelineOpen((x) => !x)}
        timelineOpen={timelineOpen}
        canvasGetter={() => engineRef.current?.getCanvas() ?? null}
        stageRef={stageRef}
      />
      <SceneList />
      {/* La case garde la place ; la scène y prend les proportions de la sortie (bandes autour s'il le faut). */}
      <div className={`stage-cell ${ratio ? 'stage-cell--framed' : ''}`} style={ratio ? ({ '--ar': ratio } as React.CSSProperties) : undefined}>
      <div
        className={`stage ${mirrorMode ? 'stage--mirror' : ''}`}
        ref={stageRef}
        onPointerDown={onStageClick}
        style={pickingForObstacle ? { cursor: 'crosshair' } : undefined}
      >
        {ready ? (
          <>
            {/* Hide the full-screen mirror when mapping wants to clip AR to zones */}
            <MirrorVisibility mirrorMode={mirrorMode} videoRef={videoRef} />
            <Stage onEngineReady={(e) => { engineRef.current = e; e.setTransparent(mirrorMode) }} />
            {!outputMode && <SilhouetteOverlay stageRef={stageRef} />}
            <PoseOverlay stageRef={stageRef} visible={!outputMode} />
            <HandsOverlay stageRef={stageRef} visible={!outputMode} />
            {/* Jamais sur le mur : ni en sortie, ni en plein écran de calage, où il cacherait les coins des zones. */}
            {!outputMode && !fullscreen && <SenseMonitor />}
            {!outputMode && <MappingOverlay stageRef={stageRef} />}
            {!outputMode && <ObstaclesOverlay stageRef={stageRef} editing={true} selectedId={selectedObstacle} onSelect={setSelectedObstacle} />}
            {/* AIChat now renders OUTSIDE the stage as a docked side panel */}
            {mirrorMode && !outputMode && !pickingForObstacle && (
              <div className="tap-hint">
                🪞 Miroir AR · <kbd>Alt</kbd> + clic sur l'image pour poser un attracteur
              </div>
            )}
            {pickingForObstacle && (
              <div className="tap-hint" style={{ background: 'rgba(0,212,255,0.18)', borderColor: 'var(--accent-2)', color: 'var(--accent-2)' }}>
                <Pipette size={12} style={{ verticalAlign: 'middle' }} /> Pipette active — clique sur l'objet à tracker · <kbd onClick={() => setPickingForObstacle(null)} style={{ cursor: 'pointer' }}>Esc</kbd>
              </div>
            )}
            {pickFlash && (
              <div
                className="pick-flash"
                style={{
                  left: `${pickFlash.x * 100}%`,
                  top: `${pickFlash.y * 100}%`,
                  borderColor: pickFlash.color,
                  boxShadow: `0 0 20px ${pickFlash.color}`,
                }}
              />
            )}
            {outputMode && !isOutput && (
              <div className="output-hint" onClick={() => setOutputMode(false)}>
                <Eye size={14} /> Mode sortie : <kbd>F</kbd> ou <kbd>Échap</kbd> pour revenir
              </div>
            )}
            {isOutput && !fullscreen && (
              <div className="output-hint output-hint--stay" onClick={() => enterFullscreen(stageRef.current.parentElement ?? stageRef.current)}>
                <Eye size={14} /> Sortie autonome (aucun atelier relié) · clique ici pour le plein écran
              </div>
            )}
            {out && outMode !== 'live' && !outputMode && (
              <div className="tap-hint output-state" role="status" onClick={() => setProjector('live')}>
                {outMode === 'black'
                  ? <><MonitorOff size={12} /> Projecteur au noir · <kbd>B</kbd> ou clic pour rallumer</>
                  : <><Pause size={12} /> Image du projecteur gelée · <kbd>G</kbd> ou clic pour reprendre</>}
              </div>
            )}
          </>
        ) : (
          <div className="welcome">
            <h1>DigiArt</h1>
            <p>Initialisation...</p>
          </div>
        )}
      </div>
      </div>
      <ParamPanel />
      {!outputMode && aiOpen && <AIChat open={aiOpen} />}
      {!outputMode && <TimelinePanel open={timelineOpen} onClose={() => setTimelineOpen(false)} />}
      {!outputMode && (
        <nav className="mobile-dock" aria-label="Panneaux">
          <button className={sheet === 'left' ? 'active' : ''} onClick={() => openSheet('left')} aria-pressed={sheet === 'left'}><Layers size={16} /> Scènes</button>
          <button className={sheet === 'right' ? 'active' : ''} onClick={() => openSheet('right')} aria-pressed={sheet === 'right'}><SlidersHorizontal size={16} /> Réglages</button>
          <button className={aiOpen ? 'active' : ''} onClick={() => { setSheet(null); setAiOpen((x) => !x) }} aria-pressed={aiOpen}><MessageCircle size={16} /> IA</button>
        </nav>
      )}
      {/*
        Tracking video : kept "displayed" (1×1 px off-screen, opacity 0) instead of display:none.
        Some browsers stall the MediaStream pipeline on display:none, which prevents the visible
        Mirror video from showing live frames.
      */}
      <video
        ref={videoRef}
        style={{ position: 'fixed', left: 0, top: 0, width: 1, height: 1, opacity: 0, pointerEvents: 'none', zIndex: -1 }}
        autoPlay
        playsInline
        muted
      />
      {renderNote && !outputMode && (
        <div className="db-warning" role="status" title="Cliquer pour fermer" onClick={() => setRenderNote(null)} style={{ bottom: 64, cursor: 'pointer', ...(renderNote.ok ? { borderColor: 'var(--accent)', color: 'var(--accent)', background: 'rgba(0,255,163,0.1)' } : {}) }}>
          <AlertTriangle size={14} />
          <div style={{ flex: 1, minWidth: 0 }}>{renderNote.message}</div>
        </div>
      )}
      {(dbStatus === 'fallback' || dbError) && !outputMode && (
        <div className="db-warning">
          <AlertTriangle size={14} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <strong>{dbStatus === 'fallback' ? 'Stockage indisponible' : 'Enregistrement en échec'}</strong> : tes dernières modifications ne sont pas gardées.
            <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 2 }}>
              {dbError ?? 'localStorage indisponible (mode privé ?)'}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
