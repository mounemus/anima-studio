import { Plus, Copy, Trash2, Download, Upload, Play, Square, Wand2 } from 'lucide-react'
import { useConduite } from '../lib/conduite'
import { useSceneStore } from '../store/sceneStore'
import { exportSceneJSON, importSceneJSON } from '../lib/persistence'
import { defaultMapping, type Scene } from '../types/scene'
import { useRef } from 'react'
import { useCommands } from '../lib/commands'

/** Les installations créées par l'assistant : leur conduite se lance, se suit et s'arrête ici. */
function Conduites() {
  const { list, playing, index, elapsed, present, play, stop, jump, remove } = useConduite()
  return (
    <>
      <h3>Installations</h3>
      <div className="scene-actions" style={{ paddingTop: 0 }}>
        <button onClick={() => window.dispatchEvent(new Event('anima:open-wizard'))} title="Concept, scénario, script et scènes à partir d'une idée"><Wand2 size={14} /> Créer d'une idée</button>
      </div>
      {list.map((inst) => {
        const on = playing?.id === inst.id
        return (
          <div key={inst.id} className={`conduite ${on ? 'on' : ''}`}>
            <div className="conduite-head">
              <button className="icon" onClick={() => (on ? stop() : play(inst))} title={on ? 'Arrêter la conduite' : 'Lancer la conduite : les actes s\'enchaînent selon la présence du public'} aria-pressed={on}>
                {on ? <Square size={12} /> : <Play size={12} />}
              </button>
              <span className="scene-name" title={inst.concept}>{inst.name}</span>
              <button className="icon ghost danger" onClick={() => confirm(`Retirer la conduite « ${inst.name} » ? Ses scènes restent.`) && remove(inst.id)} title="Retirer la conduite (les scènes restent)"><Trash2 size={12} /></button>
            </div>
            {on && (
              <ol className="conduite-acts">
                {inst.acts.map((a, i) => (
                  <li key={i} className={i === index ? 'now' : ''} onClick={() => jump(i)} title={`Le public : ${a.public}\nL'image : ${a.image}`}>
                    <span>{i + 1}. {a.title}</span>
                    <em>{i === index ? `${Math.floor(elapsed)} s${a.state === 'attente' && !present ? ' · attend' : ` / ${Math.round(a.duration)}`}` : `${Math.round(a.duration)} s`}</em>
                    {i === index && <i style={{ width: `${Math.min(100, (elapsed / a.duration) * 100)}%` }} />}
                  </li>
                ))}
              </ol>
            )}
          </div>
        )
      })}
    </>
  )
}

export function SceneList() {
  const scenes = useSceneStore((s) => s.scenes)
  const currentId = useSceneStore((s) => s.currentId)
  const select = useSceneStore((s) => s.select)
  const duplicate = useSceneStore((s) => s.duplicate)
  const remove = useSceneStore((s) => s.remove)
  const add = useSceneStore((s) => s.add)
  const fileRef = useRef<HTMLInputElement>(null)

  const current = scenes.find((s) => s.id === currentId)

  const createNew = async () => {
    const blank: Scene = {
      id: `scene-${Date.now().toString(36)}`,
      name: '✨ Nouvelle scène',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      organism: {
        kind: 'boids',
        values: { count: 1000, cohesion: 0.5, separation: 0.5, alignment: 0.5, speed: 0.6, vision: 0.4, size: 0.015, trail: 0.92 },
      },
      visual: {
        palette: { bg: '#06070d', primary: '#00ffa3', secondary: '#00d4ff', glow: '#7c3aed' },
        bloom: 0.5, feedback: 0.92, blendMode: 'add',
        texture: null,
      },
      senses: { hands: true, audio: true, light: false, bindings: [] },
      evolution: { enabled: false, driftSpeed: 0.05, amplitude: 0.15 },
      mapping: defaultMapping(),
      obstacles: [],
      notes: '',
    }
    await add(blank)
  }

  const onImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    if (!f) return
    try {
      const s = await importSceneJSON(f)
      // Guard against silently overwriting an existing scene that happens to
      // share the imported id : mint a fresh id + copy label instead.
      const collision = scenes.some((x) => x.id === s.id)
      const safe = collision
        ? { ...s, id: `${s.id}-import-${Date.now().toString(36)}`, name: `${s.name} (importé)` }
        : s
      await add(safe)
    } catch (err) { alert('Fichier invalide: ' + err) }
    e.target.value = ''
  }

  useCommands('scenes', () => [
    { id: 'scene-new', group: 'Scène', label: 'Nouvelle scène', run: createNew },
    { id: 'scene-dup', group: 'Scène', label: 'Dupliquer la scène', run: () => { if (currentId) void duplicate(currentId) } },
    { id: 'scene-export', group: 'Scène', label: 'Exporter la scène (JSON)', run: () => { if (current) exportSceneJSON(current) } },
    { id: 'scene-import', group: 'Scène', label: 'Importer une scène (JSON)', run: () => fileRef.current?.click() },
  ])

  return (
    <div className="left-panel">
      <Conduites />
      <h3>Scènes</h3>
      <div className="scene-list">
        {scenes.map((s) => {
          const p = s.visual?.palette
          const gradient = p
            ? `linear-gradient(135deg, ${p.primary} 0%, ${p.secondary} 50%, ${p.glow} 100%)`
            : 'linear-gradient(135deg, var(--accent), var(--accent-3))'
          return (
            <div
              key={s.id}
              title={s.organism.kind}
              className={`scene-item ${s.id === currentId ? 'active' : ''}`}
              onClick={() => select(s.id)}
            >
              <span className="scene-num">{scenes.indexOf(s) + 1}</span>
              <span className="scene-color-swatch" style={{ background: gradient }} />
              <span className="scene-name">{s.name}</span>
              <span className="kind">{s.organism.kind}</span>
            </div>
          )
        })}
      </div>
      <div className="scene-actions">
        <button onClick={createNew} title="Nouvelle scène"><Plus size={14} /> Nouvelle</button>
        <button onClick={() => currentId && duplicate(currentId)} disabled={!currentId} title="Dupliquer">
          <Copy size={14} />
        </button>
        <button
          className="danger"
          onClick={() => currentId && confirm('Supprimer cette scène ?') && remove(currentId)}
          disabled={!currentId}
          title="Supprimer"
        >
          <Trash2 size={14} />
        </button>
      </div>
      <div className="scene-actions" style={{ paddingTop: 0 }}>
        <button onClick={() => current && exportSceneJSON(current)} disabled={!current} title="Exporter JSON">
          <Download size={14} /> Exporter
        </button>
        <button onClick={() => fileRef.current?.click()} title="Importer JSON">
          <Upload size={14} /> Importer
        </button>
        <input ref={fileRef} type="file" accept=".json" style={{ display: 'none' }} onChange={onImport} />
      </div>
    </div>
  )
}
