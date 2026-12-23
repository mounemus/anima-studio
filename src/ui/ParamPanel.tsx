import { useState, useEffect, useRef } from 'react'
import { Sparkles, X, Loader, Plus, Trash2, Eye, EyeOff, ChevronUp, ChevronDown, Video, VideoOff, Crop, Save, Download, FolderOpen, Hand, User, Circle, Pentagon, Shapes, Music2, Wand2, Bone, Pipette, Wind, Navigation, Bug, Palette, Activity, Map as MapIcon, StickyNote, Film, Image as ImageIcon, Camera as CameraIcon } from 'lucide-react'
import { useSceneStore } from '../store/sceneStore'
import { ORGANISM_DEFAULTS } from '../engine/OrganismFactory'
import type { OrganismKind, TestPattern, ObstacleInteraction, Waveform, SoundConfig } from '../types/scene'
import { LiveImg2Img } from '../lib/liveImg2Img'
import { soundEngine } from '../engine/SoundEngine'
import { SOUND_PRESETS, applyPreset } from '../lib/soundPresets'
import { JOINT_LABELS } from '../senses/SenseBus'
import { importSVG } from '../lib/svgImport'
import { defaultShape } from '../types/scene'
import { SHAPE_TEMPLATES } from '../lib/shapeTemplates'
import { MidiMonitor } from './MidiMonitor'
import { VirtualMidi } from './VirtualMidi'
import { oscEngine } from '../engine/OscEngine'
import { useCommands, openTab, type PanelTab } from '../lib/commands'

function hsvToCss(h: number, s: number, v: number): string {
  // HSV → HSL: l = v - vs/2, s_hsl = (v - l) / min(l, 1 - l)
  const l = v - v * s / 2
  const sHsl = (l === 0 || l === 1) ? 0 : (v - l) / Math.min(l, 1 - l)
  return `hsl(${Math.round(h * 360)} ${Math.round(sHsl * 100)}% ${Math.round(l * 100)}%)`
}
import { saveCalibration, listCalibrations, deleteCalibration, exportCalibration, type CalibrationProfile } from '../lib/calibrations'

interface SliderProps {
  label: string
  value: number
  min: number
  max: number
  step?: number
  onChange: (v: number) => void
  format?: (v: number) => string
}

/** Réglage sur une ligne, à la façon d'un pupitre : libellé, curseur, valeur.
 *  La valeur se tire à la souris (Maj : dix fois plus fin, Ctrl : dix fois plus gros) et se tape au double-clic. */
function Slider({ label, value, min, max, step = 0.01, onChange, format }: SliderProps) {
  const [typing, setTyping] = useState<string | null>(null)
  const drag = useRef<{ x: number; v: number } | null>(null)
  const clamp = (x: number) => Math.min(max, Math.max(min, x))
  const snap = (x: number) => parseFloat((Math.round(clamp(x) / step) * step).toFixed(6))
  const commit = () => {
    const x = parseFloat((typing ?? '').replace(',', '.'))
    if (Number.isFinite(x)) onChange(clamp(x))
    setTyping(null)
  }
  return (
    <div className="field field--row">
      <label title={label}>{label}</label>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(parseFloat(e.target.value))}
      />
      {typing !== null ? (
        <input className="val-edit" autoFocus value={typing} inputMode="decimal" aria-label={`${label} : valeur`}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setTyping(e.target.value)} onBlur={commit}
          onKeyDown={(e) => { if (e.key === 'Enter') commit(); else if (e.key === 'Escape') setTyping(null) }} />
      ) : (
        <span className="val" title="Glisser pour régler (Maj : fin, Ctrl : gros) · double-clic pour taper la valeur"
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, v: value } }}
          onPointerMove={(e) => {
            const d = drag.current
            if (!d || Math.abs(e.clientX - d.x) < 3) return
            onChange(snap(d.v + (e.clientX - d.x) * step * (e.shiftKey ? 0.1 : e.ctrlKey ? 10 : 1)))
          }}
          onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}
          onDoubleClick={() => setTyping(String(value))}
        >{(format ?? ((v: number) => v.toFixed(2)))(value)}</span>
      )}
    </div>
  )
}

const ORGANISM_PRESETS: Record<OrganismKind, Record<string, number>> = {
  boids: { count: 1500, cohesion: 0.5, separation: 0.5, alignment: 0.5, speed: 0.7, vision: 0.4, size: 0.015, trail: 0.92, gpu: 1 },
  particles: { count: 3000, speed: 0.6, size: 1.0, spread: 1.0, trail: 0.88, gravity: 0, turbulence: 0.5, gpu: 1 },
  tendrils: { count: 30, length: 48, speed: 0.5, twist: 1.5, thickness: 0.01, trail: 0.95 },
  cells: { count: 50, pulse: 1.0, size: 1.2, attraction: 0.5, repulsion: 0.5, trail: 0.85, gpu: 1 },
  worms: { count: 18, segments: 36, speed: 0.7, twist: 1.3, thickness: 0.01, trail: 0.93, segLen: 0.025 },
  spores: { count: 800, speed: 0.5, size: 0.012, bloomGain: 0.7, bloomDecay: 1.2, reactToObstacles: 1, trail: 0.9 },
  psychedelic: { count: 4000, speed: 1.0, freq: 5.0, scale: 1.0, trail: 0.94, size: 2.5 },
  mandala: { arms: 8, pointsPerArm: 64, outerRadius: 0.85, innerRadius: 0.05, waves: 3, freq: 1.0, rotation: 0.3, thickness: 0.008, layers: 2, connectors: 2, connectorOpacity: 0.4 },
  fractal: { iterations: 120, zoom: 1.0, cx: -0.7, cy: 0.27, followHand: 0.6, bailout: 4, brightness: 1.0, orbitSpeed: 0.3, orbitRadius: 0.12, rotation: 0.15, zoomBreath: 0.08 },
  mathcurve: { formula: 'lissajous', samples: 800, cycles: 1, a: 3, b: 5, c: 1, d: 0, scale: 0.8, speed: 0.5, thickness: 0.005, lineOpacity: 0.6 } as any,
  reactiondiffusion: { preset: 'coral', F: 0.029, k: 0.057, du: 1.0, dv: 0.5, resolution: 512, stepsPerFrame: 8, splatSize: 0.04, splatStrength: 0.9, contrast: 1.5 } as any,
  cellularautomata: { rule: 'conway', resolution: 256, ticksPerSec: 12, ageDecay: 0.92, brushSize: 0.03, brushStrength: 0.6, autoReseed: 0.5 } as any,
  hilbert: { order: 5, scale: 1, progress: 1, autoProgress: 0.15, rotation: 0.1, thickness: 0.005, handPull: 0.5, showPoints: 1, hueAlongCurve: 0.5 } as any,
  menger: { depth: 3, autoOrbitSpeed: 0.4, fov: 55, twistAmount: 0.3, cubeSize: 0.95, ambient: 0.3, bloom: 0.3 } as any,
  supershape3d: { m1: 6, n1: 0.6, n2: 0.5, n3: 1.5, m2: 8, n4: 0.6, n5: 0.5, n6: 1.5, resolution: 64, scale: 1, autoOrbitSpeed: 0.3, fov: 55, morphSpeed: 0.3, pointSize: 2, wireframe: 1 } as any,
  swarm3d: { count: 600, speed: 1.2, cohesion: 0.6, separation: 0.8, alignment: 0.5, vision: 0.18, bounds: 1, pointSize: 2, autoOrbitSpeed: 0.25, fov: 55, trail: 0.5 } as any,
  crystal: { maxCubes: 1500, growthRate: 12, cubeSize: 0.95, gridResolution: 28, autoOrbitSpeed: 0.3, fov: 55, ambient: 0.4, emissive: 0.2 } as any,
  murmuration: { count: 3000, cohesion: 0.6, separation: 1.0, alignment: 2.2, swirl: 0.4, speed: 1.2, vision: 0.18, size: 0.015, flapSpeed: 14, flapAmplitude: 0.6, predatorResponse: 1.5, depthSpread: 0.7, trail: 0.92, gpu: 1 } as any,
  instrument: { strings: 9, root: 48, scale: 'penta-minor', waveSpeed: 6, decay: 0.9, size: 0.02, velScale: 8, osc: 0 } as any,
  trame: { ...ORGANISM_DEFAULTS.trame },
}

export function ParamPanel() {
  const current = useSceneStore((s) => s.scenes.find((x) => x.id === s.currentId))
  const patchValues = useSceneStore((s) => s.patchOrganismValues)
  const updateOrganism = useSceneStore((s) => s.updateOrganism)
  const updateVisual = useSceneStore((s) => s.updateVisual)
  const updatePalette = useSceneStore((s) => s.updatePalette)
  const rename = useSceneStore((s) => s.rename)
  const setNotes = useSceneStore((s) => s.setNotes)
  const [tab, setTab] = useState<PanelTab>('organism')
  useEffect(() => {
    const on = (e: Event) => setTab((e as CustomEvent<PanelTab>).detail)
    window.addEventListener('anima:open-tab', on)
    return () => window.removeEventListener('anima:open-tab', on)
  }, [])
  useCommands('reglages', () => {
    const st = useSceneStore.getState()
    const sc = st.current()
    const tabs: [PanelTab, string][] = [['organism', 'Vie'], ['visual', 'Image'], ['senses', 'Capteurs'], ['obstacles', 'Obstacles'], ['mapping', 'Projection'], ['notes', 'Notes']]
    const mires: [TestPattern, string][] = [['none', 'aucune'], ['grid', 'grille'], ['crosshair', 'croix'], ['colorbars', 'barres de couleur'], ['gradient', 'dégradé'], ['white', 'blanc'], ['black', 'noir']]
    const mods = ['vortex', 'gravityWell', 'colorCycle', 'pulseGate', 'magneticBands', 'zoneWalls'] as const
    return [
      ...tabs.map(([t, name]) => ({ id: `tab:${t}`, group: 'Réglages', label: `Onglet ${name}`, on: tab === t, run: () => openTab(t) })),
      { id: 'map-on', group: 'Projection', label: 'Zones de projection', on: !!sc?.mapping.enabled, run: () => { st.updateMapping({ enabled: !sc?.mapping.enabled }); openTab('mapping') } },
      { id: 'zone-quad', group: 'Projection', label: 'Ajouter une zone à quatre coins', run: () => { st.addMappingShape('quad'); openTab('mapping') } },
      { id: 'zone-poly', group: 'Projection', label: 'Ajouter une zone polygone', run: () => { st.addMappingShape('polygon'); openTab('mapping') } },
      ...mires.map(([m, name]) => ({ id: `mire:${m}`, group: 'Projection', label: `Mire : ${name}`, on: (sc?.mapping.testPattern ?? 'none') === m, run: () => st.setTestPattern(m) })),
      { id: 'obst-circle', group: 'Obstacles', label: 'Ajouter un obstacle rond', run: () => { st.addObstacle('circle'); openTab('obstacles') } },
      { id: 'obst-hand', group: 'Obstacles', label: 'Ajouter un obstacle main', run: () => { st.addObstacle('hand'); openTab('obstacles') } },
      { id: 'obst-body', group: 'Obstacles', label: 'Ajouter un obstacle silhouette', run: () => { st.addObstacle('silhouette'); openTab('obstacles') } },
      ...mods.map((m) => ({ id: `mod:${m}`, group: 'Vie', label: `Ajouter le modificateur ${m}`, run: () => { st.addModifier(m); openTab('organism') } })),
    ]
  })

  if (!current) return <div className="right-panel"><div className="ai-empty">Aucune scène sélectionnée</div></div>

  const changeKind = (k: OrganismKind) => {
    // Fall back to the engine's canonical defaults if a preset is missing for this
    // kind — otherwise `values` would be undefined and the panel (and Engine) would
    // crash on the first `values.count` read. (This is exactly what happened when
    // 'murmuration' had no ORGANISM_PRESETS entry.)
    const values = { ...(ORGANISM_PRESETS[k] ?? ORGANISM_DEFAULTS[k]) }
    updateOrganism({ kind: k, values } as any)
  }

  // Never dereference undefined values — a scene saved before its kind had a
  // preset (or any malformed import) would otherwise throw "reading 'count'".
  const v = (current.organism.values ?? ORGANISM_DEFAULTS[current.organism.kind] ?? {}) as unknown as Record<string, number>

  return (
    <div className="right-panel">
      <div className="section" style={{ borderBottom: 'none', paddingBottom: 0 }}>
        <input
          value={current.name}
          onChange={(e) => rename(e.target.value)}
          style={{ width: '100%', fontWeight: 600, fontSize: 13, background: 'transparent', border: 'none', padding: '4px 0' }}
        />
      </div>

      <div className="tabs">
        <button className={`tab ${tab === 'organism' ? 'active' : ''}`} onClick={() => setTab('organism')} title="L'espèce, ses réglages et son comportement">
          <Bug size={13} /> <span className="tab-label">Vie</span>
        </button>
        <button className={`tab ${tab === 'visual' ? 'active' : ''}`} onClick={() => setTab('visual')} title="Couleurs, rendu, texture, filtre de la caméra">
          <Palette size={13} /> <span className="tab-label">Image</span>
        </button>
        <button className={`tab ${tab === 'senses' ? 'active' : ''}`} onClick={() => setTab('senses')} title="Ce que la scène écoute : caméra, micro, MIDI, OSC, et ce que chaque capteur pilote">
          <Activity size={13} /> <span className="tab-label">Capteurs</span>
        </button>
        <button className={`tab ${tab === 'obstacles' ? 'active' : ''}`} onClick={() => setTab('obstacles')} title="Formes et corps avec lesquels les organismes interagissent">
          <Shapes size={13} /> <span className="tab-label">Obstacles</span>
        </button>
        <button className={`tab ${tab === 'mapping' ? 'active' : ''}`} onClick={() => setTab('mapping')} title="Zones de projection, mire, fondu des bords, profils de salle">
          <MapIcon size={13} /> <span className="tab-label">Projection</span>
        </button>
        <button className={`tab ${tab === 'notes' ? 'active' : ''}`} onClick={() => setTab('notes')} title="Notes">
          <StickyNote size={13} /> <span className="tab-label">Notes</span>
        </button>
      </div>

      <div className="tab-content">
        {tab === 'organism' && (
          <div className="section">
            <h3>Espèce</h3>
            <select
              value={current.organism.kind}
              onChange={(e) => changeKind(e.target.value as OrganismKind)}
              style={{ width: '100%', marginBottom: 14 }}
            >
              <option value="boids">🐦 Boids — bancs</option>
              <option value="particles">✨ Particules — poussière</option>
              <option value="tendrils">🌿 Tendrils — filaments</option>
              <option value="cells">🧫 Cellules — colonie</option>
              <option value="worms">🐍 Worms — serpents (rope physics)</option>
              <option value="spores">🌸 Spores — bloom à l'impact</option>
              <option value="psychedelic">🌀 Psychédélique — galaxie 3D-feel</option>
              <option value="mandala">🪷 Mandala — symétrie radiale</option>
              <option value="fractal">🌌 Fractale — Julia set GPU</option>
              <option value="mathcurve">📐 Courbe math — Lissajous, Rose, Spirograph...</option>
              <option value="reactiondiffusion">🪸 Réaction-Diffusion — Gray-Scott (coral, mitosis...)</option>
              <option value="cellularautomata">⬛ Automate cellulaire — Conway, HighLife...</option>
              <option value="hilbert">🌀 Courbe de Hilbert — space-filling fractale</option>
              <option value="menger">🧊 Éponge de Menger — fractale 3D navigable</option>
              <option value="supershape3d">🌐 SuperShape 3D — surface morphable (Bourke)</option>
              <option value="swarm3d">🐝 Essaim 3D — boids dans un cube</option>
              <option value="crystal">💎 Cristal — croissance par accrétion</option>
              <option value="murmuration">🦅 Murmuration — milliers d'oiseaux ballet aérien</option>
              <option value="instrument">🎼 Instrument — harpe de lumière jouée aux mains</option>
              <option value="trame">▦ Trame réactive — points, glyphes ou cubes qui suivent le corps</option>
            </select>

            <h3>Paramètres</h3>
            <OrganismValues kind={current.organism.kind} v={v} patchValues={patchValues} />
            <BehaviorModifiers />
            <FlowControl />
            <EvolutionPanel />
          </div>
        )}

        {tab === 'visual' && (
          <div className="section">
            <h3>Palette</h3>
            <div className="palette-row">
              <label>Fond</label>
              <input type="color" value={current.visual.palette.bg} onChange={(e) => updatePalette({ bg: e.target.value })} />
            </div>
            <div className="palette-row">
              <label>Primaire</label>
              <input type="color" value={current.visual.palette.primary} onChange={(e) => updatePalette({ primary: e.target.value })} />
            </div>
            <div className="palette-row">
              <label>Secondaire</label>
              <input type="color" value={current.visual.palette.secondary} onChange={(e) => updatePalette({ secondary: e.target.value })} />
            </div>
            <div className="palette-row">
              <label>Halo</label>
              <input type="color" value={current.visual.palette.glow} onChange={(e) => updatePalette({ glow: e.target.value })} />
            </div>

            <h3 style={{ marginTop: 14 }}>Rendu</h3>
            <Slider label="Trainée (feedback)" value={current.visual.feedback} min={0.6} max={0.99} step={0.005} onChange={(x) => updateVisual({ feedback: x })} format={(x) => x.toFixed(3)} />
            <div className="palette-row">
              <label>Mélange</label>
              <select value={current.visual.blendMode} onChange={(e) => updateVisual({ blendMode: e.target.value as any })}>
                <option value="add">Additif</option>
                <option value="normal">Normal</option>
              </select>
            </div>

            <h3 style={{ marginTop: 14 }}><Sparkles size={11} style={{ verticalAlign: 'middle', color: 'var(--accent)' }} /> Texture IA</h3>
            <TextureGen />

            <WebcamFilterPanel />

            <OrganismMaskPanel />
          </div>
        )}

        {tab === 'senses' && <SensesTab />}

        {tab === 'obstacles' && <ObstaclesTab />}

        {tab === 'mapping' && <MappingTab />}

        {tab === 'notes' && (
          <div className="section">
            <h3>Notes</h3>
            <textarea
              value={current.notes ?? ''}
              onChange={(e) => setNotes(e.target.value)}
              rows={12}
              placeholder="Intention artistique, contexte, conditions de lumière, prompts IA..."
              style={{ width: '100%', resize: 'vertical', fontFamily: 'inherit' }}
            />
          </div>
        )}
      </div>
    </div>
  )
}

function SensesTab() {
  const current = useSceneStore((s) => s.scenes.find((x) => x.id === s.currentId))!
  const setScenes = useSceneStore((s) => s.persistCurrent)

  // IMMUTABLE senses update — the old code mutated current.senses in place then
  // faked an array copy, so the scene OBJECT reference never changed → Zustand
  // saw no change → the checkboxes never re-rendered (couldn't be toggled).
  const patchSenses = (patch: Record<string, boolean>) => {
    useSceneStore.setState((st) => ({
      scenes: st.scenes.map((s) => s.id === st.currentId ? { ...s, senses: { ...(s.senses as any), ...patch } } : s),
    }))
    setScenes()
  }
  const toggle = (key: 'hands' | 'audio' | 'light' | 'midi') => {
    patchSenses({ [key]: !(current.senses as any)[key] })
  }

  // "Obstacles physiques uniquement" preset — turns off every reactive sensor
  // for this scene. Webcam / micro restent dispos en haut pour AR ou autres
  // scènes ; cette scène-ci ignore juste leurs valeurs.
  const setObstaclesOnly = () => patchSenses({ hands: false, audio: false, light: false, midi: false })
  const setAllOn = () => patchSenses({ hands: true, audio: true, light: true })
  const allOff = !current.senses.hands && !current.senses.audio && !current.senses.light && !(current.senses as any).midi

  return (
    <div className="section">
      <h3>Ce que cette scène écoute</h3>
      <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8, lineHeight: 1.5 }}>
        Les capteurs s'allument dans la barre du haut, pour toutes les scènes. Ici, tu choisis
        ceux que cette scène suit ; un capteur décoché reste allumé pour les autres.
      </p>
      <div style={{ display: 'flex', gap: 4, marginBottom: 10 }}>
        <button
          onClick={setObstaclesOnly}
          className={allOff ? 'primary' : ''}
          style={{ flex: 1, fontSize: 11, justifyContent: 'center' }}
          title="Désactive tracking main, micro et lumière — seuls les obstacles dessinés (cercle/polygone) influencent la scène."
        >
          🧱 Obstacles physiques seuls
        </button>
        <button
          onClick={setAllOn}
          style={{ flex: 1, fontSize: 11, justifyContent: 'center' }}
          title="Réactive tout"
        >
          🎛️ Tout activer
        </button>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <label style={{ display: 'flex', gap: 8, cursor: 'pointer', userSelect: 'none' }}>
          <input type="checkbox" checked={current.senses.hands} onChange={() => toggle('hands')} />
          <span>🖐️ Mains et corps (caméra, Leap, Kinect)</span>
        </label>
        <label style={{ display: 'flex', gap: 8, cursor: 'pointer', userSelect: 'none' }}>
          <input type="checkbox" checked={current.senses.audio} onChange={() => toggle('audio')} />
          <span>🎵 Microphone</span>
        </label>
        <label style={{ display: 'flex', gap: 8, cursor: 'pointer', userSelect: 'none' }}>
          <input type="checkbox" checked={current.senses.light} onChange={() => toggle('light')} />
          <span>💡 Lumière ambiante</span>
        </label>
        <label style={{ display: 'flex', gap: 8, cursor: 'pointer', userSelect: 'none' }}>
          <input type="checkbox" checked={(current.senses as any).midi ?? false} onChange={() => toggle('midi')} />
          <span>🎹 MIDI (contrôleur externe)</span>
        </label>
      </div>
      <p style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 12, lineHeight: 1.5 }}>
        La main attire les organismes ; le pinch intensifie l'effet ;
        les graves font respirer la taille ; médiums/aigus modulent vitesse.
      </p>

      <h3 style={{ marginTop: 18 }}>📡 Moniteur MIDI</h3>
      <MidiMonitor />
      <VirtualMidi />

      <OscPanel />
      <BindingsManager />

    </div>
  )
}

