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
import { StatusBar } from './ui/StatusBar'
import { NetworkView } from './ui/NetworkView'
import { CommandPalette } from './ui/CommandPalette'
import { useCommands } from './lib/commands'
import { InstallationWizard } from './ui/InstallationWizard'
import { useConduite } from './lib/conduite'

/** Disposition du pupitre, gardée par le navigateur : panneaux ouverts, largeurs, vue réseau. */
const DESK_KEY = 'digiart:mapping:pupitre'
interface Desk { left: boolean; right: boolean; net: boolean; lw: number | null; rw: number | null }
const readDesk = (): Desk => {
  const d: Desk = { left: true, right: true, net: false, lw: null, rw: null }
  try {
    const o = JSON.parse(localStorage.getItem(DESK_KEY) ?? '{}')
    for (const k of ['left', 'right', 'net'] as const) if (typeof o[k] === 'boolean') d[k] = o[k]
    for (const k of ['lw', 'rw'] as const) if (typeof o[k] === 'number' && o[k] >= 160 && o[k] <= 560) d[k] = o[k]
  } catch { /* stockage fermé ou abîmé : disposition d'origine */ }
  return d
}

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
  const [desk, setDesk] = useState(readDesk)
  useEffect(() => { try { localStorage.setItem(DESK_KEY, JSON.stringify(desk)) } catch { /* stockage fermé */ } }, [desk])
  const flip = (k: 'left' | 'right' | 'net') => setDesk((d) => ({ ...d, [k]: !d[k] }))
  const [paused, setPaused] = useState(false)
  const [cmdOpen, setCmdOpen] = useState(false)
  const [wizOpen, setWizOpen] = useState(false)
  useEffect(() => {
    const on = () => setWizOpen(true)
    window.addEventListener('anima:open-wizard', on)
    return () => window.removeEventListener('anima:open-wizard', on)
  }, [])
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
  useEffect(() => { engineRef.current?.setPaused(paused) }, [paused])

  const stepScene = (dir: 1 | -1) => {
    const st = useSceneStore.getState()
    const i = st.scenes.findIndex((x) => x.id === st.currentId)
    const next = st.scenes[(i + dir + st.scenes.length) % st.scenes.length]
    if (next) st.select(next.id)
  }

  // Raccourcis du pupitre. Ctrl+K marche partout ; les touches seules, jamais pendant une saisie.
  useEffect(() => {
    if (isOutput) return
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(el?.tagName) || el?.isContentEditable
      const mod = e.ctrlKey || e.metaKey
      const k = e.key.toLowerCase()
      if (mod && k === 'k') { e.preventDefault(); setCmdOpen((x) => !x); return }
      if (cmdOpen || wizOpen || outputMode) return
      if (mod && !typing && (k === 'z' || k === 'y')) {
        e.preventDefault()
        const st = useSceneStore.getState()
        if (k === 'y' || e.shiftKey) st.redo(); else st.undo()
        return
      }
      if (typing || mod || e.altKey) return
      // Tab ouvre la palette seulement quand rien n'a le focus : la navigation au clavier reste entière.
      if (e.key === 'Tab' && document.activeElement === document.body) { e.preventDefault(); setCmdOpen(true) }
      else if (e.key === ' ' && el?.tagName !== 'BUTTON') { e.preventDefault(); setPaused((x) => !x) }
      else if (k === 'n') flip('net')
      else if (e.key === '[') flip('left')
      else if (e.key === ']') flip('right')
      else if (e.key === 'PageDown') { e.preventDefault(); stepScene(1) }
      else if (e.key === 'PageUp') { e.preventDefault(); stepScene(-1) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isOutput, cmdOpen, wizOpen, outputMode])

  useCommands('pupitre', () => {
    const st = useSceneStore.getState()
    const cd = useConduite.getState()
    return [
      { id: 'wizard', group: 'Installation', label: 'Créer une installation à partir d\'une idée', run: () => setWizOpen(true) },
      ...(cd.playing ? [{ id: 'cd-stop', group: 'Installation', label: `Arrêter la conduite : ${cd.playing.name}`, on: true, run: cd.stop }] : []),
      ...cd.list.filter((x) => x.id !== cd.playing?.id).map((x) => ({ id: `cd:${x.id}`, group: 'Installation', label: `Jouer : ${x.name}`, run: () => cd.play(x) })),
      { id: 'pause', group: 'Transport', label: paused ? 'Reprendre le moteur' : 'Mettre le moteur en pause', keys: 'Espace', on: paused, run: () => setPaused((x) => !x) },
      { id: 'undo', group: 'Édition', label: 'Annuler', keys: 'Ctrl Z', run: st.undo },
      { id: 'redo', group: 'Édition', label: 'Rétablir', keys: 'Ctrl Maj Z', run: st.redo },
      { id: 'next', group: 'Scène', label: 'Scène suivante', keys: 'Page suiv.', run: () => stepScene(1) },
      { id: 'prev', group: 'Scène', label: 'Scène précédente', keys: 'Page préc.', run: () => stepScene(-1) },
      ...st.scenes.map((x) => ({ id: `scene:${x.id}`, group: 'Scène', label: `Ouvrir : ${x.name}`, on: x.id === st.currentId, run: () => st.select(x.id) })),
      { id: 'net', group: 'Affichage', label: 'Réseau : le trajet du signal', keys: 'N', on: desk.net, run: () => flip('net') },
      { id: 'left', group: 'Affichage', label: 'Panneau des scènes', keys: '[', on: desk.left, run: () => flip('left') },
      { id: 'right', group: 'Affichage', label: 'Panneau des réglages', keys: ']', on: desk.right, run: () => flip('right') },
      { id: 'desk', group: 'Affichage', label: 'Remettre la disposition d\'origine', run: () => setDesk({ left: true, right: true, net: false, lw: null, rw: null }) },
    ]
  })

  // Poignées de largeur des panneaux.
  const grip = (side: 'lw' | 'rw') => (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const panel = document.querySelector<HTMLElement>(side === 'lw' ? '.left-panel' : '.right-panel')
    const x0 = e.clientX, w0 = panel?.offsetWidth ?? 280
    const move = (ev: PointerEvent) => setDesk((d) => ({ ...d, [side]: Math.round(Math.min(560, Math.max(160, w0 + (side === 'lw' ? ev.clientX - x0 : x0 - ev.clientX)))) }))
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up) }
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up)
  }
  const deskStyle = {
    ...(desk.left ? (desk.lw ? { '--lw': `${desk.lw}px` } : {}) : { '--lw': '0px' }),
    ...(desk.right ? (desk.rw ? { '--rw': `${desk.rw}px` } : {}) : { '--rw': '0px' }),
  } as React.CSSProperties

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
    <div style={deskStyle} className={`app ${outputMode ? 'app--output' : ''} ${aiOpen && !outputMode ? 'app--ai' : ''} ${sheet ? `app--sheet-${sheet}` : ''} ${desk.left ? '' : 'app--no-left'} ${desk.right ? '' : 'app--no-right'}`}>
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
            <Stage onEngineReady={(e) => { engineRef.current = e; e.setTransparent(mirrorMode); e.setPaused(paused) }} />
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
      {!outputMode && desk.net && <NetworkView />}
      {!outputMode && (
        <StatusBar engineRef={engineRef} paused={paused} onPause={() => setPaused((x) => !x)}
          left={desk.left} right={desk.right} net={desk.net}
          onLeft={() => flip('left')} onRight={() => flip('right')} onNet={() => flip('net')} onCommands={() => setCmdOpen(true)} />
      )}
      {!outputMode && desk.left && <div className="pane-grip pane-grip--left" onPointerDown={grip('lw')} onDoubleClick={() => setDesk((d) => ({ ...d, lw: null }))} title="Glisser : largeur du panneau · double-clic : largeur d'origine" />}
      {!outputMode && desk.right && <div className="pane-grip pane-grip--right" onPointerDown={grip('rw')} onDoubleClick={() => setDesk((d) => ({ ...d, rw: null }))} title="Glisser : largeur du panneau · double-clic : largeur d'origine" />}
      <CommandPalette open={cmdOpen && !outputMode} onClose={() => setCmdOpen(false)} />
      <InstallationWizard open={wizOpen && !outputMode} onClose={() => setWizOpen(false)} />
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
