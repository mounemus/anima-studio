import { create } from 'zustand'
import { isOutputWindow } from '../lib/multiDisplay'
import type { Scene, OrganismParams, VisualParams, MappingConfig, AITexture, Evolution, MappingShape, TestPattern, Obstacle, ObstacleKind, FlowField, TimelineConfig, SenseBinding, Melody } from '../types/scene'
import { defaultScenes } from '../lib/defaultScenes'
import { defaultShape, defaultObstacle, defaultFlow } from '../types/scene'
import { saveScene, loadAllScenes, deleteScene as dbDelete, migrateFromIndexedDB } from '../lib/persistence'
import { hasStorage } from '../lib/storage'

interface SceneStoreState {
  scenes: Scene[]
  currentId: string | null
  dbStatus: 'init' | 'ok' | 'fallback'  // fallback = in-memory only, no persistence
  dbError: string | null
  current: () => Scene | null

  load: () => Promise<void>
  select: (id: string) => void
  duplicate: (id: string) => Promise<void>
  remove: (id: string) => Promise<void>
  add: (s: Scene) => Promise<void>

  updateOrganism: (params: OrganismParams) => void
  patchOrganismValues: (patch: Record<string, number>) => void
  updateVisual: (v: Partial<VisualParams>) => void
  updatePalette: (p: Partial<VisualParams['palette']>) => void
  updateMapping: (m: Partial<MappingConfig>) => void
  addMappingShape: (kind?: 'quad' | 'polygon') => void
  addMappingShapes: (shapes: MappingShape[]) => void
  removeMappingShape: (id: string) => void
  updateMappingShape: (id: string, patch: Partial<MappingShape>) => void
  reorderMappingShape: (id: string, dir: -1 | 1) => void
  selectMappingShape: (idx: number) => void
  setTestPattern: (p: TestPattern) => void
  addObstacle: (kind: ObstacleKind, patch?: Partial<Obstacle>) => string | null
  removeObstacle: (id: string) => void
  updateObstacle: (id: string, patch: Partial<Obstacle>) => void
  updateFlow: (patch: Partial<FlowField>) => void
  updateBindings: (bindings: SenseBinding[]) => void
  updateTimeline: (patch: Partial<TimelineConfig>) => void
  setMelody: (m: Melody | null) => void
  addModifier: (kind: 'vortex' | 'gravityWell' | 'colorCycle' | 'pulseGate' | 'magneticBands' | 'zoneWalls') => void
  removeModifier: (id: string) => void
  updateModifier: (id: string, patch: any) => void
  setTexture: (tex: AITexture | null) => void
  setTextureIntensity: (v: number) => void
  updateEvolution: (e: Partial<Evolution>) => void
  rename: (name: string) => void
  setNotes: (notes: string) => void
  setWebcamFilter: (patch: Partial<import('../types/scene').WebcamFilterRef> | null) => void
  setOrganismMask: (patch: Partial<{ mode: 'all' | 'body' | 'background'; feather: number }> | null) => void

  persistCurrent: () => Promise<void>

  /** Annuler / rétablir les réglages d'une scène (pas sa création ni sa suppression). */
  undoDepth: number
  redoDepth: number
  undo: () => void
  redo: () => void
}

// Historique : l'état d'une scène AVANT chaque geste. Un geste = des changements à moins de 500 ms l'un de l'autre
// (un curseur qu'on tire ne fait qu'une étape).
const past: Scene[] = []
const future: Scene[] = []
let lastEdit = 0
let replaying = false
const HISTORY = 100

/** Dans la fenêtre de sortie : demande sa scène à la fenêtre de travail (posé plus bas, sans effet ailleurs). */
let askLive = () => {}
let persistTimer = 0
let pendingPersist: (() => void) | null = null
const debouncePersist = (fn: () => void) => {
  clearTimeout(persistTimer)
  pendingPersist = fn
  persistTimer = window.setTimeout(() => { pendingPersist = null; fn() }, 300)
}
/** Run any pending debounced save NOW. Called before switching scenes so an
 *  edit made <300ms before a scene-switch lands on the scene that was current
 *  AT EDIT TIME, instead of the newly-selected scene (silent data loss). */
