/**
 * UbJewel — essayage : des jalons de la main ou du visage à la pose du bijou. Calcul pur, testé par fit.test.ts.
 *
 * Repère : celui de la scène d'essayage, en pixels du cadre. x vers la droite, y vers le haut, z vers la caméra.
 * Une pose donne l'endroit où poser l'origine du bijou, ses trois axes et l'échelle en pixels par millimètre.
 * Rien n'est mesuré en vrai : l'échelle vient de proportions moyennes (une phalange, un poignet, un visage).
 */
export type P3 = [number, number, number]
export interface Pose { pos: P3; x: P3; y: P3; z: P3; s: number }
export interface Jalon { x: number; y: number; z: number }

const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a: P3, b: P3, k = 1): P3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]
const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const len = (a: P3) => Math.hypot(a[0], a[1], a[2])
const unit = (a: P3): P3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l] }
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

/** Cadrage « cover » d'une vidéo vw × vh dans un cadre W × H : jalon normalisé → pixels de la scène. */
export function versCadre(vw: number, vh: number, W: number, H: number, miroir: boolean) {
  const k = Math.max(W / vw, H / vh), ox = (W - vw * k) / 2, oy = (H - vh * k) / 2
  return (l: Jalon): P3 => [(miroir ? 1 - l.x : l.x) * vw * k + ox, -(l.y * vh * k + oy), -l.z * vw * k]
}

/** Axes d'un bijou enfilé sur un axe `d` : y le long de l'axe, z (le devant du bijou) tourné vers la caméra. */
function autour(d: P3): { x: P3; y: P3; z: P3 } {
  const cam: P3 = [0, 0, 1], k = dot(cam, d)
  let z = sub(cam, [d[0] * k, d[1] * k, d[2] * k])
  if (len(z) < 0.05) z = [0, 1, 0]                                              // doigt pointé vers la caméra : pas de « devant »
  z = unit(z)
  return { x: cross(d, z), y: d, z }
}

/** Bague : `a` la base du doigt, `b` l'articulation suivante, `doigt` le diamètre intérieur en mm. */
export function poseDoigt(a: P3, b: P3, doigt: number): Pose {
  const v = sub(b, a), L = len(v)
  // Une première phalange fait environ 2,4 fois la largeur du doigt.
  return { pos: add(a, v, 0.42), ...autour(unit(v)), s: (0.42 * L) / doigt }
}

/** Bracelet : poignet, base du majeur, bases de l'index et de l'auriculaire ; `large` le grand axe intérieur en mm. */
export function posePoignet(w: P3, m: P3, i: P3, k: P3, large: number): Pose {
  const d = sub(w, m), L = len(d)
  // Le poignet fait environ les trois quarts de la largeur de la paume.
  return { pos: add(w, unit(d), 0.22 * L), ...autour(unit(d)), s: (0.78 * len(sub(i, k))) / large }
}

/** Visage : front, menton, bords gauche et droit. Un visage adulte fait environ 140 mm de large. */
export function poseVisage(front: P3, menton: P3, g: P3, dr: P3): Pose & { cou: P3 } {
  const s = len(sub(dr, g)) / 140, y = unit(sub(front, menton)), xr = sub(dr, g), x0 = unit(xr[0] < 0 ? [-xr[0], -xr[1], -xr[2]] : xr)
  const z = unit(cross(x0, y)), zz: P3 = z[2] < 0 ? [-z[0], -z[1], -z[2]] : z, x = cross(y, zz)
  // Le pendentif tombe à une dizaine de centimètres sous le menton.
  return { pos: add(menton, y, -95 * s), x, y, z: zz, s, cou: add(menton, y, -35 * s) }
}

/** Adoucit une pose d'une image à l'autre (0 : figée, 1 : brute). */
export function adoucir(a: Pose | null, b: Pose, k = 0.45): Pose {
  if (!a) return b
  const m = (u: P3, v: P3): P3 => [u[0] + (v[0] - u[0]) * k, u[1] + (v[1] - u[1]) * k, u[2] + (v[2] - u[2]) * k]
  const y = unit(m(a.y, b.y)), z0 = m(a.z, b.z), d = dot(z0, y), z = unit(sub(z0, [y[0] * d, y[1] * d, y[2] * d]))
  return { pos: m(a.pos, b.pos), x: cross(y, z), y, z, s: a.s + (b.s - a.s) * k }
}
