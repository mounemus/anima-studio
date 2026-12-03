/**
 * MOULE et MESURES — what turns a generated piece into something to make.
 *
 *  - measures : volume of matter, capacity of a vessel, in real units ;
 *  - a plaster mould cast around the piece : one part (the piece drops out of the top) or
 *    two halves that meet on a vertical plane, with registration keys and a pouring spare ;
 *  - a draft check : how much of the piece would stay locked in that mould.
 *
 * Everything works on the piece as a FULL solid (`OrganicBuild.solid`) : a mould reproduces
 * an outer skin, not the ajours nor the hollow. Like the piece it is a signed-distance
 * field polygonised by marching cubes, so every part comes out as one closed mesh.
 */
import * as THREE from 'three'
import type { Field } from '../morpho/marching'

export interface MoldSpec {
  parts: 1 | 2
  wall: number                 // épaisseur de plâtre autour de la pièce (unités de la scène)
  key: 'sphere' | 'cone'       // clés de repérage : demi-sphères ou plots coniques
  keySize: number              // 0..1
  tol: number                  // jeu entre clé et logement (unités de la scène)
}
export interface Box { min: [number, number, number]; max: [number, number, number] }

/** Volume enclosed by a closed, indexed mesh (signed tetrahedra) — scene units cubed. */
export function meshVolume(g: THREE.BufferGeometry): number {
  const p = g.getAttribute('position').array as ArrayLike<number>, ix = g.getIndex()?.array as ArrayLike<number> | undefined
  const n = ix ? ix.length : p.length / 3
  let v = 0
  for (let t = 0; t < n; t += 3) {
    const a = (ix ? ix[t] : t) * 3, b = (ix ? ix[t + 1] : t + 1) * 3, c = (ix ? ix[t + 2] : t + 2) * 3
    v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) + p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])
  }
  return Math.abs(v) / 6
}

/**
 * Turn the faces of a closed mesh OUTWARD (in place). The marching cubes here winds its
 * triangles toward the inside : harmless on screen under a double-sided material, but a
 * mould is exported to be printed, and its large flat faces shadow themselves when their
 * normals point in. The signed volume tells which way a closed mesh is wound.
 */
export function outward(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const p = g.getAttribute('position').array as ArrayLike<number>, ix = g.getIndex()!.array as unknown as Uint32Array
  let v = 0
  for (let t = 0; t < ix.length; t += 3) {
    const a = ix[t] * 3, b = ix[t + 1] * 3, c = ix[t + 2] * 3
    v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) + p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])
  }
  if (v < 0) { for (let t = 0; t < ix.length; t += 3) { const q = ix[t + 1]; ix[t + 1] = ix[t + 2]; ix[t + 2] = q } g.getIndex()!.needsUpdate = true }
  g.computeVertexNormals()
  return g
}

/**
 * Capacity of a vessel, from its `cavity` field : the volume held at each fill level, from
 * empty (index 0) to the brim (last index), in scene units cubed. Slices are counted from
 * the bottom of the hollow. The cavity is given before the deformations : mirror is
 * replayed here, twist and bend keep volumes, and a taper scales each slice by s(y)².
 */
export function capacityCurve(cavity: Field, p: { mirror: boolean; taper: number }, steps = 20, n = 80, bound = 1.15): number[] {
  const st = (2 * bound) / n, slice = new Float64Array(n)
  for (let j = 0; j < n; j++) {
    const y = -bound + (j + 0.5) * st
    let c = 0
    for (let k = 0; k < n; k++) { const z = -bound + (k + 0.5) * st; for (let i = 0; i < n; i++) { const x = -bound + (i + 0.5) * st; if (cavity(p.mirror ? Math.abs(x) : x, y, z) < 0) c++ } }
    const s = Math.abs(p.taper) > 0.001 ? Math.max(0.05, Math.min(3, 1 - p.taper * (y * 0.5))) : 1
    slice[j] = c * st * st * st * s * s
  }
  let lo = 0, hi = n - 1
  while (lo < n && slice[lo] === 0) lo++
  while (hi >= 0 && slice[hi] === 0) hi--
  const out: number[] = []
  for (let q = 0; q <= steps; q++) {
    const level = lo + (q / steps) * (hi - lo + 1)
    let v = 0
    for (let j = lo; j <= hi; j++) v += slice[j] * Math.max(0, Math.min(1, level - j))
    out.push(v)
  }
  return out
}

