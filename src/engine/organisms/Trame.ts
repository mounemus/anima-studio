/**
 * Trame réactive — une grille de motifs (points, glyphes, cubes) qui répond à la présence.
 *
 * Trois familles d'installations murales tiennent dans ce principe :
 *  - points  : miroir à trame, la taille de chaque point suit le corps ou la main ;
 *  - glyphes : mur de signes (ronds et pastilles) qui se réécrivent au passage ;
 *  - cubes   : pavés qui sortent du mur autour de la main.
 *
 * Le processeur tient une petite carte de présence (une valeur par case), nourrie par la silhouette,
 * le squelette, la main et, à défaut, le pointeur ; elle monte vite et retombe selon la persistance
 * (empreinte, écho). Le dessin se fait en entier dans le shader.
 */
import * as THREE from 'three'
import type { VisualParams } from '../../types/scene'
import { senseBus } from '../../senses/SenseBus'
import { getSilhouetteMask } from '../../senses/Silhouette'

export interface TrameParams {
  mode: number      // 0 points · 1 glyphes · 2 cubes
  effect: number    // 0 grossir · 1 effacer · 2 repousser
  cols: number      // 8..120 colonnes
  size: number      // 0.2..1 taille du motif au repos
  react: number     // 0..2 force de la réponse
  reach: number     // 0.03..0.5 rayon d'influence d'une main ou d'une articulation
  persist: number   // 0..0.99 durée de l'empreinte
  idle: number      // 0..1 respiration quand personne n'est là
  invert: number    // 0 clair sur sombre · 1 sombre sur clair
}

export const TRAME_DEFAULTS: TrameParams = { mode: 0, effect: 0, cols: 40, size: 0.45, react: 1, reach: 0.18, persist: 0.6, idle: 0.3, invert: 0 }

const MAX_COLS = 120

/** Nombre de rangées pour des cases carrées. */
export const rowsFor = (cols: number, aspect: number) => Math.max(2, Math.min(MAX_COLS, Math.round(cols / Math.max(0.2, aspect))))

/** Une présence ponctuelle (main, articulation, pointeur), en 0..1 depuis le coin haut gauche. */
export interface Touch { x: number; y: number; r: number }

/**
 * Fait avancer la carte de présence d'un pas. Calcul pur.
 * `mask(nx, ny)` dit si la silhouette couvre ce point ; `touches` sont les présences ponctuelles.
 */
export function stepField(field: Float32Array, cols: number, rows: number, dt: number, aspect: number, persist: number, touches: Touch[], mask: ((nx: number, ny: number) => boolean) | null) {
  const up = 1 - Math.exp(-dt * 18)
  const down = 1 - Math.exp(-dt * (12 - 11.7 * Math.min(0.99, Math.max(0, persist))))
  for (let j = 0; j < rows; j++) {
    const ny = (j + 0.5) / rows
    for (let i = 0; i < cols; i++) {
      const nx = (i + 0.5) / cols
      let target = mask && mask(nx, ny) ? 1 : 0
      for (let k = 0; k < touches.length && target < 1; k++) {
        const t = touches[k]
        const dx = (nx - t.x) * aspect, dy = ny - t.y
        const v = 1 - Math.sqrt(dx * dx + dy * dy) / t.r
        if (v > target) target = v
      }
      const idx = j * cols + i
      const s = field[idx]
      const next = s + (target - s) * (target > s ? up : down)
      field[idx] = Number.isFinite(next) ? Math.min(1, Math.max(0, next)) : 0
    }
  }
}

const VERT = `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position, 1.0); }
`

