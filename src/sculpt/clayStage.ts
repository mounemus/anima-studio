/**
 * Scène du modelage : relie le moteur (`clay.ts`) à l'écran. Un geste (souris, stylet, doigt ou
 * main filmée) arrive en pixels par `press` / `move` / `release` ; `frame` met l'affichage à jour.
 */
import * as THREE from 'three'
import { MeshBVH } from 'three-mesh-bvh'
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js'
import { Clay, GRABS, MARKS, symmetries, joinMeshes, type Vdm, type Brush, type DabOpts, type MeshIn, type Piece } from './clay'
import { polyDist, type VoxelOp, type Cut } from './voxel'
import { alphaOf, matcap, shape, saveScene, loadScene, AUTO, type Alpha, type Render } from './clayKit'
import { createCraft, CRAFTS } from './craft'
import { GIZMOS, IDLE, isLasso, TEX_TOOLS, type Info, type Opts, type Tool } from './ClayUI'
import { quadAt } from './quad'
import { vdmOf } from './vdm'
import { fallOf, pressed, type ToolSet } from './toolset'

export interface StageParams { active: boolean; tool: Tool; set: (t: Tool) => ToolSet; o: Opts; image: Alpha | null; vdm: Vdm | null; color: string }
export interface Mods { shift: boolean; ctrl: boolean; alt: boolean }
export const NO_MODS: Mods = { shift: false, ctrl: false, alt: false }
interface Stroke { tool: Tool; neg: boolean; x: number; y: number; tx: number; ty: number; rx: number; ry: number; pr: number | null; set: ToolSet; path: number; pull: number; done: boolean; last?: DabOpts; hit: THREE.Vector3; plane: THREE.Plane; r: number; uv: { x: number; y: number } | null; from: THREE.Vector3 }
interface Shown { mesh: THREE.Mesh; wire: THREE.Object3D; idx: Uint32Array; pos: Float32Array; mask: Float32Array; paint: Float32Array; bvh: MeshBVH; stale: boolean; hid?: Uint8Array; tag: string; grp?: Uint8Array; seen?: Uint8Array }

/** Masque et peinture, portés par les sommets, dans n'importe quel matériau de three. */
export function withPaint<T extends THREE.Material>(m: T): T {
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 paint; attribute float shield; attribute float tag; varying vec4 vPaint; varying float vShield; varying float vHid; flat varying vec3 vGrp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvPaint = paint; vShield = shield; vHid = step( 127.5, tag ); { float g = mod( tag, 128.0 ); vGrp = g < 0.5 ? vec3( -1.0 ) : 0.5 + 0.45 * cos( 6.2832 * ( g * 0.381966 + vec3( 0.0, 0.33, 0.67 ) ) ); }')
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vPaint; varying float vShield; varying float vHid; flat varying vec3 vGrp;').replace('#include <color_fragment>', '#include <color_fragment>\nif ( vHid > 0.01 ) discard;\nif ( vGrp.x >= 0.0 ) diffuseColor.rgb = mix( diffuseColor.rgb, vGrp, 0.7 );\ndiffuseColor.rgb = mix( diffuseColor.rgb, vPaint.rgb, clamp( vPaint.a, 0.0, 1.0 ) ) * ( 1.0 - 0.68 * clamp( vShield, 0.0, 1.0 ) );')
  }
  return m
}
/** Les triangles encore visibles : tous, ou ceux dont aucun sommet n'est caché. */
function visible(idx: Uint32Array, hid?: Uint8Array): Uint32Array { if (!hid) return idx; const o = new Uint32Array(idx.length); let n = 0; for (let i = 0; i < idx.length; i += 3) if (!hid[idx[i]] && !hid[idx[i + 1]] && !hid[idx[i + 2]]) { o[n] = idx[i]; o[n + 1] = idx[i + 1]; o[n + 2] = idx[i + 2]; n += 3 } return n === idx.length ? idx : o.slice(0, n) }
/** Coordonnées de texture figées à la création : la gravure reste collée à la matière qu'on déforme. */
function uvOf(pos: Float32Array): Float32Array {
  const uv = new Float32Array((pos.length / 3) * 2)
  for (let i = 0; i < uv.length / 2; i++) { const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2], l = Math.max(1e-4, Math.hypot(x, y, z)); uv[i * 2] = Math.atan2(z, x) / (Math.PI * 2) + 0.5; uv[i * 2 + 1] = 1 - Math.acos(Math.max(-1, Math.min(1, y / l))) / Math.PI }
  return uv
}