/** La dérive lente des réglages : ce qui fait respirer l'organisme sans qu'on y touche. */
function EvolutionPanel() {
  const current = useSceneStore((s) => s.scenes.find((x) => x.id === s.currentId))!
  const updateEvolution = useSceneStore((s) => s.updateEvolution)
  return (
    <>
      <h3 style={{ marginTop: 18 }}>🧬 Évolution générative</h3>
      <label style={{ display: 'flex', gap: 8, cursor: 'pointer', userSelect: 'none', marginBottom: 10 }}>
        <input
          type="checkbox"
          checked={current.evolution.enabled}
          onChange={(e) => updateEvolution({ enabled: e.target.checked })}
        />
        <span>Activer la dérive organique</span>
      </label>
      <Slider
        label="Vitesse de dérive"
        value={current.evolution.driftSpeed}
        min={0.01} max={0.3} step={0.005}
        onChange={(x) => updateEvolution({ driftSpeed: x })}
        format={(x) => x.toFixed(3)}
      />
      <Slider
        label="Amplitude"
        value={current.evolution.amplitude}
        min={0.05} max={0.6} step={0.01}
        onChange={(x) => updateEvolution({ amplitude: x })}
        format={(x) => `±${(x * 100).toFixed(0)}%`}
      />
      <p style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 6, lineHeight: 1.5 }}>
        Les paramètres dérivent en continu par bruit Perlin. L'organisme paraît vivant et respire de lui-même.
      </p>

    </>
  )
}

function InstrumentMixer() {
  const [, rr] = useState(0)
  const s = soundEngine.midiSynth
  const patch = (p: Partial<typeof s>) => { soundEngine.setMidiSynth(p); rr((x) => x + 1) }
  return (
    <div style={{ marginTop: 14, padding: 10, background: 'var(--bg-elev-2)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--line)' }}>
      <h3 style={{ margin: '0 0 4px' }}>🎛️ Console de mixage</h3>
      <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8, lineHeight: 1.4 }}>
Sculpte le son de l'instrument. Le volume général est dans la barre du haut (haut-parleur). Pour un vrai mixeur multipiste, active OSC (onglet Capteurs) et route vers Ableton.
      </p>
      <Slider label="Volume instrument" value={s.volume} min={0} max={1} step={0.01} onChange={(x) => patch({ volume: x })} format={(x) => `${Math.round(x * 100)}%`} />
      <div style={{ marginTop: 6 }}>
        <label style={{ fontSize: 11, color: 'var(--text-dim)' }}>Timbre (waveform)</label>
        <select value={s.waveform} onChange={(e) => patch({ waveform: e.target.value as any })} style={{ width: '100%', fontSize: 12, marginTop: 2 }}>
          <option value="sine">Sinus (doux)</option>
          <option value="triangle">Triangle</option>
          <option value="sawtooth">Dent de scie (riche)</option>
          <option value="square">Carré (8-bit)</option>
        </select>
      </div>
      <Slider label="Filtre (cutoff)" value={s.filterCutoff} min={120} max={12000} step={10} onChange={(x) => patch({ filterCutoff: x })} format={(x) => `${Math.round(x)}Hz`} />
      <Slider label="Résonance (Q)" value={s.filterQ} min={0.1} max={12} step={0.1} onChange={(x) => patch({ filterQ: x })} format={(x) => x.toFixed(1)} />
      <Slider label="Attaque" value={s.attack} min={0.001} max={0.5} step={0.001} onChange={(x) => patch({ attack: x })} format={(x) => `${Math.round(x * 1000)}ms`} />
      <Slider label="Release" value={s.release} min={0.02} max={2} step={0.01} onChange={(x) => patch({ release: x })} format={(x) => `${x.toFixed(2)}s`} />
    </div>
  )
}

function OscPanel() {
  const [, rerender] = useState(0)
  const [url, setUrl] = useState(oscEngine.config.url)
  useEffect(() => {
    const on = () => rerender((x) => x + 1)
    window.addEventListener('anima:osc-state', on)
    const iv = setInterval(on, 500)  // refresh incoming values readout
    return () => { window.removeEventListener('anima:osc-state', on); clearInterval(iv) }
  }, [])
  const cfg = oscEngine.config
  const st = oscEngine.status
  const dot = st === 'connected' ? 'var(--accent)' : st === 'connecting' ? 'orange' : st === 'error' ? 'crimson' : 'var(--text-mute)'
  const busy = st === 'connected' || st === 'connecting'
  return (
    <div style={{ marginTop: 18 }}>
      <h3 style={{ marginTop: 0 }}>🛰️ OSC — Resolume / TouchDesigner</h3>
      <p style={{ fontSize: 11, color: 'var(--text-mute)', lineHeight: 1.5 }}>
        Via un pont local WebSocket↔UDP (<code>bridge/osc-bridge.js</code>, voir README). IN : les adresses reçues
        deviennent des sources bindables (<code>osc:/adresse</code>). OUT : envoie <code>/digiart/audio/*</code>, <code>/digiart/agents</code>.
      </p>
      <div style={{ display: 'flex', gap: 4 }}>
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="ws://localhost:8080"
          style={{ flex: 1, fontSize: 11 }} />
        {busy
          ? <button onClick={() => oscEngine.disconnect()} style={{ fontSize: 11 }}>Déconnecter</button>
          : <button onClick={() => oscEngine.connect(url)} style={{ fontSize: 11 }}>Connecter</button>}
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6, fontSize: 11 }}>
        <span style={{ width: 8, height: 8, borderRadius: '50%', background: dot, display: 'inline-block' }} />
        <span style={{ color: 'var(--text-mute)' }}>{st}</span>
        <label style={{ marginLeft: 'auto', display: 'flex', gap: 3, cursor: 'pointer' }}>
          <input type="checkbox" checked={cfg.enabledIn} onChange={(e) => oscEngine.setConfig({ enabledIn: e.target.checked })} /> IN
        </label>
        <label style={{ display: 'flex', gap: 3, cursor: 'pointer' }}>
          <input type="checkbox" checked={cfg.enabledOut} onChange={(e) => oscEngine.setConfig({ enabledOut: e.target.checked })} /> OUT
        </label>
      </div>
      {oscEngine.addresses.length > 0 && (
        <div style={{ marginTop: 6, fontSize: 10, color: 'var(--text-mute)', maxHeight: 90, overflow: 'auto', fontFamily: 'var(--mono)' }}>
          {oscEngine.addresses.map((a) => (
            <div key={a}>{a} = {(oscEngine.values[a] ?? 0).toFixed(3)}</div>
          ))}
        </div>
      )}
    </div>
  )
}

function BindingsManager() {
  const current = useSceneStore((s) => s.scenes.find((x) => x.id === s.currentId))!
  const updateBindings = useSceneStore((s) => s.updateBindings)
  const bindings = current.senses?.bindings ?? []
  const [, rerender] = useState(0)
  useEffect(() => {
    const on = () => rerender((x) => x + 1)
    window.addEventListener('anima:osc-state', on)
    return () => window.removeEventListener('anima:osc-state', on)
  }, [])

  // OSC sources : discovered incoming addresses + any already used in a binding.
  const oscAddrs = Array.from(new Set([
    ...oscEngine.addresses,
    ...bindings.map((b) => b.source).filter((s) => s.startsWith('osc:')).map((s) => s.slice(4)),
  ]))

  const SOURCES: { value: string; label: string }[] = [
    { value: 'hand.index.y', label: 'Main — index y' },
    { value: 'hand.index.x', label: 'Main — index x' },
    { value: 'hand.pinch', label: 'Main — pinch (pincement)' },
    { value: 'hand.openness', label: 'Main — ouverture' },
    { value: 'audio.bass', label: 'Audio — basses' },
    { value: 'audio.mid', label: 'Audio — médiums' },
    { value: 'audio.high', label: 'Audio — aigus' },
    { value: 'audio.level', label: 'Audio — niveau RMS' },
    { value: 'light', label: 'Lumière ambiante' },
    { value: 'midi.mod', label: 'MIDI — Mod wheel (CC1)' },
    { value: 'midi.cc7', label: 'MIDI — Volume (CC7)' },
    { value: 'midi.cc11', label: 'MIDI — Expression (CC11)' },
    { value: 'midi.cc74', label: 'MIDI — Filtre (CC74)' },
    { value: 'midi.notes.any', label: 'MIDI — Vélocité max notes actives' },
    { value: 'midi.note60', label: 'MIDI — Note C4 (60)' },
    ...oscAddrs.map((a) => ({ value: `osc:${a}`, label: `OSC — ${a}` })),
  ]

  const TARGETS: { value: string; label: string }[] = [
    { value: 'organism.values.speed', label: 'Organisme — vitesse' },
    { value: 'organism.values.count', label: 'Organisme — densité' },
    { value: 'organism.values.size', label: 'Organisme — taille' },
    { value: 'organism.values.trail', label: 'Organisme — traînée' },
    { value: 'organism.values.cohesion', label: 'Boids — cohésion' },
    { value: 'organism.values.separation', label: 'Boids — séparation' },
    { value: 'organism.values.alignment', label: 'Boids — alignement' },
    { value: 'organism.values.pulse', label: 'Cells — pulsation' },
    { value: 'organism.values.arms', label: 'Mandala — bras' },
    { value: 'organism.values.cx', label: 'Fractal — cx' },
    { value: 'organism.values.cy', label: 'Fractal — cy' },
    { value: 'organism.values.a', label: 'MathCurve — a' },
    { value: 'organism.values.b', label: 'MathCurve — b' },
    { value: 'visual.feedback', label: 'Visuel — feedback' },
    { value: 'visual.bloom', label: 'Visuel — bloom' },
    { value: 'flow.angle', label: 'Flux — angle' },
    { value: 'flow.strength', label: 'Flux — force' },
    { value: 'flow.turbulence', label: 'Flux — turbulence' },
  ]

  const add = () => {
    const next = [...bindings, {
      id: `bind-${Date.now().toString(36)}`,
      source: 'midi.cc1', target: 'organism.values.speed',
      range: [0.1, 2.5] as [number, number], invert: false,
    }]
    updateBindings(next)
  }
  const remove = (i: number) => {
    const next = bindings.filter((_, j) => j !== i)
    updateBindings(next)
  }
  const patch = (i: number, p: any) => {
    const next = bindings.map((b, j) => j === i ? { ...b, ...p } : b)
    updateBindings(next)
  }

  return (
    <div style={{ marginTop: 18 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <h3 style={{ margin: 0 }}>🔗 Liaisons (capteur → réglage)</h3>
        <button onClick={add} style={{ fontSize: 11, padding: '3px 8px' }} title="Ajouter un binding">+</button>
      </div>
      <p style={{ fontSize: 11, color: 'var(--text-mute)', margin: '4px 0 8px', lineHeight: 1.4 }}>
        Chaque binding lit un capteur (main / audio / MIDI CC / lumière) et écrit le résultat
        normalisé sur un paramètre via une plage min→max. Mis à jour à chaque frame.
      </p>
      {bindings.length === 0 && (
        <p style={{ fontSize: 11, color: 'var(--text-mute)', fontStyle: 'italic', textAlign: 'center', padding: '8px 0' }}>
          Aucun binding. Clique <strong>+</strong> pour mapper un CC MIDI ou un capteur à un paramètre.
        </p>
      )}
      {bindings.map((b, i) => (
        <div key={b.id ?? i} style={{ padding: 6, marginBottom: 6, background: 'var(--bg-elev-2)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--line)' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, marginBottom: 4 }}>
            <select value={b.source} onChange={(e) => patch(i, { source: e.target.value })} style={{ fontSize: 11 }}>
              {SOURCES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
            <select value={b.target} onChange={(e) => patch(i, { target: e.target.value })} style={{ fontSize: 11 }}>
              {TARGETS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </div>
          <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
            <input
              type="number" value={b.range?.[0] ?? 0} step={0.01}
              onChange={(e) => patch(i, { range: [parseFloat(e.target.value), b.range?.[1] ?? 1] })}
              style={{ width: 60, fontSize: 11 }}
              title="Min"
            />
            <span style={{ fontSize: 10, color: 'var(--text-mute)' }}>→</span>
            <input
              type="number" value={b.range?.[1] ?? 1} step={0.01}
              onChange={(e) => patch(i, { range: [b.range?.[0] ?? 0, parseFloat(e.target.value)] })}
              style={{ width: 60, fontSize: 11 }}
              title="Max"
            />
            <label style={{ display: 'flex', alignItems: 'center', gap: 3, fontSize: 11, marginLeft: 'auto' }}>
              <input type="checkbox" checked={!!b.invert} onChange={(e) => patch(i, { invert: e.target.checked })} />
              inverser
            </label>
            <button className="ghost icon danger" onClick={() => remove(i)} title="Supprimer"><Trash2 size={11} /></button>
          </div>
        </div>
      ))}
    </div>
  )
}

const WEBCAM_FILTERS: { v: string; label: string; desc: string }[] = [
  { v: 'none',         label: '— Aucun',                desc: 'La caméra passe telle quelle.' },
  { v: 'edges',        label: '✏️ Edges (Sobel)',       desc: 'Contours façon croquis. Bass = épaisseur des traits.' },
  { v: 'ascii',        label: '⌨️ ASCII',               desc: 'Caractères selon la luminance. Bass = taille, aigus = jitter.' },
  { v: 'halftone',     label: '⚫ Halftone',             desc: 'Points imprimés rotatifs. Médiums = densité.' },
  { v: 'posterize',    label: '🎨 Posterize',           desc: 'Quantification couleurs woodblock. Aigus = nb niveaux.' },
  { v: 'kaleidoscope', label: '🌀 Kaléidoscope',        desc: 'Symétrie N-pli. Les poignets (pose) dirigent le centre.' },
  { v: 'echo',         label: '👻 Echo (motion trails)', desc: 'Rémanence temporelle. Bass = persistance.' },
  { v: 'liquify',      label: '💧 Liquify',              desc: 'Warp Perlin audio-réactif. Bass = amplitude.' },
  { v: 'chromatic',    label: '📺 Aberration RGB',       desc: 'Décalage canaux. Bass = ampleur.' },
  { v: 'infrared',     label: '🌡️ Thermographie',        desc: 'Fausse couleur infrarouge depuis la luminance.' },
]

function WebcamFilterPanel() {
  const current = useSceneStore((s) => s.scenes.find((x) => x.id === s.currentId))!
  const setWebcamFilter = useSceneStore((s) => s.setWebcamFilter)
  const f = current.webcamFilter ?? { kind: 'none', intensity: 1 }
  const meta = WEBCAM_FILTERS.find((m) => m.v === f.kind) ?? WEBCAM_FILTERS[0]
  // Per-filter defaults so switching kinds doesn't carry over irrelevant params.
  const setKind = (k: string) => {
    const defaults: Record<string, any> = {
      none:         {},
      edges:        { param0: 0.15, color: '#00ffa3', audioReact: 0.5 },
      ascii:        { param0: 8,    color: '#7cffd4', audioReact: 0.6 },
      halftone:     { param0: 0.012, color: '#ff5aa0', audioReact: 0.4 },
      posterize:    { param0: 5,    audioReact: 0.3 },
      kaleidoscope: { param0: 6,    poseReact: 1.0 },
      echo:         { param0: 0.94, audioReact: 0.5 },
      liquify:      { param0: 0.04, audioReact: 1.0 },
      chromatic:    { param0: 0.015, audioReact: 1.0 },
      infrared:     { param0: 1.0,  audioReact: 0.3 },
    }
    setWebcamFilter({ kind: k as any, intensity: 1, ...defaults[k] })
  }
  return (
    <>
      <h3 style={{ marginTop: 18 }}>📹 Filtre caméra (live)</h3>
      <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8, lineHeight: 1.4 }}>
        Effets shader appliqués au flux webcam en miroir AR. Audio & pose modulent
        les paramètres en temps réel — combine avec l'organisme pour des compositions
        hybrides.
      </p>
      <div className="palette-row">
        <label>Effet</label>
        <select value={f.kind} onChange={(e) => setKind(e.target.value)}>
          {WEBCAM_FILTERS.map((m) => <option key={m.v} value={m.v}>{m.label}</option>)}
        </select>
      </div>
      <p style={{ fontSize: 11, color: 'var(--text-mute)', margin: '4px 0 10px', lineHeight: 1.4, fontStyle: 'italic' }}>
        {meta.desc}
      </p>
      {f.kind !== 'none' && (
        <>
          <Slider label="Intensité (mix)" value={f.intensity} min={0} max={1} step={0.02}
            onChange={(v) => setWebcamFilter({ intensity: v })}
            format={(v) => `${Math.round(v * 100)}%`} />
          {f.kind === 'edges' && (
            <Slider label="Seuil contour" value={f.param0 ?? 0.15} min={0.02} max={0.5} step={0.01}
              onChange={(v) => setWebcamFilter({ param0: v })} format={(v) => v.toFixed(2)} />
          )}
          {f.kind === 'ascii' && (
            <Slider label="Taille caractère (px)" value={f.param0 ?? 8} min={4} max={32} step={1}
              onChange={(v) => setWebcamFilter({ param0: Math.round(v) })} format={(v) => `${Math.round(v)}px`} />
          )}
          {f.kind === 'halftone' && (
            <Slider label="Espacement points" value={f.param0 ?? 0.012} min={0.004} max={0.05} step={0.001}
              onChange={(v) => setWebcamFilter({ param0: v })} format={(v) => v.toFixed(3)} />
          )}
          {f.kind === 'posterize' && (
            <Slider label="Niveaux par canal" value={f.param0 ?? 5} min={2} max={16} step={1}
              onChange={(v) => setWebcamFilter({ param0: Math.round(v) })} format={(v) => `${Math.round(v)}`} />
          )}
          {f.kind === 'kaleidoscope' && (
            <Slider label="Segments" value={f.param0 ?? 6} min={2} max={16} step={1}
              onChange={(v) => setWebcamFilter({ param0: Math.round(v) })} format={(v) => `${Math.round(v)}`} />
          )}
          {f.kind === 'echo' && (
            <Slider label="Persistance" value={f.param0 ?? 0.94} min={0.5} max={0.99} step={0.005}
              onChange={(v) => setWebcamFilter({ param0: v })} format={(v) => v.toFixed(3)} />
          )}
          {f.kind === 'liquify' && (
            <Slider label="Amplitude warp" value={f.param0 ?? 0.04} min={0.005} max={0.2} step={0.005}
              onChange={(v) => setWebcamFilter({ param0: v })} format={(v) => v.toFixed(3)} />
          )}
          {f.kind === 'chromatic' && (
            <Slider label="Aberration" value={f.param0 ?? 0.015} min={0.002} max={0.08} step={0.001}
              onChange={(v) => setWebcamFilter({ param0: v })} format={(v) => v.toFixed(3)} />
          )}
          {f.kind === 'infrared' && (
            <Slider label="Gain thermique" value={f.param0 ?? 1.0} min={0.3} max={2.5} step={0.05}
              onChange={(v) => setWebcamFilter({ param0: v })} format={(v) => v.toFixed(2)} />
          )}
          {(f.kind === 'edges' || f.kind === 'ascii' || f.kind === 'halftone') && (
            <div className="palette-row">
              <label>Couleur</label>
              <input type="color" value={f.color ?? '#00ffa3'} onChange={(e) => setWebcamFilter({ color: e.target.value })} />
            </div>
          )}
          <Slider label="Réactivité audio" value={f.audioReact ?? 0} min={0} max={1} step={0.05}
            onChange={(v) => setWebcamFilter({ audioReact: v })} format={(v) => `${Math.round(v * 100)}%`} />
          {f.kind === 'kaleidoscope' && (
            <Slider label="Réactivité pose (poignets)" value={f.poseReact ?? 0} min={0} max={1} step={0.05}
              onChange={(v) => setWebcamFilter({ poseReact: v })} format={(v) => `${Math.round(v * 100)}%`} />
          )}
          <h4 style={{ marginTop: 12, marginBottom: 4, fontSize: 11, color: 'var(--text-mute)', textTransform: 'uppercase', letterSpacing: 1 }}>
            🎯 Cibler le filtre sur
          </h4>
          <div className="palette-row">
            <label>Filtrer</label>
            <select
              value={f.applyTo ?? 'all'}
              onChange={(e) => setWebcamFilter({ applyTo: e.target.value as any })}
              title="Restreint le filtre à la silhouette détectée par MediaPipe."
            >
              <option value="all">🌍 Toute l'image webcam</option>
              <option value="body">👤 Mon corps seulement</option>
              <option value="background">🖼️ L'arrière-plan seulement</option>
            </select>
          </div>
          {(f.applyTo === 'body' || f.applyTo === 'background') && (
            <>
              <Slider label="Bord filtre (douceur)" value={f.maskFeather ?? 0.15} min={0} max={0.5} step={0.01}
                onChange={(v) => setWebcamFilter({ maskFeather: v })} format={(v) => v.toFixed(2)} />
              <p style={{ fontSize: 11, color: 'var(--accent)', marginTop: 4, lineHeight: 1.4 }}>
                ✓ Silhouette MediaPipe auto-démarrée. Le filtre n'affecte que la zone choisie ;
                le reste reste brut.
              </p>
            </>
          )}
          <CameraStatusHint kind="filter" />
          <p style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 6, lineHeight: 1.4 }}>
            Le filtre s'active dans le miroir AR (bouton AR en haut).
          </p>
        </>
      )}
    </>
  )
}

/** Inline reminder that surfaces if the camera isn't running. The TopBar
 *  exposes __animaCameraOn as a window global and emits an 'anima:camera-state'
 *  custom event — we poll the global and subscribe to the event so the hint
 *  updates the moment the user clicks Caméra above. */
function CameraStatusHint({ kind }: { kind: 'filter' | 'organism' }) {
  const [on, setOn] = useState<boolean>(!!(window as any).__animaCameraOn)
  useEffect(() => {
    const tick = () => setOn(!!(window as any).__animaCameraOn)
    const onEvt = () => tick()
    window.addEventListener('anima:camera-state', onEvt)
    const id = window.setInterval(tick, 600)
    return () => { window.removeEventListener('anima:camera-state', onEvt); clearInterval(id) }
  }, [])
  if (on) return null
  const need = kind === 'filter'
    ? "Sans caméra il n'y a rien à filtrer."
    : "Sans caméra le masque ne sait pas où est ton corps — les organismes restent visibles partout."
  return (
    <div style={{
      marginTop: 6, padding: 8, background: 'rgba(255,107,166,0.08)',
      border: '1px solid rgba(255,107,166,0.35)', borderRadius: 'var(--radius-sm)',
      fontSize: 11, color: 'var(--text)', lineHeight: 1.4,
    }}>
      ⚠️ <strong>Caméra éteinte.</strong> {need}{' '}
      <button
        onClick={() => window.dispatchEvent(new Event('anima:request-camera'))}
        style={{ fontSize: 11, padding: '2px 8px', marginLeft: 4 }}
      >
        Activer la caméra
      </button>
    </div>
  )
}

function OrganismMaskPanel() {
  const current = useSceneStore((s) => s.scenes.find((x) => x.id === s.currentId))!
  const setOrganismMask = useSceneStore((s) => s.setOrganismMask)
  const m = current.organismMask ?? { mode: 'all' as const, feather: 0.15 }
  return (
    <>
      <h3 style={{ marginTop: 18 }}>🎭 Masque organismes (silhouette)</h3>
      <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8, lineHeight: 1.4 }}>
        Restreint la couche <strong>organismes</strong> (particules, cellules,
        fractale, RD…) à l'intérieur ou à l'extérieur de ta silhouette.
        Indépendant du filtre caméra : tu peux filtrer le corps ET ne montrer
        les organismes que dedans, ou l'inverse.
      </p>
      <div className="palette-row">
        <label>Confiner</label>
        <select
          value={m.mode}
          onChange={(e) => setOrganismMask({ mode: e.target.value as any })}
        >
          <option value="all">🌍 Aucun masque (partout)</option>
          <option value="body">👤 Dans mon corps</option>
          <option value="background">🖼️ Hors de mon corps</option>
        </select>
      </div>
      {m.mode !== 'all' && (
        <>
          <Slider
            label="Bord masque (douceur)"
            value={m.feather ?? 0.15}
            min={0} max={0.5} step={0.01}
            onChange={(v) => setOrganismMask({ feather: v })}
            format={(v) => v.toFixed(2)}
          />
          <p style={{ fontSize: 11, color: 'var(--accent)', marginTop: 4, lineHeight: 1.4 }}>
            ✓ Silhouette MediaPipe auto-démarrée. En mode AR, la zone hors
            silhouette laisse passer la caméra brute (alpha = 0).
          </p>
        </>
      )}
      <CameraStatusHint kind="organism" />
    </>
  )
}

