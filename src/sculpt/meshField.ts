/**
 * Arbitrary MESH → signed-distance FIELD, so a sculpted blob or an imported model can be
 * fed into the organic-parametric pipeline (shelled, perforated, twisted) exactly like the
 * built-in primitives.
 *
 * Two halves, both needed:
 *  - MAGNITUDE : nearest-surface distance via a BVH (three-mesh-bvh) — exact and fast.
 *  - SIGN      : scanline winding (crossings counted with their direction, so overlapping
 *    objects unite), voted over the three axes. One ray per (y,z) row instead of one per grid point
 *    (dim² casts instead of dim³ — ~50× fewer at dim 56), then each sample along the row
 *    sums the crossings ahead of it: non-zero ⇒ inside. Exact for watertight meshes, and it
 *    degrades gracefully rather than inverting whole regions the way a flood fill can.
 *
 * The result is BAKED into a grid once, then sampled trilinearly — so marching cubes can
 * run at high resolution over it cheaply, and the costly mesh queries happen a single time.
 */
import * as THREE from 'three'
import { MeshBVH } from 'three-mesh-bvh'
import type { Field } from '../morpho/marching'

/** Le champ d'un objet, et ce que les effets doivent savoir de lui. */
export interface BodyField extends Field {
  /** Déjà une paroi (objet creux, feuille, monture) : ni l'évider ni la dédoubler. */
  wall?: boolean
  /** 0 au dehors, 1 dans le creux d'un récipient : les reliefs restent sur la peau extérieure. */
  hollow?: Field
}

export interface MeshFieldOpts {
  grid?: number          // résolution du grid SDF (56 ≈ bon compromis détail/temps)
  bound?: number         // demi-étendue du domaine échantillonné
  fit?: number           // plus grande dimension après recentrage/mise à l'échelle
  onProgress?: (t: number) => void
}

/** Center + uniformly scale a geometry so its largest dimension equals `fit`. */
export function fitGeometry(g: THREE.BufferGeometry, fit: number): THREE.BufferGeometry {
  const out = g.clone()
  out.computeBoundingBox()
  const bb = out.boundingBox!
  const c = bb.getCenter(new THREE.Vector3()), s = bb.getSize(new THREE.Vector3())
  const k = fit / Math.max(s.x, s.y, s.z, 1e-4)
  out.translate(-c.x, -c.y, -c.z)
  out.scale(k, k, k)
  out.computeBoundingBox()
  return out
}

/**
 * Bake `geo` into a signed distance grid and return a trilinear sampler (negative inside).
 * Throws if the geometry has no triangles.
 */