const flushPersist = () => {
  if (pendingPersist) {
    clearTimeout(persistTimer)
    const f = pendingPersist
    pendingPersist = null
    f()
  }
}

export const useSceneStore = create<SceneStoreState>((set, get) => ({
  scenes: [],
  currentId: null,
  dbStatus: 'init',
  dbError: null,

  current: () => {
    const { scenes, currentId } = get()
    return scenes.find((s) => s.id === currentId) ?? null
  },

  load: async () => {
    if (!hasStorage()) {
      // Private browsing in Safari can disable localStorage. Use in-memory defaults.
      console.warn('localStorage unavailable — in-memory only')
      set({
        scenes: [...defaultScenes],
        currentId: defaultScenes[0]?.id ?? null,
        dbStatus: 'fallback',
        dbError: 'localStorage indisponible (mode privé ?)',
      })
      return
    }
    // Boot MUST NEVER fail — wrap every step in try/catch so a corrupt
    // localStorage entry can't prevent the app from booting. Worst case we
    // fall back to the default scenes and surface a warning in the topbar.
    let existing: Scene[] = []
    try { existing = await loadAllScenes() } catch (e) {
      console.error('[sceneStore] loadAllScenes failed — falling back to defaults', e)
      existing = []
      set({ dbError: 'Scènes corrompues — chargement des défauts (ouvre la console pour le détail)' })
    }
    if (existing.length === 0) {
      // Try one-shot migration from a pre-existing IndexedDB (legacy users).
      const migrated = await migrateFromIndexedDB()
      if (migrated > 0) {
        console.info(`Migrated ${migrated} scenes from IndexedDB → localStorage`)
        existing = await loadAllScenes()
      }
    }
    if (existing.length === 0) {
      // seed with defaults
      for (const s of defaultScenes) await saveScene(s)
      existing = [...defaultScenes]
    }
    set({ scenes: existing, currentId: existing[0]?.id ?? null, dbStatus: 'ok', dbError: null })
    askLive()
  },

  // Flush any pending debounced save for the OUTGOING scene before switching,
  // otherwise a recent edit would be written against the incoming scene.
  select: (id) => { flushPersist(); set({ currentId: id }) },

  add: async (s) => {
    await saveScene(s)
    set((st) => ({ scenes: [...st.scenes.filter((x) => x.id !== s.id), s], currentId: s.id }))
  },

  duplicate: async (id) => {
    const src = get().scenes.find((s) => s.id === id)
    if (!src) return
    const copy: Scene = {
      ...JSON.parse(JSON.stringify(src)),
      id: `${src.id}-${Date.now().toString(36)}`,
      name: `${src.name} (copie)`,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }
    await saveScene(copy)
    set((st) => ({ scenes: [...st.scenes, copy], currentId: copy.id }))
  },

  remove: async (id) => {
    await dbDelete(id)
    set((st) => {
      const next = st.scenes.filter((s) => s.id !== id)
      return { scenes: next, currentId: next[0]?.id ?? null }
    })
  },

  updateOrganism: (params) => {
    set((st) => {
      const next = st.scenes.map((s) => s.id === st.currentId ? { ...s, organism: params, updatedAt: Date.now() } : s)
      return { scenes: next }
    })
    debouncePersist(() => get().persistCurrent())
  },

  patchOrganismValues: (patch) => {
    set((st) => {
      const next = st.scenes.map((s) => {
        if (s.id !== st.currentId) return s
        const v = { ...s.organism.values, ...patch }
        return { ...s, organism: { ...s.organism, values: v } as OrganismParams, updatedAt: Date.now() }
      })
      return { scenes: next }
    })
    debouncePersist(() => get().persistCurrent())
  },

  updateVisual: (v) => {
    set((st) => {
      const next = st.scenes.map((s) => s.id === st.currentId ? { ...s, visual: { ...s.visual, ...v }, updatedAt: Date.now() } : s)
      return { scenes: next }
    })
    debouncePersist(() => get().persistCurrent())
  },

  updatePalette: (p) => {
    set((st) => {
      const next = st.scenes.map((s) => s.id === st.currentId
        ? { ...s, visual: { ...s.visual, palette: { ...s.visual.palette, ...p } }, updatedAt: Date.now() }
        : s,
      )
      return { scenes: next }
    })
    debouncePersist(() => get().persistCurrent())
  },

  updateMapping: (m) => {
    set((st) => {
      const next = st.scenes.map((s) => s.id === st.currentId ? { ...s, mapping: { ...s.mapping, ...m }, updatedAt: Date.now() } : s)
      return { scenes: next }
    })
    debouncePersist(() => get().persistCurrent())
  },

  addMappingShape: (kind = 'quad' as 'quad' | 'polygon') => {
    set((st) => {
      const next = st.scenes.map((s) => {
        if (s.id !== st.currentId) return s
        const shapes = [...(s.mapping.shapes ?? []), defaultShape(s.mapping.shapes?.length ?? 0, kind)]
        return { ...s, mapping: { ...s.mapping, shapes, selectedShape: shapes.length - 1, enabled: true }, updatedAt: Date.now() }
      })
      return { scenes: next }
    })
    debouncePersist(() => get().persistCurrent())
  },

  addMappingShapes: (newShapes: MappingShape[]) => {
    set((st) => {
      const next = st.scenes.map((s) => {
        if (s.id !== st.currentId) return s
        const shapes = [...(s.mapping.shapes ?? []), ...newShapes]
        return { ...s, mapping: { ...s.mapping, shapes, selectedShape: shapes.length - 1, enabled: true }, updatedAt: Date.now() }
      })
      return { scenes: next }
    })
    debouncePersist(() => get().persistCurrent())
  },

  removeMappingShape: (id) => {
    set((st) => {
      const next = st.scenes.map((s) => {
        if (s.id !== st.currentId) return s
        const shapes = (s.mapping.shapes ?? []).filter((sh) => sh.id !== id)
        const sel = Math.max(0, Math.min((s.mapping.selectedShape ?? 0), shapes.length - 1))
        return { ...s, mapping: { ...s.mapping, shapes, selectedShape: sel }, updatedAt: Date.now() }
      })
      return { scenes: next }
    })
    debouncePersist(() => get().persistCurrent())
  },

  updateMappingShape: (id, patch) => {
    set((st) => {
      const next = st.scenes.map((s) => {
        if (s.id !== st.currentId) return s
        const shapes = (s.mapping.shapes ?? []).map((sh) => sh.id === id ? { ...sh, ...patch } : sh)
        return { ...s, mapping: { ...s.mapping, shapes }, updatedAt: Date.now() }
      })
      return { scenes: next }
    })
    debouncePersist(() => get().persistCurrent())
  },

  reorderMappingShape: (id, dir) => {
    set((st) => {
      const next = st.scenes.map((s) => {
        if (s.id !== st.currentId) return s
        const shapes = [...(s.mapping.shapes ?? [])]
        const i = shapes.findIndex((sh) => sh.id === id)
        const j = i + dir
        if (i < 0 || j < 0 || j >= shapes.length) return s   // already at an edge
        ;[shapes[i], shapes[j]] = [shapes[j], shapes[i]]      // swap = change draw order (later = on top)
        return { ...s, mapping: { ...s.mapping, shapes, selectedShape: j }, updatedAt: Date.now() }
      })
      return { scenes: next }
    })
    debouncePersist(() => get().persistCurrent())
  },

  selectMappingShape: (idx) => {
    set((st) => {
      const next = st.scenes.map((s) => s.id === st.currentId ? { ...s, mapping: { ...s.mapping, selectedShape: idx } } : s)
      return { scenes: next }
    })
  },

  setTestPattern: (p) => {
    set((st) => {
      const next = st.scenes.map((s) => s.id === st.currentId ? { ...s, mapping: { ...s.mapping, testPattern: p } } : s)
      return { scenes: next }
    })
  },

  addObstacle: (kind, patch) => {
    // Build the obstacle synchronously so we can return its ID for the caller
    // to chain updates without race-prone setTimeout hacks.
    const cur = get().current()
    if (!cur) return null
    const fresh = { ...defaultObstacle(kind, (cur.obstacles ?? []).length), ...(patch ?? {}) }
    set((st) => {
      const next = st.scenes.map((s) => {
        if (s.id !== st.currentId) return s
        return { ...s, obstacles: [...(s.obstacles ?? []), fresh], updatedAt: Date.now() }
      })
      return { scenes: next }
    })
    debouncePersist(() => get().persistCurrent())
    return fresh.id
  },

  removeObstacle: (id) => {
    set((st) => {
      const next = st.scenes.map((s) => s.id === st.currentId ? { ...s, obstacles: (s.obstacles ?? []).filter((o) => o.id !== id), updatedAt: Date.now() } : s)
      return { scenes: next }
    })
    debouncePersist(() => get().persistCurrent())
  },

  updateObstacle: (id, patch) => {
    set((st) => {
      const next = st.scenes.map((s) => {
        if (s.id !== st.currentId) return s
        const obs = (s.obstacles ?? []).map((o) => o.id === id ? { ...o, ...patch } : o)
        return { ...s, obstacles: obs, updatedAt: Date.now() }
      })
      return { scenes: next }
    })
    debouncePersist(() => get().persistCurrent())
  },

  setOrganismMask: (patch) => {
    set((st) => {
      const next = st.scenes.map((s) => {
        if (s.id !== st.currentId) return s
        if (patch === null) {
          const { organismMask: _drop, ...rest } = s as any
          void _drop
          return { ...rest, updatedAt: Date.now() }
        }
        const base = s.organismMask ?? { mode: 'all' as const, feather: 0.15 }
        return { ...s, organismMask: { ...base, ...patch }, updatedAt: Date.now() }
      })
      return { scenes: next }
    })
    debouncePersist(() => get().persistCurrent())
  },

  setWebcamFilter: (patch) => {
    set((st) => {
      const next = st.scenes.map((s) => {
        if (s.id !== st.currentId) return s
        if (patch === null) {
          const { webcamFilter: _drop, ...rest } = s as any
          void _drop
          return { ...rest, updatedAt: Date.now() }
        }
        const base = s.webcamFilter ?? { kind: 'none', intensity: 1 }
        return { ...s, webcamFilter: { ...base, ...patch }, updatedAt: Date.now() }
      })
      return { scenes: next }
    })
    debouncePersist(() => get().persistCurrent())
  },

  updateFlow: (patch) => {
    set((st) => {
      const next = st.scenes.map((s) => {
        if (s.id !== st.currentId) return s
        const base = s.flow ?? defaultFlow()
        return { ...s, flow: { ...base, ...patch }, updatedAt: Date.now() }
      })
      return { scenes: next }
    })
    debouncePersist(() => get().persistCurrent())
  },

  updateBindings: (bindings) => {
    set((st) => {
      const next = st.scenes.map((s) => s.id === st.currentId
        ? { ...s, senses: { ...s.senses, bindings }, updatedAt: Date.now() }
        : s)
      return { scenes: next }
    })
    debouncePersist(() => get().persistCurrent())
  },

  setMelody: (m) => {
    set((st) => {
      const next = st.scenes.map((s) => s.id === st.currentId
        ? { ...s, melody: m ?? undefined, updatedAt: Date.now() }
        : s)
      return { scenes: next }
    })
    debouncePersist(() => get().persistCurrent())
  },

  updateTimeline: (patch) => {
    set((st) => {
      const next = st.scenes.map((s) => {
        if (s.id !== st.currentId) return s
        const base: TimelineConfig = s.timeline ?? { duration: 60, loop: true, tracks: [] }
        return { ...s, timeline: { ...base, ...patch }, updatedAt: Date.now() }
      })
      return { scenes: next }
    })
    debouncePersist(() => get().persistCurrent())
  },

  addModifier: (kind) => {
    // Dynamic import-free: replicate the small default factory locally to avoid
    // pulling engine code into the store bundle.
    const id = `mod-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    const presets: Record<string, any> = {
      vortex: { id, enabled: true, kind, center: 'hand', omega: 2, radius: 0.5, pull: 0.3 },
      gravityWell: { id, enabled: true, kind, wells: [{ x: 0.5, y: 0.5, strength: 1, radius: 0.4 }] },
      colorCycle: { id, enabled: true, kind, speedHz: 0.1, amount: 0.5 },
      pulseGate: { id, enabled: true, kind, bpm: 1, intensity: 1.5, width: 0.15 },
      magneticBands: { id, enabled: true, kind, bands: 4, strength: 0.3 },
      zoneWalls: { id, enabled: true, kind, margin: 0.08, stiffness: 4, damping: 0.35 },
    }
    set((st) => {
      const next = st.scenes.map((s) => {
        if (s.id !== st.currentId) return s
        const mods = [...(s.modifiers ?? []), presets[kind]]
        return { ...s, modifiers: mods, updatedAt: Date.now() }
      })
      return { scenes: next }
    })
    debouncePersist(() => get().persistCurrent())
  },

  removeModifier: (id) => {
    set((st) => {
      const next = st.scenes.map((s) => s.id === st.currentId
        ? { ...s, modifiers: (s.modifiers ?? []).filter((m) => m.id !== id), updatedAt: Date.now() }
        : s)
      return { scenes: next }
    })
    debouncePersist(() => get().persistCurrent())
  },

  updateModifier: (id, patch) => {
    set((st) => {
      const next = st.scenes.map((s) => s.id === st.currentId
        ? { ...s, modifiers: (s.modifiers ?? []).map((m) => m.id === id ? { ...m, ...patch } : m), updatedAt: Date.now() }
        : s)
      return { scenes: next }
    })
    debouncePersist(() => get().persistCurrent())
  },

  setTexture: (tex) => {
    set((st) => {
      const next = st.scenes.map((s) => s.id === st.currentId ? { ...s, visual: { ...s.visual, texture: tex }, updatedAt: Date.now() } : s)
      return { scenes: next }
    })
    debouncePersist(() => get().persistCurrent())
  },

  setTextureIntensity: (v) => {
    set((st) => {
      const next = st.scenes.map((s) => s.id === st.currentId ? { ...s, visual: { ...s.visual, textureIntensity: v }, updatedAt: Date.now() } : s)
      return { scenes: next }
    })
    debouncePersist(() => get().persistCurrent())
  },

  updateEvolution: (e) => {
    set((st) => {
      const next = st.scenes.map((s) => s.id === st.currentId ? { ...s, evolution: { ...s.evolution, ...e }, updatedAt: Date.now() } : s)
      return { scenes: next }
    })
    debouncePersist(() => get().persistCurrent())
  },

  rename: (name) => {
    set((st) => ({ scenes: st.scenes.map((s) => s.id === st.currentId ? { ...s, name } : s) }))
    debouncePersist(() => get().persistCurrent())
  },

  setNotes: (notes) => {
    set((st) => ({ scenes: st.scenes.map((s) => s.id === st.currentId ? { ...s, notes } : s) }))
    debouncePersist(() => get().persistCurrent())
  },

  persistCurrent: async () => {
    const s = get().current()
    if (s) await saveScene(s)
  },

  undoDepth: 0,
  redoDepth: 0,
  undo: () => step(past, future),
  redo: () => step(future, past),
}))

/** Remet la scène du dessus de `from` à sa place et range celle qu'elle remplace dans `to`. */
function step(from: Scene[], to: Scene[]) {
  const st = useSceneStore.getState()
  let back = from.pop()
  while (back && !st.scenes.some((x) => x.id === back!.id)) back = from.pop()   // scène supprimée depuis
  if (!back) { useSceneStore.setState({ undoDepth: past.length, redoDepth: future.length }); return }
  const id = back.id
  flushPersist()
  to.push(st.scenes.find((x) => x.id === id)!)
  replaying = true
  useSceneStore.setState({ scenes: st.scenes.map((x) => (x.id === id ? { ...back!, updatedAt: Date.now() } : x)), currentId: id, undoDepth: past.length, redoDepth: future.length })
  replaying = false
  lastEdit = 0
  void useSceneStore.getState().persistCurrent()
}

useSceneStore.subscribe((st, prev) => {
  if (replaying || st.scenes === prev.scenes || st.currentId !== prev.currentId) return
  const before = prev.scenes.find((x) => x.id === prev.currentId)
  const after = st.scenes.find((x) => x.id === st.currentId)
  if (!before || !after || before === after || st.scenes.length !== prev.scenes.length) return
  const now = Date.now()
  if (now - lastEdit > 500 || past[past.length - 1]?.id !== before.id) {
    past.push(before)
    if (past.length > HISTORY) past.shift()
  }
  lastEdit = now
  future.length = 0
  if (st.undoDepth !== past.length || st.redoDepth) useSceneStore.setState({ undoDepth: past.length, redoDepth: 0 })
})

// Surface storage write failures (quota full / private mode) into dbError so
// the user is warned their change wasn't saved instead of losing it silently.
if (typeof window !== 'undefined') {
  window.addEventListener('anima:storage-error', (e: Event) => {
    const detail = (e as CustomEvent).detail ?? {}
    useSceneStore.setState({ dbError: detail.message ?? 'Échec de sauvegarde' })
  })
}

// Un réglage fait dans les 300 dernières millisecondes avant de fermer ou de recharger est écrit quand même.
if (typeof window !== 'undefined') window.addEventListener('pagehide', flushPersist)

// Fenêtre de sortie (projecteur) : elle suit la fenêtre de travail en direct, scène choisie comprise.
// L'enregistrement dans localStorage n'arrive qu'après une pause de 300 ms et ne dit pas quelle scène est affichée ;
// ici la scène en cours est envoyée telle qu'elle est en mémoire (donc avec ses vidéos locales), 20 fois par seconde au plus.
if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
  const live = new BroadcastChannel('digiart-mapping')
  const say = () => { const st = useSceneStore.getState(); live.postMessage({ currentId: st.currentId, scene: st.scenes.find((x) => x.id === st.currentId) ?? null }) }
  if (isOutputWindow()) {
    live.onmessage = (e) => {
      const { currentId, scene } = (e.data ?? {}) as { currentId?: string | null; scene?: Scene | null }
      if (!scene?.id || scene.id !== currentId) return
      useSceneStore.setState((st) => ({ currentId, scenes: st.scenes.some((x) => x.id === scene.id) ? st.scenes.map((x) => (x.id === scene.id ? scene : x)) : [...st.scenes, scene] }))
    }
    askLive = () => live.postMessage({ hello: true })   // « où en es-tu ? » : la fenêtre de travail répond par sa scène
  } else {
    let timer = 0
    useSceneStore.subscribe((st, prev) => {
      if ((st.scenes === prev.scenes && st.currentId === prev.currentId) || timer) return
      timer = window.setTimeout(() => { timer = 0; say() }, 50)
    })
    live.onmessage = (e) => { if (e.data?.hello) say() }
  }
}

// Multi-tab synchronization: when another tab writes a scene to localStorage,
// hydrate it into this tab's store so both stay consistent (last-write-wins).
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    // Strict key check — was `e.key.includes('scene:')` which also matched any
    // future key containing the substring (e.g. 'anima:somescene:meta'). Match
    // only our own scene keys.
    if (!e.key || !e.key.startsWith('anima:scene:') || !e.newValue) return
    const oldHandler = null; void oldHandler  // marker so the old broken line is gone
    // Keys are namespaced 'anima:scene:<id>'. The old check 'scene:' never
    // matched (the prefix is present), so cross-tab sync silently never ran.
    try {
      const updated = JSON.parse(e.newValue) as Scene
      if (!updated.id) return
      const st = useSceneStore.getState()
      const local = st.scenes.find((s) => s.id === updated.id)
      // Only accept if remote is newer (avoid stomping in-flight local edits)
      if (local && updated.updatedAt > local.updatedAt) {
        useSceneStore.setState({
          scenes: st.scenes.map((s) => (s.id === updated.id ? updated : s)),
        })
      } else if (!local) {
        useSceneStore.setState({ scenes: [...st.scenes, updated] })
      }
    } catch { /* ignore parse errors */ }
  })
}
