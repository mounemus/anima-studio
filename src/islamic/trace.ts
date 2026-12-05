/**
 * Art islamique — du dessin au volume. Tout dessin de l'atelier (motif, arabesque, calligraphie) se résume à
 * une image « matière ou vide » ; d'elle on tire :
 *  - ses contours (carrés baladeurs, à moins d'un pixel près, puis simplifiés) : découpe laser ou CNC,
 *    panneau ajouré à extruder ;
 *  - un bas-relief fermé (la hauteur suit l'image, adoucie ou non) : stuc sculpté, impression, moule.
 * Fonctions pures : l'atelier fournit l'image et met à l'échelle.
 */
export interface Loop { pts: number[]; area: number }                 // contour fermé à plat [x0, y0, …] ; aire > 0 : plein, < 0 : trou
export interface Outline { outer: number[]; holes: number[][] }

const loopArea = (p: number[]) => { let a = 0; for (let i = 0, n = p.length; i < n; i += 2) a += p[i] * p[(i + 3) % n] - p[(i + 2) % n] * p[i + 1]; return a / 2 }

/** Douglas-Peucker sur un contour fermé (coupé en deux aux points les plus éloignés l'un de l'autre). */
export function simplifyLoop(p: number[], tol: number): number[] {
  const n = p.length / 2
  if (n < 5 || tol <= 0) return p
  let far = 0, best = -1
  for (let i = 1; i < n; i++) { const d = (p[i * 2] - p[0]) ** 2 + (p[i * 2 + 1] - p[1]) ** 2; if (d > best) { best = d; far = i } }
  const keep = new Uint8Array(n); keep[0] = keep[far] = 1
  const stack: [number, number][] = [[0, far], [far, n]]
  while (stack.length) {
    const [a, b] = stack.pop()!, bx = p[(b % n) * 2], by = p[(b % n) * 2 + 1], ax = p[a * 2], ay = p[a * 2 + 1]
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy)
    let worst = 0, at = -1
    for (let i = a + 1; i < b; i++) {
      const px = p[i * 2] - ax, py = p[i * 2 + 1] - ay
      const d = len < 1e-9 ? Math.hypot(px, py) : Math.abs(px * dy - py * dx) / len   // bouts confondus : distance au point
      if (d > worst) { worst = d; at = i }
    }
    if (worst > tol && at > 0) { keep[at] = 1; stack.push([a, at], [at, b]) }
  }
  const out: number[] = []
  for (let i = 0; i < n; i++) if (keep[i]) out.push(p[i * 2], p[i * 2 + 1])
  return out.length >= 6 ? out : p
}

/**
 * Contours de niveau `iso` d'une image w × h (valeurs 0 à 1, rangées de haut en bas). Hors de l'image tout est vide,
 * donc chaque contour se referme. La matière est toujours à gauche du sens de parcours.
 */
