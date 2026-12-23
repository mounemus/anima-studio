/**
 * Registre des commandes de l'atelier Mapping : chaque partie de l'interface déclare ce qu'elle sait faire,
 * la palette (Ctrl+K) les cherche et les lance. Rien n'est figé : les libellés sont relus à chaque ouverture.
 */
import { useEffect, useRef } from 'react'

export interface Command {
  id: string
  label: string
  /** Famille affichée à gauche : Scène, Capteurs, Sortie… */
  group: string
  /** Raccourci affiché, s'il y en a un. */
  keys?: string
  /** Vrai quand la commande est un interrupteur allumé. */
  on?: boolean
  run: () => void
}

const sources = new Map<string, () => Command[]>()

export function provide(key: string, list: () => Command[]) {
  sources.set(key, list)
  return () => { if (sources.get(key) === list) sources.delete(key) }
}

export function allCommands(): Command[] {
  return [...sources.values()].flatMap((f) => f())
}

/** Les commandes d'un composant, toujours lues dans leur dernier état. */
export function useCommands(key: string, list: () => Command[]) {
  const ref = useRef(list)
  ref.current = list
  useEffect(() => provide(key, () => ref.current()), [key])
}

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** Tous les mots tapés doivent se trouver dans « famille libellé » ; ce qui commence par la saisie passe devant. */
export function search(cmds: Command[], query: string): Command[] {
  const words = plain(query).split(/\s+/).filter(Boolean)
  if (!words.length) return cmds
  const q = words.join(' ')
  return cmds
    .map((c, i) => {
      const label = plain(c.label)
      const hay = `${plain(c.group)} ${label}`
      if (!words.every((w) => hay.includes(w))) return null
      const rank = label.startsWith(q) ? 0 : label.split(/[\s:]+/).some((w) => w.startsWith(words[0])) ? 1 : 2
      return { c, rank, i }
    })
    .filter((x): x is { c: Command; rank: number; i: number } => !!x)
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map((x) => x.c)
}

/** Ouvre un onglet du panneau de réglages depuis n'importe où (palette, vue réseau). */
export type PanelTab = 'organism' | 'visual' | 'senses' | 'obstacles' | 'mapping' | 'notes'
export const openTab = (tab: PanelTab) => window.dispatchEvent(new CustomEvent('anima:open-tab', { detail: tab }))
