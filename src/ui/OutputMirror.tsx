/** Fenêtre du projecteur : elle affiche l'image même de l'atelier qui l'a ouverte (voir « Sortie miroir »
 *  dans lib/multiDisplay.ts). Aucun moteur ne tourne ici. */
import { useEffect, useRef, useState } from 'react'
import { Eye } from 'lucide-react'
import { pullOutput, type OutLayer, type OutState } from '../lib/multiDisplay'

const same = (a: OutState | null, b: OutState) =>
  !!a && a.mode === b.mode && a.layers.length === b.layers.length &&
  a.layers.every((l, i) => l.stream === b.layers[i].stream && l.flip === b.layers[i].flip && l.opacity === b.layers[i].opacity)

/** Ce que l'atelier demande d'afficher ; null quand aucun atelier ne répond (fenêtre ouverte seule, atelier fermé) :
 *  la fenêtre fait alors tourner la scène elle-même, comme avant. */
export function useOutputLink(enabled: boolean): OutState | null {
  const [state, setState] = useState<OutState | null>(() => (enabled ? pullOutput(() => {}) : null))
  useEffect(() => {
    if (!enabled) return
    let lost = 0
    const pull = () => {
      const s = pullOutput(pull)
      if (s) { lost = 0; setState((prev) => (same(prev, s) ? prev : s)) }
      else if (++lost > 9) setState(null)   // 3 s sans réponse : un rechargement de l'atelier en prend moins
    }
    pull()
    const id = window.setInterval(pull, 300)
    window.addEventListener('resize', pull)   // plein écran, fenêtre déplacée : l'atelier ajuste ses proportions
    return () => { clearInterval(id); window.removeEventListener('resize', pull) }
  }, [enabled])
  return state
}

/** L'écran ne doit ni s'éteindre ni se mettre en veille au milieu d'une projection. */
export function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    const take = () => { if (document.visibilityState === 'visible') navigator.wakeLock.request('screen').then((l) => { lock = l }).catch(() => { /* refusé (batterie faible) : la projection continue */ }) }
    take()
    document.addEventListener('visibilitychange', take)   // le verrou tombe quand la fenêtre est masquée : on le reprend
    return () => { document.removeEventListener('visibilitychange', take); void lock?.release() }
  }, [active])
}

function Layer({ layer, frozen }: { layer: OutLayer; frozen: boolean }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const v = ref.current
    if (!v) return
    if (v.srcObject !== layer.stream) v.srcObject = layer.stream
    if (frozen) v.pause()
    else v.play().catch(() => { /* la lecture reprend à l'image suivante */ })
  }, [layer.stream, frozen])
  return <video ref={ref} muted playsInline autoPlay style={{ opacity: layer.opacity, transform: layer.flip ? 'scaleX(-1)' : undefined }} />
}

export function OutputMirror({ state }: { state: OutState }) {
  const [fullscreen, setFullscreen] = useState(!!document.fullscreenElement)
  useWakeLock(true)
  const toggle = () => {
    if (document.fullscreenElement) void document.exitFullscreen()
    else document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => { /* refusé : l'aide reste affichée */ })
  }
  useEffect(() => {
    const on = () => setFullscreen(!!document.fullscreenElement)
    const key = (e: KeyboardEvent) => { if (e.key === 'f' || e.key === 'F') toggle() }
    document.addEventListener('fullscreenchange', on)
    window.addEventListener('keydown', key)
    return () => { document.removeEventListener('fullscreenchange', on); window.removeEventListener('keydown', key) }
  }, [])
  useEffect(() => { if (state.mode === 'close') window.close() }, [state.mode])
  return (
    <div className="output-mirror" onClick={() => { if (!document.fullscreenElement) toggle() }}>
      {state.layers.map((l, i) => <Layer key={i} layer={l} frozen={state.mode === 'freeze'} />)}
      {!fullscreen && (
        <div className="output-hint output-hint--stay"><Eye size={14} /> Clique ici pour passer en plein écran</div>
      )}
    </div>
  )
}
