/**
 * Plan de dessin de l'Esquisse spatiale : calculs purs.
 *
 * On dessine sur un plan qui fait face à l'écran, à une profondeur réglable. Deux questions reviennent :
 * où ce plan coupe-t-il ce qui est déjà dessiné (les repères jaunes de la vue), et à quelle profondeur
 * passe le trait que l'on touche (pour y poser le plan).
 */

/** Points où une ligne brisée traverse le plan z = `z`. `xyz` : coordonnées à plat (x, y, z, x, y, z…) dans le
 *  repère où le plan est à profondeur constante ; `count` : nombre de points. Tant que la ligne reste à moins de
 *  `dead` du plan elle n'est d'aucun côté : un trait posé sur le plan ne s'y coupe pas. Les points trouvés sont
 *  écrits dans `out` à partir du rang `n` (en points) ; rend le nouveau nombre de points de `out`. */
export function crossings(xyz: ArrayLike<number>, count: number, z: number, dead: number, out: Float32Array, n = 0): number {
  let side = 0, from = 0                                   // dernier côté franc, et le point où on l'a vu
  for (let i = 0; i < count; i++) {
    const d = xyz[i * 3 + 2] - z, s = d > dead ? 1 : d < -dead ? -1 : 0
    if (!s) continue
    if (side && s !== side && n * 3 + 2 < out.length) {
      const a = from * 3, b = i * 3, t = (z - xyz[a + 2]) / (xyz[b + 2] - xyz[a + 2])
      out[n * 3] = xyz[a] + (xyz[b] - xyz[a]) * t; out[n * 3 + 1] = xyz[a + 1] + (xyz[b + 1] - xyz[a + 1]) * t; out[n * 3 + 2] = z; n++
    }
    side = s; from = i
  }
  return n
}

/** Sur une ligne brisée vue à l'écran (x, y en pixels, z = profondeur dans la scène), le point le plus proche
 *  de `at` : son écart en pixels (`d`) et sa profondeur (`z`). Une ligne vide rend un écart infini. */
export function depthNear(path: { x: number; y: number; z: number }[], at: { x: number; y: number }): { d: number; z: number } {
  let best = { d: Infinity, z: 0 }
  for (let i = 0; i < path.length; i++) {
    const a = path[Math.max(0, i - 1)], b = path[i], dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.y - a.y) * dy) / l2)) : 0
    const d = Math.hypot(a.x + dx * t - at.x, a.y + dy * t - at.y)
    if (d < best.d) best = { d, z: a.z + (b.z - a.z) * t }
  }
  return best
}