export function createStage(d: {
  scene: THREE.Scene; camera: THREE.PerspectiveCamera; el: HTMLElement; mat: THREE.MeshStandardMaterial
  params: () => StageParams; status: (s: string) => void; publish: (i: Info) => void; busy: (p: number | null) => void
  stamp: (uv: { x: number; y: number }, last: { x: number; y: number } | null, at: THREE.Vector3, tool: Tool, r: number) => void
}) {
  const { scene, camera, el } = d, clay = new Clay(), group = new THREE.Group(); scene.add(group)
  /** Boules neuves, jamais touchées : un objet importé prend leur place au lieu de s'y ajouter. */
  const virgin = new WeakSet<Float32Array>(), ball = () => { const m = shape('boule'); virgin.add(m.pos); return m }
  clay.load([clay.make(ball(), 'Boule')])
  const shown = new Map<number, Shown>(), strokes = new Map<number, Stroke>(), queue: ((c: Clay) => string | void)[] = []
  withPaint(d.mat)
  const caps = new Map<Render, THREE.MeshMatcapMaterial>()
  const wireMat = new THREE.MeshBasicMaterial({ color: 0x0b0b10, wireframe: true, transparent: true, opacity: 0.28, polygonOffset: true, polygonOffsetFactor: -1 })
  const lineMat = new THREE.LineBasicMaterial({ color: 0x0b0b10, transparent: true, opacity: 0.6 })
  const grid = new THREE.GridHelper(6, 30, 0xff8c3c, 0x777777); (grid.material as THREE.Material).transparent = true; (grid.material as THREE.Material).opacity = 0.4; grid.visible = false; scene.add(grid)
  let looked = '', drawn = -1, told = '', hover: { x: number; y: number } | null = null, lasso: { pts: number[]; neg: boolean; h: number } | null = null

  // ── Poignées de placement ──
  const pivot = new THREE.Object3D(); scene.add(pivot)
  const giz = new TransformControls(camera, el), gizView = giz.getHelper(); scene.add(gizView); gizView.visible = false; giz.enabled = false
  const inv = new THREE.Matrix4(); let moved = false, grip = { x: 0, y: 0 }
  giz.addEventListener('mouseDown', () => { pivot.updateMatrix(); inv.copy(pivot.matrix).invert(); moved = false; grip = hover ?? grip })
  giz.addEventListener('objectChange', () => {
    // Poignée du centre : three divise par la distance au centre au moment du clic, donc presque zéro. On compte en pixels.
    if (giz.axis === 'XYZ' && giz.mode === 'scale' && hover) pivot.scale.setScalar(Math.exp((hover.x - grip.x - (hover.y - grip.y)) * 0.005))
    for (const a of ['x', 'y', 'z'] as const) pivot.scale[a] = Math.max(0.05, Math.min(20, Math.abs(pivot.scale[a]) || 0.05)); pivot.updateMatrix(); if (moved) clay.undo(); clay.transform(new THREE.Matrix4().multiplyMatrices(pivot.matrix, inv).elements); moved = true })

  const show = (p: Piece, active: boolean) => {
    let s = shown.get(p.id)
    const late = s && s.hid !== p.hid && !strokes.size       // pendant un geste, le caché s'efface à l'affichage ; le maillage suit après
    if (!s || s.idx !== p.idx || late) {
      if (s) { group.remove(s.mesh); s.mesh.geometry.dispose() }
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.BufferAttribute(p.pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(p.pos.length), 3)); g.setAttribute('uv', new THREE.BufferAttribute(uvOf(p.pos), 2))
      g.setAttribute('shield', new THREE.BufferAttribute(p.mask, 1)); g.setAttribute('paint', new THREE.BufferAttribute(p.paint, 4)); g.setAttribute('tag', new THREE.BufferAttribute(new Uint8Array(p.pos.length / 3), 1))
      g.setIndex(new THREE.BufferAttribute(p.idx, 1)); g.computeVertexNormals(); const vis = visible(p.idx, p.hid); if (vis !== p.idx) g.setIndex(new THREE.BufferAttribute(vis.length ? vis : new Uint32Array(3), 1))
      const mesh = new THREE.Mesh(g, d.mat); let wire: THREE.Object3D = new THREE.Mesh(g, wireMat)
      if (p.quad === p.idx) { // peau en quadrilatères : pas de diagonales dans le fil de fer
        const l: number[] = []; for (let f = 0; f < p.idx.length / 6; f++) { const q = quadAt(p.idx, f); if (p.hid && q.some((v) => p.hid![v])) continue; for (let j = 0; j < 4; j++) { const a = q[j], b = q[(j + 1) % 4]; if (a < b) l.push(a, b) } }
        const w = new THREE.BufferGeometry(); w.setAttribute('position', g.getAttribute('position')); w.setIndex(l); wire = new THREE.LineSegments(w, lineMat)
      }
      mesh.frustumCulled = wire.frustumCulled = false; mesh.add(wire); mesh.userData.id = p.id; group.add(mesh)
      s = { mesh, wire, idx: p.idx, pos: p.pos, mask: p.mask, paint: p.paint, bvh: new MeshBVH(g, { indirect: true } as never), stale: false, hid: p.hid, tag: '' }; shown.set(p.id, s)
    }
    const g = s.mesh.geometry, put = (n: string, a: Float32Array) => { const q = g.getAttribute(n) as THREE.BufferAttribute; q.array = a; q.needsUpdate = true }
    if (active || s.pos !== p.pos) { put('position', p.pos); s.stale = true; if (active) put('normal', clay.nrm); else g.computeVertexNormals(); s.pos = p.pos }
    if (active || s.mask !== p.mask) { put('shield', p.mask); s.mask = p.mask }
    if (active || s.paint !== p.paint) { put('paint', p.paint); s.paint = p.paint }
    const see = d.params().o.groups || d.params().tool === 'groupe', key = String(see)
    if (s.seen !== p.hid || s.grp !== p.grp || s.tag !== key) { s.seen = p.hid; s.grp = p.grp; s.tag = key; const q = g.getAttribute('tag') as THREE.BufferAttribute, a = q.array as Uint8Array; for (let i = 0; i < a.length; i++) a[i] = (p.hid?.[i] ? 128 : 0) + (see ? p.grp?.[i] ?? 0 : 0); q.needsUpdate = true }
    s.mesh.visible = p.on
  }
  const sync = () => {
    const look = `${d.params().o.groups || d.params().tool === 'groupe'}|${strokes.size > 0}`
    if (drawn === clay.version && look === looked) return
    drawn = clay.version; looked = look
    for (const [id, s] of shown) if (!clay.pieces.some((p) => p.id === id)) { group.remove(s.mesh); s.mesh.geometry.dispose(); shown.delete(id) }
    for (const p of clay.pieces) show(p, p.id === clay.cur)
  }

  // ── Viser ──
  const rc = new THREE.Raycaster(), v2 = new THREE.Vector2(), fwd = new THREE.Vector3()
  const aim = (x: number, y: number) => { const r = el.getBoundingClientRect(); v2.set(((x - r.left) / r.width) * 2 - 1, 1 - ((y - r.top) / r.height) * 2); rc.setFromCamera(v2, camera); return rc.ray }
  const pick = (x: number, y: number, only?: number) => {
    const ray = aim(x, y); let best: { point: THREE.Vector3; distance: number; uv?: THREE.Vector2; id: number; normal: THREE.Vector3 } | null = null
    for (const [id, s] of shown) {
      if (!s.mesh.visible || (only !== undefined && id !== only)) continue
      if (s.stale) { s.bvh.refit(); s.stale = false }
      const h = s.bvh.raycastFirst(ray, THREE.DoubleSide); if (h && (!best || h.distance < best.distance)) best = { point: h.point.clone(), distance: h.distance, uv: h.uv, id, normal: h.face?.normal.clone() ?? new THREE.Vector3(0, 1, 0) }
    }
    return best
  }
  /** Taille d'un pixel, dans l'unité de la scène, à la profondeur d'un point. */
  const pixel = (p: THREE.Vector3) => { camera.getWorldDirection(fwd); return (2 * Math.tan((camera.fov * Math.PI) / 360) * Math.max(0.01, p.clone().sub(camera.position).dot(fwd))) / el.clientHeight }

  const opts = (s: Stroke): DabOpts => {
    const p = d.params(), q = s.set, brush = s.tool as Brush, c = new THREE.Color(p.o.paint), up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion), v = camera.getWorldDirection(new THREE.Vector3())
    let force = Math.max(0, Math.min(1, q.force * pressed(s.pr, q.pForce, q.pCurve) * s.pull))
    if (q.even && q.mode !== 'rayon') force = 1 - (1 - Math.min(0.995, force)) ** (q.gap / 0.16)       // touches plus serrées, plus légères : même résultat
    return {
      brush, r: s.r * pressed(s.pr, q.pSize, q.pCurve), s: Math.max(0.005, force), neg: s.neg, color: [c.r, c.g, c.b],
      vdm: brush === 'vdm' ? (q.vdm === 'image' ? p.vdm : vdmOf(q.vdm)) : null, alpha: q.alpha === 'image' ? p.image : alphaOf(q.alpha), at: q.spin ? { ...q.at, rot: q.at.rot + (Math.random() * 2 - 1) * Math.PI * q.spin } : q.at, up: [up.x, up.y, up.z], roll: q.mode === 'rouler' ? s.path : undefined,
      fall: fallOf(q), view: [v.x, v.y, v.z], cyl: q.cyl, front: q.front, bare: !q.mask, stay: q.stay, grp: p.o.group, linked: q.linked, flat: q.flat, auto: q.auto, normR: q.normR, posR: q.posR, lock: q.lock, k: q.k,
    }
  }
  /** Rayon en unités de la scène : suit le zoom, ou reste fixe par rapport à l'objet. */
  const radius = (q: ToolSet, at: THREE.Vector3) => (q.space === 'objet' ? q.size / 240 : q.size * pixel(at))
  const sym = () => symmetries(d.params().o.sym)
  const craft = createCraft({ clay, camera, el, aim, pixel, sym, pick: (x, y) => { sync(); const h = pick(x, y); if (h && h.normal.dot(rc.ray.direction) > 0) h.normal.negate(); return h }, params: () => { const p = d.params(); return { tool: p.tool, size: p.set(p.tool).size, c: p.o.craft, mm: p.o.mm } }, status: d.status })
  const texStep = (s: Stroke, x: number, y: number) => { const h = pick(x, y, clay.cur); if (!h?.uv) return; d.stamp(h.uv, s.uv, h.point, s.tool, s.r); s.uv = { x: h.uv.x, y: h.uv.y } }

  const press = (h: number, x: number, y: number, pr: number | null, m: Mods): 'geste' | 'poignee' | 'vide' | 'choix' | 'occupe' => {
    const p = d.params(); hover = { x, y }
    if (job) return 'occupe'
    if (GIZMOS[p.tool] && !m.shift && !m.ctrl && giz.axis) return 'poignee'
    if (CRAFTS.includes(p.tool) && !m.shift && !m.ctrl) return craft.press(h, x, y) ? 'geste' : 'vide'
    if (p.tool === 'choisir') { if (lasso || strokes.size) return 'occupe'; lasso = { pts: [x, y], neg: m.shift || m.ctrl, h }; return 'geste' }
    if (isLasso(p.tool, p.o) && !m.shift) { if (lasso || strokes.size) return 'occupe'; lasso = { pts: [x, y], neg: p.set(p.tool).neg !== m.alt, h }; return 'geste' }
    sync()
    const hit = pick(x, y); if (!hit) return 'vide'
    if (IDLE.includes(p.tool) && (m.shift || m.ctrl)) { clay.toggle(hit.id); d.status(`${clay.chosen().length} objet(s) choisi(s).`); return 'choix' }
    if (hit.id !== clay.cur && !strokes.size && !(IDLE.includes(p.tool) && clay.chosen().some((q) => q.id === hit.id))) { clay.select(hit.id); d.status(`Objet actif : ${clay.piece.name}.`); return 'choix' }
    if (hit.id !== clay.cur) return 'occupe'
    const tool: Tool = m.shift ? 'lisser' : m.ctrl ? 'masque' : p.tool
    if (IDLE.includes(tool)) return 'vide'
    if (tool === 'gommer' && !clay.piece.layer) { d.status('Choisis d’abord un calque (onglet Calques) : cet outil retire ce qu’il contient.'); return 'occupe' }
    camera.getWorldDirection(fwd)
    // Maj et Ctrl prennent la brosse à lisser ou le masque avec leurs propres réglages, à la taille de l'outil en main.
    const own = p.set(p.tool), set = tool === p.tool ? own : { ...p.set(tool), size: own.size, space: own.space }
    const s: Stroke = { tool, neg: (tool === p.tool && own.neg) !== m.alt, x, y, tx: x, ty: y, rx: x, ry: y, pr, set, path: 0, pull: 1, done: false, hit: hit.point, from: hit.point.clone(), plane: new THREE.Plane().setFromNormalAndCoplanarPoint(fwd, hit.point), r: radius(set, hit.point), uv: null }
    if (TEX_TOOLS.includes(tool)) { strokes.set(h, s); texStep(s, x, y); return 'geste' }
    // Deux mains peuvent brosser ensemble ; attraper ou tamponner demande d'être seul.
    const solo = (t: Tool, q: ToolSet) => GRABS.includes(t as Brush) || t === 'couche' || q.flat || q.lock || q.mode === 'rayon' || q.mode === 'force'
    if (strokes.size && (solo(tool, set) || [...strokes.values()].some((q) => solo(q.tool, q.set)))) return 'occupe'
    if (![...strokes.values()].some((q) => !TEX_TOOLS.includes(q.tool))) clay.begin()
    strokes.set(h, s)
    if (GRABS.includes(tool as Brush)) clay.grab(hit.point.toArray(), opts(s), sym())
    else if (tool !== 'etirer' && tool !== 'pousser' && set.mode !== 'rouler') clay.dab(hit.point.toArray(), [0, 0, 0], opts(s), sym())
    return 'geste'
  }
  const move = (h: number, x: number, y: number, pr: number | null) => {
    hover = { x, y }; craft.move(h, x, y)
    if (lasso?.h === h) { const q = lasso.pts, n = q.length; if (d.params().o.cutShape !== 'libre' || d.params().tool === 'choisir') lasso.pts = [q[0], q[1], x, y]; else if (Math.hypot(q[n - 2] - x, q[n - 1] - y) > 5) q.push(x, y); return }
    const s = strokes.get(h); if (s) { s.rx = x; s.ry = y; s.pr = pr }
  }
  /** Fait avancer un geste vers sa cible, par touches régulières le long du trajet. */
  const advance = (s: Stroke) => {
    // Lissage du geste, puis corde : la brosse ne bouge que quand la corde se tend.
    const e = s.done ? 1 : 1 - s.set.smooth * 0.93; let gx = s.tx + (s.rx - s.tx) * e, gy = s.ty + (s.ry - s.ty) * e
    if (s.set.rope) { const l = Math.hypot(s.rx - s.tx, s.ry - s.ty); if (l <= s.set.rope) { gx = s.tx; gy = s.ty } else { const k = (l - s.set.rope) / l * e; gx = s.tx + (s.rx - s.tx) * k; gy = s.ty + (s.ry - s.ty) * k } }
    s.tx = gx; s.ty = gy
    if (s.x === s.tx && s.y === s.ty) return
    if (GRABS.includes(s.tool as Brush)) { s.x = s.tx; s.y = s.ty; const q = aim(s.x, s.y).intersectPlane(s.plane, new THREE.Vector3()); if (q) clay.pull(q.sub(s.from).toArray(), opts(s)); return }
    if ((s.set.mode === 'rayon' || s.set.mode === 'force') && !TEX_TOOLS.includes(s.tool) && s.tool !== 'etirer' && s.tool !== 'pousser') {
      s.x = s.tx; s.y = s.ty; const q = aim(s.x, s.y).intersectPlane(s.plane, new THREE.Vector3()); if (!q) return
      const o = opts(s), l = q.distanceTo(s.from); clay.restart()
      if (s.set.mode === 'force') { s.pull = Math.min(2, l / s.r); o.s = Math.max(0.005, Math.min(1, s.set.force * s.pull)) } else o.r = Math.max(s.r * 0.3, l)
      s.last = o
      for (let k = s.tool === 'tampon' || s.tool === 'vdm' ? 1 : s.set.mode === 'force' ? 8 : 4; k > 0; k--) clay.dab(s.from.toArray(), [0, 0, 0], o, sym())
      return
    }
    const gap = Math.max(1, (s.r / pixel(s.hit)) * s.set.gap)
    for (let k = 0; k < 14; k++) {
      const dx = s.tx - s.x, dy = s.ty - s.y, l = Math.hypot(dx, dy); if (l < gap) return
      s.x += (dx / l) * gap; s.y += (dy / l) * gap
      if (TEX_TOOLS.includes(s.tool)) { texStep(s, s.x, s.y); continue }
      let to: THREE.Vector3 | null
      if (s.tool === 'etirer') to = aim(s.x, s.y).intersectPlane(s.plane, new THREE.Vector3())   // la matière suit le pointeur, même hors de l'objet
      else to = pick(s.x, s.y, clay.cur)?.point ?? null
      if (!to) continue
      const mv = to.clone().sub(s.hit)
      if (mv.length() < s.r * 3) { s.path += mv.length(); clay.dab((s.tool === 'etirer' ? s.hit : to).toArray(), mv.toArray(), opts(s), sym()) }
      s.hit = to
    }
  }
  const release = (h: number) => {
    craft.release(h)
    if (lasso?.h === h && d.params().tool === 'choisir') {
      const l = lasso, q = polygon(l.pts); lasso = null; sync()
      if (!q) { const t = pick(l.pts[0], l.pts[1]); if (!t) return; if (l.neg) clay.toggle(t.id); else { clay.sel = []; clay.select(t.id); clay.version++ } }
      else { const r = el.getBoundingClientRect(), v = new THREE.Vector3(), [x0, x1] = [Math.min(q[0], q[4]), Math.max(q[0], q[4])], [y0, y1] = [Math.min(q[1], q[5]), Math.max(q[1], q[5])], got = clay.pieces.filter((p) => { if (!p.on) return false; for (let i = 0; i < p.pos.length; i += 3 * Math.max(1, Math.floor(p.pos.length / 30000))) { v.fromArray(p.pos, i).project(camera); const X = r.left + (v.x * 0.5 + 0.5) * r.width, Y = r.top + (0.5 - v.y * 0.5) * r.height; if (Math.abs(v.z) < 1 && X > x0 && X < x1 && Y > y0 && Y < y1) return true } return false }).map((p) => p.id); if (got.length) clay.choose(l.neg ? [...clay.chosen().map((p) => p.id), ...got] : got) }
      d.status(`${clay.chosen().length} objet(s) choisi(s).`); return
    }
    if (lasso?.h === h) { const l = lasso, q = polygon(l.pts); lasso = null; if (q) useLasso(q, l.neg); return }
    const s = strokes.get(h); if (!s) return
    s.done = true; for (let k = 0; k < 6; k++) advance(s); strokes.delete(h)
    if (TEX_TOOLS.includes(s.tool) || [...strokes.values()].some((q) => !TEX_TOOLS.includes(q.tool))) return
    const p = d.params(), T = new Set(clay.touched), shapeBrush = !MARKS.includes(s.tool as Brush) && s.tool !== 'gommer'
    if (s.tool === 'vdm' && s.last) {
      // Une forme en volume demande des mailles : on affine le dessous, puis on la repose. Une seule étape d'annulation.
      clay.restart(); clay.end(); let n = 0
      if (s.set.dyn) for (let k = 0; k < 7; k++) { const c = clay.refine(s.last.r / 26, T); if (!c) break; n += c }
      clay.begin(); clay.past.pop(); clay.dab(s.from.toArray(), [0, 0, 0], s.last, sym()); clay.end(); if (n) d.status(`Zone affinée : + ${n.toLocaleString('fr-FR')} sommets.`); return
    }
    clay.end()
    if (p.o.dyn && s.set.dyn && shapeBrush && s.tool !== 'elastique' && T.size) { const len = s.r * (0.34 - 0.26 * p.o.dynFine); let n = 0; for (let k = 0; k < 4; k++) { const c = clay.refine(len, T); if (!c) break; n += c } if (n) d.status(`Topologie dynamique : + ${n.toLocaleString('fr-FR')} sommets.`) }
  }

  // ── Lasso, cadre, ligne ──
  const polygon = (q: number[]): number[] | null => {
    const k = d.params().tool === 'choisir' ? 'rect' : d.params().o.cutShape
    if (k === 'libre') { if (q.length < 8) return null; const s = Math.max(1, Math.ceil(q.length / 2 / 90)), o: number[] = []; for (let i = 0; i < q.length; i += 2 * s) o.push(q[i], q[i + 1]); return o }
    if (q.length < 4) return null
    const [a, b, x, y] = q, L = Math.hypot(x - a, y - b); if (L < 8) return null
    if (k === 'rect') return [a, b, x, b, x, y, a, y]
    const u = (x - a) / L, v = (y - b) / L, B = 6000; return [a - u * B, b - v * B, a + u * B, b + v * B, a + u * B - v * B, b + v * B + u * B, a - u * B - v * B, b - v * B + u * B]
  }
  const useLasso = (scr: number[], neg: boolean) => {
    const r = el.getBoundingClientRect(), poly = scr.map((v, i) => v - (i % 2 ? r.top : r.left)); camera.updateMatrixWorld()
    const m = [...new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements]
    const t = d.params().tool; if (t === 'couper' || t === 'scinder') { voxel('couper', { poly, m, w: r.width, h: r.height }, t === 'scinder'); return }
    const q = new THREE.Vector3()
    clay.markWhere(t === 'cacher' ? 'hid' : t === 'groupe' ? 'grp' : 'mask', (x, y, z) => { q.set(x, y, z).project(camera); return Math.abs(q.z) < 1 && polyDist(poly, (q.x * 0.5 + 0.5) * r.width, (0.5 - q.y * 0.5) * r.height) < 0 }, neg ? 0 : t === 'groupe' ? d.params().o.group : 1)
  }

  // ── Remaillage hors du fil d'affichage ──
  let worker: Worker | null = null, job = 0, jobs = 0, after: (m: MeshIn) => void = () => {}
  const voxel = (op: VoxelOp, cut?: Cut, both = false) => {
    if (job || strokes.size) return
    const p = clay.piece, others = op === 'unir' || op === 'soustraire' || op === 'croiser' ? (clay.chosen().length > 1 ? clay.chosen() : clay.pieces).filter((q) => q.on && q.id !== p.id) : []
    // Couper et symétriser gardent la finesse de l'objet ; le reste suit la résolution choisie.
    let res = d.params().o.voxRes
    if (op === 'couper' || op === 'symetriser') { const b = new THREE.Box3().setFromArray(p.pos), s = b.getSize(new THREE.Vector3()), size = Math.max(s.x, s.y, s.z); let area = 0; for (let i = 0; i < p.idx.length; i += 3) { const a = p.idx[i] * 3, e = p.idx[i + 1] * 3; area += (p.pos[a] - p.pos[e]) ** 2 + (p.pos[a + 1] - p.pos[e + 1]) ** 2 + (p.pos[a + 2] - p.pos[e + 2]) ** 2 } res = Math.max(50, Math.min(150, size / Math.sqrt(area / (p.idx.length / 3)))) }
    if (!worker) {
      worker = new Worker(new URL('./voxel.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = (e: MessageEvent<{ id: number; progress?: number; error?: string; mesh?: MeshIn }>) => { const q = e.data; if (q.id !== job) return; if (q.progress !== undefined) { d.busy(q.progress); return } job = 0; d.busy(null); if (q.mesh) after(q.mesh); else d.status(`Maillage impossible : ${q.error}.`) }
      worker.onerror = () => { job = 0; d.busy(null); d.status('Maillage impossible : le calcul s’est arrêté.'); worker?.terminate(); worker = null }
    }
    job = ++jobs; d.busy(0)
    after = (m) => { clay.swap(m, others.map((q) => q.id)); d.status(`${({ remailler: 'Remaillé', unir: 'Fusionné', soustraire: 'Percé', croiser: 'Intersection', couper: 'Coupé', symetriser: 'Symétrisé', quads: 'Peau en quadrilatères' })[op]} : ${op === 'quads' ? `${(clay.piece.idx.length / 6).toLocaleString('fr-FR')} faces` : `${clay.V.toLocaleString('fr-FR')} sommets`}.`) }
    const meshes = [p, ...others].map((q) => ({ pos: q.pos, idx: q.idx, mask: q.mask, paint: q.paint, grp: q.grp })), send = (c?: Cut) => worker!.postMessage({ id: job, job: { op, res, cut: c, meshes, count: d.params().o.quads } })
    // Scinder : la même coupe deux fois, une moitié puis l'autre.
    if (both) after = (a) => { after = (b) => { clay.edit(); const u = clay.make(a, p.name), v = clay.make(b, `${p.name} (2)`); clay.pieces = clay.pieces.flatMap((q) => (q.id === p.id ? [u, v] : [q])); clay.cur = v.id; clay.fresh(); d.status('Scindé en deux objets.') }; job = ++jobs; d.busy(0); send({ ...cut!, inv: true }) }
    send(cut)
  }

  // ── Sauvegarde automatique ──
  let ready = false, saved = clay.version, dead = false, timer: ReturnType<typeof setTimeout> | undefined
  const first = clay.version
  loadScene(AUTO).then((s) => { if (dead) return; if (s?.pieces?.length && clay.version === first) { clay.load(s.pieces, s.cur); saved = clay.version } }).catch(() => { /* stockage indisponible : on travaille sans */ }).finally(() => { ready = true })
  const autosave = () => { if (!ready || saved === clay.version) return; saved = clay.version; clearTimeout(timer); timer = setTimeout(() => { saveScene(AUTO, { pieces: clay.pieces, cur: clay.cur, at: Date.now() }).catch(() => d.status('Sauvegarde automatique impossible (stockage plein ou refusé).')) }, 1200) }

  const box = () => { const b = new THREE.Box3(); sync(); for (const p of clay.pieces) if (p.on) b.union(new THREE.Box3().setFromArray(p.pos)); return b }
  const frame = () => {
    const p = d.params()
    for (const s of strokes.values()) advance(s)
    if (p.active) craft.frame()
    if (!strokes.size && !job && !giz.dragging) while (queue.length) { const m = queue.shift()!(clay); if (m) d.status(m) }
    const fresh = drawn !== clay.version; sync()
    group.visible = p.active
    const on = p.active && !!GIZMOS[p.tool]
    if (giz.enabled !== on) { giz.enabled = on; gizView.visible = on; if (on) giz.attach(pivot); else giz.detach() }
    if (on) { giz.setMode(GIZMOS[p.tool]!); if (!giz.dragging && (fresh || pivot.userData.id !== clay.chosen().map((q) => q.id).join() || pivot.userData.at !== p.o.pivot)) { pivot.userData.id = clay.chosen().map((q) => q.id).join(); pivot.userData.at = p.o.pivot; const b = clay.bounds(), c = b.min.map((v, i) => (v + b.max[i]) / 2); pivot.position.set(c[0], p.o.pivot === 'base' ? b.min[1] : c[1], c[2]); if (p.o.pivot === 'origine') pivot.position.set(0, 0, 0); pivot.rotation.set(0, 0, 0); pivot.scale.set(1, 1, 1) } } else pivot.userData.id = ''
    let mat: THREE.Material = d.mat
    if (p.o.render !== 'matiere') { let q = caps.get(p.o.render); if (!q) { q = withPaint(new THREE.MeshMatcapMaterial({ matcap: matcap(p.o.render), bumpMap: d.mat.bumpMap })); caps.set(p.o.render, q) } q.bumpScale = d.mat.bumpScale; mat = q }
    if (mat.transparent !== p.o.xray) { mat.transparent = p.o.xray; mat.opacity = p.o.xray ? 0.45 : 1; mat.depthWrite = !p.o.xray; mat.needsUpdate = true }
    const sides = clay.pieces.some((q) => q.hid) ? THREE.DoubleSide : THREE.FrontSide; if (mat.side !== sides) { mat.side = sides; mat.needsUpdate = true }     // par un trou, on voit l'intérieur
    for (const s of shown.values()) { s.mesh.material = mat; s.wire.visible = p.o.wire }
    grid.visible = p.active && p.o.grid; if (grid.visible && fresh && !strokes.size) grid.position.y = box().min.y
    if (!strokes.size && !giz.dragging && !craft.busy()) {
      const c = clay.piece, dist = craft.ruler(), key = `${dist}|${clay.version}|${clay.past.length}|${clay.future.length}`
      if (key !== told) { told = key; d.publish({ verts: clay.V, tris: c.idx.length / 3, pieces: clay.pieces.map((q) => ({ id: q.id, name: q.name, on: q.on, verts: q.pos.length / 3 })), cur: clay.cur, layers: c.layers.map(({ id, name, w, on: k }) => ({ id, name, w, on: k })), layer: c.layer, living: clay.living, dist, sel: clay.chosen().map((q) => q.id), quads: c.quad === c.idx, hidden: c.hid ? c.hid.reduce((a, v) => a + v, 0) : 0, groups: c.grp ? [...new Set(c.grp)].filter((g) => g).sort((a, b) => a - b) : [], box: (({ min, max }) => ({ min, max }))(clay.bounds()), undo: clay.past.length, redo: clay.future.length }) }
      autosave()
    }
  }
  /** Anneau de la brosse, points symétriques et tracé du lasso. */
  const boxes = new WeakMap<Float32Array, THREE.Box3>()
  const overlay = (c: CanvasRenderingContext2D) => {
    const p = d.params(); if (!p.active) return
    if (lasso) {
      const q = polygon(lasso.pts) ?? lasso.pts; c.beginPath(); for (let i = 0; i < q.length; i += 2) if (i) c.lineTo(q[i], q[i + 1]); else c.moveTo(q[i], q[i + 1]); c.closePath()
      c.fillStyle = p.tool === 'couper' || p.tool === 'scinder' ? 'rgba(230,70,60,0.25)' : 'rgba(255,170,90,0.22)'; c.fill(); c.lineWidth = 2; c.strokeStyle = '#ff8c3c'; c.stroke(); return
    }
    craft.overlay(c)
    const many = clay.chosen()
    if (p.tool === 'choisir' || (many.length > 1 && (IDLE.includes(p.tool) || p.tool === 'treillis'))) for (const q of many) { // cadre de chaque objet choisi
      let b = boxes.get(q.pos); if (!b) { b = new THREE.Box3().setFromArray(q.pos); boxes.set(q.pos, b) }
      const v = new THREE.Vector3(), r = el.getBoundingClientRect(); let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (let i = 0; i < 8; i++) { v.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).project(camera); const X = (v.x * 0.5 + 0.5) * r.width, Y = (0.5 - v.y * 0.5) * r.height; x0 = Math.min(x0, X); x1 = Math.max(x1, X); y0 = Math.min(y0, Y); y1 = Math.max(y1, Y) }
      c.setLineDash([7, 5]); c.lineWidth = 1.6; c.strokeStyle = q.id === clay.cur ? '#ff8c3c' : '#2f8fc4'; c.strokeRect(x0 - 4, y0 - 4, x1 - x0 + 8, y1 - y0 + 8); c.setLineDash([])
    }
    if (!hover || p.tool === 'choisir' || IDLE.includes(p.tool) || (CRAFTS.includes(p.tool) && p.tool !== 'tube' && p.tool !== 'inserer')) return
    c.lineWidth = 1.6; const q = p.set(p.tool), mid = [...strokes.values()][0], px = q.space === 'objet' ? q.size / 240 / pixel(mid?.hit ?? new THREE.Vector3()) : q.size
    c.strokeStyle = q.neg ? '#e0483c' : '#f07d12'
    if (!isLasso(p.tool, p.o)) { c.beginPath(); c.arc(mid && !GRABS.includes(mid.tool as Brush) ? mid.x : hover.x, mid && !GRABS.includes(mid.tool as Brush) ? mid.y : hover.y, px, 0, Math.PI * 2); c.stroke() }
    c.fillStyle = c.strokeStyle; c.beginPath(); c.arc(hover.x, hover.y, 2.5, 0, Math.PI * 2); c.fill()
    const s = mid; if (!s) return
    if (s.set.rope) { c.beginPath(); c.moveTo(s.x, s.y); c.lineTo(hover.x, hover.y); c.stroke() }
    const v = new THREE.Vector3(), r = el.getBoundingClientRect()
    for (const m of sym().slice(1)) { v.set(m[0] * s.hit.x + m[1] * s.hit.y + m[2] * s.hit.z, m[3] * s.hit.x + m[4] * s.hit.y + m[5] * s.hit.z, m[6] * s.hit.x + m[7] * s.hit.y + m[8] * s.hit.z).project(camera); c.beginPath(); c.arc((v.x * 0.5 + 0.5) * r.width, (0.5 - v.y * 0.5) * r.height, 3.5, 0, Math.PI * 2); c.fill() }
  }
  /** Tous les objets visibles en un maillage ; `color` : peinture mêlée à la couleur de la matière. */
  const joined = (color?: string): THREE.BufferGeometry => {
    const v = clay.pieces.filter((p) => p.on), m = joinMeshes(v.length ? v : [clay.piece]), g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(m.pos, 3)); g.setIndex(new THREE.BufferAttribute(m.idx, 1)); g.computeVertexNormals()
    if (color) { const b = new THREE.Color(color), q = [b.r, b.g, b.b], c = new Float32Array(m.pos.length); for (let i = 0; i < c.length / 3; i++) { const a = Math.min(1, m.paint[i * 4 + 3]); for (let j = 0; j < 3; j++) c[i * 3 + j] = q[j] * (1 - a) + m.paint[i * 4 + j] * a } g.setAttribute('color', new THREE.BufferAttribute(c, 3)) } else g.setAttribute('uv', new THREE.BufferAttribute(uvOf(m.pos), 2))
    return g
  }
  /** Fichier .obj des objets visibles : faces à quatre côtés gardées, taille réelle si elle est connue. */
  const obj = (): string => {
    const k = d.params().o.mm || 1, out = ['# DigiArt']; let o = 1
    for (const p of clay.pieces) if (p.on) { out.push(`o ${p.name.replace(/\s+/g, '_')}`); for (let i = 0; i < p.pos.length; i += 3) out.push(`v ${(p.pos[i] * k).toFixed(5)} ${(p.pos[i + 1] * k).toFixed(5)} ${(p.pos[i + 2] * k).toFixed(5)}`); if (p.quad === p.idx) for (let f = 0; f < p.idx.length / 6; f++) out.push(`f ${quadAt(p.idx, f).map((v) => v + o).join(' ')}`); else for (let i = 0; i < p.idx.length; i += 3) out.push(`f ${p.idx[i] + o} ${p.idx[i + 1] + o} ${p.idx[i + 2] + o}`); o += p.pos.length / 3 }
    return out.join('\n') + '\n'
  }
  return {
    obj, clay, ball, blank: () => clay.pieces.length === 1 && virgin.has(clay.piece.pos), press, move, release, frame, overlay, voxel, joined, box,
    run: (f: (c: Clay) => string | void) => { queue.push(f) },
    hover: (h: { x: number; y: number } | null) => { hover = h },
    busyNow: () => strokes.size > 0 || !!lasso || giz.dragging || craft.busy(),
    /** Abandonne le geste d'un pointeur (un second doigt s'est posé). */
    validate: craft.validate,
    cancel: (h: number) => { craft.cancel(h); if (lasso?.h === h) { lasso = null; return } const s = strokes.get(h); if (!s) return; strokes.delete(h); if (!TEX_TOOLS.includes(s.tool) && !strokes.size) { clay.end(); clay.undo(); clay.future.pop() } },
    dispose: () => { dead = true; clearTimeout(timer); if (ready && saved !== first) saveScene(AUTO, { pieces: clay.pieces, cur: clay.cur, at: Date.now() }).catch(() => {}); worker?.terminate(); giz.detach(); giz.dispose(); for (const s of shown.values()) s.mesh.geometry.dispose(); for (const m of caps.values()) { m.matcap?.dispose(); m.dispose() } wireMat.dispose(); lineMat.dispose(); grid.dispose() },
  }
}
export type Stage = ReturnType<typeof createStage>
