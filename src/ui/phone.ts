/**
 * Appareil tenu en main, quelle que soit la largeur que la page annonce.
 * En « version pour ordinateur », Chrome Android donne 980 px de large à la page et ignore la balise viewport :
 * `innerWidth` ne dit plus qu'on est sur un téléphone, et tout s'affiche 2,4 fois trop petit. Le pointeur (le doigt)
 * et la taille réelle de l'écran, eux, ne changent pas.
 */
import { useEffect, useState } from 'react'

export interface View { coarse: boolean; iw: number; ih: number; sw: number; sh: number }

/** De combien grossir l'interface pour lui rendre sa taille normale : 1 quand la page a la largeur de l'écran. */
export function fitOf(v: View): number {
  if (!v.coarse || !(v.sw > 0) || !(v.sh > 0)) return 1
  const side = v.iw > v.ih ? Math.max(v.sw, v.sh) : Math.min(v.sw, v.sh)   // iOS garde screen.width quand l'appareil est couché
  const k = v.iw / side
  return k > 1.25 ? Math.min(3, k) : 1
}
/** Un téléphone : le doigt pour pointeur, et un écran dont le petit côté fait moins de 600 points. */
export const isPhone = (v: View) => v.coarse && Math.min(v.sw, v.sh) < 600

export const viewNow = (): View => ({ coarse: typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches, iw: innerWidth, ih: innerHeight, sw: screen.width, sh: screen.height })

/** `touch` : pointeur tactile (téléphone ou tablette) ; `phone` : téléphone ; `fit` : grossissement à donner (`zoom`) ; `wide` : appareil couché. */
export function usePhone() {
  const [v, set] = useState(viewNow)
  useEffect(() => { const f = () => set(viewNow()); addEventListener('resize', f); return () => removeEventListener('resize', f) }, [])
  return { touch: v.coarse, phone: isPhone(v), fit: fitOf(v), wide: v.iw > v.ih }
}