function GravityWellEditor({ wells, onChange }: {
  wells: { x: number; y: number; strength: number; radius: number }[]
  onChange: (wells: { x: number; y: number; strength: number; radius: number }[]) => void
}) {
  const patch = (i: number, p: Partial<{ x: number; y: number; strength: number; radius: number }>) => {
    const next = wells.map((w, idx) => idx === i ? { ...w, ...p } : w)
    onChange(next)
  }
  const add = () => onChange([...wells, { x: 0.5, y: 0.5, strength: 1, radius: 0.4 }])
  const remove = (i: number) => onChange(wells.filter((_, idx) => idx !== i))
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <p style={{ fontSize: 10, color: 'var(--text-mute)', margin: 0 }}>
        Chaque puits attire (force &gt; 0) ou repousse (force &lt; 0) les agents dans son rayon.
        Pour faire chuter une pluie qui contourne un parapluie, combine ce puits (haut, force négative = répulsion)
        avec un obstacle circulaire (en bas, interaction "avoid") sur des Particles avec gravité positive.
      </p>
      {wells.map((w, i) => (
        <div key={i} style={{ padding: 6, background: 'var(--bg)', borderRadius: 4, border: '1px solid var(--line)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
            <span style={{ flex: 1, fontSize: 11, fontWeight: 500 }}>Puits #{i + 1}</span>
            <button className="ghost icon danger" onClick={() => remove(i)} title="Supprimer ce puits"><Trash2 size={10} /></button>
          </div>
          <Slider label="X" value={w.x} min={0} max={1} step={0.01} onChange={(v) => patch(i, { x: v })} format={(v) => v.toFixed(2)} />
          <Slider label="Y" value={w.y} min={0} max={1} step={0.01} onChange={(v) => patch(i, { y: v })} format={(v) => v.toFixed(2)} />
          <Slider label="Force" value={w.strength} min={-4} max={4} step={0.05} onChange={(v) => patch(i, { strength: v })} format={(v) => v.toFixed(2)} />
          <Slider label="Rayon" value={w.radius} min={0.05} max={2} step={0.05} onChange={(v) => patch(i, { radius: v })} format={(v) => v.toFixed(2)} />
        </div>
      ))}
      <button onClick={add} style={{ fontSize: 11, padding: '4px 8px', justifyContent: 'center' }}>+ Ajouter un puits</button>
    </div>
  )
}

// Organisms whose agents the movement modifiers can steer. CPU variants move via
// applyModifiers(); GPU variants (boids/particles/cells/murmuration) apply the same
// force fields in their sim shader (see GPUModifiers.ts / packModifiers). Procedural
// organisms (mandala, fractal, …) have no agents — only colorCycle (visual-only)
// affects them, and it works on every organism.
const AGENT_ORGANISMS = new Set(['boids', 'particles', 'cells', 'spores', 'murmuration'])
function modifierApplies(modKind: string, organismKind: string): boolean {
  if (modKind === 'colorCycle') return true
  return AGENT_ORGANISMS.has(organismKind)
}

function BehaviorModifiers() {
  const current = useSceneStore((s) => s.scenes.find((x) => x.id === s.currentId))!
  const add = useSceneStore((s) => s.addModifier)
  const remove = useSceneStore((s) => s.removeModifier)
  const update = useSceneStore((s) => s.updateModifier)
  const mods = current.modifiers ?? []
  const orgKind = current.organism.kind
  const LABELS: Record<string, { name: string; emoji: string; help: string }> = {
    vortex: { name: 'Vortex', emoji: '🌀', help: 'Tourbillon autour d\'un point (ou la main).' },
    gravityWell: { name: 'Puits gravitationnel', emoji: '🕳️', help: 'Attire/repousse vers des points.' },
    colorCycle: { name: 'Cycle de couleurs', emoji: '🌈', help: 'Décale la teinte de la palette.' },
    pulseGate: { name: 'Battement', emoji: '💓', help: 'Pulse rythmique sur la vitesse.' },
    magneticBands: { name: 'Bandes magnétiques', emoji: '〰️', help: 'Aligne les agents en bandes horizontales.' },
    zoneWalls: { name: 'Parois de zones', emoji: '🧱', help: 'Les zones du mapping deviennent des murs : les agents rebondissent dedans.' },
  }
  return (
    <div style={{ marginTop: 20 }}>
      <h3>🎚️ Comportements (modificateurs)</h3>
      <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8 }}>
        Effets orthogonaux superposables à l'organisme principal — combine-les librement.
      </p>
      {!AGENT_ORGANISMS.has(orgKind) && (
        <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8, lineHeight: 1.4, fontStyle: 'italic' }}>
          ℹ️ <strong>{orgKind}</strong> n'a pas d'agents à vitesse : seul 🌈 <em>Cycle de couleurs</em>
          a un effet. Les modificateurs de mouvement (Vortex, Puits, Battement, Bandes) sont sans effet ici.
        </p>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, marginBottom: 8 }}>
        {(Object.keys(LABELS) as (keyof typeof LABELS)[]).map((k) => {
          const applies = modifierApplies(k, orgKind)
          return (
            <button
              key={k}
              onClick={() => add(k as any)}
              disabled={!applies}
              style={{ fontSize: 11, justifyContent: 'center', padding: '4px 6px', opacity: applies ? 1 : 0.4, cursor: applies ? 'pointer' : 'not-allowed' }}
              title={applies ? LABELS[k].help : `Sans effet sur ${orgKind} (pas d'agents à vitesse)`}
            >
              <span>{LABELS[k].emoji}</span> {LABELS[k].name}
            </button>
          )
        })}
      </div>
      {mods.length === 0 && (
        <p style={{ fontSize: 11, color: 'var(--text-mute)', fontStyle: 'italic', textAlign: 'center', padding: '8px 0' }}>
          Aucun modificateur — ajoute-en un ci-dessus.
        </p>
      )}
      {mods.map((m) => {
        const meta = LABELS[m.kind] ?? { name: m.kind, emoji: '?' }
        const noEffect = !modifierApplies(m.kind, orgKind)
        return (
          <div key={m.id} style={{ padding: 8, marginBottom: 6, background: 'var(--bg-elev-2)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--line)', opacity: noEffect ? 0.6 : 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
              <input type="checkbox" checked={m.enabled} onChange={(e) => update(m.id, { enabled: e.target.checked })} />
              <span style={{ flex: 1, fontSize: 12, fontWeight: 500 }}>{meta.emoji} {meta.name}</span>
              {noEffect && <span title={`Sans effet sur ${orgKind}`} style={{ fontSize: 10, color: 'var(--warn, #ffb347)' }}>⚠ inactif</span>}
              <button className="ghost icon danger" onClick={() => remove(m.id)} title="Supprimer"><Trash2 size={11} /></button>
            </div>
            {m.kind === 'vortex' && (
              <>
                <Slider label="Vitesse rotation (ω)" value={m.omega} min={-6} max={6} step={0.1} onChange={(v) => update(m.id, { omega: v })} format={(v) => v.toFixed(1)} />
                <Slider label="Rayon" value={m.radius} min={0.05} max={1.5} step={0.05} onChange={(v) => update(m.id, { radius: v })} format={(v) => v.toFixed(2)} />
                <Slider label="Aspiration" value={m.pull} min={-1} max={1} step={0.05} onChange={(v) => update(m.id, { pull: v })} format={(v) => v.toFixed(2)} />
                <label style={{ display: 'flex', gap: 6, fontSize: 11, marginTop: 4, cursor: 'pointer' }}>
                  <input type="checkbox" checked={m.center === 'hand'} onChange={(e) => update(m.id, { center: e.target.checked ? 'hand' : { x: 0.5, y: 0.5 } })} />
                  Centrer sur la main <span style={{ color: 'var(--text-mute)' }}>(sinon position fixe ci-dessous)</span>
                </label>
                {m.center !== 'hand' && (
                  <>
                    <Slider label="Centre X" value={(m.center as { x: number; y: number }).x} min={0} max={1} step={0.01} onChange={(v) => update(m.id, { center: { ...(m.center as { x: number; y: number }), x: v } })} format={(v) => v.toFixed(2)} />
                    <Slider label="Centre Y" value={(m.center as { x: number; y: number }).y} min={0} max={1} step={0.01} onChange={(v) => update(m.id, { center: { ...(m.center as { x: number; y: number }), y: v } })} format={(v) => v.toFixed(2)} />
                  </>
                )}
              </>
            )}
            {m.kind === 'colorCycle' && (
              <>
                <Slider label="Vitesse (Hz)" value={m.speedHz} min={0.01} max={2} step={0.01} onChange={(v) => update(m.id, { speedHz: v })} format={(v) => v.toFixed(2)} />
                <Slider label="Amplitude" value={m.amount} min={0} max={1} step={0.05} onChange={(v) => update(m.id, { amount: v })} format={(v) => v.toFixed(2)} />
              </>
            )}
            {m.kind === 'pulseGate' && (
              <>
                <Slider label="BPM (Hz)" value={m.bpm} min={0.1} max={5} step={0.05} onChange={(v) => update(m.id, { bpm: v })} format={(v) => v.toFixed(2)} />
                <Slider label="Intensité" value={m.intensity} min={1} max={4} step={0.1} onChange={(v) => update(m.id, { intensity: v })} format={(v) => `×${v.toFixed(1)}`} />
                <Slider label="Largeur" value={m.width} min={0.03} max={0.5} step={0.01} onChange={(v) => update(m.id, { width: v })} format={(v) => v.toFixed(2)} />
              </>
            )}
            {m.kind === 'magneticBands' && (
              <>
                <Slider label="Nombre de bandes" value={m.bands} min={2} max={12} step={1} onChange={(v) => update(m.id, { bands: Math.round(v) })} format={(v) => String(Math.round(v))} />
                <Slider label="Force" value={m.strength} min={-2} max={2} step={0.05} onChange={(v) => update(m.id, { strength: v })} format={(v) => v.toFixed(2)} />
              </>
            )}
            {m.kind === 'zoneWalls' && (
              <>
                <p style={{ fontSize: 10, color: 'var(--text-mute)', marginBottom: 6 }}>
                  Les zones polygones du <strong>mapping</strong> deviennent des murs. Crée des zones (onglet Map) pour activer le confinement.
                </p>
                <Slider label="Marge" value={m.margin ?? 0.08} min={0.005} max={0.2} step={0.005} onChange={(v) => update(m.id, { margin: v })} format={(v) => v.toFixed(3)} />
                <Slider label="Rigidité" value={m.stiffness ?? 4} min={0.2} max={20} step={0.2} onChange={(v) => update(m.id, { stiffness: v })} format={(v) => v.toFixed(1)} />
                <Slider label="Amortissement" value={m.damping ?? 0.35} min={0} max={1} step={0.02} onChange={(v) => update(m.id, { damping: v })} format={(v) => v.toFixed(2)} />
              </>
            )}
            {m.kind === 'gravityWell' && (
              <GravityWellEditor
                wells={m.wells}
                onChange={(wells) => update(m.id, { wells })}
              />
            )}
          </div>
        )
      })}
    </div>
  )
}

function FlowControl() {
  const current = useSceneStore((s) => s.scenes.find((x) => x.id === s.currentId))!
  const update = useSceneStore((s) => s.updateFlow)
  const flow = current.flow ?? { enabled: false, angle: 0, strength: 0.6, turbulence: 0.2 }
  const degrees = Math.round((flow.angle * 180 / Math.PI + 360) % 360)
  // Dial size in px
  const r = 36
  const cx = r, cy = r
  const handleX = cx + Math.cos(flow.angle) * (r - 6)
  const handleY = cy + Math.sin(flow.angle) * (r - 6)

  const onDial = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = (e.currentTarget as SVGSVGElement).getBoundingClientRect()
    const px = e.clientX - rect.left - cx
    const py = e.clientY - rect.top - cy
    const a = Math.atan2(py, px)
    update({ angle: a, enabled: true })
  }

  return (
    <>
      <h3 style={{ marginTop: 18, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span><Wind size={11} style={{ verticalAlign: 'middle', color: 'var(--accent)' }} /> Flux directionnel</span>
        {flow.enabled && <span style={{ fontSize: 10, color: 'var(--text-mute)', fontFamily: 'var(--mono)' }}>{degrees}°</span>}
      </h3>
      <label style={{ display: 'flex', gap: 8, cursor: 'pointer', userSelect: 'none', marginBottom: 10 }}>
        <input type="checkbox" checked={flow.enabled} onChange={(e) => update({ enabled: e.target.checked })} />
        <span>Activer le vent / courant</span>
      </label>
      {flow.enabled && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 10 }}>
            <svg
              width={r * 2} height={r * 2}
              onPointerDown={onDial} onPointerMove={(e) => e.buttons === 1 && onDial(e)}
              style={{ cursor: 'crosshair', flexShrink: 0 }}
            >
              <circle cx={cx} cy={cy} r={r - 1} fill="var(--bg)" stroke="var(--line)" strokeWidth={1} />
              <line x1={cx} y1={cy} x2={handleX} y2={handleY} stroke="var(--accent)" strokeWidth={2} strokeLinecap="round" />
              <polygon
                points={`${handleX - 4},${handleY - 4} ${handleX + 6},${handleY} ${handleX - 4},${handleY + 4}`}
                fill="var(--accent)"
                transform={`rotate(${flow.angle * 180 / Math.PI} ${handleX} ${handleY})`}
              />
              <circle cx={cx} cy={cy} r={2.5} fill="var(--text-mute)" />
            </svg>
            <div style={{ flex: 1, fontSize: 11, color: 'var(--text-mute)', lineHeight: 1.4 }}>
              <Navigation size={10} style={{ verticalAlign: 'middle' }} /> Glisse sur la jauge pour orienter le flux. Force et turbulence ajustables ci-dessous.
            </div>
          </div>
          <Slider label="Force" value={flow.strength} min={0} max={3} step={0.05} onChange={(v) => update({ strength: v })} />
          <Slider label="Turbulence" value={flow.turbulence} min={0} max={2} step={0.05} onChange={(v) => update({ turbulence: v })} />
        </>
      )}
    </>
  )
}

const TEXTURE_PROMPTS = [
  'Iridescent organic membrane, microscopic, glowing',
  'Bioluminescent jellyfish scales, dark sea',
  'Mycelium network, fluorescent, dark background',
  'Coral reef macro, electric colors, abstract',
  'Lava cells, molten gold, organic',
  'Crystal cellular structure, holographic',
]