export function traceMask(f: ArrayLike<number>, w: number, h: number, iso = 0.5, tol = 0.35): Loop[] {
  const W = w + 2, at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : f[y * w + x])
  // Arêtes de la grille élargie d'un pixel : horizontales (x, y)-(x+1, y) numérotées 2·k, verticales 2·k + 1.
  const eid = (x: number, y: number, vert: number) => ((y + 1) * W + (x + 1)) * 2 + vert
  const px = new Map<number, [number, number]>(), next = new Map<number, number>()
  const cut = (x: number, y: number, vert: number) => {
    const id = eid(x, y, vert)
    if (!px.has(id)) { const a = at(x, y), b = vert ? at(x, y + 1) : at(x + 1, y), t = Math.min(1, Math.max(0, (iso - a) / (b - a || 1e-12))); px.set(id, vert ? [x, y + t] : [x + t, y]) }
    return id
  }
  for (let y = -1; y < h; y++) for (let x = -1; x < w; x++) {
    const a = at(x, y), b = at(x + 1, y), c = at(x + 1, y + 1), d = at(x, y + 1)
    const k = (a >= iso ? 1 : 0) | (b >= iso ? 2 : 0) | (c >= iso ? 4 : 0) | (d >= iso ? 8 : 0)
    if (k === 0 || k === 15) continue
    const T = () => cut(x, y, 0), Rt = () => cut(x + 1, y, 1), B = () => cut(x, y + 1, 0), Lf = () => cut(x, y, 1)
    const seg = (from: number, to: number) => next.set(from, to)
    const mid = (a + b + c + d) / 4 >= iso
    // Repère image (y vers le bas) : la matière reste à droite à l'écran, ce qui est « à gauche » en y vers le haut.
    switch (k) {
      case 1: seg(T(), Lf()); break
      case 2: seg(Rt(), T()); break
      case 3: seg(Rt(), Lf()); break
      case 4: seg(B(), Rt()); break
      case 5: if (mid) { seg(T(), Rt()); seg(B(), Lf()) } else { seg(T(), Lf()); seg(B(), Rt()) } break
      case 6: seg(B(), T()); break
      case 7: seg(B(), Lf()); break
      case 8: seg(Lf(), B()); break
      case 9: seg(T(), B()); break
      case 10: if (mid) { seg(Rt(), B()); seg(Lf(), T()) } else { seg(Rt(), T()); seg(Lf(), B()) } break
      case 11: seg(Rt(), B()); break
      case 12: seg(Lf(), Rt()); break
      case 13: seg(T(), Rt()); break
      case 14: seg(Lf(), T()); break
    }
  }
  const loops: Loop[] = [], done = new Set<number>()
  for (const start of next.keys()) {
    if (done.has(start)) continue
    const pts: number[] = []
    for (let e = start; !done.has(e); e = next.get(e)!) { done.add(e); const p = px.get(e)!; pts.push(p[0], p[1]); if (!next.has(e)) break }
    if (pts.length < 6) continue
    const s = simplifyLoop(pts, tol), a = loopArea(s)
    if (Math.abs(a) > 0.5) loops.push({ pts: s, area: a })
  }
  return loops
}

const inLoop = (p: number[], x: number, y: number) => {
  let c = false
  for (let i = 0, n = p.length, j = n - 2; i < n; j = i, i += 2) if ((p[i + 1] > y) !== (p[j + 1] > y) && x < ((p[j] - p[i]) * (y - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) c = !c
  return c
}

/** Range les contours : chaque plein avec les trous qu'il contient directement. */
export function outlines(loops: Loop[]): Outline[] {
  const solids = loops.filter((l) => l.area > 0).sort((a, b) => a.area - b.area), out = solids.map((s) => ({ outer: s.pts, holes: [] as number[][] }))
  for (const hole of loops) {
    if (hole.area >= 0) continue
    const i = solids.findIndex((s) => s.area > -hole.area && inLoop(s.pts, hole.pts[0], hole.pts[1]))   // le plus petit plein qui le contient
    if (i >= 0) out[i].holes.push(hole.pts)
  }
  return out
}

export interface Solid { positions: Float32Array; indices: Uint32Array }

/**
 * Bas-relief fermé : une grille nx × ny de hauteurs (0 à 1, rangées de haut en bas) posée sur une semelle.
 * Dimensions `sx` × `sy`, relief de `depth` au-dessus d'une semelle de `base` ; z vers le haut, y vers le haut.
 */
export function reliefSolid(hgt: ArrayLike<number>, nx: number, ny: number, sx: number, sy: number, depth: number, base: number): Solid {
  const top = nx * ny, ring: number[] = []
  for (let x = 0; x < nx; x++) ring.push(x)
  for (let y = 1; y < ny; y++) ring.push(y * nx + nx - 1)
  for (let x = nx - 2; x >= 0; x--) ring.push((ny - 1) * nx + x)
  for (let y = ny - 2; y >= 1; y--) ring.push(y * nx)
  const pos = new Float32Array((top + ring.length + 1) * 3), idx: number[] = []
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) { const o = (y * nx + x) * 3; pos[o] = (x / (nx - 1)) * sx; pos[o + 1] = (1 - y / (ny - 1)) * sy; pos[o + 2] = base + depth * Math.min(1, Math.max(0, hgt[y * nx + x])) }
  ring.forEach((v, i) => { const o = (top + i) * 3; pos[o] = pos[v * 3]; pos[o + 1] = pos[v * 3 + 1]; pos[o + 2] = 0 })
  const centre = top + ring.length; pos[centre * 3] = sx / 2; pos[centre * 3 + 1] = sy / 2
  for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) { const a = y * nx + x, b = a + 1, c = a + nx, d = c + 1; idx.push(a, c, b, b, c, d) }
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length, a = ring[i], b = ring[j], a0 = top + i, b0 = top + j
    idx.push(a, b, b0, a, b0, a0, centre, a0, b0)          // paroi, puis dessous en éventail
  }
  return { positions: pos, indices: new Uint32Array(idx) }
}