/** Bounding box of a solid, by sampling, and where its top is (for the pouring spare). */
export function solidBox(solid: Field, n = 64, bound = 1.2): { box: Box; top: [number, number] } | null {
  const st = (2 * bound) / n, min: [number, number, number] = [9, 9, 9], max: [number, number, number] = [-9, -9, -9]
  let tx = 0, tz = 0, tc = 0, ty = -9
  for (let j = n - 1; j >= 0; j--) {
    const y = -bound + (j + 0.5) * st
    for (let k = 0; k < n; k++) { const z = -bound + (k + 0.5) * st; for (let i = 0; i < n; i++) {
      const x = -bound + (i + 0.5) * st
      if (solid(x, y, z) >= 0) continue
      if (x < min[0]) min[0] = x; if (x > max[0]) max[0] = x; if (y < min[1]) min[1] = y; if (y > max[1]) max[1] = y; if (z < min[2]) min[2] = z; if (z > max[2]) max[2] = z
      if (ty < -8) ty = y
      if (y > ty - 2.5 * st) { tx += x; tz += z; tc++ }
    } }
  }
  if (!tc) return null
  const h = st / 2
  // Le haut de la pièce décide si un moule en une partie est ouvert : on le cherche finement.
  let yTop = max[1] + h
  const any = (y: number) => { for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) if (solid(-bound + (i + 0.5) * st, y, -bound + (k + 0.5) * st) < 0) return true; return false }
  for (let q = 0; q < 14 && !any(yTop); q++) yTop -= st / 7
  return { box: { min: [min[0] - h, min[1] - h, min[2] - h], max: [max[0] + h, yTop, max[2] + h] }, top: [tx / tc, tz / tc] }
}

/**
 * DÉPOUILLE — the share of the piece a rigid mould would not let go.
 * A mould part pulls away in a straight line ; a point of the piece is free if nothing but
 * the piece itself lies between it and the way out. Two halves : the way out is the parting
 * plane, seen from each side. One part : it is the open top.
 * Returns the locked fraction of the piece's volume (0 = it demoulds).
 */
export function undercut(solid: Field, box: Box, parts: 1 | 2, n = 72): number {
  const [x0, y0, z0] = box.min, [x1, y1, z1] = box.max
  const sx = (x1 - x0) / n, sy = (y1 - y0) / n, sz = (z1 - z0) / n, cx = (x0 + x1) / 2
  let inside = 0, locked = 0
  if (parts === 1) {
    for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) {
      const x = x0 + (i + 0.5) * sx, z = z0 + (k + 0.5) * sz
      let blocked = false
      for (let j = n - 1; j >= 0; j--) { if (solid(x, y0 + (j + 0.5) * sy, z) < 0) { inside++; if (blocked) locked++ } else blocked = true }
    }
  } else {
    for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) {
      const y = y0 + (j + 0.5) * sy, z = z0 + (k + 0.5) * sz
      for (const dir of [1, -1]) {
        let blocked = false
        for (let i = 0; i < n / 2; i++) { if (solid(cx + dir * (i + 0.5) * sx, y, z) < 0) { inside++; if (blocked) locked++ } else blocked = true }
      }
    }
  }
  return inside ? locked / inside : 0
}

const sdBoxAt = (b: Box) => (x: number, y: number, z: number) => {
  const qx = Math.abs(x - (b.min[0] + b.max[0]) / 2) - (b.max[0] - b.min[0]) / 2, qy = Math.abs(y - (b.min[1] + b.max[1]) / 2) - (b.max[1] - b.min[1]) / 2, qz = Math.abs(z - (b.min[2] + b.max[2]) / 2) - (b.max[2] - b.min[2]) / 2
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0)
}

