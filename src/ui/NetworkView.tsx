import { useEffect, useRef } from 'react'
import { useSceneStore } from '../store/sceneStore'
import { senseBus } from '../senses/SenseBus'
import { useOutput } from '../lib/multiDisplay'
import { openTab, type PanelTab } from '../lib/commands'
import type { Scene } from '../types/scene'

interface Node {
  id: string
  title: string
  lines: string[]
  tab: PanelTab
  /** Éteint : présent dans la scène mais coupé. */
  off?: boolean
  /** Niveau en direct, 0..1 (capteurs). */
  level?: () => number
  swatches?: string[]
}
interface Column { family: 'in' | 'link' | 'life' | 'image' | 'map' | 'out'; title: string; nodes: Node[] }

const CONTENT: Record<string, string> = { organism: 'organisme', video: 'vidéo', image: 'image', webcam: 'caméra' }

/** La scène lue comme une chaîne : ce qui entre, ce que ça pilote, ce qui vit, l'image, les zones, la sortie. Calcul pur. */
export function networkOf(s: Scene, out: { w: number; h: number } | null, mode: string): Column[] {
  const bindings = s.senses.bindings ?? []
  const mods = (s.modifiers ?? [])
  const obstacles = s.obstacles ?? []
  const shapes = s.mapping.shapes ?? []
  const count = (s.organism.values as any)?.count
  const life: Node[] = [
    { id: 'espece', title: s.organism.kind, lines: [count != null ? `${count} agents` : 'espèce de la scène'], tab: 'organism' },
    ...mods.map((m) => ({ id: m.id, title: m.kind, lines: ['modificateur'], tab: 'organism' as PanelTab, off: !m.enabled })),
  ]
  if (s.flow?.enabled) life.push({ id: 'flux', title: 'flux', lines: [`force ${s.flow.strength.toFixed(2)}`], tab: 'organism' })
  if (s.evolution?.enabled) life.push({ id: 'evo', title: 'évolution', lines: [`dérive ${s.evolution.driftSpeed.toFixed(2)}`], tab: 'organism' })
  if (obstacles.length) life.push({ id: 'obst', title: 'obstacles', lines: [`${obstacles.filter((o) => o.enabled).length} actifs sur ${obstacles.length}`], tab: 'obstacles' })

  const image: Node[] = [{
    id: 'rendu', title: 'rendu', tab: 'visual',
    lines: [`traînée ${s.visual.feedback.toFixed(2)} · ${s.visual.blendMode === 'add' ? 'additif' : 'normal'}`],
    swatches: [s.visual.palette.bg, s.visual.palette.primary, s.visual.palette.secondary, s.visual.palette.glow],
  }]
  if (s.visual.texture) image.push({ id: 'tex', title: 'texture IA', lines: [`intensité ${(s.visual.textureIntensity ?? 1).toFixed(2)}`], tab: 'visual' })
  if (s.webcamFilter && s.webcamFilter.kind !== 'none') image.push({ id: 'filtre', title: 'filtre caméra', lines: [s.webcamFilter.kind], tab: 'visual' })
  if (s.organismMask && s.organismMask.mode !== 'all') image.push({ id: 'masque', title: 'masque', lines: [s.organismMask.mode === 'body' ? 'sur le corps' : 'hors du corps'], tab: 'visual' })

  const map: Node[] = !s.mapping.enabled || !shapes.length
    ? [{ id: 'plein', title: 'plein cadre', lines: ['aucune zone'], tab: 'mapping' }]
    : shapes.slice(0, 7).map((sh) => ({
      id: sh.id, title: sh.name || 'zone', tab: 'mapping' as PanelTab, off: !sh.enabled,
      lines: [`${sh.kind ?? 'quad'} · ${CONTENT[sh.content?.type ?? 'organism']}`],
    }))
  if (s.mapping.enabled && shapes.length > 7) map.push({ id: 'plus', title: `+ ${shapes.length - 7} zones`, lines: [], tab: 'mapping' })
  if (s.mapping.testPattern && s.mapping.testPattern !== 'none') map.push({ id: 'mire', title: 'mire', lines: [s.mapping.testPattern], tab: 'mapping' })

  return [
    { family: 'in', title: 'Capteurs', nodes: [
      { id: 'mains', title: 'caméra · mains', lines: [], tab: 'senses', off: !s.senses.hands, level: () => (senseBus.hands.detected ? Math.max(0.15, senseBus.hands.pinch) : 0) },
      { id: 'micro', title: 'micro', lines: [], tab: 'senses', off: !s.senses.audio, level: () => senseBus.audio.level },
      { id: 'lumiere', title: 'lumière', lines: [], tab: 'senses', off: !s.senses.light, level: () => senseBus.light.brightness },
      { id: 'midi', title: 'midi', lines: [], tab: 'senses', off: !senseBus.midi.available, level: () => senseBus.midi.mod },
    ] },
    { family: 'link', title: 'Liaisons', nodes: bindings.length
      ? bindings.slice(0, 6).map((b, i) => ({ id: b.id ?? `b${i}`, title: b.source, lines: [`→ ${b.target.split('.').pop()}`], tab: 'senses' as PanelTab }))
      : [{ id: 'aucune', title: 'aucune liaison', lines: ['les capteurs agissent', 'par défaut'], tab: 'senses', off: true }] },
    { family: 'life', title: 'Vie', nodes: life },
    { family: 'image', title: 'Image', nodes: image },
    { family: 'map', title: 'Projection', nodes: map },
    { family: 'out', title: 'Sortie', nodes: [
      out
        ? { id: 'proj', title: 'projecteur', lines: [`${out.w}×${out.h}`, mode === 'black' ? 'au noir' : mode === 'freeze' ? 'image gelée' : 'en direct'], tab: 'mapping' }
        : { id: 'ici', title: 'cette fenêtre', lines: ['pas de projecteur relié'], tab: 'mapping' },
    ] },
  ]
}

