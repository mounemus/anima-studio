/**
 * Kinect — les mains du capteur présentées aux ateliers comme des mains de caméra.
 * Le Kinect v1 ne voit pas les doigts : on dessine donc une main à 21 jalons (ceux de MediaPipe) à
 * l'endroit du curseur, ouverte ou pincée selon que la vraie main est ouverte ou fermée. Les ateliers
 * lisent la pince exactement comme d'habitude (`isPinching`), sans rien savoir du Kinect.
 *   lever la main = elle entre dans la zone et devient curseur · fermer la main = pincer · baisser le bras = lâcher.
 */
import type { HandFrame, V3 } from '../senses/Leap'
import type { Person } from './core'

// Main droite ouverte, en « largeurs de paume », poignet à l'origine, y vers le haut. Ordre MediaPipe :
// poignet, pouce (4), index (4), majeur (4), annulaire (4), auriculaire (4).
const OPEN: [number, number][] = [
  [0, 0], [-0.35, 0.25], [-0.6, 0.5], [-0.8, 0.72], [-0.95, 0.9],
  [-0.3, 0.95], [-0.34, 1.35], [-0.36, 1.6], [-0.38, 1.82],
  [0, 1], [0, 1.45], [0, 1.72], [0, 1.95],
  [0.26, 0.95], [0.3, 1.35], [0.32, 1.6], [0.34, 1.8],
  [0.5, 0.82], [0.58, 1.12], [0.62, 1.32], [0.66, 1.5],
]
// Main fermée : le bout du pouce et celui de l'index se rejoignent, les autres doigts sont repliés.
const SHUT: [number, number][] = [
  [0, 0], [-0.35, 0.25], [-0.5, 0.5], [-0.6, 0.72], [-0.665, 1.36],
  [-0.3, 0.95], [-0.5, 1.2], [-0.62, 1.34], [-0.665, 1.36],
  [0, 1], [-0.05, 1.25], [-0.08, 1.05], [-0.05, 0.9],
  [0.26, 0.95], [0.24, 1.18], [0.2, 1], [0.22, 0.86],
  [0.5, 0.82], [0.5, 1.02], [0.45, 0.88], [0.46, 0.76],
]
/** Le curseur est au milieu pouce-index de la main ouverte, là où ils se rejoignent main fermée : il ne saute pas quand on ferme. */
const AX = (OPEN[4][0] + OPEN[8][0]) / 2, AY = (OPEN[4][1] + OPEN[8][1]) / 2
export const PALM = 0.05   // largeur de paume à l'écran, en largeurs d'image

/** Les 21 jalons d'une main dont le curseur est en (x, y) de l'image de caméra (non miroir, comme MediaPipe). */
export function drawHand(x: number, y: number, shut: boolean, left: boolean, press: number, aspect: number): V3[] {
  const u = PALM * (1 + 0.6 * Math.max(0, Math.min(1, press)))   // une main poussée vers l'écran paraît plus grande, comme à la caméra
  const side = left ? 1 : -1                                    // image non miroir : le pouce d'une main droite levée est à droite
  return (shut ? SHUT : OPEN).map(([px, py]) => ({ x: x + (px - AX) * u * side, y: y - (py - AY) * u * aspect, z: 0 }))
}

/**
 * Personnes vues par le Kinect -> trame de mains pour les ateliers. On prend la personne la plus proche
 * dont une main est levée dans la zone ; ses mains suivies et actives deviennent les mains de la trame.
 * Personne ne lève la main : trame vide (aucune main), ce que les ateliers savent déjà traiter.
 */
export function handFrame(people: Person[], aspect: number): HandFrame {
  const out: HandFrame = { landmarks: [], gestures: [] }
  let who: Person | null = null
  for (const p of people) if (p.h?.some((h) => h[1] && h[2]) && (!who || p.p[2] < who.p[2])) who = p
  if (!who) return out
  for (const h of who.h!) {
    if (!h[1] || !h[2]) continue
    // x de la zone : 0 à gauche de la personne, 1 à sa droite. L'image de caméra n'est pas en miroir : on retourne.
    const x = 1 - Math.max(-0.1, Math.min(1.1, h[3])), y = Math.max(-0.1, Math.min(1.1, h[4]))
    out.landmarks.push(drawHand(x, y, h[6] === 1, h[0] === 1, h[5], aspect))
    out.gestures.push([{ categoryName: 'None', score: 1 }])
  }
  return out
}