/**
 * Plaque ajourée à dessus sculpté : la matière est là où l'image `f` atteint `iso` (bords au sous-pixel, par carrés
 * baladeurs comme `traceMask`), son dessus monte à `depth · z` et son dessous est plat. Sert à l'entrelacs en volume :
 * le brin qui passe dessous y est plus mince que celui qui passe dessus. Mêmes repères que `reliefSolid`. Maillage fermé.
 */
export function piercedSolid(f: ArrayLike<number>, z: ArrayLike<number>, nx: number, ny: number, sx: number, sy: number, depth: number, iso = 0.5): Solid {
  const pos: number[] = [], idx: number[] = []
  const inImg = (x: number, y: number) => x >= 0 && y >= 0 && x < nx && y < ny
  const val = (x: number, y: number) => (inImg(x, y) ? f[y * nx + x] : 0)
  const node = new Int32Array(nx * ny).fill(-1), cutH = new Int32Array(nx * ny).fill(-1), cutV = new Int32Array(nx * ny).fill(-1)
  // Chaque point existe deux fois : dessus (numéro 2·i) et dessous (2·i + 1).
  const put = (x: number, y: number, zz: number) => { const i = pos.length / 6, X = (x / (nx - 1)) * sx, Y = (1 - y / (ny - 1)) * sy; pos.push(X, Y, depth * Math.min(1, Math.max(0, zz)), X, Y, 0); return i }
  const nodeAt = (x: number, y: number) => { const k = y * nx + x; if (node[k] < 0) node[k] = put(x, y, z[k]); return node[k] }
  // Point de coupe sur l'arête qui part de (x, y) vers la droite (vert = 0) ou vers le bas (vert = 1).
  const cut = (x: number, y: number, vert: 0 | 1) => {
    const x2 = x + 1 - vert, y2 = y + vert
    if (!inImg(x, y) || !inImg(x2, y2)) return inImg(x, y) ? nodeAt(x, y) : nodeAt(x2, y2)   // bord du panneau : la paroi tombe à l'aplomb du dernier point
    const store = vert ? cutV : cutH, k = y * nx + x
    if (store[k] < 0) { const a = val(x, y), b = val(x2, y2), t = Math.min(1, Math.max(0, (iso - a) / (b - a || 1e-12))); store[k] = put(vert ? x : x + t, vert ? y + t : y, a >= iso ? z[k] : z[y2 * nx + x2]) }
    return store[k]
  }
  for (let y = -1; y < ny; y++) for (let x = -1; x < nx; x++) {
    const a = val(x, y) >= iso, b = val(x + 1, y) >= iso, c = val(x + 1, y + 1) >= iso, d = val(x, y + 1) >= iso
    if (!a && !b && !c && !d) continue
    // Tour de la case : coin, coupe, coin, coupe… Un coin y figure s'il est dans la matière, une coupe si ses deux coins diffèrent.
    const ring: number[] = [], isCut: boolean[] = []
    const corner = (on: boolean, cx: number, cy: number) => { if (on) { ring.push(nodeAt(cx, cy)); isCut.push(false) } }
    const edge = (p: boolean, q: boolean, ex: number, ey: number, vert: 0 | 1) => { if (p !== q) { ring.push(cut(ex, ey, vert)); isCut.push(true) } }
    corner(a, x, y); edge(a, b, x, y, 0); corner(b, x + 1, y); edge(b, c, x + 1, y, 1); corner(c, x + 1, y + 1); edge(d, c, x, y + 1, 0); corner(d, x, y + 1); edge(a, d, x, y, 1)
    let polys = [ring.map((_, i) => i)]
    // Deux coins opposés seuls : reliés par le centre de la case, ou séparés (même règle que `traceMask`).
    if (a === c && b === d && a !== b && (val(x, y) + val(x + 1, y) + val(x + 1, y + 1) + val(x, y + 1)) / 4 < iso) polys = a ? [[0, 1, 5], [2, 3, 4]] : [[0, 1, 2], [3, 4, 5]]
    for (const pl of polys) {
      const n = pl.length
      for (let i = 0; i < n; i++) {
        const u = pl[i], v = pl[(i + 1) % n]
        if (isCut[u] && isCut[v] && ring[u] !== ring[v]) { const U = ring[u] * 2, V = ring[v] * 2; idx.push(U, V, V + 1, U, V + 1, U + 1) }   // paroi
      }
      const vs = pl.map((i) => ring[i]).filter((v, i, l) => v !== l[(i + n - 1) % n])   // points confondus au bord du panneau
      for (let i = 1; i + 1 < vs.length; i++) idx.push(vs[0] * 2, vs[i + 1] * 2, vs[i] * 2, vs[0] * 2 + 1, vs[i] * 2 + 1, vs[i + 1] * 2 + 1)
    }
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx) }
}