const FRAG = `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uField;
  uniform vec2 uGrid;
  uniform float uMode, uEffect, uSize, uReact, uIdle, uInvert, uTime;
  uniform vec3 uBg, uA, uB;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float field(vec2 cell) { return texture2D(uField, (cell + 0.5) / uGrid).r; }
  float capsule(vec2 p, vec2 a, vec2 b, float r) {
    vec2 pa = p - a, ba = b - a;
    return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)) - r;
  }
  float box(vec2 p, float h) { vec2 d = abs(p) - h; return max(d.x, d.y); }

  void main() {
    vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
    vec2 g = uv * uGrid;
    vec2 cell = floor(g);
    vec2 f = fract(g) - 0.5;
    float aa = 1.5 * uGrid.x * fwidth(uv.x);

    float raw = field(cell);
    // Personne : une onde lente traverse la trame, pour que le mur appelle le passant.
    float wave = 0.5 + 0.5 * sin(uTime * 0.8 + cell.x * 0.35 + cell.y * 0.22 + 3.0 * hash(cell));
    float p = clamp(raw * uReact + uIdle * 0.35 * wave * (1.0 - raw), 0.0, 1.0);

    // Repousser : le motif fuit la présence, le long de la pente de la carte.
    if (uEffect > 1.5) {
      vec2 grad = vec2(field(cell + vec2(1.0, 0.0)) - field(cell - vec2(1.0, 0.0)), field(cell + vec2(0.0, 1.0)) - field(cell - vec2(0.0, 1.0)));
      f += grad * 0.9 * uReact;
    }
    // Grossir, effacer, ou garder sa taille (repousser).
    float k = uEffect < 0.5 ? mix(0.35, 1.0, p) : uEffect < 1.5 ? 1.0 - p : 1.0;
    float s = uSize * k;
    float ink = 0.0;      // 0..1 : part de matière
    float shade = 1.0;    // éclairage (cubes)

    if (uMode < 0.5) {
      ink = 1.0 - smoothstep(-aa, aa, length(f) - 0.5 * s);
    } else if (uMode < 1.5) {
      // Glyphe : deux colonnes de trois ronds ; deux ronds voisins allumés peuvent se fondre en pastille.
      // La présence fait tourner le tirage : les signes se réécrivent là où l'on passe.
      float seed = floor(p * 5.0 + uTime * 2.5 * step(0.08, raw));
      float r = 0.13 * (0.5 + s);
      float d = 1.0;
      for (int c = 0; c < 2; c++) {
        float x = (float(c) - 0.5) * 0.34;
        float prev = 0.0;
        for (int i = 0; i < 3; i++) {
          float y = (float(i) - 1.0) * 0.28;
          float on = step(0.42, hash(cell * 1.7 + vec2(float(c) * 7.0 + float(i) * 13.0, seed)));
          if (on > 0.5) {
            d = min(d, length(f - vec2(x, y)) - r);
            if (prev > 0.5 && hash(cell + vec2(float(i), seed + float(c))) > 0.45) d = min(d, capsule(f, vec2(x, y - 0.28), vec2(x, y), r));
          }
          prev = on;
        }
      }
      ink = 1.0 - smoothstep(-aa, aa, d);
    } else {
      // Cube : un pavé qui sort du mur vers le haut à droite, d'autant plus que la présence est forte.
      float h = 0.3 * s + 0.08;
      vec2 lift = vec2(0.2, -0.2) * p;
      float top = box(f - lift, h);
      float side = 1.0;
      for (int i = 0; i < 6; i++) side = min(side, box(f - lift * (float(i) / 6.0), h));
      float body = min(top, side);
      ink = (1.0 - smoothstep(-aa, aa, body)) * step(0.02, p + uIdle * 0.2);
      vec2 q = f - lift;
      shade = top < 0.0 ? 1.0 : (q.x > h ? 0.45 : 0.7);
      // Au repos : un simple tiret, comme une brique à peine sortie.
      if (p < 0.06) { ink = (1.0 - smoothstep(-aa, aa, box(f, h))) * step(abs(f.y - h + 0.03), 0.03) * 0.6; shade = 1.0; }
    }

    vec3 mark = mix(uA, uB, p) * shade;
    if (uInvert > 0.5) {
      // Sombre sur clair : le fond est la couleur primaire, le motif la couleur de fond.
      gl_FragColor = vec4(mix(uA, uBg * shade, ink), 1.0);
    } else {
      gl_FragColor = vec4(mark * ink, ink);
    }
  }
`

