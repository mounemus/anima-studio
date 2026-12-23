/**
 * Conduite : l'installation en cours de jeu. Elle enchaîne les actes (une scène chacun) selon la présence
 * du public, lue sur les capteurs. Les installations créées sont gardées par le navigateur.
 */
import { create } from 'zustand'
import { useSceneStore } from '../store/sceneStore'
import { senseBus } from '../senses/SenseBus'
import { nextAct, type Installation } from './installation'
import { saveScene } from './persistence'

const KEY = 'digiart:mapping:installations'

const read = (): Installation[] => {
  try {
    const l = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(l) ? l.filter((x) => x && typeof x.id === 'string' && Array.isArray(x.acts)).slice(0, 30) : []
  } catch { return [] }
}
const write = (list: Installation[]) => { try { localStorage.setItem(KEY, JSON.stringify(list)) } catch { /* stockage fermé */ } }

interface ConduiteState {
  list: Installation[]
  playing: Installation | null
  index: number
  /** Secondes passées dans l'acte en cours. */
  elapsed: number
  present: boolean
  save: (inst: Installation) => void
  remove: (id: string) => void
  play: (inst: Installation, index?: number) => void
  jump: (index: number) => void
  stop: () => void
}

let timer = 0
let last = 0
let absentSince = 0

export const useConduite = create<ConduiteState>((set, get) => ({
  list: read(),
  playing: null,
  index: 0,
  elapsed: 0,
  present: false,
  save: (inst) => { const list = [inst, ...get().list.filter((x) => x.id !== inst.id)].slice(0, 30); write(list); set({ list }) },
  remove: (id) => { if (get().playing?.id === id) get().stop(); const list = get().list.filter((x) => x.id !== id); write(list); set({ list }) },
  play: (inst, index = 0) => {
    clearInterval(timer)
    last = performance.now(); absentSince = last
    set({ playing: inst, index, elapsed: 0 })
    show(inst, index)
    timer = window.setInterval(tick, 250)
  },
  jump: (index) => { const inst = get().playing; if (!inst) return; set({ index, elapsed: 0 }); show(inst, index) },
  stop: () => { clearInterval(timer); set({ playing: null, index: 0, elapsed: 0 }) },
}))

/** Affiche la scène d'un acte ; si elle a été supprimée, la conduite s'arrête. */
function show(inst: Installation, index: number) {
  const st = useSceneStore.getState()
  const id = inst.acts[index]?.sceneId
  if (!id || !st.scenes.some((s) => s.id === id)) { useConduite.getState().stop(); return }
  if (st.currentId !== id) st.select(id)
}

function tick() {
  const c = useConduite.getState()
  const inst = c.playing
  if (!inst) return
  const now = performance.now()
  const elapsed = c.elapsed + (now - last) / 1000
  last = now
  const camera = !!(window as any).__animaCameraOn
  const present = camera && (senseBus.hands.detected || senseBus.pose.detected)
  if (present) absentSince = now
  const next = nextAct(inst.acts, c.index, elapsed, { camera, present, absentFor: (now - absentSince) / 1000 })
  if (next !== c.index) { useConduite.setState({ index: next, elapsed: 0, present }); show(inst, next) }
  else useConduite.setState({ elapsed, present })
}

// Une image donnée à un acte (onglet Image) vaut pour toute l'installation : les autres actes la reçoivent,
// sinon l'oiseau redeviendrait un triangle à chaque changement d'acte.
useSceneStore.subscribe((st, prev) => {
  if (st.scenes === prev.scenes) return
  const cur = st.scenes.find((x) => x.id === st.currentId)
  const old = prev.scenes.find((x) => x.id === st.currentId)
  if (!cur || !old || (cur.visual.texture?.url ?? null) === (old.visual.texture?.url ?? null)) return
  const inst = useConduite.getState().list.find((i) => i.acts.some((a) => a.sceneId === cur.id))
  if (!inst) return
  const ids = new Set(inst.acts.map((a) => a.sceneId))
  const tex = cur.visual.texture ?? null
  const changed: string[] = []
  const scenes = st.scenes.map((s) => {
    if (!ids.has(s.id) || s.id === cur.id || (s.visual.texture?.url ?? null) === (tex?.url ?? null)) return s
    changed.push(s.id)
    return { ...s, visual: { ...s.visual, texture: tex }, updatedAt: Date.now() }
  })
  if (!changed.length) return
  useSceneStore.setState({ scenes })
  for (const s of scenes) if (changed.includes(s.id)) void saveScene(s)
})
