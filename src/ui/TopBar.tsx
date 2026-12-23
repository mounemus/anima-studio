import { useEffect, useState } from 'react'
import { Wand2, Camera, Mic, Sun, Maximize2, MessageCircle, Video, ImageDown, Monitor, MonitorPlay, MonitorOff, Pause, X, Music, ScanFace, Glasses, Clock, Sparkles } from 'lucide-react'
import { AtelierMenu } from './ateliers'
import { startMood, stopMood, isMoodActive, triggerMoodReflect } from '../engine/MoodEngine'
import { listDisplays, openOutputWindow, useOutput, setOutputMode, setFormat, FORMATS, type DisplayInfo, type Format } from '../lib/multiDisplay'
import { startMIDI, stopMIDI } from '../senses/MIDI'
import { startHands, stopHands, createCameraStream } from '../senses/Hands'
import { LeapToggle } from './LeapToggle'
import { KinectToggle } from '../kinect/KinectStudio'
import { startPose, stopPose } from '../senses/Pose'
import { startAudio, stopAudio } from '../senses/Audio'
import { startLight, stopLight } from '../senses/Light'
import { enterFullscreen, startRecording, stopRecording, screenshot, recordingElapsed } from '../lib/recorder'
import { soundEngine } from '../engine/SoundEngine'
import { isXRARSupported, startXR, endXR } from '../lib/webxr'
import { MasterSound } from './MasterSound'
import { useCommands } from '../lib/commands'

interface Props {
  videoRef: React.RefObject<HTMLVideoElement>
  fpsRef: React.RefObject<number>
  onToggleAI: () => void
  onToggleOutput: () => void
  outputMode: boolean
  onToggleMirror: () => void
  mirrorMode: boolean
  onToggleTimeline: () => void
  timelineOpen: boolean
  canvasGetter: () => HTMLCanvasElement | null
  stageRef: React.RefObject<HTMLDivElement>
}