function TextureGen() {
  const current = useSceneStore((s) => s.scenes.find((x) => x.id === s.currentId))!
  const setTexture = useSceneStore((s) => s.setTexture)
  const [prompt, setPrompt] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [liveOn, setLiveOn] = useState(false)
  const [liveStrength, setLiveStrength] = useState(0.55)
  const [liveStatus, setLiveStatus] = useState<'idle' | 'capturing' | 'pending' | 'error'>('idle')
  const liveRef = useRef<LiveImg2Img | null>(null)
  const uploadRef = useRef<HTMLInputElement>(null)

  const onUploadTexture = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    if (!f) return
    const url = URL.createObjectURL(f)   // local blob — lost on reload, like zone content
    setTexture({ url, prompt: f.name, model: 'upload', generatedAt: Date.now() })
    e.target.value = ''
  }

  // Stop live loop on unmount or when scene changes
  useEffect(() => {
    return () => { liveRef.current?.stop(); liveRef.current = null }
  }, [current?.id])

  const toggleLive = () => {
    if (liveOn) {
      liveRef.current?.stop()
      liveRef.current = null
      setLiveOn(false)
      setLiveStatus('idle')
      return
    }
    const video = document.querySelector('video') as HTMLVideoElement | null
    if (!video || !video.srcObject) {
      setErr('Active la caméra dans la barre du haut d\'abord.')
      return
    }
    const p = prompt.trim() || 'bioluminescent organism, glowing, dark background, abstract'
    liveRef.current = new LiveImg2Img({
      video,
      prompt: p,
      strength: liveStrength,
      intervalMs: 1500,
      onResult: (url) => setTexture({ url, prompt: p, model: 'img2img-live', generatedAt: Date.now() }),
      onError: (e) => setErr(e),
      onStatus: setLiveStatus,
    })
    liveRef.current.start()
    setLiveOn(true)
    setErr(null)
  }

  // sync prompt/strength changes to running loop
  useEffect(() => {
    if (liveRef.current) {
      if (prompt.trim()) liveRef.current.setPrompt(prompt.trim())
      liveRef.current.setStrength(liveStrength)
    }
  }, [prompt, liveStrength])

  const generate = async (promptOverride?: string) => {
    const finalPrompt = (promptOverride ?? prompt).trim()
    if (!finalPrompt || busy) return
    setBusy(true); setErr(null)
    try {
      const r = await fetch('/api/fal/generate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: finalPrompt, size: 'square' }),
        credentials: 'include',   // send the admin session cookie
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) {
        // Map the common failures to actionable messages instead of a raw code.
        if (r.status === 401) throw new Error('Connexion requise : ouvre /admin et connecte-toi, puis configure ta clé fal.ai. (La génération IA est protégée pour éviter l\'usage de ta clé payante par d\'autres.)')
        if (r.status === 403) throw new Error('Requête bloquée (origine). Recharge la page depuis l\'URL officielle.')
        if (r.status === 429) throw new Error(d.error || 'Trop de requêtes — attends une minute.')
        if (r.status === 500 && /clé fal/i.test(d.error || '')) throw new Error('Clé fal.ai non configurée : va sur /admin → Réglages pour l\'ajouter.')
        throw new Error(d.error || `Erreur ${r.status}`)
      }
      setTexture({ url: d.url, prompt: d.prompt, model: d.model, seed: d.seed, generatedAt: Date.now() })
      setPrompt('')
    } catch (e: any) { setErr(e.message) }
    finally { setBusy(false) }
  }

  // Only these organisms actually map a texture onto their material (others
  // are shader-based or line strips and ignore setTexture).
  const TEXTURABLE = new Set(['boids', 'particles', 'cells', 'murmuration'])
  const organismSupportsTexture = TEXTURABLE.has(current.organism.kind)

  const tex = current.visual.texture
  return (
    <div>
      {!organismSupportsTexture && (
        <div style={{ fontSize: 11, color: 'var(--warn, #ffb347)', marginBottom: 8, lineHeight: 1.4, padding: 8, background: 'rgba(255,179,71,0.08)', border: '1px solid rgba(255,179,71,0.3)', borderRadius: 'var(--radius-sm)' }}>
          ⚠️ L'organisme <strong>{current.organism.kind}</strong> n'affiche pas de texture.
          Les textures s'appliquent à : <strong>Boids, Particules, Cellules, Murmuration</strong>.
        </div>
      )}
      {tex && (
        <div style={{ position: 'relative', marginBottom: 10 }}>
          <img src={tex.url} alt="" style={{ width: '100%', borderRadius: 'var(--radius-sm)', display: 'block' }} crossOrigin="anonymous" />
          <button
            className="ghost icon"
            onClick={() => setTexture(null)}
            style={{ position: 'absolute', top: 6, right: 6, background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)' }}
            title="Retirer la texture"
          >
            <X size={14} />
          </button>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 6, fontStyle: 'italic' }}>"{tex.prompt}"</div>
        </div>
      )}
      <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
        <input
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && generate()}
          placeholder="Prompt (anglais conseillé)..."
          disabled={busy}
          style={{ flex: 1, fontSize: 12 }}
        />
        <button className="primary" onClick={() => generate()} disabled={busy || !prompt.trim()}>
          {busy ? <Loader size={12} className="spin" /> : <Sparkles size={12} />}
          {busy ? '...' : 'Générer'}
        </button>
      </div>
      <button
        onClick={() => uploadRef.current?.click()}
        className="ghost"
        style={{ width: '100%', justifyContent: 'center', fontSize: 12, marginBottom: 8 }}
        title="Utiliser une image de ton ordinateur comme texture des agents"
      >
        <ImageIcon size={12} /> Téléverser une image
      </button>
      <input ref={uploadRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={onUploadTexture} />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
        {TEXTURE_PROMPTS.map((p) => (
          <button
            key={p}
            className="ghost"
            onClick={() => generate(p)}
            disabled={busy}
            style={{ fontSize: 10, padding: '3px 7px' }}
            title={p}
          >
            {p.split(',')[0].slice(0, 24)}
          </button>
        ))}
      </div>

      <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--line)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <h3 style={{ margin: 0 }}>🎥 Live img2img webcam</h3>
          {liveOn && (
            <span style={{
              fontSize: 10, padding: '2px 6px', borderRadius: 999,
              background: liveStatus === 'pending' ? 'rgba(255,181,71,0.2)' : liveStatus === 'error' ? 'rgba(255,90,122,0.2)' : 'rgba(0,255,163,0.2)',
              color: liveStatus === 'pending' ? 'var(--warn)' : liveStatus === 'error' ? 'var(--danger)' : 'var(--accent)',
              fontFamily: 'var(--mono)',
            }}>
              {liveStatus}
            </span>
          )}
        </div>
        <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8 }}>
          Ta webcam devient la matière de l'oeuvre — chaque frame est ré-imaginée par SDXL Lightning (~1s).
        </p>
        <button
          className={liveOn ? 'primary' : ''}
          onClick={toggleLive}
          style={{ width: '100%', justifyContent: 'center' }}
        >
          {liveOn ? <VideoOff size={12} /> : <Video size={12} />}
          {liveOn ? 'Arrêter le live img2img' : 'Démarrer le live img2img'}
        </button>
        {liveOn && (
          <div style={{ marginTop: 8 }}>
            <Slider
              label="Strength (transformation)"
              value={liveStrength}
              min={0.3} max={0.9} step={0.05}
              onChange={setLiveStrength}
              format={(x) => x.toFixed(2)}
            />
          </div>
        )}
      </div>

      {err && <div className="form-error" style={{ marginTop: 8 }}>{err}</div>}
    </div>
  )
}

const INTERACTIONS: { v: ObstacleInteraction; label: string; help: string }[] = [
  { v: 'avoid', label: '↻ Éviter', help: 'Les organismes contournent l\'obstacle.' },
  { v: 'attract', label: '⇢ Attirer', help: 'Les organismes sont attirés vers l\'obstacle.' },
  { v: 'bounce', label: '↺ Rebondir', help: 'Les organismes rebondissent sur le bord.' },
  { v: 'kill', label: '✕ Tuer/Respawn', help: 'Les organismes touchés réapparaissent ailleurs.' },
]

function ObstaclesTab() {
  const current = useSceneStore((s) => s.scenes.find((x) => x.id === s.currentId))!
  const add = useSceneStore((s) => s.addObstacle)
  const remove = useSceneStore((s) => s.removeObstacle)
  const update = useSceneStore((s) => s.updateObstacle)
  const obs = current.obstacles ?? []
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [presetMenu, setPresetMenu] = useState(false)

  const applyMusicalPreset = (presetId: string) => {
    const preset = SOUND_PRESETS.find((p) => p.id === presetId)
    if (!preset) return
    soundEngine.ensure()
    const newObstacles = applyPreset(obs, preset)
    newObstacles.forEach((o) => update(o.id, { sound: o.sound }))
    setPresetMenu(false)
  }
  useEffect(() => {
    // expose selection to overlay via a custom event so Stage knows about edit selection
    window.dispatchEvent(new CustomEvent('anima:obstacle-select', { detail: selectedId }))
  }, [selectedId])

  const sel = obs.find((o) => o.id === selectedId) ?? obs[obs.length - 1]
  useEffect(() => { if (!sel && obs.length) setSelectedId(obs[obs.length - 1].id) }, [obs.length])

  return (
    <div className="section">
      <h3><Shapes size={11} style={{ verticalAlign: 'middle', color: 'var(--accent)' }} /> Obstacles physiques</h3>
      <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 10 }}>
        Les organismes interagissent physiquement avec ces zones : éviter, être attirés, rebondir ou disparaître.
      </p>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, marginBottom: 12 }}>
        <button onClick={() => add('circle')} style={{ fontSize: 12, justifyContent: 'center' }}><Circle size={12} /> Cercle</button>
        <button onClick={() => add('polygon')} style={{ fontSize: 12, justifyContent: 'center' }}><Pentagon size={12} /> Polygone</button>
        <button onClick={() => add('hand')} style={{ fontSize: 12, justifyContent: 'center' }}><Hand size={12} /> Main</button>
        <button onClick={() => add('silhouette')} style={{ fontSize: 12, justifyContent: 'center' }}><User size={12} /> Silhouette</button>
        <button onClick={() => add('pose')} style={{ fontSize: 12, justifyContent: 'center', gridColumn: 'span 2' }}><Bone size={12} /> Articulations (pose corps)</button>
        <button onClick={() => add('tracker')} style={{ fontSize: 12, justifyContent: 'center', gridColumn: 'span 2' }}><Pipette size={12} /> Tracker couleur (objet AR)</button>
      </div>

      {obs.length > 0 && (
        <div style={{ position: 'relative', marginBottom: 12 }}>
          <button onClick={() => setPresetMenu((x) => !x)} className="primary" style={{ width: '100%', justifyContent: 'center', fontSize: 12 }}>
            <Wand2 size={12} /> Appliquer un préset musical
          </button>
          {presetMenu && (
            <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, marginTop: 4, background: 'var(--bg-elev)', border: '1px solid var(--line)', borderRadius: 'var(--radius)', padding: 4, zIndex: 50, maxHeight: 280, overflowY: 'auto' }}>
              {SOUND_PRESETS.map((p) => (
                <button key={p.id} onClick={() => applyMusicalPreset(p.id)}
                  style={{ width: '100%', justifyContent: 'flex-start', textAlign: 'left', flexDirection: 'column', alignItems: 'flex-start', gap: 1, padding: '6px 10px', fontSize: 12, marginBottom: 2, border: '1px solid transparent', background: 'transparent' }}>
                  <span><span style={{ marginRight: 6 }}>{p.emoji}</span><strong>{p.name}</strong></span>
                  <span style={{ fontSize: 10, color: 'var(--text-mute)' }}>{p.description}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 12 }}>
        {obs.length === 0 && (
          <p style={{ fontSize: 11, color: 'var(--text-mute)', fontStyle: 'italic' }}>
            Aucun obstacle. Ajoute-en un pour que les organismes commencent à réagir.
          </p>
        )}
        {obs.map((o) => (
          <div
            key={o.id}
            onClick={() => setSelectedId(o.id)}
            style={{
              display: 'flex', alignItems: 'center', gap: 6,
              padding: '6px 8px',
              border: `1px solid ${o.id === selectedId ? 'var(--accent)' : 'var(--line)'}`,
              borderRadius: 'var(--radius-sm)',
              cursor: 'pointer',
              opacity: o.enabled ? 1 : 0.5,
              background: o.id === selectedId ? 'var(--bg-elev-2)' : 'transparent',
            }}
          >
            <button
              className="ghost icon"
              onClick={(e) => { e.stopPropagation(); update(o.id, { enabled: !o.enabled }) }}
              title={o.enabled ? 'Désactiver' : 'Activer'}
              style={{ padding: 2 }}
            >
              {o.enabled ? <Eye size={12} /> : <EyeOff size={12} />}
            </button>
            <span style={{ fontSize: 10, color: 'var(--text-mute)', fontFamily: 'var(--mono)', minWidth: 18 }}>
              {o.kind === 'circle' ? '○' : o.kind === 'polygon' ? '⬠' : o.kind === 'hand' ? '✋' : '👤'}
            </span>
            <input
              value={o.name}
              onChange={(e) => update(o.id, { name: e.target.value })}
              onClick={(e) => e.stopPropagation()}
              style={{ flex: 1, background: 'transparent', border: 'none', padding: 2, fontSize: 12 }}
            />
            <span style={{ fontSize: 10, color: 'var(--text-mute)' }}>{o.interaction}</span>
            <button
              className="ghost icon danger"
              onClick={(e) => { e.stopPropagation(); if (confirm(`Supprimer ${o.name} ?`)) remove(o.id) }}
              style={{ padding: 2 }}
            >
              <Trash2 size={12} />
            </button>
          </div>
        ))}
      </div>

      {sel && (
        <div style={{ padding: 10, background: 'var(--bg)', borderRadius: 'var(--radius-sm)' }}>
          <h3 style={{ marginTop: 0 }}>Configuration : {sel.name}</h3>

          <div className="palette-row">
            <label>Interaction</label>
            <select value={sel.interaction} onChange={(e) => update(sel.id, { interaction: e.target.value as ObstacleInteraction })}>
              {INTERACTIONS.map((it) => <option key={it.v} value={it.v}>{it.label}</option>)}
            </select>
          </div>
          <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 10 }}>
            {INTERACTIONS.find((i) => i.v === sel.interaction)?.help}
          </p>

          <Slider label="Force" value={sel.strength} min={0} max={2} step={0.05} onChange={(x) => update(sel.id, { strength: x })} />
          <Slider label="Marge (douceur)" value={sel.margin} min={0.02} max={0.4} step={0.01} onChange={(x) => update(sel.id, { margin: x })} format={(x) => `${Math.round(x * 100)}%`} />

          {sel.kind === 'circle' && sel.circle && (
            <>
              <h3 style={{ marginTop: 10 }}>Cercle</h3>
              <Slider label="Centre X" value={sel.circle.cx} min={0} max={1} step={0.01} onChange={(x) => update(sel.id, { circle: { ...sel.circle!, cx: x } })} format={(x) => `${Math.round(x * 100)}%`} />
              <Slider label="Centre Y" value={sel.circle.cy} min={0} max={1} step={0.01} onChange={(y) => update(sel.id, { circle: { ...sel.circle!, cy: y } })} format={(y) => `${Math.round(y * 100)}%`} />
              <Slider label="Rayon" value={sel.circle.r} min={0.02} max={0.6} step={0.01} onChange={(r) => update(sel.id, { circle: { ...sel.circle!, r } })} format={(r) => `${Math.round(r * 100)}%`} />
            </>
          )}

          {sel.kind === 'polygon' && sel.polygon && (
            <>
              <h3 style={{ marginTop: 10 }}>Polygone ({sel.polygon.points.length} sommets)</h3>
              <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8 }}>
                Glisse les sommets sur la scène pour ajuster la forme.
              </p>
              <button onClick={() => update(sel.id, { polygon: { points: [...sel.polygon!.points, { x: 0.5, y: 0.5 }] } })} style={{ width: '100%', justifyContent: 'center', fontSize: 12 }}>
                <Plus size={12} /> Ajouter un sommet
              </button>
              {sel.polygon.points.length > 3 && (
                <button onClick={() => update(sel.id, { polygon: { points: sel.polygon!.points.slice(0, -1) } })} style={{ width: '100%', justifyContent: 'center', fontSize: 12, marginTop: 4 }}>
                  <Trash2 size={12} /> Retirer le dernier sommet
                </button>
              )}
            </>
          )}

          {sel.kind === 'hand' && sel.hand && (
            <>
              <h3 style={{ marginTop: 10 }}>Main</h3>
              <div className="palette-row">
                <label>Source</label>
                <select value={sel.hand.source} onChange={(e) => update(sel.id, { hand: { ...sel.hand!, source: e.target.value as any } })}>
                  <option value="palm">Paume</option>
                  <option value="index">Index</option>
                </select>
              </div>
              <Slider label="Rayon" value={sel.hand.radius} min={0.03} max={0.4} step={0.01} onChange={(r) => update(sel.id, { hand: { ...sel.hand!, radius: r } })} format={(r) => `${Math.round(r * 100)}%`} />
              <p style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8 }}>
                ⚠️ Active la caméra dans la TopBar pour activer le tracking de la main.
              </p>
            </>
          )}

          {sel.kind === 'tracker' && sel.tracker && (
            <>
              <h3 style={{ marginTop: 10 }}>Cible couleur</h3>
              <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8 }}>
                Active AR + caméra, puis clique <strong>Pipette</strong> et tape sur l'objet réel dans l'image.
                L'obstacle suivra automatiquement cet objet.
              </p>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 }}>
                <div style={{
                  width: 40, height: 40, borderRadius: 8,
                  background: hsvToCss(sel.tracker.h, sel.tracker.s, sel.tracker.v),
                  border: '2px solid var(--line)',
                  flexShrink: 0,
                }} title="Couleur cible" />
                <button
                  className="primary"
                  onClick={() => window.dispatchEvent(new CustomEvent('anima:pick-color', { detail: sel.id }))}
                  style={{ fontSize: 12, flex: 1, justifyContent: 'center' }}
                >
                  <Pipette size={12} /> Pipette → cliquer sur l'image AR
                </button>
              </div>
              <Slider label="Tolérance match" value={sel.tracker.tolerance} min={0.05} max={0.5} step={0.01}
                onChange={(t) => update(sel.id, { tracker: { ...sel.tracker!, tolerance: t } })}
                format={(t) => `${Math.round(t * 100)}%`}
              />
              <Slider label="Rayon obstacle" value={sel.tracker.radius} min={0.02} max={0.3} step={0.01}
                onChange={(r) => update(sel.id, { tracker: { ...sel.tracker!, radius: r } })}
                format={(r) => `${Math.round(r * 100)}%`}
              />
              <p style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 6 }}>
                Tolérance plus large = match plus généreux (mais risque de bruit). Active une seule pipette à la fois.
              </p>
            </>
          )}
          {sel.kind === 'pose' && sel.pose && (
            <>
              <h3 style={{ marginTop: 10 }}>Articulations actives</h3>
              <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8 }}>
                Coche les joints qui seront des obstacles. Active la caméra + mode AR pour les voir.
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, marginBottom: 10 }}>
                {Object.entries(JOINT_LABELS).map(([idxStr, label]) => {
                  const idx = parseInt(idxStr)
                  const on = sel.pose!.joints.includes(idx)
                  return (
                    <label key={idx} style={{ display: 'flex', gap: 6, fontSize: 11, cursor: 'pointer', userSelect: 'none', padding: '3px 5px', borderRadius: 4, background: on ? 'rgba(0,255,163,0.08)' : 'transparent' }}>
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={(e) => {
                          const next = e.target.checked
                            ? [...sel.pose!.joints, idx]
                            : sel.pose!.joints.filter((j) => j !== idx)
                          update(sel.id, { pose: { ...sel.pose!, joints: next } })
                        }}
                      />
                      <span>{label}</span>
                    </label>
                  )
                })}
              </div>
              <Slider label="Rayon par joint" value={sel.pose.radius} min={0.02} max={0.3} step={0.01}
                onChange={(r) => update(sel.id, { pose: { ...sel.pose!, radius: r } })}
                format={(r) => `${Math.round(r * 100)}%`}
              />
              <p style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 4 }}>
                Chaque joint devient une petite zone {sel.interaction === 'attract' ? 'attractive' : sel.interaction === 'avoid' ? 'd\'évitement' : sel.interaction}.
              </p>
            </>
          )}
          {sel.kind === 'silhouette' && sel.silhouette && (
            <>
              <h3 style={{ marginTop: 10 }}>Silhouette corporelle</h3>
              <label style={{ display: 'flex', gap: 8, cursor: 'pointer', userSelect: 'none', marginBottom: 8 }}>
                <input
                  type="checkbox"
                  checked={sel.silhouette.invert}
                  onChange={(e) => update(sel.id, { silhouette: { ...sel.silhouette!, invert: e.target.checked } })}
                />
                <span>Inverser (l'organisme reste DANS la silhouette)</span>
              </label>
              <label style={{ display: 'flex', gap: 8, cursor: 'pointer', userSelect: 'none', marginBottom: 8 }}>
                <input
                  type="checkbox"
                  checked={sel.silhouette.hideOverlay ?? false}
                  onChange={(e) => update(sel.id, { silhouette: { ...sel.silhouette!, hideOverlay: e.target.checked } })}
                />
                <span>Masquer l'aperçu visuel (l'obstacle reste actif)</span>
              </label>
              {!sel.silhouette.hideOverlay && (
                <Slider
                  label="Opacité de l'aperçu"
                  value={sel.silhouette.overlayOpacity ?? 0.5}
                  min={0} max={1} step={0.05}
                  onChange={(v) => update(sel.id, { silhouette: { ...sel.silhouette!, overlayOpacity: v } })}
                  format={(v) => `${Math.round(v * 100)}%`}
                />
              )}
              <p style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 6, lineHeight: 1.4 }}>
                Segmentation MediaPipe SelfieSegmenter à 10 fps. Active la caméra pour démarrer.
                Combinez avec <strong>kill</strong> : les organismes "disparaissent" derrière toi.
                Réduire l'opacité ou masquer l'aperçu n'affecte pas la physique — uniquement le rendu cyan.
              </p>
            </>
          )}

          <SoundSection obstacleId={sel.id} sound={sel.sound} onChange={(s) => update(sel.id, { sound: s })} />
        </div>
      )}

    </div>
  )
}