/** Vue « réseau » : le trajet du signal dans la scène. Un clic sur une boîte ouvre ses réglages. */
export function NetworkView() {
  const scene = useSceneStore((s) => s.scenes.find((x) => x.id === s.currentId))
  const { out, mode } = useOutput()
  const root = useRef<HTMLDivElement>(null)
  const cols = scene ? networkOf(scene, out, mode) : []
  const levels = useRef<Record<string, () => number>>({})
  levels.current = Object.fromEntries(cols.flatMap((c) => c.nodes).filter((n) => n.level && !n.off).map((n) => [n.id, n.level!]))

  // Les niveaux des capteurs bougent sans repasser par React.
  useEffect(() => {
    const id = setInterval(() => {
      root.current?.querySelectorAll<HTMLElement>('[data-level]').forEach((el) => {
        const f = levels.current[el.dataset.level!]
        el.style.transform = `scaleX(${f ? Math.max(0, Math.min(1, f() || 0)) : 0})`
      })
    }, 80)
    return () => clearInterval(id)
  }, [])

  return (
    <div className="net" ref={root} role="region" aria-label="Réseau de la scène">
      {cols.map((c, i) => (
        <div key={c.family} className={`net-col net-${c.family}`}>
          <div className="net-col-title">{c.title}</div>
          <div className="net-nodes">
            {c.nodes.map((n) => (
              <button key={n.id} className={`net-node ${n.off ? 'off' : ''}`} onClick={() => openTab(n.tab)} title="Ouvrir les réglages">
                <span className="net-node-title">{n.title}</span>
                {n.swatches && <span className="net-swatches">{n.swatches.map((col, k) => <i key={k} style={{ background: col }} />)}</span>}
                {n.lines.map((l, k) => <span key={k} className="net-node-line">{l}</span>)}
                {n.level && <span className="net-level"><i data-level={n.id} /></span>}
              </button>
            ))}
          </div>
          {i < cols.length - 1 && <span className="net-wire" aria-hidden="true" />}
        </div>
      ))}
    </div>
  )
}
