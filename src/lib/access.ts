/**
 * Droits d'un compte utilisateur : la liste des ateliers qu'il peut ouvrir et l'accès aux services d'IA.
 * Lu par le serveur (création et contrôle des comptes) et par la page (ce que l'accueil montre). Calculs purs.
 * L'administrateur n'a pas de liste : il ouvre tout (`ateliers: null`).
 */

/** Les ateliers qu'on peut donner à un compte (mêmes chemins que `FAMILIES` dans `src/ui/ateliers.tsx`, sans l'administration). */
export const ATELIER_PATHS = ['/mapping', '/mandala', '/kinect', '/spatial', '/sketch', '/music', '/sculpt', '/pottery', '/islamic', '/jewel', '/pattern', '/kinetic', '/morpho', '/remote'] as const

/** Pages qui dépendent d'un atelier : la prise de vue du téléphone appartient à l'Acquisition 3D. */
const CHILD: Record<string, string> = { '/capture': '/kinect' }

export interface Access { role: 'admin' | 'user'; ateliers: string[] | null; ai: boolean }

export const ADMIN_ACCESS: Access = { role: 'admin', ateliers: null, ai: true }

/** Garde seulement des chemins d'ateliers connus, sans doublon, dans l'ordre de la liste. */
export function cleanAteliers(x: unknown): string[] {
  const set = new Set(Array.isArray(x) ? x.filter((p) => typeof p === 'string') : [])
  return ATELIER_PATHS.filter((p) => set.has(p))
}

/** Le compte peut-il ouvrir cette page ? L'accueil est ouvert à tous ; l'administration aux administrateurs. */
export function canOpen(path: string, a: Access | null): boolean {
  if (!a || a.role === 'admin' || a.ateliers === null) return true
  if (path === '/' || path === '') return true
  if (path === '/admin') return false
  const p = CHILD[path] ?? path
  return a.ateliers.includes(p)
}