const NOTES = [
  { v: 'auto', label: 'Auto (penta)' },
  { v: 48, label: 'C3 (do)' }, { v: 50, label: 'D3 (ré)' }, { v: 52, label: 'E3 (mi)' },
  { v: 55, label: 'G3 (sol)' }, { v: 57, label: 'A3 (la)' },
  { v: 60, label: 'C4 (do)' }, { v: 62, label: 'D4 (ré)' }, { v: 64, label: 'E4 (mi)' },
  { v: 67, label: 'G4 (sol)' }, { v: 69, label: 'A4 (la)' },
  { v: 72, label: 'C5 (do)' }, { v: 76, label: 'E5 (mi)' }, { v: 79, label: 'G5 (sol)' },
]
const WAVEFORMS: { v: Waveform; label: string }[] = [
  { v: 'sine', label: 'Sinus (doux)' },
  { v: 'triangle', label: 'Triangle' },
  { v: 'sawtooth', label: 'Dent (riche)' },
  { v: 'square', label: 'Carré (8-bit)' },
]

function SoundSection({ obstacleId, sound, onChange }: {
  obstacleId: string
  sound: SoundConfig | undefined
  onChange: (s: SoundConfig) => void
}) {
  const [density, setDensity] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setDensity(soundEngine.density(obstacleId)), 100)
    return () => clearInterval(id)
  }, [obstacleId])

  const s = sound ?? { enabled: false, note: 'auto' as const, waveform: 'sine' as Waveform, volume: 0.5, density: true, cutoff: 2000 }

  const toggle = () => {
    if (!s.enabled) soundEngine.ensure()
    onChange({ ...s, enabled: !s.enabled })
  }

  return (
    <>
      <h3 style={{ marginTop: 14, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span><Music2 size={11} style={{ verticalAlign: 'middle', color: 'var(--accent)' }} /> Son</span>
        {s.enabled && (
          <span style={{ fontSize: 10, color: 'var(--text-mute)', fontFamily: 'var(--mono)' }}>
            densité: {(density * 100).toFixed(0)}%
          </span>
        )}
      </h3>
      <label style={{ display: 'flex', gap: 8, cursor: 'pointer', userSelect: 'none', marginBottom: 10 }}>
        <input type="checkbox" checked={s.enabled} onChange={toggle} />
        <span>Sonifier cet obstacle</span>
      </label>
      {s.enabled && (
        <>
          <div className="palette-row">
            <label>Mode</label>
            <select
              value={s.density === false ? 'drone' : 'density'}
              onChange={(e) => onChange({ ...s, density: e.target.value === 'density' })}
              title="Drone = note continue. Densité = volume modulé par le nombre d'agents dans l'obstacle."
            >
              <option value="drone">🎵 Drone (continu)</option>
              <option value="density">🔊 Densité (modulé par les agents)</option>
            </select>
          </div>
          <div className="palette-row">
            <label>Note</label>
            <select value={String(s.note)} onChange={(e) => onChange({ ...s, note: e.target.value === 'auto' ? 'auto' : parseInt(e.target.value) })}>
              {NOTES.map((n) => <option key={String(n.v)} value={String(n.v)}>{n.label}</option>)}
            </select>
          </div>
          <div className="palette-row">
            <label>Waveform</label>
            <select value={s.waveform} onChange={(e) => onChange({ ...s, waveform: e.target.value as Waveform })}>
              {WAVEFORMS.map((w) => <option key={w.v} value={w.v}>{w.label}</option>)}
            </select>
          </div>
          <Slider label="Volume" value={s.volume} min={0} max={1} step={0.01} onChange={(v) => onChange({ ...s, volume: v })} format={(v) => `${Math.round(v * 100)}%`} />
          <Slider label="Cutoff filtre" value={s.cutoff} min={200} max={8000} step={50} onChange={(v) => onChange({ ...s, cutoff: v })} format={(v) => `${Math.round(v)}Hz`} />
          <Slider label="Réactivité au mic" value={s.audioReactivity ?? 0} min={0} max={1} step={0.05} onChange={(v) => onChange({ ...s, audioReactivity: v })} format={(v) => `${Math.round(v * 100)}%`} />
          <div style={{ background: 'var(--bg-elev-2)', height: 4, borderRadius: 2, overflow: 'hidden', marginTop: 8 }}>
            <div style={{ width: `${density * 100}%`, height: '100%', background: 'linear-gradient(90deg, var(--accent), var(--accent-3))', transition: 'width 80ms linear' }} />
          </div>
          <p style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.4 }}>
            {s.density === false
              ? "Mode drone : note continue au volume configuré, indépendamment des agents."
              : "Mode densité : la note monte avec le nombre d'agents qui traversent l'obstacle (avec un seuil minimum audible)."}
          </p>
        </>
      )}
    </>
  )
}

const PATTERNS: { value: TestPattern; label: string }[] = [
  { value: 'none', label: 'Aucun' },
  { value: 'grid', label: 'Grille' },
  { value: 'white', label: 'Blanc' },
  { value: 'black', label: 'Noir' },
  { value: 'colorbars', label: 'Barres' },
  { value: 'crosshair', label: 'Mire' },
  { value: 'gradient', label: 'Dégradé' },
]

function MappingTab() {
  const current = useSceneStore((s) => s.scenes.find((x) => x.id === s.currentId))!
  const update = useSceneStore((s) => s.updateMapping)
  const addShape = useSceneStore((s) => s.addMappingShape)
  const addShapes = useSceneStore((s) => s.addMappingShapes)
  const removeShape = useSceneStore((s) => s.removeMappingShape)
  const updateShape = useSceneStore((s) => s.updateMappingShape)
  const reorderShape = useSceneStore((s) => s.reorderMappingShape)
  const selectShape = useSceneStore((s) => s.selectMappingShape)
  const setTestPattern = useSceneStore((s) => s.setTestPattern)
  const m = current.mapping
  const shapes = m.shapes ?? []
  const selectedIdx = m.selectedShape ?? 0
  const selectedShape = shapes[selectedIdx]
  const svgInputRef = useRef<HTMLInputElement>(null)

  const onImportSVG = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    if (!f) return
    try {
      const imported = await importSVG(f)
      if (imported.length === 0) { alert('Aucune forme exploitable dans ce SVG'); return }
      const offset = (shapes.length)
      const newShapes = imported.map((s, i) => {
        const base = defaultShape(offset + i, 'polygon')
        return { ...base, name: s.name, points: s.points }
      })
      addShapes(newShapes)
    } catch (err: any) {
      alert('Import SVG échec : ' + (err?.message ?? err))
    }
    e.target.value = ''
  }

  return (
    <div className="section">
      <h3>Projection</h3>
      <label style={{ display: 'flex', gap: 8, cursor: 'pointer', userSelect: 'none', marginBottom: 8 }}>
        <input
          type="checkbox"
          checked={m.enabled}
          onChange={(e) => update({ enabled: e.target.checked })}
        />
        <span>Projeter dans des zones</span>
      </label>
      <h3 style={{ marginTop: 6 }}>🎯 Mire de calibration</h3>
      <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8 }}>
        Affiche une mire à la place du rendu — aligne ton projecteur sur la surface.
      </p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 4 }}>
        {PATTERNS.map((p) => (
          <button
            key={p.value}
            className={(m.testPattern ?? 'none') === p.value ? 'primary' : ''}
            onClick={() => setTestPattern(p.value)}
            style={{ fontSize: 11, padding: '5px 4px', justifyContent: 'center' }}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div style={{ height: 12 }} />
      {m.enabled && (
        <div style={{ background: 'var(--bg)', padding: 8, borderRadius: 'var(--radius-sm)', border: '1px solid var(--line)', marginBottom: 12 }}>
          <div style={{ fontSize: 10, color: 'var(--text-mute)', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6 }}>🪞 AR + Zones</div>
          <label style={{ display: 'flex', gap: 8, cursor: 'pointer', userSelect: 'none', marginBottom: 6, fontSize: 12 }}>
            <input
              type="checkbox"
              checked={m.showOrganismBg !== false}
              onChange={(e) => update({ showOrganismBg: e.target.checked })}
            />
            <span><strong>Organisme en fond (derrière les zones)</strong></span>
          </label>
          <p style={{ fontSize: 10, color: 'var(--text-mute)', marginBottom: 8, marginLeft: 22, lineHeight: 1.4 }}>
            Les zones (webcam / vidéo / image) se superposent sur l'organisme vivant.
            Décoche pour un <em>fond noir</em> (mapping vidéoprojecteur : seules les zones s'allument).
          </p>
          <label style={{ display: 'flex', gap: 8, cursor: 'pointer', userSelect: 'none', marginBottom: 6, fontSize: 12 }}>
            <input
              type="checkbox"
              checked={m.arClipToZones ?? false}
              onChange={(e) => update({ arClipToZones: e.target.checked })}
            />
            <span><strong>AR seulement dans les zones</strong></span>
          </label>
          <p style={{ fontSize: 10, color: 'var(--text-mute)', marginBottom: 8, marginLeft: 22, lineHeight: 1.4 }}>
            Cache l'image webcam plein écran — elle n'apparaît plus que dans les zones avec contenu <em>Webcam</em>.
            Le reste = fond noir / transparent / organismes selon les autres zones.
          </p>
          <label style={{ display: 'flex', gap: 8, cursor: 'pointer', userSelect: 'none', marginBottom: 6, fontSize: 12 }}>
            <input
              type="checkbox"
              checked={m.arMaskBody ?? false}
              onChange={(e) => update({ arMaskBody: e.target.checked })}
            />
            <span><strong>Masquer l'environnement (corps uniquement)</strong></span>
          </label>
          <p style={{ fontSize: 10, color: 'var(--text-mute)', marginLeft: 22, lineHeight: 1.4 }}>
            Toute zone <em>Webcam</em> ne montre que ton corps (via SelfieSegmenter), pas la pièce derrière.
            Les obstacles <em>silhouette / pose / tracker</em> restent actifs pour l'interaction.
          </p>
        </div>
      )}

      <h3 style={{ marginTop: 10 }}>Zones</h3>
      <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8 }}>
        Chaque zone projette une portion du rendu sur un quadrilatère de la sortie.
        {shapes.length > 1 && <> Réordonne comme des calques avec <ChevronUp size={10} style={{ verticalAlign: 'middle' }} />/<ChevronDown size={10} style={{ verticalAlign: 'middle' }} /> — <b>le bas de la liste passe au-dessus</b>.</>}
      </p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 8 }}>
        {shapes.length === 0 && (
          <p style={{ fontSize: 11, color: 'var(--text-mute)', fontStyle: 'italic' }}>
            Aucune zone — comportement par défaut : plein cadre identique.
          </p>
        )}
        {shapes.map((sh, i) => (
          <div
            key={sh.id}
            onClick={() => selectShape(i)}
            style={{
              display: 'flex', alignItems: 'center', gap: 6,
              padding: '6px 8px',
              border: `1px solid ${i === selectedIdx ? 'var(--accent)' : 'var(--line)'}`,
              borderRadius: 'var(--radius-sm)',
              cursor: 'pointer',
              opacity: sh.enabled ? 1 : 0.5,
              background: i === selectedIdx ? 'var(--bg-elev-2)' : 'transparent',
            }}
          >
            <button
              className="ghost icon"
              onClick={(e) => { e.stopPropagation(); updateShape(sh.id, { enabled: !sh.enabled }) }}
              title={sh.enabled ? 'Masquer' : 'Afficher'}
              style={{ padding: 2 }}
            >
              {sh.enabled ? <Eye size={12} /> : <EyeOff size={12} />}
            </button>
            <input
              value={sh.name}
              onChange={(e) => updateShape(sh.id, { name: e.target.value })}
              onClick={(e) => e.stopPropagation()}
              style={{ flex: 1, background: 'transparent', border: 'none', padding: 2, fontSize: 12 }}
            />
            <button
              className="ghost icon"
              onClick={(e) => { e.stopPropagation(); reorderShape(sh.id, -1) }}
              disabled={i === 0}
              title="Monter (passe dessous)"
              style={{ padding: 2, opacity: i === 0 ? 0.25 : 1 }}
            >
              <ChevronUp size={12} />
            </button>
            <button
              className="ghost icon"
              onClick={(e) => { e.stopPropagation(); reorderShape(sh.id, 1) }}
              disabled={i === shapes.length - 1}
              title="Descendre (passe au-dessus)"
              style={{ padding: 2, opacity: i === shapes.length - 1 ? 0.25 : 1 }}
            >
              <ChevronDown size={12} />
            </button>
            <button
              className="ghost icon danger"
              onClick={(e) => { e.stopPropagation(); if (confirm(`Supprimer ${sh.name} ?`)) removeShape(sh.id) }}
              style={{ padding: 2 }}
            >
              <Trash2 size={12} />
            </button>
          </div>
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 4 }}>
        <button onClick={() => addShape('quad')} style={{ justifyContent: 'center', fontSize: 12 }}>
          <Plus size={12} /> Quad
        </button>
        <button onClick={() => addShape('polygon')} style={{ justifyContent: 'center', fontSize: 12 }}>
          <Pentagon size={12} /> Polygone
        </button>
        <button onClick={() => addShape('mesh')} style={{ justifyContent: 'center', fontSize: 12 }} title="Grille de warp — surfaces courbes (dômes, cylindres, angles)">
          <Plus size={12} /> Grille
        </button>
      </div>
      <button
        onClick={() => {
          // One-click chroma-key zone : full-frame, no drawing → pick a color and
          // the content is projected automatically wherever that color appears.
          const base = defaultShape(shapes.length, 'quad')
          const shape = {
            ...base,
            name: `Chroma ${shapes.length + 1}`,
            corners: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }],
            chromaKey: { h: 0, s: 0, v: 1, tolerance: 0.2, feather: 0.08, invert: false },
            content: { type: 'organism', opacity: 1 },
          } as any
          addShapes([shape])
          selectShape(shapes.length)
          // open the pipette right away so the user just clicks the object
          setTimeout(() => window.dispatchEvent(new CustomEvent('anima:pick-color', { detail: `shape:${shape.id}` })), 120)
        }}
        style={{ width: '100%', justifyContent: 'center', fontSize: 12, marginTop: 4, background: 'var(--bg-elev-2)', border: '1px solid var(--accent)' }}
        title="Crée une zone plein-cadre masquée par une couleur — pas besoin de dessiner. Clique puis choisis la couleur à la pipette."
      >
        🟢 Zone chroma-key (choisir une couleur — auto)
      </button>
      {(() => {
        // Subdivision stepper for the selected mesh zone
        const sel = shapes[current.mapping.selectedShape ?? 0]
        if (!sel || sel.kind !== 'mesh' || !sel.mesh) return null
        const g = sel.mesh
        const resize = (cols: number, rows: number) => {
          cols = Math.max(1, Math.min(12, cols)); rows = Math.max(1, Math.min(12, rows))
          // Resample the grid to the new resolution by bilinear-interpolating the
          // current control points, so a re-subdivide keeps the current warp shape.
          const at = (c: number, r: number) => {
            const fx = (c / cols) * g.cols, fy = (r / rows) * g.rows
            const x0 = Math.min(g.cols, Math.floor(fx)), y0 = Math.min(g.rows, Math.floor(fy))
            const x1 = Math.min(g.cols, x0 + 1), y1 = Math.min(g.rows, y0 + 1)
            const tx = fx - x0, ty = fy - y0
            const P = (cc: number, rr: number) => g.points[rr * (g.cols + 1) + cc] ?? { x: 0, y: 0 }
            const a = P(x0, y0), b = P(x1, y0), c2 = P(x0, y1), d = P(x1, y1)
            return {
              x: (a.x * (1 - tx) + b.x * tx) * (1 - ty) + (c2.x * (1 - tx) + d.x * tx) * ty,
              y: (a.y * (1 - tx) + b.y * tx) * (1 - ty) + (c2.y * (1 - tx) + d.y * tx) * ty,
            }
          }
          const points = []
          for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) points.push(at(c, r))
          updateShape(sel.id, { mesh: { cols, rows, points } })
        }
        return (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6, fontSize: 12, color: 'var(--text-dim)' }}>
            <span>Subdivisions</span>
            <span>colonnes</span>
            <button onClick={() => resize(g.cols - 1, g.rows)} style={{ padding: '2px 8px' }}>−</button>
            <span style={{ minWidth: 16, textAlign: 'center' }}>{g.cols}</span>
            <button onClick={() => resize(g.cols + 1, g.rows)} style={{ padding: '2px 8px' }}>+</button>
            <span>lignes</span>
            <button onClick={() => resize(g.cols, g.rows - 1)} style={{ padding: '2px 8px' }}>−</button>
            <span style={{ minWidth: 16, textAlign: 'center' }}>{g.rows}</span>
            <button onClick={() => resize(g.cols, g.rows + 1)} style={{ padding: '2px 8px' }}>+</button>
          </div>
        )
      })()}
      {(() => {
        // Zone scaling (#3) + "zone is an obstacle" (#2)
        const sel = shapes[current.mapping.selectedShape ?? 0]
        if (!sel) return null
        const scaleZone = (f: number) => {
          const sc = (pts: { x: number; y: number }[]) => {
            const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length
            const cy = pts.reduce((a, p) => a + p.y, 0) / pts.length
            return pts.map((p) => ({ x: cx + (p.x - cx) * f, y: cy + (p.y - cy) * f }))
          }
          if (sel.kind === 'polygon' && sel.points) updateShape(sel.id, { points: sc(sel.points) })
          else if (sel.kind === 'mesh' && sel.mesh) updateShape(sel.id, { mesh: { ...sel.mesh, points: sc(sel.mesh.points) } })
          else updateShape(sel.id, { corners: sc(sel.corners) as any })
        }
        const ob = (sel as any).obstacle as { interaction: string; strength: number; margin: number } | undefined
        return (
          <div style={{ marginTop: 8, padding: 6, background: 'var(--bg-elev-2)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--line)' }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12, color: 'var(--text-dim)' }}>
              <span>Taille de la zone</span>
              <button onClick={() => scaleZone(0.9)} style={{ padding: '2px 10px' }} title="Réduire">−</button>
              <button onClick={() => scaleZone(1.111)} style={{ padding: '2px 10px' }} title="Agrandir">+</button>
            </div>
            <label style={{ display: 'flex', gap: 6, fontSize: 12, cursor: 'pointer', alignItems: 'center', marginTop: 8 }}>
              <input type="checkbox" checked={!!ob}
                onChange={(e) => updateShape(sel.id, { obstacle: e.target.checked ? { interaction: 'avoid', strength: 1, margin: 0.08 } : undefined } as any)} />
              🧱 Cette zone est un obstacle (les organismes réagissent à son contour)
            </label>
            {ob && (
              <>
                <select value={ob.interaction} onChange={(e) => updateShape(sel.id, { obstacle: { ...ob, interaction: e.target.value } } as any)}
                  style={{ width: '100%', fontSize: 12, marginTop: 4 }}>
                  <option value="avoid">↺ Éviter (contourner)</option>
                  <option value="attract">➘ Attirer (aspirer)</option>
                  <option value="bounce">⤾ Rebondir</option>
                  <option value="kill">✕ Disparaître (kill)</option>
                </select>
                <Slider label="Force" value={ob.strength} min={0} max={2} step={0.05} onChange={(x) => updateShape(sel.id, { obstacle: { ...ob, strength: x } } as any)} />
                <Slider label="Marge" value={ob.margin} min={0.02} max={0.4} step={0.01} onChange={(x) => updateShape(sel.id, { obstacle: { ...ob, margin: x } } as any)} format={(x) => `${Math.round(x * 100)}%`} />
              </>
            )}
          </div>
        )
      })()}
      {(() => {
        // Chroma-key (green screen) : the zone's content shows only where the live
        // webcam matches the picked color → it sticks to & follows a colored object.
        const sel = shapes[current.mapping.selectedShape ?? 0]
        if (!sel) return null
        const ck = (sel as any).chromaKey as { h: number; s: number; v: number; tolerance: number; feather: number; invert?: boolean } | undefined
        return (
          <div style={{ marginTop: 8, padding: 6, background: 'var(--bg-elev-2)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--line)' }}>
            <label style={{ display: 'flex', gap: 6, fontSize: 12, cursor: 'pointer', alignItems: 'center' }}>
              <input type="checkbox" checked={!!ck}
                onChange={(e) => updateShape(sel.id, { chromaKey: e.target.checked ? { h: 0, s: 0, v: 1, tolerance: 0.25, feather: 0.08, invert: false } : undefined } as any)} />
              🟢 Chroma-key couleur (green screen)
            </label>
            {ck && (
              <>
                <p style={{ fontSize: 11, color: 'var(--text-mute)', margin: '4px 0', lineHeight: 1.5 }}>
                  Active la <strong>caméra</strong>, puis <strong>Pipette</strong> → clique sur l'objet (ex. t-shirt blanc).
                  Le contenu de la zone n'apparaît que sur cette couleur et suit l'objet au pixel près.
                </p>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <div style={{ width: 22, height: 22, borderRadius: 4, border: '1px solid var(--line)', background: hsvToCss(ck.h, ck.s, ck.v) }} />
                  <button onClick={() => window.dispatchEvent(new CustomEvent('anima:pick-color', { detail: `shape:${sel.id}` }))}
                    style={{ fontSize: 11, flex: 1, justifyContent: 'center' }}>
                    <Pipette size={12} /> Pipette → cliquer sur l'objet
                  </button>
                </div>
                <Slider label="Tolérance" value={ck.tolerance} min={0.05} max={0.6} step={0.01}
                  onChange={(t) => updateShape(sel.id, { chromaKey: { ...ck, tolerance: t } } as any)} />
                <Slider label="Contour (feather)" value={ck.feather} min={0} max={0.3} step={0.01}
                  onChange={(f) => updateShape(sel.id, { chromaKey: { ...ck, feather: f } } as any)} />
                <label style={{ display: 'flex', gap: 6, fontSize: 11, marginTop: 4, cursor: 'pointer' }}>
                  <input type="checkbox" checked={!!ck.invert}
                    onChange={(e) => updateShape(sel.id, { chromaKey: { ...ck, invert: e.target.checked } } as any)} />
                  Inverser (partout SAUF la couleur)
                </label>
              </>
            )}
          </div>
        )
      })()}
      <button onClick={() => svgInputRef.current?.click()} style={{ width: '100%', justifyContent: 'center', fontSize: 12, marginTop: 4 }}>
        <Download size={12} style={{ transform: 'rotate(180deg)' }} /> Importer SVG (paths / polygones)
      </button>
      <input ref={svgInputRef} type="file" accept=".svg,image/svg+xml" style={{ display: 'none' }} onChange={onImportSVG} />
      <details style={{ marginTop: 6, fontSize: 12 }}>
        <summary style={{ cursor: 'pointer', padding: '4px 0', color: 'var(--text-dim)' }}>📐 Modèles de forme</summary>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 3, marginTop: 4 }}>
          {SHAPE_TEMPLATES.map((t) => (
            <button
              key={t.id}
              onClick={() => {
                const base = defaultShape(shapes.length, 'polygon')
                addShapes([{ ...base, name: t.name, points: t.points }])
              }}
              style={{ fontSize: 11, justifyContent: 'flex-start', padding: '4px 6px' }}
              title={t.name}
            >
              <span style={{ marginRight: 4 }}>{t.emoji}</span>{t.name.split(' ')[0]}
            </button>
          ))}
        </div>
      </details>

      {selectedShape && (
        <div style={{ marginTop: 12, padding: 10, background: 'var(--bg)', borderRadius: 'var(--radius-sm)' }}>
          <ShapeContentEditor shape={selectedShape} update={(p) => updateShape(selectedShape.id, p)} />
          {selectedShape.kind === 'polygon' && (
            <>
              <h3 style={{ marginTop: 14 }}>✨ Lissage (Catmull-Rom)</h3>
              <Slider
                label="Courbure"
                value={selectedShape.smooth ?? 0}
                min={0} max={1} step={0.05}
                onChange={(v) => updateShape(selectedShape.id, { smooth: v })}
                format={(v) => v === 0 ? 'angulaire' : `${Math.round(v * 100)}%`}
              />
              <Slider
                label="Rotation"
                value={selectedShape.rotation ?? 0}
                min={-Math.PI} max={Math.PI} step={0.05}
                onChange={(v) => updateShape(selectedShape.id, { rotation: v })}
                format={(v) => `${Math.round(v * 180 / Math.PI)}°`}
              />
              <button
                onClick={() => updateShape(selectedShape.id, { rotation: 0 })}
                style={{ width: '100%', justifyContent: 'center', fontSize: 11, marginTop: 4 }}
              >
                Réinitialiser rotation
              </button>
            </>
          )}
          <h3 style={{ marginTop: 14 }}><Crop size={11} style={{ verticalAlign: 'middle' }} /> Source (% du rendu)</h3>
          <Slider label="X" value={selectedShape.source.x} min={0} max={1} step={0.01} onChange={(x) => updateShape(selectedShape.id, { source: { ...selectedShape.source, x } })} format={(x) => `${Math.round(x * 100)}%`} />
          <Slider label="Y" value={selectedShape.source.y} min={0} max={1} step={0.01} onChange={(y) => updateShape(selectedShape.id, { source: { ...selectedShape.source, y } })} format={(y) => `${Math.round(y * 100)}%`} />
          <Slider label="Largeur" value={selectedShape.source.w} min={0.05} max={1} step={0.01} onChange={(w) => updateShape(selectedShape.id, { source: { ...selectedShape.source, w } })} format={(w) => `${Math.round(w * 100)}%`} />
          <Slider label="Hauteur" value={selectedShape.source.h} min={0.05} max={1} step={0.01} onChange={(h) => updateShape(selectedShape.id, { source: { ...selectedShape.source, h } })} format={(h) => `${Math.round(h * 100)}%`} />
          <button onClick={() => updateShape(selectedShape.id, { corners: [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 }, { x: 0.9, y: 0.9 }, { x: 0.1, y: 0.9 }] })} style={{ width: '100%', justifyContent: 'center', fontSize: 12 }}>
            Réinitialiser les coins
          </button>
        </div>
      )}

      <h3 style={{ marginTop: 14 }}>Fondu des bords (plusieurs projecteurs)</h3>
      <Slider label="Gauche" value={m.edgeBlend.left} min={0} max={0.4} step={0.01} onChange={(x) => update({ edgeBlend: { ...m.edgeBlend, left: x } })} />
      <Slider label="Droite" value={m.edgeBlend.right} min={0} max={0.4} step={0.01} onChange={(x) => update({ edgeBlend: { ...m.edgeBlend, right: x } })} />
      <Slider label="Haut" value={m.edgeBlend.top} min={0} max={0.4} step={0.01} onChange={(x) => update({ edgeBlend: { ...m.edgeBlend, top: x } })} />
      <Slider label="Bas" value={m.edgeBlend.bottom} min={0} max={0.4} step={0.01} onChange={(x) => update({ edgeBlend: { ...m.edgeBlend, bottom: x } })} />
      <Slider label="Gamma" value={m.edgeBlend.gamma} min={1} max={4} step={0.1} onChange={(x) => update({ edgeBlend: { ...m.edgeBlend, gamma: x } })} />

      <h3 style={{ marginTop: 14 }}>📍 Profils de calibration (sites)</h3>
      <CalibrationProfiles />
    </div>
  )
}