/**
 * Dessus bombé ou biseauté d'une forme quelconque : la hauteur relative de la matière suit sa distance au bord,
 * sur `r` points de grille (`shape(1)` au bord, `shape(0)` à `r` du bord et au-delà). `f` : couverture (0 à 1) ;
 * le dehors de l'image compte comme du vide. Distance par chanfrein, deux passes.
 */
export function crownMap(f: ArrayLike<number>, nx: number, ny: number, r: number, shape: (u: number) => number): Float32Array {
  const d = new Float32Array(nx * ny), S = Math.SQRT2
  for (let i = 0; i < d.length; i++) d[i] = f[i] >= 0.999 ? 1e9 : Math.max(0, f[i] - 0.5)
  const at = (i: number, j: number, w: number) => (i < 0 || j < 0 || i >= nx || j >= ny ? w - 0.5 : d[j * nx + i] + w)
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) d[j * nx + i] = Math.min(d[j * nx + i], at(i - 1, j, 1), at(i, j - 1, 1), at(i - 1, j - 1, S), at(i + 1, j - 1, S))
  for (let j = ny - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) d[j * nx + i] = Math.min(d[j * nx + i], at(i + 1, j, 1), at(i, j + 1, 1), at(i + 1, j + 1, S), at(i - 1, j + 1, S))
  return d.map((v) => shape(1 - Math.min(1, v / Math.max(1e-6, r))))
}

/** Volume signé d'un maillage (positif si les faces regardent dehors) et test « chaque arête deux fois, en sens opposés ». */
export function solidCheck(s: Solid): { volume: number; closed: boolean } {
  const p = s.positions, ix = s.indices, dir = new Map<number, number>(), nv = p.length / 3
  let v = 0
  for (let t = 0; t < ix.length; t += 3) {
    const a = ix[t] * 3, b = ix[t + 1] * 3, c = ix[t + 2] * 3
    v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) + p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])
    for (let e = 0; e < 3; e++) { const k = ix[t + e] * nv + ix[t + ((e + 1) % 3)]; dir.set(k, (dir.get(k) ?? 0) + 1) }
  }
  let closed = true
  for (const [k, n] of dir) { const a = Math.floor(k / nv), b = k % nv; if (n !== 1 || dir.get(b * nv + a) !== 1) { closed = false; break } }
  return { volume: v / 6, closed }
}

/** Mosaïque : réduit l'image à des cases pleines ou vides (une case est pleine si la matière en couvre plus de la moitié). */
export function tesserae(f: ArrayLike<number>, w: number, h: number, cell: number): { cols: number; rows: number; on: Uint8Array; count: number } {
  const cols = Math.max(1, Math.floor(w / cell)), rows = Math.max(1, Math.floor(h / cell)), on = new Uint8Array(cols * rows)
  let count = 0
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    let s = 0, n = 0
    for (let y = Math.floor(r * cell); y < Math.min(h, Math.floor((r + 1) * cell)); y++) for (let x = Math.floor(c * cell); x < Math.min(w, Math.floor((c + 1) * cell)); x++) { s += f[y * w + x]; n++ }
    if (n && s / n > 0.5) { on[r * cols + c] = 1; count++ }
  }
  return { cols, rows, on, count }
}
