/**
 * Outils à poignées : treillis, tube, tour, insertion, mesure. Un tracé crée l'objet, puis ses points
 * restent à l'écran et se tirent, jusqu'à ce qu'on valide ou qu'on fasse autre chose (`clay.living`).
 */
import * as THREE from 'three'
import { joinMeshes, type Clay, type MeshIn } from './clay'
import { cage, controls, ffd, lathe, tube } from './forge'
import { shape, type Shape } from './clayKit'
import type { Craft, Tool } from './ClayUI'

export const CRAFTS: Tool[] = ['treillis', 'tube', 'tour', 'inserer', 'mesurer']
const VASE: [number, number][] = [[0.42, -0.9], [0.62, -0.72], [0.78, -0.2], [0.52, 0.35], [0.36, 0.62], [0.52, 0.9]]

export function createCraft(d: {
  clay: Clay; camera: THREE.PerspectiveCamera; el: HTMLElement
  aim: (x: number, y: number) => THREE.Ray; pick: (x: number, y: number) => { point: THREE.Vector3; normal: THREE.Vector3 } | null; pixel: (p: THREE.Vector3) => number
  sym: () => number[][]; params: () => { tool: Tool; size: number; c: Craft; mm: number }; status: (s: string) => void
}) {
  const { clay, camera } = d, plane = new THREE.Plane(), fwd = new THREE.Vector3(), shapes = new Map<Shape, MeshIn>()
  let pts: THREE.Vector3[] = [], prof: [number, number][] = [], box: { min: number[]; max: number[] } | null = null, n = 3
  let who = -1, at = -1, draft: THREE.Vector3[] | null = null, from = new THREE.Vector3(), depth = new THREE.Vector3(), r0 = 0.1, size0 = 60, dirty = false, key = '', cageOf = '', act: Tool | '' = ''
  let seat: { p: THREE.Vector3; n: THREE.Vector3; r: number } | null = null, ruler: [THREE.Vector3, THREE.Vector3] | null = null

  const live = () => (['treillis', 'tube', 'tour', 'inserer'] as string[]).includes(clay.living) ? clay.living : ''
  const toScreen = (p: THREE.Vector3) => { const v = p.clone().project(camera); return { x: (v.x * 0.5 + 0.5) * d.el.clientWidth, y: (0.5 - v.y * 0.5) * d.el.clientHeight, z: v.z } }
  /** Le côté droit de l'écran, à plat : le profil du tour s'y dessine, de part et d'autre de l'axe vertical. */
  const side = () => new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion).setY(0).normalize()
  const face = (p: THREE.Vector3) => plane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(fwd), p)
  const onPlane = (x: number, y: number) => d.aim(x, y).intersectPlane(plane, new THREE.Vector3())
  const onProfile = (x: number, y: number): [number, number] | null => { const s = side(); plane.setFromNormalAndCoplanarPoint(s.clone().cross(new THREE.Vector3(0, 1, 0)), new THREE.Vector3()); const q = onPlane(x, y); return q ? [Math.abs(q.dot(s)), q.y] : null }
  const handles = (): THREE.Vector3[] => { const t = d.params().tool; if (t === 'treillis') return box ? pts : []; if (t !== live()) return []; if (t === 'tube') return pts; if (t === 'tour') { const s = side(); return prof.map(([r, y]) => s.clone().multiplyScalar(r).setY(y)) } return [] }
  const near = (x: number, y: number) => { let b = 16, k = -1, z = 2; handles().forEach((p, i) => { const q = toScreen(p), l = Math.hypot(q.x - x, q.y - y); if (l < b - 3 || (l < 16 && Math.abs(l - b) <= 3 && q.z < z)) { b = l; k = i; z = q.z } }); return k }
  /** L'objet et ses reflets selon la symétrie. */
  const mirrored = (m: MeshIn): MeshIn => { const S = d.sym(); return S.length < 2 ? m : joinMeshes(S.map((e) => { const pos = new Float32Array(m.pos.length); for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) pos[i + k] = e[k * 3] * m.pos[i] + e[k * 3 + 1] * m.pos[i + 1] + e[k * 3 + 2] * m.pos[i + 2]; const det = e[0] * (e[4] * e[8] - e[5] * e[7]) - e[1] * (e[3] * e[8] - e[5] * e[6]) + e[2] * (e[3] * e[7] - e[4] * e[6]), idx = m.idx.slice(); if (det < 0) for (let i = 0; i < idx.length; i += 3) { const u = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = u } return { pos, idx } })) }

  const build = () => {
    const { size, c } = d.params(), r = r0 * (size / size0)
    try {
      if (act === 'treillis' && box) { const b = box, q = pts.map((p) => p.toArray() as number[]); clay.live('treillis', () => clay.warp(ffd(b, n, q))); cageOf = `${clay.version}|${c.cage}` }
      if (act === 'tube' && pts.length > 1) { const m = mirrored(tube(pts, r, c.taper)); clay.live('tube', () => clay.add(m, 'Tube')) }
      if (act === 'tour' && prof.length > 1) { const m = lathe(prof, c.wall); clay.live('tour', () => clay.add(m, 'Tour')) }
      if (act === 'inserer' && seat) {
        let m = shapes.get(c.shape); if (!m) { m = shape(c.shape); shapes.set(c.shape, m) }
        const e = new THREE.Matrix4().compose(seat.p, new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), seat.n), new THREE.Vector3().setScalar(seat.r)), pos = m.pos.slice(), v = new THREE.Vector3(); for (let i = 0; i < pos.length; i += 3) v.fromArray(pos, i).applyMatrix4(e).toArray(pos, i)
        const q = mirrored({ pos, idx: m.idx.slice() }); clay.live('inserer', () => clay.add(q, 'Insertion'))
      }
    } catch (e) { d.status(`Forme impossible : ${(e as Error).message}.`) }
  }
  const optKey = () => { const { size, c } = d.params(); return `${size}|${c.taper}|${c.wall}|${c.shape}` }

  return {
    press: (h: number, x: number, y: number): boolean => {
      const { tool, size } = d.params(); if (who >= 0) return false
      const k = near(x, y); if (k >= 0) { who = h; at = k; act = tool; face(handles()[k]); return true }
      if (tool === 'treillis' || tool === live() && tool !== 'inserer') return false      // à côté des points : on tourne la vue
      const hit = d.pick(x, y)
      if (tool === 'inserer') { if (!hit) return false; who = h; act = tool; at = -1; seat = { p: hit.point, n: hit.normal, r: Math.max(0.01, size * d.pixel(hit.point)) }; face(hit.point); from = hit.point.clone(); dirty = true; if (live() === 'inserer') { /* la précédente reste */ clay.version++ } return true }
      who = h; act = tool; at = -1; depth = hit?.point.clone() ?? depth; if (!hit) face(tool === 'tour' ? new THREE.Vector3() : depth.lengthSq() ? depth : new THREE.Vector3())
      if (tool === 'mesurer') { const p = hit?.point ?? onPlane(x, y); if (!p) { who = -1; return false } ruler = [p, p.clone()]; return true }
      if (tool === 'tour' && Math.abs(camera.getWorldDirection(fwd).y) > 0.93) { who = -1; d.status('Mets-toi de face ou de côté pour dessiner le profil.'); return false }
      size0 = size; draft = []; if (tool === 'tube') r0 = size * d.pixel(hit?.point ?? depth)
      return true
    },
    move: (h: number, x: number, y: number) => {
      if (h !== who) return
      if (at >= 0) {
        if (act === 'tour') { const q = onProfile(x, y); if (q) prof[at] = q } else {
          const q = onPlane(x, y); if (!q) return
          if (act === 'treillis' && box) { // les points jumeaux suivent, de l'autre côté du miroir
            const dv = q.clone().sub(pts[at]), g = [at % n, Math.floor(at / n) % n, Math.floor(at / n / n)], done = new Set<number>()
            for (const e of d.sym()) { if (Math.abs(e[1]) + Math.abs(e[2]) + Math.abs(e[5]) > 0.01) continue; const j = g.map((v, i) => (e[i * 4] < 0 ? n - 1 - v : v)), id = j[0] + n * j[1] + n * n * j[2]; if (done.has(id)) continue; done.add(id); pts[id] = pts[id].clone().add(new THREE.Vector3(dv.x * e[0], dv.y * e[4], dv.z * e[8])) }
          } else pts[at] = q
        }
        dirty = true; return
      }
      if (act === 'mesurer' && ruler) { const p = d.pick(x, y)?.point ?? onPlane(x, y); if (p) ruler = [ruler[0], p]; return }
      if (act === 'inserer' && seat) { face(from); const q = onPlane(x, y); if (q) { const l = q.distanceTo(from); if (l > d.pixel(from) * 8) { seat.r = l; dirty = true } } return }
      if (!draft) return
      let p: THREE.Vector3 | null
      if (act === 'tour') { const q = onProfile(x, y); p = q && new THREE.Vector3(q[0], q[1], 0) } else {
        const hit = d.pick(x, y); if (hit) { depth = hit.point.clone(); face(depth); p = hit.point.clone().addScaledVector(hit.normal, r0 * 0.5) } else { face(depth); p = onPlane(x, y) }
      }
      if (p && (!draft.length || p.distanceTo(draft[draft.length - 1]) > d.pixel(depth) * 4)) draft.push(p)
    },
    release: (h: number) => {
      if (h !== who) return
      const t = draft; who = -1; draft = null
      if (at >= 0 || !t) return
      if (act === 'tube') { if (t.length < 3) { d.status('Trace le chemin du tube en glissant.'); return } pts = controls(t, Math.max(4, Math.min(9, Math.round(t.length / 5) + 2))); dirty = true; d.status('Tube posé : tire ses points, règle sa taille, puis valide.') }
      if (act === 'tour') { prof = t.length < 4 ? VASE.map((v) => [...v] as [number, number]) : controls(t, 7).map((v) => [v.x, v.y] as [number, number]); dirty = true; d.status('Pièce tournée : tire les points du profil, puis valide.') }
    },
    cancel: (h: number) => { if (h === who) { who = -1; draft = null } },
    busy: () => who >= 0,
    /** Range les poignées : la forme reste, on peut en commencer une autre. */
    validate: () => { if (live()) clay.version++; pts = []; prof = []; box = null },
    ruler: () => (ruler ? ruler[0].distanceTo(ruler[1]) : 0),
    frame: () => {
      const { tool, c } = d.params()
      if (tool === 'treillis') { const k = `${clay.version}|${c.cage}`; if (k !== cageOf && who < 0) { cageOf = k; n = c.cage; box = clay.bounds(); pts = cage(box, n).map((p) => new THREE.Vector3(...(p as [number, number, number]))) } } else { box = null; cageOf = '' }
      if (tool !== 'mesurer') ruler = null
      const k = optKey(); if (k !== key) { key = k; if (tool === live() && tool !== 'treillis') { act = tool; dirty = true } }
      if (dirty) { dirty = false; build() }
    },
    overlay: (c: CanvasRenderingContext2D) => {
      const { tool, mm } = d.params(), S = (p: THREE.Vector3) => toScreen(p), seg = (a: THREE.Vector3, b: THREE.Vector3) => { const p = S(a), q = S(b); c.moveTo(p.x, p.y); c.lineTo(q.x, q.y) }
      if (!CRAFTS.includes(tool)) return
      c.lineWidth = 1.4; c.strokeStyle = 'rgba(20,20,26,0.65)'; c.beginPath()
      const H = handles()
      if (tool === 'treillis') H.forEach((p, i) => { if (i % n < n - 1) seg(p, H[i + 1]); if (Math.floor(i / n) % n < n - 1) seg(p, H[i + n]); if (i < n * n * (n - 1)) seg(p, H[i + n * n]) }); else for (let i = 1; i < H.length; i++) seg(H[i - 1], H[i])
      c.stroke()
      if (tool === 'tour') { c.setLineDash([6, 5]); c.strokeStyle = '#4f7be0'; c.beginPath(); seg(new THREE.Vector3(0, -1.6, 0), new THREE.Vector3(0, 1.6, 0)); c.stroke(); c.setLineDash([]) }
      if (draft && draft.length > 1) { const s = side(), q = act === 'tour' ? draft.map((p) => s.clone().multiplyScalar(p.x).setY(p.y)) : draft; c.strokeStyle = '#ff8c3c'; c.lineWidth = 3; c.beginPath(); for (let i = 1; i < q.length; i++) seg(q[i - 1], q[i]); c.stroke() }
      H.forEach((p, i) => { const q = S(p); c.beginPath(); c.arc(q.x, q.y, i === at && who >= 0 ? 8 : 6, 0, 7); c.fillStyle = i === at && who >= 0 ? '#ff8c3c' : '#fff'; c.fill(); c.lineWidth = 1.5; c.strokeStyle = '#ff8c3c'; c.stroke() })
      if (tool === 'mesurer' && ruler) {
        const a = S(ruler[0]), b = S(ruler[1]), l = ruler[0].distanceTo(ruler[1]), t = mm ? `${(l * mm).toFixed(1)} mm` : `${l.toFixed(3)} u`; c.strokeStyle = '#ff5a3c'; c.lineWidth = 2; c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke(); for (const q of [a, b]) { c.beginPath(); c.arc(q.x, q.y, 4, 0, 7); c.fillStyle = '#ff5a3c'; c.fill() }
        c.font = '600 14px system-ui, sans-serif'; const w = c.measureText(t).width + 14, x = (a.x + b.x) / 2 - w / 2, y = (a.y + b.y) / 2 - 30; c.fillStyle = 'rgba(12,9,8,0.88)'; c.fillRect(x, y, w, 24); c.fillStyle = '#fff'; c.fillText(t, x + 7, y + 17)
      }
    },
  }
}