function WebcamZoneStatus() {
  const [cameraOn, setCameraOn] = useState<boolean>(!!(window as any).__animaCameraOn)
  const [arOn, setArOn] = useState<boolean>(!!(window as any).__animaArOn)
  useEffect(() => {
    const onCam = (e: Event) => setCameraOn(!!(e as CustomEvent<boolean>).detail)
    const onAr = (e: Event) => setArOn(!!(e as CustomEvent<boolean>).detail)
    window.addEventListener('anima:camera-state', onCam)
    window.addEventListener('anima:ar-state', onAr)
    return () => {
      window.removeEventListener('anima:camera-state', onCam)
      window.removeEventListener('anima:ar-state', onAr)
    }
  }, [])
  return (
    <div style={{ marginBottom: 8, padding: 8, background: cameraOn ? 'rgba(0,255,163,0.08)' : 'rgba(255,180,0,0.10)', border: `1px solid ${cameraOn ? 'rgba(0,255,163,0.3)' : 'rgba(255,180,0,0.3)'}`, borderRadius: 'var(--radius-sm)' }}>
      <p style={{ fontSize: 11, color: cameraOn ? 'var(--accent)' : '#ffb400', margin: 0, marginBottom: 6 }}>
        {cameraOn
          ? `✓ Caméra active${arOn ? ' · AR ON' : ''} — la zone affiche le flux webcam en direct`
          : '⚠ Caméra inactive — la zone est vide sans flux'}
      </p>
      {!cameraOn && (
        <button
          onClick={() => window.dispatchEvent(new Event('anima:request-camera'))}
          className="primary"
          style={{ width: '100%', justifyContent: 'center', fontSize: 12 }}
        >
          📹 Démarrer la caméra
        </button>
      )}
    </div>
  )
}

function ShapeContentEditor({ shape, update }: { shape: import('../types/scene').MappingShape; update: (p: Partial<import('../types/scene').MappingShape>) => void }) {
  const content = shape.content ?? { type: 'organism' as const, opacity: 1 }
  const fileRef = useRef<HTMLInputElement>(null)

  const setType = (type: 'organism' | 'video' | 'image' | 'webcam') => {
    if (type === 'organism') {
      // Keep organismKind/Values so user can toggle back without losing dedicated organism config
      update({ content: { ...content, type, opacity: content.opacity ?? 1 } })
    } else if (type === 'webcam') {
      // Strip organism-only fields, also strip src/label (irrelevant for webcam)
      update({ content: { type, opacity: content.opacity ?? 1 } })
    } else {
      // video or image — strip organism fields. Preserve src/label only if same type (no-op click).
      const sameType = content.type === type
      update({ content: { type, src: sameType ? content.src : undefined, label: sameType ? content.label : undefined, opacity: content.opacity ?? 1 } })
      // Auto-open the file picker on a fresh switch so the user immediately sees the dialog.
      if (!sameType) setTimeout(() => fileRef.current?.click(), 0)
    }
  }
  const setZoneOrganism = (kind: 'scene' | OrganismKind) => {
    if (kind === 'scene') {
      const next = { ...content }
      delete next.organismKind
      delete next.organismValues
      update({ content: next })
    } else {
      // Seed this zone's own values from the species preset. Values of the PREVIOUS species
      // are dropped — their keys don't apply to the new one. (Presets carry the string fields
      // like formula/preset/rule that ORGANISM_DEFAULTS omits, so prefer them.)
      const values = { ...(ORGANISM_PRESETS[kind] ?? ORGANISM_DEFAULTS[kind]) }
      update({ content: { ...content, type: 'organism', organismKind: kind, organismValues: values } })
    }
  }
  // This zone's dedicated-organism values + a partial patcher, mirroring the scene organism's
  // `patchOrganismValues`. The Engine already reads content.organismValues and pushes them to
  // the live instance via updateParams() — no rebuild, so sliders respond immediately.
  const zoneValues = (content.organismKind
    ? content.organismValues ?? ORGANISM_PRESETS[content.organismKind] ?? ORGANISM_DEFAULTS[content.organismKind] ?? {}
    : {}) as Record<string, number>
  const patchZoneValues = (patch: Record<string, number>) => {
    update({ content: { ...content, organismValues: { ...zoneValues, ...patch } } })
  }

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    if (!f) return
    const url = URL.createObjectURL(f)
    update({ content: { ...content, src: url, label: f.name } })
    e.target.value = ''
  }

  return (
    <>
      <h3 style={{ marginTop: 0 }}>📺 Contenu de {shape.name}</h3>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, marginBottom: 8 }}>
        <button className={content.type === 'organism' ? 'primary' : ''} onClick={() => setType('organism')} style={{ fontSize: 11, justifyContent: 'center' }}>
          <Bug size={11} /> Organisme
        </button>
        <button className={content.type === 'video' ? 'primary' : ''} onClick={() => setType('video')} style={{ fontSize: 11, justifyContent: 'center' }}>
          <Film size={11} /> Vidéo
        </button>
        <button className={content.type === 'image' ? 'primary' : ''} onClick={() => setType('image')} style={{ fontSize: 11, justifyContent: 'center' }}>
          <ImageIcon size={11} /> Image
        </button>
        <button className={content.type === 'webcam' ? 'primary' : ''} onClick={() => setType('webcam')} style={{ fontSize: 11, justifyContent: 'center' }}>
          <CameraIcon size={11} /> Webcam
        </button>
      </div>
      {(content.type === 'video' || content.type === 'image') && (
        <div style={{ marginBottom: 8 }}>
          <button
            onClick={() => fileRef.current?.click()}
            className={content.src ? 'primary' : ''}
            style={{ width: '100%', justifyContent: 'center', fontSize: 12 }}
          >
            <FolderOpen size={12} /> {content.label ?? `Choisir un ${content.type === 'video' ? 'fichier vidéo' : 'image'}…`}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept={content.type === 'video' ? 'video/*' : 'image/*'}
            style={{ display: 'none' }}
            onChange={onFile}
          />
          {content.src && (
            <div style={{ display: 'flex', gap: 4, marginTop: 4 }}>
              <button
                onClick={() => update({ content: { ...content, src: undefined, label: undefined } })}
                className="ghost"
                style={{ flex: 1, fontSize: 11, justifyContent: 'center' }}
              >
                🗑 Retirer
              </button>
            </div>
          )}
          <p style={{ fontSize: 10, color: 'var(--text-mute)', marginTop: 4 }}>
            {content.src ? '✓ Chargé : ' + (content.label ?? 'fichier') : '⚠ Choisis un fichier pour activer la zone.'} <br />
            <span style={{ opacity: 0.7 }}>(Fichier local — perdu au rechargement)</span>
          </p>
        </div>
      )}
      {content.type === 'webcam' && <WebcamZoneStatus />}
      {(content.type === 'video' || content.type === 'image' || content.type === 'webcam') && (
        <div style={{ display: 'flex', gap: 12, marginBottom: 10, fontSize: 12 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }} title="Retourner le contenu de haut en bas">
            <input type="checkbox" checked={content.flipV ?? false}
              onChange={(e) => update({ content: { ...content, flipV: e.target.checked } })} />
            ↕ Retourner vertical
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }} title="Effet miroir gauche-droite">
            <input type="checkbox" checked={content.flipH ?? false}
              onChange={(e) => update({ content: { ...content, flipH: e.target.checked } })} />
            ↔ Miroir
          </label>
        </div>
      )}
      {content.type === 'organism' && (
        <div style={{ marginBottom: 10, padding: 8, background: 'var(--bg-elev-2)', borderRadius: 'var(--radius-sm)' }}>
          <div style={{ fontSize: 10, color: 'var(--text-mute)', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 5 }}>Organisme de cette zone</div>
          <select
            value={content.organismKind ?? 'scene'}
            onChange={(e) => setZoneOrganism(e.target.value as 'scene' | OrganismKind)}
            style={{ width: '100%', fontSize: 12 }}
          >
            <option value="scene">▦ Organisme de la scène (partagé)</option>
            <option value="boids">🐦 Boids (instance dédiée)</option>
            <option value="particles">✨ Particules (instance dédiée)</option>
            <option value="tendrils">🌿 Tendrils (instance dédiée)</option>
            <option value="cells">🧫 Cellules (instance dédiée)</option>
            <option value="worms">🐍 Worms (instance dédiée)</option>
            <option value="spores">🌸 Spores (instance dédiée)</option>
            <option value="psychedelic">🌀 Psychédélique (instance dédiée)</option>
            <option value="mandala">🪷 Mandala (instance dédiée)</option>
            <option value="fractal">🌌 Fractale (instance dédiée)</option>
            <option value="mathcurve">📐 Courbe math (instance dédiée)</option>
            <option value="reactiondiffusion">🪸 Réaction-Diffusion (instance dédiée)</option>
            <option value="cellularautomata">⬛ Automate cellulaire (instance dédiée)</option>
            <option value="hilbert">🌀 Courbe de Hilbert (instance dédiée)</option>
            <option value="menger">🧊 Éponge de Menger (instance dédiée)</option>
            <option value="supershape3d">🌐 SuperShape 3D (instance dédiée)</option>
            <option value="swarm3d">🐝 Essaim 3D (instance dédiée)</option>
            <option value="crystal">💎 Cristal (instance dédiée)</option>
            <option value="murmuration">🦅 Murmuration (instance dédiée)</option>
          </select>
          <p style={{ fontSize: 10, color: 'var(--text-mute)', marginTop: 5, lineHeight: 1.4 }}>
            <strong>Partagé</strong> : la zone affiche l'organisme principal de la scène.<br />
            <strong>Dédié</strong> : cette zone simule SON propre organisme, réglable ci-dessous et indépendant des autres zones.
          </p>
          {content.organismKind && (
            <div style={{ marginTop: 10, borderTop: '1px solid var(--border)', paddingTop: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                <div style={{ fontSize: 10, color: 'var(--text-mute)', textTransform: 'uppercase', letterSpacing: 1 }}>Paramètres de cette zone</div>
                <button
                  onClick={() => update({ content: { ...content, organismValues: { ...(ORGANISM_PRESETS[content.organismKind!] ?? ORGANISM_DEFAULTS[content.organismKind!]) } } })}
                  style={{ fontSize: 10, padding: '2px 6px' }}
                  title="Rétablit les paramètres par défaut de cette espèce pour cette zone"
                >
                  ↺ Défauts
                </button>
              </div>
              <OrganismValues kind={content.organismKind} v={zoneValues} patchValues={patchZoneValues} />
            </div>
          )}
        </div>
      )}
      <Slider
        label="Opacité"
        value={content.opacity ?? 1}
        min={0} max={1} step={0.05}
        onChange={(v) => update({ content: { ...content, opacity: v } })}
        format={(v) => `${Math.round(v * 100)}%`}
      />
    </>
  )
}

function CalibrationProfiles() {
  const current = useSceneStore((s) => s.scenes.find((x) => x.id === s.currentId))!
  const update = useSceneStore((s) => s.updateMapping)
  const [profiles, setProfiles] = useState<CalibrationProfile[]>([])
  const [name, setName] = useState('')
  const [site, setSite] = useState('')

  const refresh = async () => setProfiles(await listCalibrations())
  useEffect(() => { refresh() }, [])

  const save = async () => {
    if (!name.trim()) return
    const id = `cal-${Date.now().toString(36)}`
    await saveCalibration({
      id, name: name.trim(), site: site.trim() || undefined,
      mapping: current.mapping,
      createdAt: Date.now(), updatedAt: Date.now(),
    })
    setName(''); setSite('')
    await refresh()
  }

  const apply = (p: CalibrationProfile) => {
    update({
      enabled: p.mapping.enabled,
      corners: p.mapping.corners,
      shapes: p.mapping.shapes,
      selectedShape: p.mapping.selectedShape,
      edgeBlend: p.mapping.edgeBlend,
    })
  }

  const remove = async (id: string) => {
    if (!confirm('Supprimer ce profil ?')) return
    await deleteCalibration(id)
    await refresh()
  }

  return (
    <>
      <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8 }}>
        Sauvegarde la calibration courante pour la rappeler sur une autre scène ou un autre jour.
      </p>
      <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nom du profil" style={{ flex: 1, fontSize: 12 }} />
        <button className="primary" disabled={!name.trim()} onClick={save}><Save size={12} /></button>
      </div>
      <input value={site} onChange={(e) => setSite(e.target.value)} placeholder="Site / lieu (optionnel)" style={{ width: '100%', fontSize: 12, marginBottom: 10 }} />
      {profiles.length === 0 && <p style={{ fontSize: 11, color: 'var(--text-mute)', fontStyle: 'italic' }}>Aucun profil sauvegardé.</p>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        {profiles.map((p) => (
          <div key={p.id} style={{
            display: 'flex', alignItems: 'center', gap: 4,
            padding: '6px 8px',
            border: '1px solid var(--line)',
            borderRadius: 'var(--radius-sm)',
            background: 'var(--bg)',
          }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 12, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.name}</div>
              {p.site && <div style={{ fontSize: 10, color: 'var(--text-mute)' }}>{p.site}</div>}
            </div>
            <button className="ghost icon" onClick={() => apply(p)} title="Appliquer"><FolderOpen size={12} /></button>
            <button className="ghost icon" onClick={() => exportCalibration(p)} title="Exporter"><Download size={12} /></button>
            <button className="ghost icon danger" onClick={() => remove(p.id)} title="Supprimer"><Trash2 size={12} /></button>
          </div>
        ))}
      </div>
    </>
  )
}

