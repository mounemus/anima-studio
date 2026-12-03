/**
 * TRAME — a parametric tile pattern wrapped around the body.
 *
 * One cell repeated on a grid drawn in SURFACE coordinates (angle × height) : columns,
 * rows, gutter, corner rounding, cell rotation, a size gradient over the height, rows in
 * line or staggered. A cell is a rounded rectangle, which covers the usual families with
 * three sliders : square (corners 0), pill or disc (corners 1), lozenge (square turned 45°).
 *
 * The same field serves twice : subtracted, it pierces the wall (an ajour) ; read as a
 * height map, it raises pads or, sunk, stamps them into the surface.
 *
 * Like the other surface patterns it does not depend on the distance to the axis, so a
 * cell is punched straight through. A cell fills what its neighbours leave it : the gutter
 * never gets thinner than the mesh can hold, and where the body is too narrow for an
 * opening the cell closes instead of crumbling.
 */
import type { Field } from '../morpho/marching'

export interface TrameSpec { cols: number; rows: number; gutter: number; corner: number; rot: number; grade: number; stagger: boolean; res: number; bound?: number }

const TAU = Math.PI * 2
const sat = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

/** Signed distance to the nearest cell (world units) : negative inside a cell, positive on
 *  the gutter. `half()` gives the half-size of the cell found by the last call of `field`,
 *  which a relief needs to shape its bevel. */
export function trame(s: TrameSpec): { field: Field; half: () => number } {
  const C = Math.max(3, Math.round(s.cols)), R = Math.max(1, Math.round(s.rows))
  const rowH = 1.75 / R, vox = (2 * (s.bound ?? 1.15)) / Math.max(24, s.res)
  const corner = sat(s.corner), G = Math.max(-1, Math.min(1, s.grade))
  const a0 = (s.rot * Math.PI) / 180, c = Math.cos(a0), sn = Math.sin(a0), ac = Math.abs(c), as = Math.abs(sn)
  // Une cloison tient à partir d'une maille et demie ; une ouverture aussi.
  const minGut = 1.6 * vox, minHalf = 0.75 * vox
  let lastHalf = 0
  const field: Field = (x, y, z) => {
    const rad = Math.max(Math.hypot(x, z), 1e-3), u = Math.atan2(z, x)
    const arc = (TAU * rad) / C
    const gut = Math.max(sat(s.gutter) * Math.min(arc, rowH), minGut)
    // Place laissée à la cellule dans sa case, puis taille qui y tient une fois tournée.
    const Ex = arc / 2 - gut / 2, Ey = rowH / 2 - gut / 2
    let best = 1e9; lastHalf = 0
    if (Ex <= 0 || Ey <= 0) return gut
    const r0 = corner * Math.min(Ex, Ey)
    const fit = Math.min(1, Ex / ((Ex - r0) * ac + (Ey - r0) * as + r0), Ey / ((Ex - r0) * as + (Ey - r0) * ac + r0))
    const jc = Math.round(y / rowH)
    for (let j = jc - 1; j <= jc + 1; j++) {
      const off = s.stagger ? (((j % 2) + 2) % 2) * 0.5 : 0
      const ic = Math.round((u / TAU) * C - off)
      // DÉGRADÉ : la taille suit le rang de la cellule (pas le point), elle reste donc entière.
      const t = sat((j * rowH) / 1.75 + 0.5), k = fit * (1 - 0.85 * Math.abs(G) * (G > 0 ? t : 1 - t))
      const hx = Ex * k, hy = Ey * k, r = corner * Math.min(hx, hy)
      // Trop petite pour s'ouvrir d'une maille : elle se referme franchement.
      const shut = 3 * Math.max(0, minHalf - Math.min(hx, hy))
      for (let i = ic - 1; i <= ic + 1; i++) {
        let du = u - ((i + off) / C) * TAU; du -= TAU * Math.round(du / TAU)
        const a = du * rad, b = y - j * rowH
        const qx = Math.abs(c * a + sn * b) - (hx - r), qy = Math.abs(c * b - sn * a) - (hy - r)
        const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r + shut
        if (d < best) { best = d; lastHalf = Math.min(hx, hy) }
      }
    }
    return best
  }
  return { field, half: () => lastHalf }
}
