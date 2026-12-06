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

/** Des trois plans droits du dessin (perpendiculaires à x, y, z), celui qui regarde le plus la caméra. `facing[i]` :
 *  part de l'axe i tournée vers l'œil (0 = vu par la tranche, 1 = de face). On garde `current` tant qu'un autre ne
 *  le dépasse pas de `margin` : une vue de trois quarts ne fait pas basculer le plan à chaque frémissement. */
export function facingAxis(facing: number[], current: number, margin = 0.08): number {
  const top = facing.indexOf(Math.max(...facing))
  return facing[top] > facing[current] + margin ? top : current
}

/** Où planter des montants sous un tracé qu'on élève : ses deux bouts et ses coins (changement de direction de plus de
 *  `deg` degrés, mesuré sur 4 % de sa longueur de part et d'autre). Un tracé fermé n'a qu'un montant à sa jointure ;
 *  s'il est sans coin (cercle), deux autres au tiers et aux deux tiers. Rend des rangs de points, `max` au plus. */
export function corners(pts: ArrayLike<number>[], deg = 40, max = 12): number[] {
  const n = pts.length; if (n < 2) return []
  const d = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
  const cum = [0]; for (let i = 1; i < n; i++) cum.push(cum[i - 1] + d(pts[i - 1], pts[i]))
  const total = cum[n - 1], span = total * 0.04, closed = total > 0 && d(pts[0], pts[n - 1]) < total * 0.02
  const turn: number[] = new Array(n).fill(0)
  for (let i = 1; i < n - 1; i++) {
    if (cum[i] < span || total - cum[i] < span) continue          // trop près d'un bout pour juger
    let a = i, b = i
    while (a > 0 && cum[i] - cum[a] < span) a--
    while (b < n - 1 && cum[b] - cum[i] < span) b++
    const la = d(pts[i], pts[a]), lb = d(pts[b], pts[i]); if (!la || !lb) continue
    const dot = [0, 1, 2].reduce((s, c) => s + (pts[i][c] - pts[a][c]) * (pts[b][c] - pts[i][c]), 0) / (la * lb)
    turn[i] = Math.acos(Math.max(-1, Math.min(1, dot))) * 180 / Math.PI
  }
  const picks: number[] = closed ? [0] : [0, n - 1]
  const sharp = turn.map((_, i) => i).filter((i) => turn[i] > deg).sort((i, j) => turn[j] - turn[i])
  for (const i of sharp) if (picks.length < max && picks.every((j) => Math.abs(cum[i] - cum[j]) > span * 2)) picks.push(i)
  if (closed && picks.length === 1) for (const part of [1 / 3, 2 / 3]) picks.push(cum.findIndex((c) => c >= total * part))
  return picks.sort((i, j) => i - j)
}
