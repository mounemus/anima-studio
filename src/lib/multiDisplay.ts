import { useSyncExternalStore } from 'react'
/**
 * Window Management API — opens a dedicated output window on a chosen display.
 * Falls back to a new window on the primary display when the API is unavailable.
 *
 * The output window navigates to `/mapping?output=1`: it shows the very image of the
 * workshop window that opened it (see « Sortie miroir » below), or, opened alone,
 * runs the scene by itself.
 */

export interface DisplayInfo {
  id: string
  label: string
  width: number
  height: number
  left: number
  top: number
  isPrimary: boolean
  isInternal: boolean
}

export async function hasWindowManagement(): Promise<boolean> {
  const w = window as any
  if (!w.getScreenDetails) return false
  try {
    const perm = await navigator.permissions.query({ name: 'window-management' as PermissionName })
    return perm.state !== 'denied'
  } catch {
    return true
  }
}

export async function listDisplays(): Promise<DisplayInfo[]> {
  const w = window as any
  if (!w.getScreenDetails) {
    // fallback: only the current screen
    return [{
      id: 'current',
      label: 'Écran courant',
      width: screen.width, height: screen.height,
      left: 0, top: 0,
      isPrimary: true, isInternal: true,
    }]
  }
  try {
    const details = await w.getScreenDetails()
    return details.screens.map((s: any, i: number) => ({
      id: String(i),
      label: s.label || `Écran ${i + 1}`,
      width: s.width,
      height: s.height,
      left: s.availLeft,
      top: s.availTop,
      isPrimary: s.isPrimary,
      isInternal: s.isInternal,
    }))
  } catch (e) {
    return [{
      id: 'current',
      label: 'Écran courant',
      width: screen.width, height: screen.height,
      left: 0, top: 0,
      isPrimary: true, isInternal: true,
    }]
  }
}

let outputWin: Window | null = null

export function openOutputWindow(display: DisplayInfo): Window | null {
  closeOutputWindow()
  const features = [
    `left=${display.left}`,
    `top=${display.top}`,
    `width=${display.width}`,
    `height=${display.height}`,
    'noopener=no',
    'menubar=no',
    'toolbar=no',
    'status=no',
    'location=no',
  ].join(',')
  outputWin = window.open(`/mapping?output=1&display=${display.id}`, 'anima-output', features)
  // try to enter fullscreen on the new window once it loads
  if (outputWin) {
    setTimeout(() => {
      try {
        const doc = outputWin?.document
        const el = doc?.documentElement
        if (el && (el as any).requestFullscreen) (el as any).requestFullscreen({ navigationUI: 'hide' })
      } catch { /* cross-origin or denied */ }
    }, 800)
  }
  return outputWin
}

export function closeOutputWindow() {
  if (outputWin && !outputWin.closed) {
    try { outputWin.close() } catch { /* ignore */ }
  }
  outputWin = null
}

export function isOutputWindow(): boolean {
  return new URLSearchParams(window.location.search).get('output') === '1'
}

// ─── Sortie miroir ────────────────────────────────────────────────────────────
// Le projecteur ne refait pas la scène de son côté : il affiche l'image même de la fenêtre de travail
// (le canvas du moteur, et la caméra de fond en mode AR), transmise sans encodage d'une fenêtre à l'autre.
// Zones, contenus, caméra, mains, organismes : tout est donc identique par construction.
// La fenêtre de sortie appelle `opener.__digiartOutput(...)` trois fois par seconde : cet appel lui rend
// les couches à afficher et dit à l'atelier qu'elle est là, avec sa taille en pixels réels.

export interface OutSize { w: number; h: number }
export interface OutLayer { stream: MediaStream; flip: boolean; opacity: number }
/** live = l'image suit ; black = noir ; freeze = dernière image gardée ; close = la sortie se ferme. */
export type OutMode = 'live' | 'black' | 'freeze' | 'close'
export interface OutState { layers: OutLayer[]; mode: OutMode }

export const FORMATS = { auto: 0, '16:9': 16 / 9, '16:10': 16 / 10, '4:3': 4 / 3 } as const
export type Format = keyof typeof FORMATS

/** Proportions de la scène de travail : celles du format choisi, ou en « auto » celles de la sortie reliée.
 *  null = la scène remplit la place disponible. */
export function stageRatio(format: Format, out: OutSize | null): number | null {
  if (format !== 'auto') return FORMATS[format]
  return out && out.w > 1 && out.h > 1 ? out.w / out.h : null
}

/** Densité de rendu du moteur pour une scène de w × h points : celle de l'écran (plafonnée à 2), montée
 *  jusqu'à la définition de la sortie reliée pour que le projecteur reçoive ses vrais pixels, dans la limite
 *  de `maxPixels` au total. */