export function meshToField(geo: THREE.BufferGeometry, opts: MeshFieldOpts = {}): BodyField {
  const grid = Math.max(16, Math.min(96, Math.round(opts.grid ?? 56)))
  const bound = opts.bound ?? 1.15
  const fit = opts.fit ?? bound * 1.35
  const onProgress = opts.onProgress

  const src = fitGeometry(geo, fit)
  if (!src.getAttribute('position') || src.getAttribute('position').count < 3) throw new Error('Maillage vide')
  if (!src.getIndex()) {
    // BVH wants an index; a raw triangle soup gets a trivial one.
    const n = src.getAttribute('position').count
    const idx = n > 65535 ? new Uint32Array(n) : new Uint16Array(n)
    for (let i = 0; i < n; i++) idx[i] = i
    src.setIndex(new THREE.BufferAttribute(idx, 1))
  }
  const bvh = new MeshBVH(src)

  const dim = grid + 1
  const step = (bound * 2) / grid
  const dist = new Float32Array(dim * dim * dim)
  const inside = new Uint8Array(dim * dim * dim)
  const at = (i: number, j: number, k: number) => i + j * dim + k * dim * dim

  // ── SIGN : one ray per (y,z) scanline, crossings sorted along +X ──
  // Two degeneracies must be handled or the parity silently inverts:
  //  - a ray exactly on the lattice runs along SHARED EDGES and each crossing is reported
  //    twice → the count turns even and the interior reads as exterior. A sub-cell,
  //    non-commensurate JITTER moves the ray off every edge/vertex it would otherwise hit.
  //  - belt and braces: collapse crossings that are still coincident within 1e-6.
  const JY = 7.3e-5, JZ = 3.1e-5   // « irrationnels » vis-à-vis du pas de grille
  // Un maillage importé ou allégé a des défauts (arête manquante, face double) : un seul rayon faussé
  // retournait toute sa rangée, d'où des aiguilles. Trois directions votent, deux voix décident.
  const votes = new Uint8Array(dim * dim * dim), dirs = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)]
  const strides = [1, dim, dim * dim], x0 = -bound - 1
  const walls = new Uint8Array(dim * dim * dim)   // directions (sur 6) où l'objet barre la vue
  for (let a = 0; a < 3; a++) {
    const b = (a + 1) % 3, c = (a + 2) % 3, ray = new THREE.Ray(new THREE.Vector3(), dirs[a])
    for (let k = 0; k < dim; k++) {
      for (let j = 0; j < dim; j++) {
        ray.origin.setComponent(a, x0); ray.origin.setComponent(b, -bound + j * step + JY); ray.origin.setComponent(c, -bound + k * step + JZ)
        const raw = (bvh.raycast(ray, THREE.DoubleSide) as { point: THREE.Vector3; face: { normal: THREE.Vector3 } }[]).map((h) => ({ v: h.point.getComponent(a), s: h.face.normal.getComponent(a) > 0 ? 1 : -1 })).sort((p, q) => p.v - q.v), xs: number[] = [], ahead: number[] = []
        for (const h of raw) if (!xs.length || h.v - xs[xs.length - 1] > 1e-6 || h.s !== ahead[ahead.length - 1]) { xs.push(h.v); ahead.push(h.s) }
        if (xs.length < 2) continue
        // Sens des traversées : deux objets qui se croisent se réunissent, une paroi repliée sur elle-même reste pleine.
        // Un rayon dont le compte n'est pas nul a passé un défaut (trou, face retournée) : la parité y est plus sûre.
        for (let q = xs.length - 2; q >= 0; q--) ahead[q] += ahead[q + 1]
        const sane = ahead[0] === 0
        const base = j * strides[b] + k * strides[c]; let n = 0
        for (let i = 0; i < dim; i++) {
          const x = -bound + i * step
          while (n < xs.length && xs[n] < x) n++
          const at0 = base + i * strides[a]
          if (n < xs.length && (sane ? ahead[n] !== 0 : (xs.length - n) % 2 === 1)) votes[at0]++
          walls[at0] += (n > 0 ? 1 : 0) + (n < xs.length ? 1 : 0)
        }
      }
      if (onProgress && k % 8 === 0) onProgress(((a + k / dim) / 3) * 0.25)
    }
  }
  for (let n = 0; n < votes.length; n++) inside[n] = votes[n] > 1 ? 1 : 0

  // ── MAGNITUDE : nearest point on the surface ──
  // Exact près de la surface, où vit le détail ; au loin la distance est presque linéaire :
  // un nœud sur trois est mesuré, les autres interpolés. Quatre fois moins de recherches.
  const pt = new THREE.Vector3()
  const target = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 }
  const measure = (i: number, j: number, k: number) => {
    pt.set(-bound + i * step, -bound + j * step, -bound + k * step)
    try { return bvh.closestPointToPoint(pt, target) ? target.distance : bound * 2 } catch { return bound * 2 }
  }
  const F = grid >= 72 && grid % 3 === 0 ? 3 : 1, close = F * step * 2
  for (let k = 0; k < dim; k += F) { for (let j = 0; j < dim; j += F) for (let i = 0; i < dim; i += F) dist[at(i, j, k)] = measure(i, j, k); onProgress?.(0.25 + (k / dim) * (F > 1 ? 0.25 : 0.75)) }
  if (F > 1) for (let k = 0; k < dim; k++) {
    const k0 = Math.min(dim - 1 - F, k - (k % F)), tz = (k - k0) / F
    for (let j = 0; j < dim; j++) {
      const j0 = Math.min(dim - 1 - F, j - (j % F)), ty = (j - j0) / F
      for (let i = 0; i < dim; i++) {
        if (i % F === 0 && j % F === 0 && k % F === 0) continue
        const i0 = Math.min(dim - 1 - F, i - (i % F)), tx = (i - i0) / F
        const row = (b: number, c: number) => dist[at(i0, b, c)] * (1 - tx) + dist[at(i0 + F, b, c)] * tx
        const d = (row(j0, k0) * (1 - ty) + row(j0 + F, k0) * ty) * (1 - tz) + (row(j0, k0 + F) * (1 - ty) + row(j0 + F, k0 + F) * ty) * tz
        dist[at(i, j, k)] = d < close ? measure(i, j, k) : d
      }
    }
    onProgress?.(0.5 + (k / dim) * 0.5)
  }
  let sum = 0, count = 0
  for (let n = 0; n < dist.length; n++) if (inside[n]) { sum += dist[n]; count++; dist[n] = -dist[n] }
  // Profondeur moyenne : e/4 dans une paroi d'épaisseur e, r/4 dans une boule de rayon r.
  const wall = !count || (4 * sum) / count < 0.16

  // ── PAROIS MINCES : sous deux mailles, une paroi se troue dès qu'elle passe entre deux nœuds.
  //    Là, et là seulement, on l'épaissit jusqu'à ce que la grille la tienne. ──
  const least = step * 2.2, dir = new THREE.Vector3(), probe = new THREE.Ray()
  if (!count) for (let n = 0; n < dist.length; n++) dist[n] -= least / 2      // feuille sans épaisseur
  else for (let k = 0; k < dim; k++) for (let j = 0; j < dim; j++) for (let i = 0; i < dim; i++) {
    const n = at(i, j, k), d = Math.abs(dist[n])
    if (d > step * 2 || d < 1e-7) continue
    measure(i, j, k)
    // Vers l'intérieur de la matière, depuis le point de peau le plus proche.
    dir.subVectors(target.point, pt).multiplyScalar((inside[n] ? -1 : 1) / d)
    probe.origin.copy(target.point).addScaledVector(dir, 1e-4); probe.direction.copy(dir)
    const hit = bvh.raycastFirst(probe, THREE.DoubleSide)
    if (hit && hit.distance < least) dist[n] -= (least - hit.distance) / 2
  }

  // ── CREUX : un point du vide que l'objet entoure de cinq côtés sur six. La matière prend l'avis
  //    du vide voisin, pour que les deux faces d'une paroi se distinguent. ──
  let mask = new Float32Array(dist.length).fill(-1)
  for (let n = 0; n < mask.length; n++) if (!inside[n]) mask[n] = walls[n] >= 5 ? 1 : 0
  for (let pass = 0; pass < 2; pass++) {
    const next = mask.slice()
    for (let k = 1; k < dim - 1; k++) for (let j = 1; j < dim - 1; j++) for (let i = 1; i < dim - 1; i++) {
      const n = at(i, j, k); if (mask[n] >= 0) continue
      let s = 0, c = 0
      for (const o of strides) for (const q of [n - o, n + o]) if (mask[q] >= 0) { s += mask[q]; c++ }
      if (c) next[n] = s / c
    }
    mask = next
  }
  for (let n = 0; n < mask.length; n++) if (mask[n] < 0) mask[n] = 0
  onProgress?.(1)

  // ── Trilinear sampler ; outside the baked domain we extrapolate outward so marching
  //    cubes never sees a spurious surface at the domain wall. ──
  const sampler = (grid: Float32Array, off: boolean): Field => (x, y, z) => {
    const fx = (x + bound) / step, fy = (y + bound) / step, fz = (z + bound) / step
    if (fx < 0 || fy < 0 || fz < 0 || fx > dim - 1 || fy > dim - 1 || fz > dim - 1) {
      return off ? 0 : Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) - bound + 0.01
    }
    const i0 = Math.min(dim - 2, Math.floor(fx)), j0 = Math.min(dim - 2, Math.floor(fy)), k0 = Math.min(dim - 2, Math.floor(fz))
    const tx = fx - i0, ty = fy - j0, tz = fz - k0
    const g = (i: number, j: number, k: number) => grid[at(i, j, k)]
    const c00 = g(i0, j0, k0) * (1 - tx) + g(i0 + 1, j0, k0) * tx
    const c10 = g(i0, j0 + 1, k0) * (1 - tx) + g(i0 + 1, j0 + 1, k0) * tx
    const c01 = g(i0, j0, k0 + 1) * (1 - tx) + g(i0 + 1, j0, k0 + 1) * tx
    const c11 = g(i0, j0 + 1, k0 + 1) * (1 - tx) + g(i0 + 1, j0 + 1, k0 + 1) * tx
    return (c00 * (1 - ty) + c10 * ty) * (1 - tz) + (c01 * (1 - ty) + c11 * ty) * tz
  }
  return Object.assign(sampler(dist, false), { wall, hollow: sampler(mask, true) })
}