/** Per-species parameter controls (sliders + selects).
 *  Shared by the scene organism panel and by a zone's dedicated organism instance :
 *  `v` holds the current values, `patchValues` merges a partial patch into them. */
function OrganismValues({ kind, v, patchValues }: { kind: OrganismKind; v: Record<string, number>; patchValues: (patch: Record<string, number>) => void }) {
  return (
    <>
            {kind === 'boids' && (
              <>
                <Slider label="Population" value={v.count} min={100} max={100000} step={100} onChange={(x) => patchValues({ count: Math.round(x) })} format={(x) => Math.round(x).toString()} />
                <Slider label="Cohésion" value={v.cohesion} min={0} max={2} onChange={(x) => patchValues({ cohesion: x })} />
                <Slider label="Séparation" value={v.separation} min={0} max={2} onChange={(x) => patchValues({ separation: x })} />
                <Slider label="Alignement" value={v.alignment} min={0} max={2} onChange={(x) => patchValues({ alignment: x })} />
                <Slider label="Vitesse" value={v.speed} min={0.1} max={3} onChange={(x) => patchValues({ speed: x })} />
                <Slider label="Vision" value={v.vision} min={0.1} max={1} onChange={(x) => patchValues({ vision: x })} />
                <Slider label="Taille" value={v.size} min={0.005} max={0.05} step={0.001} onChange={(x) => patchValues({ size: x })} format={(x) => x.toFixed(3)} />
                <div style={{ marginTop: 8 }}>
                  <label style={{ fontSize: 11, color: 'var(--text-dim)' }}>Bords</label>
                  <select value={(v as any).edges ?? 'wrap'} onChange={(e) => patchValues({ edges: e.target.value } as any)} style={{ width: '100%', fontSize: 12, marginTop: 2 }}>
                    <option value="wrap">🔁 Wrap (traverse les bords)</option>
                    <option value="wall">🧱 Mur (rebond)</option>
                    <option value="free">🕊️ Libre (aucun bord)</option>
                  </select>
                </div>
              </>
            )}
            {kind === 'particles' && (
              <>
                <Slider label="Population" value={v.count} min={500} max={100000} step={500} onChange={(x) => patchValues({ count: Math.round(x) })} format={(x) => Math.round(x).toString()} />
                <Slider label="Vitesse" value={v.speed} min={0.1} max={3} onChange={(x) => patchValues({ speed: x })} />
                <Slider label="Taille de la poussière" value={v.size} min={0.2} max={8} step={0.1} onChange={(x) => patchValues({ size: x })} format={(x) => x.toFixed(1)} />
                <Slider label="Dispersion" value={v.spread} min={0.2} max={2} onChange={(x) => patchValues({ spread: x })} />
                <Slider label="Gravité" value={v.gravity} min={-1} max={1} onChange={(x) => patchValues({ gravity: x })} />
                <Slider label="Turbulence" value={v.turbulence} min={0} max={2} onChange={(x) => patchValues({ turbulence: x })} />
                <div className="palette-row" style={{ marginTop: 8 }}>
                  <label>Bords</label>
                  <select
                    value={(v as any).boundary ?? 'respawn'}
                    onChange={(e) => patchValues({ boundary: e.target.value })}
                    title="Comportement quand une particule sort de l'écran"
                  >
                    <option value="respawn">♻️ Respawn (recyclage central)</option>
                    <option value="wrap">🔁 Wrap (passe par les bords — pluie infinie)</option>
                    <option value="kill">💀 Kill (disparaît — la population baisse)</option>
                  </select>
                </div>
                <p style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 4, marginBottom: 0, lineHeight: 1.35 }}>
                  Pour un effet pluie/neige continu : choisis <strong>Wrap</strong> + gravité positive +
                  un obstacle circulaire <em>"avoid"</em> en bas (le "parapluie").
                </p>
              </>
            )}
            {kind === 'tendrils' && (
              <>
                <Slider label="Nombre" value={v.count} min={4} max={80} step={1} onChange={(x) => patchValues({ count: Math.round(x) })} format={(x) => Math.round(x).toString()} />
                <Slider label="Longueur" value={v.length} min={8} max={64} step={1} onChange={(x) => patchValues({ length: Math.round(x) })} format={(x) => Math.round(x).toString()} />
                <Slider label="Vitesse" value={v.speed} min={0.1} max={2} onChange={(x) => patchValues({ speed: x })} />
                <Slider label="Torsion" value={v.twist} min={0} max={4} onChange={(x) => patchValues({ twist: x })} />
                <Slider label="Épaisseur" value={v.thickness ?? 0.01} min={0.004} max={0.08} step={0.002} onChange={(x) => patchValues({ thickness: x })} format={(x) => x.toFixed(3)} />
              </>
            )}
            {kind === 'cells' && (
              <>
                <Slider label="Population" value={v.count} min={4} max={50000} step={50} onChange={(x) => patchValues({ count: Math.round(x) })} format={(x) => Math.round(x).toString()} />
                <Slider label="Pulsation" value={v.pulse} min={0} max={3} onChange={(x) => patchValues({ pulse: x })} />
                <Slider label="Taille" value={v.size} min={0.4} max={3} onChange={(x) => patchValues({ size: x })} />
                <Slider label="Attraction" value={v.attraction} min={0} max={2} onChange={(x) => patchValues({ attraction: x })} />
                <Slider label="Répulsion" value={v.repulsion} min={0} max={2} onChange={(x) => patchValues({ repulsion: x })} />
                <div className="palette-row" style={{ marginTop: 8 }}>
                  <label>Bords</label>
                  <select
                    value={(v as any).boundary ?? 'bounce'}
                    onChange={(e) => patchValues({ boundary: e.target.value })}
                    title="Comportement des cellules aux bords de l'écran"
                  >
                    <option value="bounce">↩️ Rebond (par défaut)</option>
                    <option value="wrap">🔁 Wrap (traverse les bords)</option>
                  </select>
                </div>
                <p style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 4, marginBottom: 0, lineHeight: 1.35 }}>
                  En mode <strong>Wrap</strong> avec un flux directionnel vers le bas, les cellules
                  s'écoulent en continu au lieu de s'accumuler contre le bord.
                </p>
              </>
            )}
            {kind === 'worms' && (
              <>
                <Slider label="Nombre" value={v.count} min={2} max={40} step={1} onChange={(x) => patchValues({ count: Math.round(x) })} format={(x) => Math.round(x).toString()} />
                <Slider label="Segments" value={v.segments} min={8} max={48} step={1} onChange={(x) => patchValues({ segments: Math.round(x) })} format={(x) => Math.round(x).toString()} />
                <Slider label="Vitesse" value={v.speed} min={0.1} max={2} onChange={(x) => patchValues({ speed: x })} />
                <Slider label="Torsion" value={v.twist} min={0} max={3} onChange={(x) => patchValues({ twist: x })} />
                <Slider label="Longueur segment" value={v.segLen} min={0.01} max={0.06} step={0.002} onChange={(x) => patchValues({ segLen: x })} format={(x) => x.toFixed(3)} />
                <Slider label="Épaisseur" value={v.thickness ?? 0.01} min={0.004} max={0.08} step={0.002} onChange={(x) => patchValues({ thickness: x })} format={(x) => x.toFixed(3)} />
              </>
            )}
            {kind === 'spores' && (
              <>
                <Slider label="Population" value={v.count} min={100} max={2500} step={50} onChange={(x) => patchValues({ count: Math.round(x) })} format={(x) => Math.round(x).toString()} />
                <Slider label="Vitesse" value={v.speed} min={0.1} max={2} onChange={(x) => patchValues({ speed: x })} />
                <Slider label="Taille de base" value={v.size} min={0.005} max={0.04} step={0.001} onChange={(x) => patchValues({ size: x })} format={(x) => x.toFixed(3)} />
                <Slider label="Force du bloom" value={v.bloomGain} min={0.1} max={1.5} step={0.05} onChange={(x) => patchValues({ bloomGain: x })} />
                <Slider label="Décrescendo bloom" value={v.bloomDecay} min={0.2} max={3} step={0.05} onChange={(x) => patchValues({ bloomDecay: x })} />
              </>
            )}
            {kind === 'psychedelic' && (
              <>
                <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8 }}>
                  Galaxie swirling 3D-feel — la main décale le centre, le pinch accélère, les graves pulsent, les aigus vibrent.
                </p>
                <Slider label="Points (grille²)" value={v.count} min={400} max={6400} step={100} onChange={(x) => patchValues({ count: Math.round(x) })} format={(x) => `${Math.round(Math.sqrt(x))}²`} />
                <Slider label="Vitesse rotation" value={v.speed} min={0.1} max={3} onChange={(x) => patchValues({ speed: x })} />
                <Slider label="Fréquence interne" value={v.freq} min={1} max={10} step={0.1} onChange={(x) => patchValues({ freq: x })} />
                <Slider label="Échelle" value={v.scale} min={0.3} max={2} step={0.05} onChange={(x) => patchValues({ scale: x })} />
                <Slider label="Taille points" value={v.size} min={0.5} max={6} step={0.1} onChange={(x) => patchValues({ size: x })} />
              </>
            )}
            {kind === 'mandala' && (
              <>
                <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8 }}>
                  Géométrie sacrée multi-couches — la main x contrôle les bras (3-16), pinch ouvre le centre, audio bass = respiration. Active les connecteurs pour les étoiles inscrites.
                </p>
                <Slider label="Bras" value={v.arms} min={3} max={24} step={1} onChange={(x) => patchValues({ arms: Math.round(x) })} format={(x) => Math.round(x).toString()} />
                <Slider label="Points par bras" value={v.pointsPerArm} min={16} max={128} step={4} onChange={(x) => patchValues({ pointsPerArm: Math.round(x) })} format={(x) => Math.round(x).toString()} />
                <Slider label="Couches superposées" value={v.layers ?? 1} min={1} max={3} step={1} onChange={(x) => patchValues({ layers: Math.round(x) })} format={(x) => Math.round(x).toString()} />
                <Slider label="Connecteurs (skip-lignes)" value={v.connectors ?? 0} min={0} max={6} step={1} onChange={(x) => patchValues({ connectors: Math.round(x) })} format={(x) => Math.round(x).toString()} />
                <Slider label="Opacité connecteurs" value={v.connectorOpacity ?? 0.4} min={0} max={1} step={0.05} onChange={(x) => patchValues({ connectorOpacity: x })} format={(x) => `${Math.round(x * 100)}%`} />
                <Slider label="Rayon extérieur" value={v.outerRadius} min={0.2} max={1.2} step={0.02} onChange={(x) => patchValues({ outerRadius: x })} />
                <Slider label="Rayon intérieur" value={v.innerRadius} min={0} max={0.5} step={0.01} onChange={(x) => patchValues({ innerRadius: x })} />
                <Slider label="Ondulations" value={v.waves} min={0} max={8} step={0.1} onChange={(x) => patchValues({ waves: x })} />
                <Slider label="Vitesse ondulation" value={v.freq} min={0.1} max={3} step={0.05} onChange={(x) => patchValues({ freq: x })} />
                <Slider label="Rotation" value={v.rotation} min={-2} max={2} step={0.05} onChange={(x) => patchValues({ rotation: x })} />
                <Slider label="Épaisseur points" value={v.thickness} min={0.001} max={0.03} step={0.0005} onChange={(x) => patchValues({ thickness: x })} format={(x) => x.toFixed(4)} />
              </>
            )}
            {kind === 'fractal' && (
              <>
                <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8 }}>
                  Julia set GPU — la fractale s'anime toute seule (orbit, zoom respire, rotation). La main pilote c en live, pinch zoome, audio bass pulse la luminosité.
                </p>
                <Slider label="Itérations (précision)" value={v.iterations} min={32} max={256} step={4} onChange={(x) => patchValues({ iterations: Math.round(x) })} format={(x) => Math.round(x).toString()} />
                <Slider label="Zoom" value={v.zoom} min={0.3} max={5} step={0.05} onChange={(x) => patchValues({ zoom: x })} />
                <Slider label="c réel (cx)" value={v.cx} min={-1} max={1} step={0.005} onChange={(x) => patchValues({ cx: x })} format={(x) => x.toFixed(3)} />
                <Slider label="c imaginaire (cy)" value={v.cy} min={-1} max={1} step={0.005} onChange={(x) => patchValues({ cy: x })} format={(x) => x.toFixed(3)} />
                <Slider label="Suivi main" value={v.followHand} min={0} max={1} step={0.05} onChange={(x) => patchValues({ followHand: x })} format={(x) => `${Math.round(x * 100)}%`} />
                <Slider label="Vitesse orbite (auto)" value={v.orbitSpeed ?? 0.3} min={0} max={2} step={0.02} onChange={(x) => patchValues({ orbitSpeed: x })} />
                <Slider label="Rayon orbite (auto)" value={v.orbitRadius ?? 0.12} min={0} max={0.5} step={0.005} onChange={(x) => patchValues({ orbitRadius: x })} format={(x) => x.toFixed(3)} />
                <Slider label="Rotation plan (auto)" value={v.rotation ?? 0.15} min={-1} max={1} step={0.02} onChange={(x) => patchValues({ rotation: x })} />
                <Slider label="Respiration zoom" value={v.zoomBreath ?? 0.08} min={0} max={0.5} step={0.01} onChange={(x) => patchValues({ zoomBreath: x })} />
                <Slider label="Rayon échappement" value={v.bailout} min={2} max={20} step={0.5} onChange={(x) => patchValues({ bailout: x })} />
                <Slider label="Luminosité" value={v.brightness} min={0.3} max={2.5} step={0.05} onChange={(x) => patchValues({ brightness: x })} />
              </>
            )}
            {kind === 'reactiondiffusion' && (
              <>
                <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8 }}>
                  Simulation chimique Gray-Scott GPU. La main "peint" des graines de V, audio bass = nourriture, audio high = mort. Change le preset pour explorer.
                </p>
                <div style={{ marginBottom: 10 }}>
                  <div style={{ fontSize: 10, color: 'var(--text-mute)', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 4 }}>Preset</div>
                  <select value={(v as any).preset ?? 'coral'} onChange={(e) => patchValues({ preset: e.target.value as any })} style={{ width: '100%', fontSize: 12 }}>
                    <option value="coral">🪸 Coral (organique)</option>
                    <option value="spots">⚫ Spots (taches)</option>
                    <option value="mitosis">🌀 Mitosis (spirales)</option>
                    <option value="fingerprint">👆 Fingerprint (empreinte)</option>
                    <option value="worms">🪱 Worms (vers)</option>
                    <option value="maze">🧩 Maze (labyrinthe)</option>
                    <option value="pulse">💗 Pulse (pulsations)</option>
                  </select>
                </div>
                <Slider label="Feed (F)" value={v.F} min={0.005} max={0.08} step={0.001} onChange={(x) => patchValues({ F: x })} format={(x) => x.toFixed(3)} />
                <Slider label="Kill (k)" value={v.k} min={0.04} max={0.075} step={0.001} onChange={(x) => patchValues({ k: x })} format={(x) => x.toFixed(3)} />
                <Slider label="Résolution" value={v.resolution} min={128} max={1024} step={64} onChange={(x) => patchValues({ resolution: Math.round(x) })} format={(x) => `${Math.round(x)}²`} />
                <Slider label="Steps / frame" value={v.stepsPerFrame} min={1} max={16} step={1} onChange={(x) => patchValues({ stepsPerFrame: Math.round(x) })} format={(x) => Math.round(x).toString()} />
                <Slider label="Splat size" value={v.splatSize} min={0.01} max={0.2} step={0.005} onChange={(x) => patchValues({ splatSize: x })} format={(x) => x.toFixed(3)} />
                <Slider label="Splat strength" value={v.splatStrength} min={0} max={1} step={0.05} onChange={(x) => patchValues({ splatStrength: x })} />
                <Slider label="Contraste" value={v.contrast} min={0.5} max={3} step={0.1} onChange={(x) => patchValues({ contrast: x })} />
              </>
            )}
            {kind === 'cellularautomata' && (
              <>
                <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8 }}>
                  Automate cellulaire GPU. La main "dessine" des cellules vivantes, audio bass kick = reseed aléatoire, audio mid = vitesse de tick.
                </p>
                <div style={{ marginBottom: 10 }}>
                  <div style={{ fontSize: 10, color: 'var(--text-mute)', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 4 }}>Règle</div>
                  <select value={(v as any).rule ?? 'conway'} onChange={(e) => patchValues({ rule: e.target.value as any })} style={{ width: '100%', fontSize: 12 }}>
                    <option value="conway">Conway B3/S23 — Game of Life classique</option>
                    <option value="highlife">HighLife B36/S23 — réplicateurs</option>
                    <option value="seeds">Seeds B2/S — explose</option>
                    <option value="daedalus">Daedalus B3/S012-8 — croissance</option>
                    <option value="maze">Maze B3/S12345 — labyrinthe</option>
                    <option value="replicator">Replicator B1357/S1357 — autoréplique tout</option>
                  </select>
                </div>
                <Slider label="Résolution" value={v.resolution} min={64} max={512} step={32} onChange={(x) => patchValues({ resolution: Math.round(x) })} format={(x) => `${Math.round(x)}²`} />
                <Slider label="Vitesse (ticks/sec)" value={v.ticksPerSec} min={1} max={60} step={1} onChange={(x) => patchValues({ ticksPerSec: Math.round(x) })} format={(x) => Math.round(x).toString()} />
                <Slider label="Trail (fade)" value={v.ageDecay} min={0.5} max={0.99} step={0.005} onChange={(x) => patchValues({ ageDecay: x })} format={(x) => x.toFixed(3)} />
                <Slider label="Brush size" value={v.brushSize} min={0.005} max={0.1} step={0.005} onChange={(x) => patchValues({ brushSize: x })} format={(x) => x.toFixed(3)} />
                <Slider label="Brush strength" value={v.brushStrength} min={0} max={1} step={0.05} onChange={(x) => patchValues({ brushStrength: x })} />
                <Slider label="Auto-reseed (bass)" value={v.autoReseed} min={0} max={1} step={0.05} onChange={(x) => patchValues({ autoReseed: x })} />
              </>
            )}
            {kind === 'hilbert' && (
              <>
                <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8 }}>
                  Courbe de Hilbert space-filling. Ordre N = 4^N points. La main pull la courbe, audio bass pulse, autoProgress dessine progressivement.
                </p>
                <Slider label="Ordre" value={v.order} min={1} max={7} step={1} onChange={(x) => patchValues({ order: Math.round(x) })} format={(x) => `${Math.round(x)} (${Math.pow(4, Math.round(x))} pts)`} />
                <Slider label="Échelle" value={v.scale} min={0.3} max={1.5} step={0.02} onChange={(x) => patchValues({ scale: x })} />
                <Slider label="Progress" value={v.progress} min={0} max={1} step={0.01} onChange={(x) => patchValues({ progress: x })} format={(x) => `${Math.round(x * 100)}%`} />
                <Slider label="Auto-progress" value={v.autoProgress} min={0} max={2} step={0.02} onChange={(x) => patchValues({ autoProgress: x })} />
                <Slider label="Rotation (rad/s)" value={v.rotation} min={-2} max={2} step={0.05} onChange={(x) => patchValues({ rotation: x })} />
                <Slider label="Épaisseur points" value={v.thickness} min={0.001} max={0.02} step={0.0005} onChange={(x) => patchValues({ thickness: x })} format={(x) => x.toFixed(4)} />
                <Slider label="Attraction main" value={v.handPull} min={0} max={1} step={0.05} onChange={(x) => patchValues({ handPull: x })} />
                <Slider label="Décalage teinte" value={v.hueAlongCurve} min={0} max={1} step={0.05} onChange={(x) => patchValues({ hueAlongCurve: x })} />
                <label style={{ display: 'flex', gap: 6, fontSize: 11, marginTop: 4, cursor: 'pointer' }}>
                  <input type="checkbox" checked={!!v.showPoints} onChange={(e) => patchValues({ showPoints: e.target.checked ? 1 : 0 })} />
                  Afficher les sommets (points sur la courbe)
                </label>
              </>
            )}
            {kind === 'menger' && (
              <>
                <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8 }}>
                  Éponge de Menger 3D — fractale cubique récursive navigable. La main x change la vitesse d'orbite, la main y le tilt vertical, pinch zoome, audio bass pulse l'échelle, audio high décale la teinte.
                </p>
                <Slider label="Profondeur (subdivisions)" value={v.depth} min={1} max={4} step={1} onChange={(x) => patchValues({ depth: Math.round(x) })} format={(x) => `${Math.round(x)} (${Math.pow(20, Math.round(x))} cubes)`} />
                <Slider label="Vitesse orbite auto" value={v.autoOrbitSpeed} min={0} max={3} step={0.05} onChange={(x) => patchValues({ autoOrbitSpeed: x })} />
                <Slider label="FOV (deg)" value={v.fov} min={30} max={90} step={1} onChange={(x) => patchValues({ fov: Math.round(x) })} format={(x) => Math.round(x).toString()} />
                <Slider label="Torsion" value={v.twistAmount} min={0} max={2} step={0.05} onChange={(x) => patchValues({ twistAmount: x })} />
                <Slider label="Taille cube (fraction)" value={v.cubeSize} min={0.6} max={1.05} step={0.01} onChange={(x) => patchValues({ cubeSize: x })} />
                <Slider label="Lumière ambiante" value={v.ambient} min={0} max={1} step={0.05} onChange={(x) => patchValues({ ambient: x })} />
                <Slider label="Bloom (gain palette)" value={v.bloom} min={0} max={1} step={0.05} onChange={(x) => patchValues({ bloom: x })} />
              </>
            )}
            {kind === 'supershape3d' && (
              <>
                <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8 }}>
                  Surface 3D paramétrique (Paul Bourke). Selon (m1,m2,n1-n6), tu obtiens sphères, étoiles, fleurs, créatures alien. Main x = orbite, main y = morph m1↔m2 en live, audio bass = rondeur, morphSpeed = auto-évolution.
                </p>
                <Slider label="m1 (symétrie latitude)" value={v.m1} min={0} max={16} step={0.1} onChange={(x) => patchValues({ m1: x })} format={(x) => x.toFixed(1)} />
                <Slider label="n1 (rondeur lat)" value={v.n1} min={0.1} max={4} step={0.05} onChange={(x) => patchValues({ n1: x })} />
                <Slider label="n2 (étirement lat)" value={v.n2} min={0.1} max={4} step={0.05} onChange={(x) => patchValues({ n2: x })} />
                <Slider label="n3 (anti-étirement lat)" value={v.n3} min={0.1} max={4} step={0.05} onChange={(x) => patchValues({ n3: x })} />
                <Slider label="m2 (symétrie longitude)" value={v.m2} min={0} max={16} step={0.1} onChange={(x) => patchValues({ m2: x })} format={(x) => x.toFixed(1)} />
                <Slider label="n4 (rondeur lon)" value={v.n4} min={0.1} max={4} step={0.05} onChange={(x) => patchValues({ n4: x })} />
                <Slider label="n5 (étirement lon)" value={v.n5} min={0.1} max={4} step={0.05} onChange={(x) => patchValues({ n5: x })} />
                <Slider label="n6 (anti-étirement lon)" value={v.n6} min={0.1} max={4} step={0.05} onChange={(x) => patchValues({ n6: x })} />
                <Slider label="Résolution (grille)" value={v.resolution} min={16} max={128} step={4} onChange={(x) => patchValues({ resolution: Math.round(x) })} format={(x) => `${Math.round(x)}²`} />
                <Slider label="Échelle" value={v.scale} min={0.3} max={2} step={0.05} onChange={(x) => patchValues({ scale: x })} />
                <Slider label="Orbite caméra" value={v.autoOrbitSpeed} min={0} max={3} step={0.05} onChange={(x) => patchValues({ autoOrbitSpeed: x })} />
                <Slider label="FOV" value={v.fov} min={30} max={90} step={1} onChange={(x) => patchValues({ fov: Math.round(x) })} format={(x) => Math.round(x).toString()} />
                <Slider label="Vitesse morph auto" value={v.morphSpeed} min={0} max={2} step={0.05} onChange={(x) => patchValues({ morphSpeed: x })} />
                <Slider label="Taille points" value={v.pointSize} min={0.5} max={6} step={0.1} onChange={(x) => patchValues({ pointSize: x })} />
                <label style={{ display: 'flex', gap: 6, fontSize: 11, marginTop: 4, cursor: 'pointer' }}>
                  <input type="checkbox" checked={!!v.wireframe} onChange={(e) => patchValues({ wireframe: e.target.checked ? 1 : 0 })} />
                  Wireframe (lignes entre sommets)
                </label>
              </>
            )}
            {kind === 'swarm3d' && (
              <>
                <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8 }}>
                  Boids en 3D — main x = cohésion, main y = séparation, audio mid = vitesse, audio high = alignement. <strong>Glisse la souris</strong> pour orbiter, <strong>molette</strong> pour zoomer.
                </p>
                <Slider label="Population" value={v.count} min={50} max={3000} step={50} onChange={(x) => patchValues({ count: Math.round(x) })} format={(x) => Math.round(x).toString()} />
                <Slider label="Vitesse max" value={v.speed} min={0.1} max={3} step={0.05} onChange={(x) => patchValues({ speed: x })} />
                <Slider label="Cohésion" value={v.cohesion} min={0} max={2} step={0.05} onChange={(x) => patchValues({ cohesion: x })} />
                <Slider label="Séparation" value={v.separation} min={0} max={2} step={0.05} onChange={(x) => patchValues({ separation: x })} />
                <Slider label="Alignement" value={v.alignment} min={0} max={2} step={0.05} onChange={(x) => patchValues({ alignment: x })} />
                <Slider label="Rayon perception" value={v.vision} min={0.05} max={0.5} step={0.01} onChange={(x) => patchValues({ vision: x })} format={(x) => x.toFixed(2)} />
                <Slider label="Taille cube" value={v.bounds} min={0.6} max={1.5} step={0.05} onChange={(x) => patchValues({ bounds: x })} />
                <Slider label="Taille points" value={v.pointSize} min={0.5} max={6} step={0.1} onChange={(x) => patchValues({ pointSize: x })} />
                <Slider label="Orbite caméra" value={v.autoOrbitSpeed} min={0} max={3} step={0.05} onChange={(x) => patchValues({ autoOrbitSpeed: x })} />
                <Slider label="FOV" value={v.fov} min={30} max={90} step={1} onChange={(x) => patchValues({ fov: Math.round(x) })} format={(x) => Math.round(x).toString()} />
                <Slider label="Opacité (trail)" value={v.trail} min={0} max={1} step={0.05} onChange={(x) => patchValues({ trail: x })} />
              </>
            )}
            {kind === 'crystal' && (
              <>
                <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8 }}>
                  Cristal qui pousse par accrétion. Audio bass = vitesse de cristallisation, audio high = nouveaux nucléi, main = position des prochains cubes. <strong>Glisse la souris</strong> pour orbiter.
                </p>
                <Slider label="Cubes max" value={v.maxCubes} min={200} max={4000} step={100} onChange={(x) => patchValues({ maxCubes: Math.round(x) })} format={(x) => Math.round(x).toString()} />
                <Slider label="Vitesse croissance" value={v.growthRate} min={1} max={30} step={0.5} onChange={(x) => patchValues({ growthRate: x })} />
                <Slider label="Résolution grille" value={v.gridResolution} min={16} max={64} step={2} onChange={(x) => patchValues({ gridResolution: Math.round(x) })} format={(x) => `${Math.round(x)}³`} />
                <Slider label="Taille cube (fraction)" value={v.cubeSize} min={0.6} max={1.05} step={0.02} onChange={(x) => patchValues({ cubeSize: x })} />
                <Slider label="Orbite caméra" value={v.autoOrbitSpeed} min={0} max={3} step={0.05} onChange={(x) => patchValues({ autoOrbitSpeed: x })} />
                <Slider label="FOV" value={v.fov} min={30} max={90} step={1} onChange={(x) => patchValues({ fov: Math.round(x) })} format={(x) => Math.round(x).toString()} />
                <Slider label="Lumière ambiante" value={v.ambient} min={0} max={1} step={0.05} onChange={(x) => patchValues({ ambient: x })} />
                <Slider label="Émissif (glow)" value={v.emissive} min={0} max={0.5} step={0.02} onChange={(x) => patchValues({ emissive: x })} />
              </>
            )}
            {kind === 'murmuration' && (
              <>
                <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8 }}>
                  Ballet aérien d'oiseaux (simulation <strong>GPU</strong> — jusqu'à 100 000). La main agit comme un <strong>prédateur</strong> qui fait fuir le banc (pinch = puissance). Audio bass = ampli battement, mid = vitesse, high = nervosité du groupe. Active la <strong>caméra</strong> + un obstacle <strong>silhouette</strong> pour que ton corps repousse le banc.
                </p>
                <Slider label="Nombre d'oiseaux" value={v.count} min={500} max={100000} step={500} onChange={(x) => patchValues({ count: Math.round(x) })} format={(x) => Math.round(x).toString()} />
                <Slider label="Cohésion (rapprochement)" value={v.cohesion} min={0} max={2} step={0.05} onChange={(x) => patchValues({ cohesion: x })} />
                <Slider label="Séparation (anti-collision)" value={v.separation} min={0} max={3} step={0.05} onChange={(x) => patchValues({ separation: x })} />
                <Slider label="Alignement (suivi vol)" value={v.alignment} min={0} max={3} step={0.05} onChange={(x) => patchValues({ alignment: x })} />
                <Slider label="Swirl (tourbillon collectif)" value={v.swirl} min={0} max={2} step={0.05} onChange={(x) => patchValues({ swirl: x })} />
                <Slider label="Vitesse vol" value={v.speed} min={0.1} max={3} step={0.05} onChange={(x) => patchValues({ speed: x })} />
                <Slider label="Vision (rayon)" value={v.vision} min={0.05} max={0.5} step={0.01} onChange={(x) => patchValues({ vision: x })} format={(x) => x.toFixed(2)} />
                <Slider label="Taille oiseau" value={v.size} min={0.005} max={0.04} step={0.001} onChange={(x) => patchValues({ size: x })} format={(x) => x.toFixed(3)} />
                <Slider label="Vitesse battement ailes (Hz)" value={v.flapSpeed} min={1} max={30} step={0.5} onChange={(x) => patchValues({ flapSpeed: x })} format={(x) => x.toFixed(1)} />
                <Slider label="Amplitude battement" value={v.flapAmplitude} min={0} max={1.2} step={0.02} onChange={(x) => patchValues({ flapAmplitude: x })} />
                <Slider label="Réponse prédateur (main)" value={v.predatorResponse} min={0} max={3} step={0.05} onChange={(x) => patchValues({ predatorResponse: x })} />
                <Slider label="Orientation de l'image d'oiseau" value={(v as any).spriteRot ?? 0} min={0} max={360} step={5} onChange={(x) => patchValues({ spriteRot: x })} format={(x) => `${Math.round(x)}°`} />
                <Slider label="Se poser sur la main immobile" value={(v as any).perch ?? 0} min={0} max={1} step={0.05} onChange={(x) => patchValues({ perch: x })} />
                <Slider label="Profondeur (étalement Z)" value={v.depthSpread} min={0} max={1} step={0.05} onChange={(x) => patchValues({ depthSpread: x })} />
                <Slider label="Traînée" value={v.trail} min={0.5} max={0.999} step={0.005} onChange={(x) => patchValues({ trail: x })} format={(x) => x.toFixed(3)} />
                <div style={{ marginTop: 8 }}>
                  <label style={{ fontSize: 11, color: 'var(--text-dim)' }}>Bords</label>
                  <select value={(v as any).edges ?? 'wall'} onChange={(e) => patchValues({ edges: e.target.value } as any)} style={{ width: '100%', fontSize: 12, marginTop: 2 }}>
                    <option value="wrap">🔁 Wrap (traverse les bords)</option>
                    <option value="wall">🧱 Mur (rebond)</option>
                    <option value="free">🕊️ Libre (aucun bord)</option>
                  </select>
                </div>
              </>
            )}
            {kind === 'trame' && (
              <>
                <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8, lineHeight: 1.5 }}>
                  ▦ <strong>Mur réactif</strong> : la trame suit la silhouette, le squelette et la main (active la <strong>Caméra</strong>). Sans caméra, la souris ou le doigt tient lieu de main.
                </p>
                <div className="palette-row">
                  <label>Motif</label>
                  <select value={Math.round(v.mode ?? 0)} onChange={(e) => patchValues({ mode: Number(e.target.value) })}>
                    <option value={0}>Points (miroir à trame)</option>
                    <option value={1}>Glyphes (mur de signes)</option>
                    <option value={2}>Cubes (relief qui sort)</option>
                  </select>
                </div>
                <div className="palette-row">
                  <label>Réponse</label>
                  <select value={Math.round(v.effect ?? 0)} onChange={(e) => patchValues({ effect: Number(e.target.value) })}>
                    <option value={0}>Grossir sous la présence</option>
                    <option value={1}>S'effacer sous la présence</option>
                    <option value={2}>Fuir la présence</option>
                  </select>
                </div>
                <Slider label="Colonnes" value={v.cols} min={8} max={120} step={1} onChange={(x) => patchValues({ cols: Math.round(x) })} format={(x) => Math.round(x).toString()} />
                <Slider label="Taille du motif" value={v.size} min={0.2} max={1} onChange={(x) => patchValues({ size: x })} />
                <Slider label="Force de la réponse" value={v.react} min={0} max={2} onChange={(x) => patchValues({ react: x })} />
                <Slider label="Rayon d'une main" value={v.reach} min={0.03} max={0.5} onChange={(x) => patchValues({ reach: x })} />
                <Slider label="Empreinte (persistance)" value={v.persist} min={0} max={0.99} onChange={(x) => patchValues({ persist: x })} />
                <Slider label="Respiration au repos" value={v.idle} min={0} max={1} onChange={(x) => patchValues({ idle: x })} />
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, marginTop: 6 }}>
                  <input type="checkbox" checked={!!v.invert} onChange={(e) => patchValues({ invert: e.target.checked ? 1 : 0 })} /> Sombre sur clair (mur blanc)
                </label>
              </>
            )}
            {kind === 'instrument' && (
              <>
                <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8, lineHeight: 1.5 }}>
                  🎼 <strong>Harpe de lumière</strong> — active la <strong>Caméra</strong> + le tracking main.
                  Tes doigts traversent les cordes pour les <strong>pincer</strong> : chaque corde joue sa note.
                  Le son sort du polysynth interne ; active OSC pour piloter Ableton/un mixeur pro.
                </p>
                <Slider label="Cordes (notes)" value={v.strings} min={4} max={24} step={1} onChange={(x) => patchValues({ strings: Math.round(x) })} format={(x) => Math.round(x).toString()} />
                <div style={{ marginTop: 6 }}>
                  <label style={{ fontSize: 11, color: 'var(--text-dim)' }}>Gamme</label>
                  <select value={(v as any).scale ?? 'penta-minor'} onChange={(e) => patchValues({ scale: e.target.value } as any)} style={{ width: '100%', fontSize: 12, marginTop: 2 }}>
                    <option value="penta-minor">Pentatonique mineure (méditatif)</option>
                    <option value="penta-major">Pentatonique majeure (lumineux)</option>
                    <option value="minor">Mineure (mélancolique)</option>
                    <option value="major">Majeure (joyeux)</option>
                    <option value="dorian">Dorien (jazz / cool)</option>
                    <option value="chromatic">Chromatique (12 notes)</option>
                  </select>
                </div>
                <Slider label="Note grave (root MIDI)" value={v.root} min={36} max={60} step={1} onChange={(x) => patchValues({ root: Math.round(x) })} format={(x) => Math.round(x).toString()} />
                <Slider label="Vibration (vitesse)" value={v.waveSpeed} min={0} max={20} step={0.5} onChange={(x) => patchValues({ waveSpeed: x })} format={(x) => x.toFixed(1)} />
                <Slider label="Amortissement corde" value={v.decay} min={0.8} max={0.995} step={0.005} onChange={(x) => patchValues({ decay: x })} format={(x) => x.toFixed(3)} />
                <Slider label="Taille des points" value={v.size} min={0.005} max={0.05} step={0.001} onChange={(x) => patchValues({ size: x })} format={(x) => x.toFixed(3)} />
                <Slider label="Sensibilité vélocité" value={v.velScale} min={2} max={20} step={0.5} onChange={(x) => patchValues({ velScale: x })} format={(x) => x.toFixed(1)} />
                <label style={{ display: 'flex', gap: 6, fontSize: 12, cursor: 'pointer', marginTop: 6 }}>
                  <input type="checkbox" checked={!!(v as any).osc} onChange={(e) => patchValues({ osc: e.target.checked ? 1 : 0 } as any)} />
                  🛰️ Émettre les notes en OSC (<code>/digiart/note</code> → Ableton)
                </label>
                <InstrumentMixer />
              </>
            )}
            {kind === 'mathcurve' && (
              <>
                <p style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8 }}>
                  Courbe paramétrique math — choisis une formule, ajuste ses paramètres a/b/c/d. La main x/y dérive a/b en live.
                </p>
                <div style={{ marginBottom: 10 }}>
                  <div style={{ fontSize: 10, color: 'var(--text-mute)', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 4 }}>Formule</div>
                  <select
                    value={(v as any).formula ?? 'lissajous'}
                    onChange={(e) => patchValues({ formula: e.target.value as any })}
                    style={{ width: '100%', fontSize: 12 }}
                  >
                    <option value="lissajous">∞ Lissajous (a, b, d=phase)</option>
                    <option value="rose">🌹 Rose / Rhodonea (a=pétales, b, c)</option>
                    <option value="spirograph">⚙ Spirograph (a=R, b=tours, c=r, d=offset)</option>
                    <option value="butterfly">🦋 Butterfly de Fay (a, b)</option>
                    <option value="lorenz">🦋 Lorenz attractor (chaos, a=vitesse)</option>
                    <option value="heart">❤ Cardioïde / cœur (a, b)</option>
                  </select>
                </div>
                <Slider label="Échantillons" value={v.samples} min={100} max={4000} step={50} onChange={(x) => patchValues({ samples: Math.round(x) })} format={(x) => Math.round(x).toString()} />
                <Slider label="Cycles (périodes)" value={v.cycles} min={0.1} max={10} step={0.1} onChange={(x) => patchValues({ cycles: x })} format={(x) => x.toFixed(1)} />
                <Slider label="Paramètre a" value={v.a} min={0.1} max={12} step={0.1} onChange={(x) => patchValues({ a: x })} format={(x) => x.toFixed(2)} />
                <Slider label="Paramètre b" value={v.b} min={0.1} max={12} step={0.1} onChange={(x) => patchValues({ b: x })} format={(x) => x.toFixed(2)} />
                <Slider label="Paramètre c" value={v.c} min={0} max={5} step={0.05} onChange={(x) => patchValues({ c: x })} format={(x) => x.toFixed(2)} />
                <Slider label="Paramètre d (phase)" value={v.d} min={-3.14} max={3.14} step={0.05} onChange={(x) => patchValues({ d: x })} format={(x) => x.toFixed(2)} />
                <Slider label="Échelle" value={v.scale} min={0.1} max={2} step={0.05} onChange={(x) => patchValues({ scale: x })} />
                <Slider label="Vitesse animation" value={v.speed} min={0} max={3} step={0.05} onChange={(x) => patchValues({ speed: x })} />
                <Slider label="Épaisseur points" value={v.thickness} min={0.001} max={0.02} step={0.0005} onChange={(x) => patchValues({ thickness: x })} format={(x) => x.toFixed(4)} />
                <Slider label="Opacité ligne" value={v.lineOpacity} min={0} max={1} step={0.05} onChange={(x) => patchValues({ lineOpacity: x })} format={(x) => `${Math.round(x * 100)}%`} />
              </>
            )}
    </>
  )
}