export function renderRatio(dpr: number, w: number, h: number, out: OutSize | null, maxPixels: number): number {
  const screen = Math.min(dpr || 1, 2)
  const forOut = out ? Math.min(out.w / w, out.h / h) : 0
  return Math.min(Math.max(screen, forOut), Math.sqrt(maxPixels / (w * h)))
}

const FORMAT_KEY = 'digiart:mapping:format'
function readFormat(): Format {
  try { const f = localStorage.getItem(FORMAT_KEY); if (f && Object.hasOwn(FORMATS, f)) return f as Format } catch { /* stockage fermé */ }
  return 'auto'
}

interface OutputSnap { out: OutSize | null; mode: OutMode; format: Format }
let snap: OutputSnap = { out: null, mode: 'live', format: typeof window === 'undefined' ? 'auto' : readFormat() }
const subs = new Set<() => void>()
function patch(p: Partial<OutputSnap>) {
  snap = { ...snap, ...p }
  subs.forEach((f) => f())
  window.dispatchEvent(new Event('digiart:output'))   // pour le moteur, qui n'est pas un composant
}
/** État de la sortie vu de l'atelier : sortie reliée (et sa taille), mode, format de la scène. */
export const outputSnap = () => snap
export function useOutput(): OutputSnap {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, outputSnap)
}
export function setFormat(format: Format) {
  try { localStorage.setItem(FORMAT_KEY, format) } catch { /* stockage fermé */ }
  patch({ format })
}

let seen = 0
let nudge: (() => void) | null = null
const captures = new Map<HTMLCanvasElement, MediaStream>()
function capture(c: HTMLCanvasElement): MediaStream {
  let s = captures.get(c)
  if (!s) { s = c.captureStream(); captures.set(c, s) }
  return s
}
function layersNow(): OutLayer[] {
  const layers: OutLayer[] = []
  // Fond du miroir AR : le canvas du filtre s'il y en a un (déjà retourné par son shader), sinon la caméra.
  const filtered = document.querySelector('canvas.mirror-bg') as HTMLCanvasElement | null
  const cam = document.querySelector('video.mirror-bg') as HTMLVideoElement | null
  if (filtered) layers.push({ stream: capture(filtered), flip: false, opacity: Number(filtered.style.opacity) || 1 })
  else if (cam?.srcObject) layers.push({ stream: cam.srcObject as MediaStream, flip: true, opacity: Number(cam.style.opacity) || 1 })
  const main = document.querySelector('.canvas-wrap canvas') as HTMLCanvasElement | null
  if (main) layers.push({ stream: capture(main), flip: false, opacity: 1 })
  for (const [c, s] of captures) if (!c.isConnected) { s.getTracks().forEach((t) => t.stop()); captures.delete(c) }
  return layers
}
function detach() {
  for (const s of captures.values()) s.getTracks().forEach((t) => t.stop())
  captures.clear()
  nudge = null
  if (snap.out || snap.mode !== 'live') patch({ out: null, mode: 'live' })
}

/** Atelier : se met à la disposition d'une fenêtre de sortie. Rend la fonction d'arrêt. */
export function serveOutput(): () => void {
  ;(window as any).__digiartOutput = (hello: OutSize & { changed?: () => void }): OutState => {
    seen = Date.now()
    nudge = hello.changed ?? null
    if (!snap.out || snap.out.w !== hello.w || snap.out.h !== hello.h) patch({ out: { w: hello.w, h: hello.h } })
    return { layers: snap.mode === 'black' || snap.mode === 'close' ? [] : layersNow(), mode: snap.mode }
  }
  const watch = window.setInterval(() => { if (snap.out && Date.now() - seen > 2500) detach() }, 1000)
  return () => { clearInterval(watch); delete (window as any).__digiartOutput; detach() }
}

/** Atelier : noir, gel, reprise ou fermeture de la sortie reliée, appliqués tout de suite. */
export function setOutputMode(mode: OutMode) {
  if (!snap.out) return
  patch({ mode })
  try { nudge?.() } catch { /* la fenêtre de sortie vient d'être fermée */ }
}

/** Fenêtre de sortie : demande à l'atelier qui l'a ouverte ce qu'il faut afficher. null = pas d'atelier joignable. */
export function pullOutput(changed: () => void): OutState | null {
  try {
    const serve = (window.opener as any)?.__digiartOutput
    if (typeof serve !== 'function') return null
    const d = window.devicePixelRatio || 1
    return serve({ w: Math.round(window.innerWidth * d), h: Math.round(window.innerHeight * d), changed })
  } catch { return null }   // atelier fermé ou en cours de rechargement
}