export class TrameOrganism {
  mesh: THREE.Mesh
  positions = new Float32Array(0)
  velocities: Float32Array | null = null
  count = 0
  obstacles: any
  private aspect = 1
  private params: TrameParams
  private mat: THREE.ShaderMaterial
  private t = 0
  private cols = 0
  private rows = 0
  private field = new Float32Array(0)
  private bytes = new Uint8Array(0)
  private tex: THREE.DataTexture | null = null
  private touches: Touch[] = []
  // Pointeur de secours : sans caméra, la souris ou le doigt tient lieu de main.
  private pointer: { x: number; y: number; at: number } | null = null
  private onPointer = (e: PointerEvent) => {
    const c = (window as any).__animaRenderer?.domElement as HTMLCanvasElement | undefined
    if (!c) return
    const r = c.getBoundingClientRect()
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height
    this.pointer = x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y, at: performance.now() } : null
  }

  constructor(params: TrameParams, visual: VisualParams) {
    this.params = { ...TRAME_DEFAULTS, ...params }
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      uniforms: {
        uField: { value: null },
        uGrid: { value: new THREE.Vector2(1, 1) },
        uMode: { value: 0 }, uEffect: { value: 0 }, uSize: { value: 0.45 }, uReact: { value: 1 },
        uIdle: { value: 0.3 }, uInvert: { value: 0 }, uTime: { value: 0 },
        uBg: { value: new THREE.Color(visual.palette.bg) },
        uA: { value: new THREE.Color(visual.palette.primary) },
        uB: { value: new THREE.Color(visual.palette.glow) },
      },
    })
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat)
    this.mesh.frustumCulled = false
    this.updateParams(this.params)
    if (typeof window !== 'undefined') window.addEventListener('pointermove', this.onPointer)
  }

  private resizeGrid() {
    const cols = Math.round(Math.min(MAX_COLS, Math.max(4, this.params.cols || TRAME_DEFAULTS.cols)))
    const rows = rowsFor(cols, this.aspect)
    if (cols === this.cols && rows === this.rows) return
    this.cols = cols; this.rows = rows
    this.field = new Float32Array(cols * rows)
    this.bytes = new Uint8Array(cols * rows * 4)
    this.tex?.dispose()
    this.tex = new THREE.DataTexture(this.bytes, cols, rows, THREE.RGBAFormat)
    this.tex.minFilter = this.tex.magFilter = THREE.NearestFilter
    this.tex.needsUpdate = true
    this.mat.uniforms.uField.value = this.tex
    ;(this.mat.uniforms.uGrid.value as THREE.Vector2).set(cols, rows)
  }

  setAspect(a: number) {
    this.aspect = Number.isFinite(a) && a > 0 ? a : 1
    this.resizeGrid()
  }

  updateParams(p: TrameParams) {
    this.params = { ...TRAME_DEFAULTS, ...p }
    const u = this.mat.uniforms, q = this.params
    const n = (v: number, d: number) => (Number.isFinite(v) ? v : d)
    u.uMode.value = n(q.mode, 0); u.uEffect.value = n(q.effect, 0)
    u.uSize.value = Math.min(1, Math.max(0.05, n(q.size, 0.45)))
    u.uReact.value = Math.min(3, Math.max(0, n(q.react, 1)))
    u.uIdle.value = Math.min(1, Math.max(0, n(q.idle, 0.3)))
    u.uInvert.value = q.invert ? 1 : 0
    this.resizeGrid()
  }

  applyVisual(visual: VisualParams) {
    ;(this.mat.uniforms.uBg.value as THREE.Color).set(visual.palette.bg)
    ;(this.mat.uniforms.uA.value as THREE.Color).set(visual.palette.primary)
    ;(this.mat.uniforms.uB.value as THREE.Color).set(visual.palette.glow)
  }

  update(dt: number) {
    if (!Number.isFinite(dt) || dt <= 0) return
    this.t += dt
    this.mat.uniforms.uTime.value = this.t
    const reach = Math.min(0.6, Math.max(0.02, Number.isFinite(this.params.reach) ? this.params.reach : 0.18))
    const touches = this.touches
    touches.length = 0
    const h = senseBus.hands
    if (h.detected) {
      touches.push({ x: h.palm.x, y: h.palm.y, r: reach }, { x: h.indexTip.x, y: h.indexTip.y, r: reach * 0.7 })
    }
    const pose = senseBus.pose
    if (pose.detected) for (const l of pose.landmarks) if (l.vis > 0.5) touches.push({ x: l.x, y: l.y, r: reach * 0.6 })
    // Le pointeur ne sert que si aucun capteur ne voit quelqu'un, et s'éteint deux secondes après son dernier geste.
    if (!touches.length && this.pointer && performance.now() - this.pointer.at < 2000) touches.push({ x: this.pointer.x, y: this.pointer.y, r: reach })
    const m = getSilhouetteMask()
    stepField(this.field, this.cols, this.rows, dt, this.aspect, this.params.persist, touches, m ? (x, y) => m.isPersonAt(x, y) : null)
    const b = this.bytes, f = this.field
    for (let i = 0; i < f.length; i++) b[i * 4] = f[i] * 255
    if (this.tex) this.tex.needsUpdate = true
  }

  /** Pour les essais : la carte de présence en cours. */
  getField() { return { cols: this.cols, rows: this.rows, data: this.field } }

  dispose() {
    if (typeof window !== 'undefined') window.removeEventListener('pointermove', this.onPointer)
    this.mesh.geometry.dispose()
    this.mat.dispose()
    this.tex?.dispose()
  }
}
