import { useEffect, useRef, useState } from 'react'
import { Play, Pause, Undo2, Redo2, PanelLeft, PanelRight, Workflow, Command as CommandIcon } from 'lucide-react'
import type { Engine } from '../engine/Engine'
import { useSceneStore } from '../store/sceneStore'
import { useOutput } from '../lib/multiDisplay'
import { useConduite } from '../lib/conduite'

interface Props {
  engineRef: React.RefObject<Engine | null>
  paused: boolean
  onPause: () => void
  left: boolean
  right: boolean
  net: boolean
  onLeft: () => void
  onRight: () => void
  onNet: () => void
  onCommands: () => void
}

const two = (n: number) => String(Math.floor(n)).padStart(2, '0')
/** 83,4 s → 00:01:23.10 (heures, minutes, secondes, images à 25 par seconde). */
export const timecode = (t: number) => `${two(t / 3600)}:${two((t / 60) % 60)}:${two(t % 60)}.${two((t % 1) * 25)}`

/** Barre de transport et d'état, en bas : lecture, temps de la scène, coût de chaque image, sortie, annuler. */
export function StatusBar({ engineRef, paused, onPause, left, right, net, onLeft, onRight, onNet, onCommands }: Props) {
  const scene = useSceneStore((s) => s.scenes.find((x) => x.id === s.currentId))
  const undoDepth = useSceneStore((s) => s.undoDepth)
  const redoDepth = useSceneStore((s) => s.redoDepth)
  const undo = useSceneStore((s) => s.undo)
  const redo = useSceneStore((s) => s.redo)
  const { out, mode } = useOutput()
  const cd = useConduite()
  const act = cd.playing?.acts[cd.index]
  const [st, setSt] = useState({ fps: 0, ms: 0, time: 0, w: 0, h: 0 })
  const graph = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const id = setInterval(() => {
      const s = engineRef.current?.getStats()
      if (!s) return
      // Moyenne des 30 dernières images : une seule image lente ne fait pas sauter le chiffre.
      let sum = 0
      for (let i = 0; i < 30; i++) sum += s.cost[(s.costAt - i + s.cost.length) % s.cost.length]
      setSt({ fps: s.paused ? 0 : s.fps, ms: sum / 30, time: s.time, w: s.w, h: s.h })
      const c = graph.current
      const g = c?.getContext('2d')
      if (!c || !g) return
      g.clearRect(0, 0, c.width, c.height)
      // Une barre par image ; la ligne marque 16,7 ms (60 images par seconde).
      const n = s.cost.length, bw = c.width / n
      for (let i = 0; i < n; i++) {
        const v = s.cost[(s.costAt + 1 + i) % n]
        const h = Math.min(c.height, (v / 33.4) * c.height)
        g.fillStyle = v > 16.7 ? '#ff5a7a' : v > 8 ? '#ffb547' : '#00ffa3'
        g.fillRect(i * bw, c.height - h, Math.max(1, bw - 0.5), h)
      }
      g.fillStyle = 'rgba(255,255,255,0.25)'
      g.fillRect(0, c.height / 2, c.width, 1)
    }, 250)
    return () => clearInterval(id)
  }, [engineRef])

  const agents = scene?.organism.values && 'count' in scene.organism.values ? (scene.organism.values as any).count : null
  const fpsClass = paused ? '' : st.fps >= 50 ? 'fps-good' : st.fps >= 30 ? 'fps-mid' : 'fps-bad'

  return (
    <div className="statusbar" role="toolbar" aria-label="Transport et état">
      <button className={`sb-btn ${left ? 'on' : ''}`} onClick={onLeft} title="Panneau des scènes ( [ )" aria-pressed={left}><PanelLeft size={14} /></button>
      <button className={`sb-btn sb-play ${paused ? 'paused' : ''}`} onClick={onPause} title={paused ? 'Reprendre (Espace)' : 'Mettre le moteur en pause (Espace) : la dernière image reste'} aria-pressed={paused}>
        {paused ? <Play size={13} /> : <Pause size={13} />}
      </button>
      <span className="sb-time" title="Temps écoulé dans cette scène (heures:minutes:secondes.images)">{timecode(st.time)}</span>
      <span className="sb-sep" />
      <span className={`sb-cell ${fpsClass}`} title="Images par seconde">{paused ? 'en pause' : `${st.fps} i/s`}</span>
      <canvas ref={graph} className="sb-graph" width={120} height={16} title="Temps de calcul de chaque image (le trait : 16,7 ms, soit 60 images par seconde). Calcul du processeur seulement." />
      <span className="sb-cell" title="Temps de calcul moyen d'une image, côté processeur">{st.ms.toFixed(1)} ms</span>
      <span className="sb-sep" />
      <span className="sb-cell sb-dim" title="Espèce de la scène">{scene?.organism.kind ?? '—'}{agents != null ? ` · ${agents}` : ''}</span>
      <span className="sb-cell sb-dim" title="Définition du rendu">{st.w}×{st.h}</span>
      <span className="sb-spacer" />
      {cd.playing && act && (
        <button className="sb-btn on" onClick={cd.stop} title={`Conduite « ${cd.playing.name} » : cliquer pour l'arrêter.\nLe public : ${act.public}\nL'image : ${act.image}`}>
          ▶ Acte {cd.index + 1}/{cd.playing.acts.length} · {act.title} · {Math.floor(cd.elapsed)} s{cd.present ? ' · public présent' : ''}
        </button>
      )}
      <span className="sb-cell" title="État de la sortie">
        <span className="out-dot" data-mode={out ? mode : 'off'} style={out ? undefined : { background: 'var(--text-mute)', boxShadow: 'none' }} />
        {' '}{out ? `Projecteur ${out.w}×${out.h}${mode === 'black' ? ' · noir' : mode === 'freeze' ? ' · gelé' : ''}` : 'Pas de projecteur'}
      </span>
      <span className="sb-sep" />
      <button className="sb-btn" onClick={undo} disabled={!undoDepth} title={`Annuler (Ctrl+Z)${undoDepth ? ` · ${undoDepth} étape${undoDepth > 1 ? 's' : ''}` : ''}`}><Undo2 size={14} /></button>
      <button className="sb-btn" onClick={redo} disabled={!redoDepth} title="Rétablir (Ctrl+Maj+Z)"><Redo2 size={14} /></button>
      <span className="sb-sep" />
      <button className={`sb-btn ${net ? 'on' : ''}`} onClick={onNet} title="Réseau : le trajet du signal, des capteurs à la sortie (N)" aria-pressed={net}><Workflow size={14} /> Réseau</button>
      <button className="sb-btn" onClick={onCommands} title="Toutes les commandes (Ctrl+K)"><CommandIcon size={13} /> Commandes <kbd>Ctrl K</kbd></button>
      <button className={`sb-btn ${right ? 'on' : ''}`} onClick={onRight} title="Panneau des réglages ( ] )" aria-pressed={right}><PanelRight size={14} /></button>
    </div>
  )
}