/**
 * The mould parts as fields, with the block they are cut from.
 *
 *  1 part : a block open at the top, the piece carved out of it.
 *  2 parts : the block rises above the piece and a pouring spare joins the piece to its top
 *  face (the section of the piece's top carried straight up, and a funnel when that section
 *  is a mere point) ; it is split on the vertical plane through its middle, part A carries
 *  the keys, part B their sockets, wider by `tol`.
 */
export function moldFields(solid: Field, box: Box, top: [number, number], m: MoldSpec, vox: number): { fields: Field[]; block: Box; keys: number } {
  const w = Math.max(m.wall, 3 * vox), [x0, y0, z0] = box.min, [x1, y1, z1] = box.max
  if (m.parts === 1) {
    const block: Box = { min: [x0 - w, y0 - w, z0 - w], max: [x1 + w, y1 - 1.5 * vox, z1 + w] }
    const b = sdBoxAt(block)
    return { fields: [(x, y, z) => Math.max(b(x, y, z), -solid(x, y, z))], block, keys: 0 }
  }
  const spare = Math.max(0.1, 0.5 * w), yTop = y1 + spare, cx = (x0 + x1) / 2
  const block: Box = { min: [x0 - w, y0 - w, z0 - w], max: [x1 + w, yTop, z1 + w] }
  const b = sdBoxAt(block), ySec = y1 - 1.5 * vox
  const cav: Field = (x, y, z) => {
    const s = solid(x, y, z)
    if (y < ySec - 0.05) return s
    const funnel = Math.max(Math.hypot(x - top[0], z - top[1]) - (0.06 + 0.45 * Math.max(0, y - ySec)), ySec - 0.05 - y)
    return Math.min(s, y > ySec ? solid(x, ySec, z) : 1e9, funnel)
  }
  // Clés : aux quatre coins du plan de joint, au milieu de la marge de plâtre.
  const rk = Math.max(2 * vox, (0.5 + 0.5 * Math.max(0, Math.min(1, m.keySize))) * 0.3 * w), d = Math.max(0.5 * w, rk + 1.5 * vox)
  const at: [number, number][] = [[block.min[1] + d, block.min[2] + d], [block.min[1] + d, block.max[2] - d], [block.max[1] - d, block.min[2] + d], [block.max[1] - d, block.max[2] - d]]
  const keys = (grow: number): Field => (x, y, z) => {
    let best = 1e9
    for (const [ky, kz] of at) {
      const dx = x - cx, rho = Math.hypot(y - ky, z - kz)
      // plot conique : il s'affine en s'éloignant du plan ; demi-sphère : centrée sur le plan
      const v = m.key === 'cone' ? Math.max(rho - (rk - 0.45 * Math.max(0, dx)), dx - 0.8 * rk, -dx - rk) : Math.hypot(dx, rho) - rk
      if (v < best) best = v
    }
    return best - grow
  }
  const bump = keys(0), socket = keys(Math.max(0, m.tol))
  return {
    block, keys: at.length,
    fields: [
      (x, y, z) => Math.max(Math.min(Math.max(b(x, y, z), x - cx), Math.max(bump(x, y, z), b(x, y, z))), -cav(x, y, z)),
      (x, y, z) => Math.max(b(x, y, z), cx - x, -cav(x, y, z), -socket(x, y, z)),
    ],
  }
}

/** Plaster and water for a mould volume in litres — the potter's rule of thumb for casting
 *  plaster (about 73 parts of water for 100 of plaster by weight). A guide, not a recipe :
 *  the data sheet of the plaster in hand wins. */
export function plasterMix(litres: number): { plasterKg: number; waterL: number } {
  return { plasterKg: litres * 0.995, waterL: litres * 0.722 }
}
