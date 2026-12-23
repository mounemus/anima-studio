import { describe, it, expect, vi, beforeEach } from 'vitest'
import { useSceneStore } from './sceneStore'
import { defaultScenes } from '../lib/defaultScenes'
import { search, type Command } from '../lib/commands'

const bloom = () => useSceneStore.getState().current()!.visual.bloom

describe('annuler / rétablir', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    const s = JSON.parse(JSON.stringify(defaultScenes.slice(0, 2)))
    useSceneStore.setState({ scenes: s, currentId: s[0].id })
  })

  it('un curseur tiré ne fait qu\'une étape, deux gestes en font deux', () => {
    const st = useSceneStore.getState()
    const depart = bloom()
    const base = st.undoDepth
    st.updateVisual({ bloom: 0.11 }); vi.advanceTimersByTime(100)
    st.updateVisual({ bloom: 0.12 }); vi.advanceTimersByTime(100)
    st.updateVisual({ bloom: 0.13 })
    expect(useSceneStore.getState().undoDepth).toBe(base + 1)
    vi.advanceTimersByTime(900)
    st.updateVisual({ bloom: 0.9 })
    expect(useSceneStore.getState().undoDepth).toBe(base + 2)
    st.undo(); expect(bloom()).toBe(0.13)
    st.undo(); expect(bloom()).toBe(depart)
    st.redo(); expect(bloom()).toBe(0.13)
    st.redo(); expect(bloom()).toBe(0.9)
    expect(useSceneStore.getState().redoDepth).toBe(0)
  })

  it('un nouveau geste efface ce qui restait à rétablir, et annuler ramène à la scène touchée', () => {
    const st = useSceneStore.getState()
    const [a, b] = st.scenes
    st.updateVisual({ bloom: 0.2 }); vi.advanceTimersByTime(900)
    st.undo()
    expect(useSceneStore.getState().redoDepth).toBe(1)
    st.updateVisual({ bloom: 0.3 })
    expect(useSceneStore.getState().redoDepth).toBe(0)
    vi.advanceTimersByTime(900)
    st.select(b.id)
    st.undo()
    expect(useSceneStore.getState().currentId).toBe(a.id)
  })
})

describe('palette de commandes', () => {
  const c = (label: string, group = 'Scène'): Command => ({ id: label, label, group, run: () => {} })
  const list = [c('Ouvrir : Mycélium pulsé'), c('Caméra', 'Capteurs'), c('Mire de calibration', 'Projection'), c('Ajouter une zone', 'Projection')]
  it('ignore accents et majuscules, cherche aussi dans la famille', () => {
    expect(search(list, 'mycelium').map((x) => x.label)).toEqual(['Ouvrir : Mycélium pulsé'])
    expect(search(list, 'projection zone').map((x) => x.label)).toEqual(['Ajouter une zone'])
    expect(search(list, 'CAM')[0].label).toBe('Caméra')
    expect(search(list, 'xyz')).toEqual([])
    expect(search(list, '  ')).toHaveLength(4)
  })
})
