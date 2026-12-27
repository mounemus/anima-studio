/** Vue 3D du bas-relief : le même volume que l'export STL (grille plus légère), aux couleurs du motif. */
import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { reliefOf } from './PatternStudio'
import type { Params } from './motifs'

const LIN = Float32Array.from({ length: 256 }, (_, i) => (i / 255) ** 2.2)   // couleurs de sommet : three les attend linéaires

export function Relief({ p, depth }: { p: Params; depth: number }) {
  const mount = useRef<HTMLDivElement>(null), api = useRef<{ mesh: THREE.Mesh; fit: (w: number, h: number) => void } | null>(null), [err, setErr] = useState('')
  useEffect(() => {
    const el = mount.current!; let gl: THREE.WebGLRenderer
    try { gl = new THREE.WebGLRenderer({ antialias: true }) } catch { setErr('La 3D n’est pas disponible dans ce navigateur.'); return }
    gl.setPixelRatio(Math.min(2, devicePixelRatio)); el.appendChild(gl.domElement); gl.shadowMap.enabled = true
    const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(36, 1, 1, 50000), ctl = new OrbitControls(cam, gl.domElement); scene.background = new THREE.Color(0x14161f); ctl.enableDamping = true
    const sun = new THREE.DirectionalLight(0xfff2dd, 3); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.normalBias = 0.6
    scene.add(new THREE.HemisphereLight(0xffffff, 0x555a70, 1.3), sun, sun.target)
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.75, side: THREE.DoubleSide })); mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh)
    const fit = (w: number, h: number) => {
      const r = Math.hypot(w, h) / 2, d = (r * 2.5) / Math.min(1, cam.aspect); cam.near = r / 100; cam.far = d * 20; cam.updateProjectionMatrix(); ctl.target.set(0, 0, 0); cam.position.set(d * 0.06, -d * 0.5, d * 0.8)
      sun.position.set(-r * 1.6, r * 1.2, r * 1.5); const c = sun.shadow.camera; c.left = c.bottom = -r * 1.1; c.right = c.top = r * 1.1; c.near = r * 0.2; c.far = r * 5; c.updateProjectionMatrix()
    }
    api.current = { mesh, fit }
    const size = new ResizeObserver(() => { const w = el.clientWidth, h = Math.max(1, el.clientHeight); gl.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix() }); size.observe(el)
    let raf = 0; const loop = () => { raf = requestAnimationFrame(loop); ctl.update(); gl.render(scene, cam) }; loop()
    return () => { cancelAnimationFrame(raf); size.disconnect(); ctl.dispose(); mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); gl.dispose(); gl.domElement.remove(); api.current = null }
  }, [])
  useEffect(() => { api.current?.fit(p.largeur, p.hauteur) }, [p.largeur, p.hauteur])
  useEffect(() => {
    // Différé : un curseur tiré ne refait le volume qu'à l'arrêt.
    const t = setTimeout(() => {
      const a = api.current; if (!a) return
      const { solid, teinte, top } = reliefOf(p, depth, matchMedia('(pointer: coarse)').matches ? 380 : 600), px = teinte(), n = solid.positions.length / 3, col = new Float32Array(n * 3).fill(0.12)
      for (let i = 0; i < top; i++) for (let k = 0; k < 3; k++) col[i * 3 + k] = LIN[px[i * 4 + k]]
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(solid.positions, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setIndex(new THREE.BufferAttribute(solid.indices, 1)); g.translate(-p.largeur / 2, -p.hauteur / 2, 0)
      a.mesh.geometry.dispose(); a.mesh.geometry = g
    }, 160)
    return () => clearTimeout(t)
  }, [p, depth])
  return <div ref={mount} aria-label="Relief en 3D" style={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center', touchAction: 'none', minHeight: 0, overflow: 'hidden' }}>{err}</div>
}