export function TopBar({ videoRef, fpsRef, onToggleAI, onToggleOutput, outputMode, onToggleMirror, mirrorMode, onToggleTimeline, timelineOpen, canvasGetter, stageRef }: Props) {
  const [handsOn, setHandsOn] = useState(false)
  const [audioOn, setAudioOn] = useState(false)
  const [lightOn, setLightOn] = useState(false)
  const [midiOn, setMidiOn] = useState(false)
  const [xrSupported, setXrSupported] = useState(false)
  const [xrOn, setXrOn] = useState(false)

  useEffect(() => { isXRARSupported().then(setXrSupported) }, [])

  // Broadcast camera state to the rest of the app (ContentSources, ParamPanel, Stage)
  // so they can react when the user turns the webcam on/off.
  useEffect(() => {
    ;(window as any).__animaCameraOn = handsOn
    window.dispatchEvent(new CustomEvent('anima:camera-state', { detail: handsOn }))
  }, [handsOn])
  // Same for AR state
  useEffect(() => {
    ;(window as any).__animaArOn = mirrorMode
    window.dispatchEvent(new CustomEvent('anima:ar-state', { detail: mirrorMode }))
  }, [mirrorMode])
  // Listen for requests to auto-start the camera (e.g. when a zone selects 'webcam' content
  // or when the user toggles AR — webcam zones are useless without an active MediaStream).
  // Guarded against re-entry: while toggleHands is in-flight, repeated requests are
  // dropped. Without this guard, the camera-state event broadcast inside toggleHands
  // could cause Stage to dispatch another request-camera while we're still starting,
  // re-entering toggleHands twice in parallel (race + permission re-prompt).
  useEffect(() => {
    const onReq = () => {
      if (!handsOn && !(window as any).__animaCameraToggling) toggleHands()
    }
    window.addEventListener('anima:request-camera', onReq)
    return () => window.removeEventListener('anima:request-camera', onReq)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handsOn])
  const [recOn, setRecOn] = useState(false)
  const [recSecs, setRecSecs] = useState(0)
  const [moodOn, setMoodOn] = useState(isMoodActive())
  const [, setFps] = useState(0)
  const [toast, setToast] = useState<{ msg: string; err?: boolean } | null>(null)
  const [displays, setDisplays] = useState<DisplayInfo[] | null>(null)
  const [showDisplayMenu, setShowDisplayMenu] = useState(false)
  const { out, mode: outMode, format } = useOutput()

  const openDisplayMenu = async () => {
    if (showDisplayMenu) { setShowDisplayMenu(false); return }
    setShowDisplayMenu(true)
    try { setDisplays(await listDisplays()) } catch (e: any) { showToast('Impossible de lister les écrans : ' + (e?.message ?? e), true) }
  }

  useEffect(() => {
    if (!showDisplayMenu) return
    const close = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest?.('[aria-label="Sortie"]')) setShowDisplayMenu(false) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [showDisplayMenu])

  const sendOutputTo = (d: DisplayInfo) => {
    setShowDisplayMenu(false)
    const w = openOutputWindow(d)
    if (w) showToast(`Sortie ouverte sur ${d.label} : elle montre cette image même. Clique dedans une fois pour le plein écran`)
    else showToast('Popup bloquée — autorise les fenêtres pour ce site.', true)
  }

  useEffect(() => {
    const id = setInterval(() => {
      const v = fpsRef.current ?? 0
      setFps(v)
      // Expose for MoodEngine sampler (no React subscription overhead)
      ;(window as any).__animaFps = v
    }, 400)
    return () => clearInterval(id)
  }, [fpsRef])

  const showToast = (msg: string, err = false) => {
    setToast({ msg, err })
    setTimeout(() => setToast(null), 2500)
  }

  const toggleHands = async () => {
    if (!videoRef.current) return
    // Re-entry guard: prevents double-init when 'anima:request-camera' is dispatched
    // by Stage while toggleHands is already running.
    if ((window as any).__animaCameraToggling) return
    ;(window as any).__animaCameraToggling = true
    try {
      if (handsOn) {
        stopHands()
        stopPose()
        setHandsOn(false)
        if (mirrorMode) {
          onToggleMirror()
          showToast('Caméra coupée — AR désactivé')
        }
        const stream = videoRef.current.srcObject as MediaStream | null
        if (stream) {
          stream.getTracks().forEach((t) => t.stop())
          videoRef.current.srcObject = null
        }
        // Browser-internal MediaStream queue can hold the camera "in-use" for ~100ms
        // after stop(); brief wait so a fast re-toggle doesn't hang on the permission
        // re-acquisition (mostly a Safari/iOS issue, harmless elsewhere).
        await new Promise<void>((resolve) => setTimeout(resolve, 100))
        return
      }
      try {
        await createCameraStream(videoRef.current)
        await startHands(videoRef.current)
        await startPose(videoRef.current).catch((e) => console.warn('Pose start failed', e))
        setHandsOn(true)
        showToast('Webcam + tracking main/corps actifs')
        // Caméra débranchée en cours de route : on le dit et on remet l'atelier dans un état net.
        const track = (videoRef.current.srcObject as MediaStream | null)?.getVideoTracks()[0]
        if (track) track.onended = () => {
          stopHands(); stopPose()
          if (videoRef.current) videoRef.current.srcObject = null
          setHandsOn(false)
          showToast('Caméra débranchée : image et suivi arrêtés', true)
        }
      } catch (e: any) {
        showToast('Webcam refusée: ' + (e?.message ?? e), true)
        // Le flux a pu s'ouvrir avant l'échec (suivi des mains injoignable) : on ne laisse pas la caméra allumée.
        const opened = videoRef.current?.srcObject as MediaStream | null
        opened?.getTracks().forEach((t) => t.stop())
        if (videoRef.current) videoRef.current.srcObject = null
        // Make sure we don't leave the system in an inconsistent state (cache lookup
        // would otherwise return stale binding to a closed MediaStream).
        try {
          const { invalidateWebcamCache } = await import('../engine/ContentSources')
          invalidateWebcamCache()
        } catch { /* noop */ }
      }
    } finally {
      ;(window as any).__animaCameraToggling = false
    }
  }

  const toggleAudio = async () => {
    if (audioOn) { stopAudio(); setAudioOn(false); return }
    try {
      await startAudio()
      setAudioOn(true)
      showToast('Microphone actif')
    } catch (e: any) {
      showToast('Micro refusé: ' + (e?.message ?? e), true)
    }
  }

  const toggleLight = () => {
    if (!videoRef.current) return
    if (lightOn) { stopLight(); setLightOn(false); return }
    if (!handsOn) {
      showToast('Active la webcam d\'abord', true)
      return
    }
    startLight(videoRef.current)
    setLightOn(true)
  }

  const toggleAR = async () => {
    // Entering AR auto-starts the camera (and pose), because without webcam the mirror is just black.
    if (!mirrorMode && !handsOn) {
      await toggleHands()
      // Caméra refusée ou occupée : pas de miroir, sinon la scène reste sur « Démarrage de la caméra… ».
      if (!videoRef.current?.srcObject) return
    }
    onToggleMirror()
  }

  const toggleXR = async () => {
    const canvas = canvasGetter()
    if (!canvas) return
    const r = (window as any).__animaRenderer
    if (!r) { showToast('Renderer non prêt', true); return }
    if (xrOn) { endXR(); setXrOn(false); return }
    // Mutually exclusive with the CSS Mirror mode — Mirror renders a 2D <video>
    // behind a transparent canvas, while WebXR rebinds the renderer to the
    // headset's framebuffer. Keeping both on leaves a stale 2D mirror behind the
    // XR view + a transparent canvas overlay.
    if (mirrorMode) {
      onToggleMirror()
      showToast('Miroir AR désactivé pour entrer en WebXR')
    }
    const ok = await startXR(r, () => setXrOn(false))
    if (ok) { setXrOn(true); showToast('Session AR démarrée') }
    else showToast('Impossible d\'entrer en AR sur ce navigateur', true)
  }

  const toggleMood = () => {
    if (moodOn) {
      stopMood(); setMoodOn(false); showToast('Mood Engine arrêté')
    } else {
      startMood((reply) => showToast('✨ ' + reply))
      setMoodOn(true)
      showToast('✨ Mood Engine activé — l\'IA observera la scène toutes les 30s')
    }
  }

  const toggleMIDI = async () => {
    if (midiOn) { stopMIDI(); setMidiOn(false); return }
    const r = await startMIDI()
    if (!r.ok) { showToast(r.error ?? 'MIDI échec', true); return }
    setMidiOn(true)
    showToast(r.inputs.length > 0 ? `MIDI : ${r.inputs.join(', ')}` : 'MIDI prêt (aucun appareil connecté)')
  }

  const toggleFs = () => {
    if (stageRef.current) enterFullscreen(stageRef.current.parentElement ?? stageRef.current)
  }

  const toggleRec = async () => {
    const c = canvasGetter()
    if (!c) return
    if (recOn) {
      await stopRecording()
      setRecOn(false)
      setRecSecs(0)
      showToast('Vidéo WebM sauvegardée 🎬')
    } else {
      // Mux the live master audio into the recording so the WebM has sound
      // (sonified obstacles + MIDI synth). Null if audio was never started.
      const audio = soundEngine.getRecordingAudioStream()
      startRecording(c, { fps: 60, audio })
      setRecOn(true)
      showToast(audio ? 'Enregistrement vidéo + audio…' : 'Enregistrement vidéo (audio muet — active le son)')
    }
  }

  // Live recording timer
  useEffect(() => {
    if (!recOn) return
    const id = window.setInterval(() => setRecSecs(Math.floor(recordingElapsed() / 1000)), 500)
    return () => clearInterval(id)
  }, [recOn])

  const shot = () => {
    const c = canvasGetter()
    if (c) {
      const { w, h } = screenshot(c)
      showToast(`Image capturée — ${w}×${h}px 📸`)
    }
  }


  useCommands('barre', () => [
    { id: 'cam', group: 'Capteurs', label: 'Caméra : image, mains et corps', on: handsOn, run: toggleHands },
    { id: 'mic', group: 'Capteurs', label: 'Micro', on: audioOn, run: toggleAudio },
    { id: 'light', group: 'Capteurs', label: 'Lumière ambiante', on: lightOn, run: toggleLight },
    { id: 'midi', group: 'Capteurs', label: 'Contrôleur MIDI', on: midiOn, run: toggleMIDI },
    { id: 'ar', group: 'Capteurs', label: 'Miroir AR : la caméra en fond', on: mirrorMode, run: toggleAR },
    { id: 'mood', group: 'Scène', label: 'Humeur : l\'IA fait évoluer la scène', on: moodOn, run: toggleMood },
    { id: 'ai', group: 'Scène', label: 'Compagnon IA', run: onToggleAI },
    { id: 'timeline', group: 'Scène', label: 'Ligne de temps et images clés', on: timelineOpen, run: onToggleTimeline },
    { id: 'shot', group: 'Capture', label: 'Capturer une image PNG', run: shot },
    { id: 'rec', group: 'Capture', label: recOn ? 'Arrêter l\'enregistrement vidéo' : 'Enregistrer une vidéo', on: recOn, run: toggleRec },
    { id: 'out-here', group: 'Sortie', label: 'Image seule, ici (plein écran)', keys: 'F', run: onToggleOutput },
    { id: 'out-fs', group: 'Sortie', label: 'Plein écran avec les poignées', run: toggleFs },
    { id: 'out-win', group: 'Sortie', label: 'Nouvelle fenêtre de sortie (projecteur)', run: () => sendOutputTo({ id: 'fenetre', label: 'une nouvelle fenêtre', width: 1280, height: 720, left: 80, top: 80, isPrimary: true, isInternal: true }) },
    ...(out ? [
      { id: 'out-black', group: 'Sortie', label: 'Projecteur au noir', keys: 'B', on: outMode === 'black', run: () => setOutputMode(outMode === 'black' ? 'live' : 'black') },
      { id: 'out-freeze', group: 'Sortie', label: 'Geler l\'image du projecteur', keys: 'G', on: outMode === 'freeze', run: () => setOutputMode(outMode === 'freeze' ? 'live' : 'freeze') },
      { id: 'out-close', group: 'Sortie', label: 'Fermer la fenêtre du projecteur', run: () => setOutputMode('close') },
    ] : []),
    ...(Object.keys(FORMATS) as Format[]).map((f) => ({ id: `fmt:${f}`, group: 'Sortie', label: `Format de la scène : ${f === 'auto' ? 'automatique' : f}`, on: format === f, run: () => setFormat(f) })),
  ])

  return (
    <>
      <div className="topbar">
        <AtelierMenu />
        <div className="brand">
          <svg className="brand-icon" viewBox="0 0 64 64">
            <defs>
              <radialGradient id="bg">
                <stop offset="0%" stopColor="#00ffa3" />
                <stop offset="60%" stopColor="#00d4ff" />
                <stop offset="100%" stopColor="#7c3aed" />
              </radialGradient>
            </defs>
            <circle cx="32" cy="32" r="28" fill="url(#bg)" />
            <circle cx="22" cy="26" r="4" fill="#fff" opacity=".9" />
            <circle cx="42" cy="34" r="6" fill="#fff" opacity=".6" />
            <circle cx="32" cy="44" r="3" fill="#fff" opacity=".8" />
          </svg>
          <span className="lbl">MAPPING</span>
        </div>

        {/* Ce qui entre : les capteurs */}
        <div className="topbar-group" role="group" aria-label="Capteurs">
          <button onClick={toggleHands} className={handsOn ? 'primary' : ''} title="Caméra : image, suivi des mains et du corps" aria-pressed={handsOn}>
            <Camera size={14} /> <span className="lbl">Caméra</span>
          </button>
          <LeapToggle compact />
          <KinectToggle />
          <button onClick={toggleAudio} className={audioOn ? 'primary' : ''} title="Microphone : le son fait réagir la scène" aria-pressed={audioOn}>
            <Mic size={14} /> <span className="lbl">Micro</span>
          </button>
          <button onClick={toggleLight} className={lightOn ? 'primary' : ''} title="Lumière ambiante (demande la caméra)" aria-pressed={lightOn}>
            <Sun size={14} /> <span className="lbl">Lumière</span>
          </button>
          <button onClick={toggleMIDI} className={midiOn ? 'primary' : ''} title="Contrôleur MIDI" aria-pressed={midiOn}>
            <Music size={14} /> <span className="lbl">MIDI</span>
          </button>
        </div>
        <div className="topbar-group" role="group" aria-label="Réalité augmentée">
          <button onClick={toggleAR} className={mirrorMode ? 'primary' : ''} title="Miroir AR : la caméra en fond, les organismes par-dessus" aria-pressed={mirrorMode}>
            <ScanFace size={14} /> AR
          </button>
          {xrSupported && (
            <button onClick={toggleXR} className={xrOn ? 'primary' : ''} title="WebXR : réalité augmentée sur téléphone ou casque" aria-pressed={xrOn}>
              <Glasses size={14} /> XR
            </button>
          )}
        </div>

        <button className="wiz-open" onClick={() => window.dispatchEvent(new Event('anima:open-wizard'))} title="Créer une installation interactive à partir d'une idée : concept, scénario, script, scènes">
          <Wand2 size={14} /> <span className="lbl">Installation</span>
        </button>

        <div className="spacer" />

        {/* Ce qui accompagne la scène : son, IA, animation */}
        <div className="topbar-tools" role="group" aria-label="Scène">
          <MasterSound />
          <button
            onClick={toggleMood}
            onDoubleClick={() => triggerMoodReflect()}
            className={`ghost icon ${moodOn ? 'active' : ''}`}
            title="Humeur : l'IA fait évoluer la scène en direct (double-clic : réfléchir maintenant)"
          ><Sparkles size={16} /></button>
          <button onClick={onToggleAI} className="ghost icon hide-phone" title="Compagnon IA"><MessageCircle size={16} /></button>
          <button onClick={onToggleTimeline} className={`ghost icon ${timelineOpen ? 'active' : ''}`} title="Ligne de temps et images clés"><Clock size={16} /></button>
        </div>
        <div className="topbar-sep" />
        {/* Ce qu'on garde : image et vidéo */}
        <div className="topbar-tools" role="group" aria-label="Capture">
          <button onClick={shot} className="ghost icon" title="Capture PNG"><ImageDown size={16} /></button>
          <button onClick={toggleRec} className={`ghost icon ${recOn ? 'rec active' : 'rec'}`} title={recOn ? 'Arrêter l\'enregistrement' : 'Enregistrer une vidéo (WebM, avec le son)'}>
            <Video size={16} />
          </button>
          {recOn && (
            <span style={{ fontSize: 11, fontFamily: 'var(--mono)', color: '#ff5a7a', display: 'inline-flex', alignItems: 'center', gap: 4 }} title="Durée d'enregistrement">
              <span style={{ width: 7, height: 7, borderRadius: '50%', background: '#ff5a7a', display: 'inline-block', animation: 'pulse 1s infinite' }} />
              {String(Math.floor(recSecs / 60)).padStart(2, '0')}:{String(recSecs % 60).padStart(2, '0')}
            </span>
          )}
        </div>
        <div className="topbar-sep" />
        {/* Ce qui sort : projecteur, sortie propre, plein écran */}
        <div className="topbar-tools" role="group" aria-label="Sortie" style={{ position: 'relative' }}>
          <button onClick={openDisplayMenu} className={outputMode || showDisplayMenu || out ? 'primary' : ''} aria-haspopup="menu" aria-expanded={showDisplayMenu}
            title={out ? `Projecteur relié (${out.w}×${out.h})${outMode === 'black' ? ' : au noir' : outMode === 'freeze' ? ' : image gelée' : ''}` : 'Sortie : image propre, plein écran, projecteur'}>
            {outMode === 'black' ? <MonitorOff size={15} /> : outMode === 'freeze' ? <Pause size={15} /> : <MonitorPlay size={15} />} <span className="lbl">Sortie</span>
            {out && <span className="out-dot" data-mode={outMode} aria-hidden="true" />}
          </button>
          {showDisplayMenu && (
            <div className="display-menu" role="menu">
              {out && (
                <>
                  <div className="display-menu-title"><span className="out-dot" data-mode={outMode} /> Projecteur relié · {out.w}×{out.h}</div>
                  <div className="out-actions">
                    <button role="menuitemcheckbox" aria-checked={outMode === 'black'} className={outMode === 'black' ? 'primary' : ''} onClick={() => setOutputMode(outMode === 'black' ? 'live' : 'black')} title="Couper l'image du projecteur, sans rien arrêter">
                      <MonitorOff size={13} /> Noir <kbd>B</kbd>
                    </button>
                    <button role="menuitemcheckbox" aria-checked={outMode === 'freeze'} className={outMode === 'freeze' ? 'primary' : ''} onClick={() => setOutputMode(outMode === 'freeze' ? 'live' : 'freeze')} title="Garder la dernière image sur le projecteur pendant que tu règles autre chose">
                      <Pause size={13} /> Gel <kbd>G</kbd>
                    </button>
                    <button role="menuitem" onClick={() => { setOutputMode('close'); setShowDisplayMenu(false) }} title="Fermer la fenêtre du projecteur">
                      <X size={13} /> Fermer
                    </button>
                  </div>
                </>
              )}
              <button role="menuitem" className="display-item" onClick={() => { setShowDisplayMenu(false); onToggleOutput() }}>
                <span style={{ fontWeight: 500 }}><Monitor size={13} /> Image seule, ici <kbd>F</kbd></span>
                <span style={{ fontSize: 10, color: 'var(--text-mute)' }}>Cache toute l'interface et passe en plein écran</span>
              </button>
              <button role="menuitem" className="display-item" onClick={() => { setShowDisplayMenu(false); toggleFs() }}>
                <span style={{ fontWeight: 500 }}><Maximize2 size={13} /> Plein écran avec les poignées</span>
                <span style={{ fontSize: 10, color: 'var(--text-mute)' }}>Pour caler les zones directement sur le mur</span>
              </button>
              <div className="display-menu-title">Sur un autre écran ou un projecteur</div>
              {/* Toujours là : ne dépend ni de la permission « Gestion des fenêtres » ni de la liste des écrans. */}
              <button role="menuitem" className="display-item" onClick={() => sendOutputTo({ id: 'fenetre', label: 'une nouvelle fenêtre', width: 1280, height: 720, left: 80, top: 80, isPrimary: true, isInternal: true })}>
                <span style={{ fontWeight: 500 }}><MonitorPlay size={13} /> Nouvelle fenêtre de sortie</span>
                <span style={{ fontSize: 10, color: 'var(--text-mute)' }}>À glisser sur le projecteur, puis un clic dedans pour le plein écran</span>
              </button>
              {displays === null && <div className="display-menu-hint" style={{ border: 'none', marginTop: 0 }}>Recherche des écrans… (Chrome peut demander une permission)</div>}
              {(displays ?? []).map((d) => (
                <button key={d.id} role="menuitem" onClick={() => sendOutputTo(d)} className="display-item">
                  <span style={{ fontWeight: 500 }}>{d.label}</span>
                  <span style={{ fontSize: 10, color: 'var(--text-mute)' }}>
                    {d.width}×{d.height} {d.isPrimary ? '· principal' : ''} {d.isInternal ? '' : '· externe'}
                  </span>
                </button>
              ))}
              <div className="display-menu-title">Format de la scène</div>
              <div className="out-actions" role="radiogroup" aria-label="Format de la scène">
                {(Object.keys(FORMATS) as Format[]).map((f) => (
                  <button key={f} role="radio" aria-checked={format === f} className={format === f ? 'primary' : ''} onClick={() => setFormat(f)}
                    title={f === 'auto' ? 'Les proportions du projecteur relié ; sans projecteur, toute la place' : `Scène en ${f}, même sans projecteur branché`}>
                    {f === 'auto' ? 'Auto' : f}
                  </button>
                ))}
              </div>
              <div className="display-menu-hint">
                Le projecteur montre l'image même de cette fenêtre : zones, contenus, caméra, organismes. La scène prend ses proportions, pour que ce que tu places ici tombe au même endroit sur le mur. Chrome demande la permission « Gestion des fenêtres » pour voir les écrans externes.
              </div>
            </div>
          )}
        </div>
      </div>
      {toast && <div className={`toast ${toast.err ? 'error' : ''}`}>{toast.msg}</div>}
    </>
  )
}
