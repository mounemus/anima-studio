/**
 * UbJewel — essayage en réalité augmentée. La caméra filme, MediaPipe trouve la main ou le visage sur l'appareil,
 * le bijou calculé par l'atelier est posé dessus : bague sur l'annulaire, bracelet au poignet, pendentif, collier et
 * boucles sur le visage. Le doigt et le poignet cachent le dos du bijou (un cylindre invisible écrit la profondeur).
 *
 * C'est un aperçu de porté : l'échelle vient de proportions moyennes (fit.ts), pas d'une mesure.
 */
import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { FaceLandmarker, FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision'
import { GEMMES, gemMesh } from './gems'
import { METAUX, type Params, type Plan } from './model'
import type { Built } from './solid'
import { adoucir, poseDoigt, posePoignet, poseVisage, versCadre, type P3, type Pose } from './fit'

const WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm'
const MAIN = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task'
const VISAGE = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'

export default function Essayage({ built, plan, p, onClose }: { built: Built; plan: Plan; p: Params; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null), video = useRef<HTMLVideoElement>(null), photo = useRef<() => void>(() => {})
  const [etat, setEtat] = useState('Ouverture de la caméra…')
  const [face, setFace] = useState<'user' | 'environment'>('user')
  const surMain = p.bijou === 'bague' || p.bijou === 'bracelet'

  useEffect(() => {
    const el = box.current!, v = video.current!
    let vivant = true, raf = 0, flux: MediaStream | null = null, mains: HandLandmarker | null = null, visage: FaceLandmarker | null = null
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); renderer.setPixelRatio(Math.min(2, window.devicePixelRatio)); renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%'
    el.appendChild(renderer.domElement)
    const scene = new THREE.Scene(), pm = new THREE.PMREMGenerator(renderer), env = pm.fromScene(new RoomEnvironment(), 0.03).texture
    scene.environment = env
    const cam = new THREE.OrthographicCamera(0, 1, 0, -1, -6000, 6000)

    // Le bijou : le même maillage que la vue 3D, aux couleurs de ses métaux.
    const n = built.pos.length / 3, col = new Float32Array(n * 3), c0 = new THREE.Color(METAUX[p.metal].couleur), c1 = new THREE.Color(METAUX[p.metal2 || p.metal].couleur)
    for (let i = 0; i < n; i++) { const c = built.own[i] === 1 ? c1 : c0; col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(built.pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(built.nrm, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setIndex(new THREE.BufferAttribute(built.idx, 1))
    const metal = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 1, roughness: 0.16, side: THREE.DoubleSide })
    const tri: number[] = []
    for (const s of plan.pierres) { const m = gemMesh(p.pierre, s.d); for (let i = 0; i < m.length; i += 3) for (let k = 0; k < 3; k++) tri.push(s.o[k] + s.ax[k] * m[i] + s.ay[k] * m[i + 1] + s.az[k] * m[i + 2]) }
    const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(tri, 3)); gg.computeVertexNormals()
    const gem = new THREE.MeshStandardMaterial({ color: GEMMES[p.gemme].couleur, metalness: GEMMES[p.gemme].opaque ? 0 : 0.85, roughness: GEMMES[p.gemme].opaque ? 0.3 : 0.03, flatShading: !GEMMES[p.gemme].opaque })
    g.computeBoundingBox()
    const bb = g.boundingBox!, attache: P3 = plan.bel[0] ?? [(bb.min.x + bb.max.x) / 2, bb.max.y, 0]
    const cache = new THREE.MeshBasicMaterial({ colorWrite: false })
    /** Un exemplaire du bijou ; `ancre` : le point du bijou posé sur la pose. */
    const exemplaire = (ancre: P3, miroir = false) => {
      const grp = new THREE.Group(), inner = new THREE.Group(); inner.position.set(-ancre[0], -ancre[1], -ancre[2])
      inner.add(new THREE.Mesh(g, metal)); if (tri.length) inner.add(new THREE.Mesh(gg, gem))
      const flip = new THREE.Group(); flip.add(inner); if (miroir) flip.scale.x = -1
      grp.add(flip); grp.visible = false; grp.matrixAutoUpdate = false; scene.add(grp); return grp
    }
    const pieces = surMain ? [exemplaire([0, 0, 0])] : p.bijou === 'boucles' ? [exemplaire(attache), exemplaire(attache, true)] : [exemplaire(p.bijou === 'collier' ? [(bb.min.x + bb.max.x) / 2, bb.max.y, 0] : attache)]
    if (surMain) {
      // Ce qui passe derrière le doigt ou le poignet ne se voit pas.
      const S = plan.surf, c = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, p.bijou === 'bague' ? 46 : 150, 40), cache)
      c.scale.set(S.a * 0.97, 1, S.b * 0.97); c.renderOrder = -1; pieces[0].add(c)
    }
    const chaine = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3)), new THREE.LineBasicMaterial({ color: METAUX[p.metal].couleur }))
    chaine.visible = false; chaine.frustumCulled = false; scene.add(chaine)
    const M = new THREE.Matrix4(), poses: (Pose | null)[] = [null, null]
    const poser = (i: number, q: Pose | null) => {
      const grp = pieces[i]
      if (!q) { grp.visible = false; poses[i] = null; return }
      const a = (poses[i] = adoucir(poses[i], q))
      M.makeBasis(new THREE.Vector3(...a.x), new THREE.Vector3(...a.y), new THREE.Vector3(...a.z)).scale(new THREE.Vector3(a.s, a.s, a.s)).setPosition(...a.pos)
      grp.matrix.copy(M); grp.matrixWorldNeedsUpdate = true; grp.visible = true
    }

    let W = 1, H = 1
    const taille = () => { W = el.clientWidth || 1; H = el.clientHeight || 1; renderer.setSize(W, H, false); cam.right = W; cam.bottom = -H; cam.updateProjectionMatrix() }
    const ro = new ResizeObserver(taille); ro.observe(el); taille()

    let vu = -1, absent = 0
    const boucle = () => {
      raf = requestAnimationFrame(boucle)
      if (v.readyState >= 2 && v.currentTime !== vu && v.videoWidth) {
        vu = v.currentTime
        const px = versCadre(v.videoWidth, v.videoHeight, W, H, face === 'user'), t = performance.now()
        let trouve = false
        try {
          if (surMain && mains) {
            const l = mains.detectForVideo(v, t).landmarks[0]
            if (l) { trouve = true; poser(0, p.bijou === 'bague' ? poseDoigt(px(l[13]), px(l[14]), p.doigt) : posePoignet(px(l[0]), px(l[9]), px(l[5]), px(l[17]), 2 * Math.max(plan.surf.a, plan.surf.b))) }
          } else if (!surMain && visage) {
            const l = visage.detectForVideo(v, t).faceLandmarks[0]
            if (l) {
              trouve = true
              const f = poseVisage(px(l[10]), px(l[152]), px(l[234]), px(l[454]))
              if (p.bijou === 'boucles') {
                // Les lobes : sous les bords du visage, à hauteur de la mâchoire.
                const lobes = [px(l[132]), px(l[361])].sort((a, b) => a[0] - b[0])
                lobes.forEach((o, i) => poser(i, { ...f, pos: [o[0] + (i ? 6 : -6) * f.s, o[1] - 4 * f.s, o[2]] }))
              } else {
                poser(0, f)
                const a = poses[0]!, q = chaine.geometry.getAttribute('position') as THREE.BufferAttribute, e = 55 * a.s
                q.setXYZ(0, f.cou[0] - a.x[0] * e, f.cou[1] - a.x[1] * e + 30 * a.s, 0); q.setXYZ(1, a.pos[0], a.pos[1], 0); q.setXYZ(2, f.cou[0] + a.x[0] * e, f.cou[1] + a.x[1] * e + 30 * a.s, 0); q.needsUpdate = true
              }
            }
          }
        } catch { /* une image illisible : on garde la pose précédente */ }
        chaine.visible = trouve && p.bijou !== 'boucles' && !surMain
        if (!trouve) { if (++absent > 12) { pieces.forEach((_, i) => poser(i, null)); setEtat(surMain ? 'Montre le dos de ta main à la caméra, doigts écartés.' : 'Place ton visage et ton cou dans le cadre.') } }
        else { if (absent > 12 || vu >= 0) setEtat(''); absent = 0 }
      }
      renderer.render(scene, cam)
    }

    photo.current = () => {
      const c = document.createElement('canvas'); c.width = W; c.height = H
      const x = c.getContext('2d')!, k = Math.max(W / v.videoWidth, H / v.videoHeight), w = v.videoWidth * k, h = v.videoHeight * k
      x.save(); if (face === 'user') { x.translate(W, 0); x.scale(-1, 1) } x.drawImage(v, (W - w) / 2, (H - h) / 2, w, h); x.restore()
      renderer.render(scene, cam); x.drawImage(renderer.domElement, 0, 0, W, H)
      c.toBlob((b) => { if (!b) return; const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `ubjewel-essayage-${Date.now()}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000) }, 'image/png')
    }

    ;(async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('pas de caméra')
        flux = await navigator.mediaDevices.getUserMedia({ video: { facingMode: face, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
        if (!vivant) { flux.getTracks().forEach((t) => t.stop()); return }
        v.srcObject = flux; await v.play()
        setEtat('Chargement du suivi…')
        const files = await FilesetResolver.forVisionTasks(WASM)
        if (surMain) mains = await HandLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: MAIN, delegate: 'GPU' }, runningMode: 'VIDEO', numHands: 1 })
        else visage = await FaceLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: VISAGE, delegate: 'GPU' }, runningMode: 'VIDEO', numFaces: 1 })
        if (!vivant) return
        absent = 13; boucle()
      } catch (e) {
        if (vivant) setEtat(/Permission|NotAllowed|denied/i.test(String(e)) ? 'Caméra refusée : autorise-la dans le navigateur pour essayer le bijou.' : `Essayage impossible : ${String((e as Error)?.message ?? e)}`)
      }
    })()

    return () => {
      vivant = false; cancelAnimationFrame(raf); ro.disconnect(); flux?.getTracks().forEach((t) => t.stop()); v.srcObject = null
      mains?.close(); visage?.close(); g.dispose(); gg.dispose(); metal.dispose(); gem.dispose(); cache.dispose(); chaine.geometry.dispose(); env.dispose(); pm.dispose(); renderer.dispose(); el.removeChild(renderer.domElement)
    }
  }, [built, plan, p, face, surMain])

  const b: React.CSSProperties = { background: 'rgba(16,18,22,0.82)', color: '#f4efe6', border: '1px solid rgba(214,180,119,0.4)', borderRadius: 10, padding: '9px 14px', fontSize: 13, cursor: 'pointer' }
  return <div role="dialog" aria-label="Essayage du bijou à la caméra" style={{ position: 'fixed', inset: 0, zIndex: 60, background: '#000' }}>
    <div ref={box} style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}>
      <video ref={video} playsInline muted style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', transform: face === 'user' ? 'scaleX(-1)' : undefined }} />
    </div>
    {etat && <p aria-live="polite" style={{ position: 'absolute', left: 16, right: 16, top: '42%', textAlign: 'center', color: '#f4efe6', fontSize: 15, textShadow: '0 1px 6px #000', margin: 0 }}>{etat}</p>}
    <div style={{ position: 'absolute', left: 0, right: 0, bottom: 18, display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap', padding: '0 12px' }}>
      <button style={b} onClick={() => photo.current()}>📸 Photo</button>
      <button style={b} onClick={() => setFace(face === 'user' ? 'environment' : 'user')}>🔄 Autre caméra</button>
      <button style={{ ...b, background: '#d6b477', color: '#101216', fontWeight: 700 }} onClick={onClose}>Fermer</button>
    </div>
    <p style={{ position: 'absolute', left: 12, right: 12, top: 10, margin: 0, textAlign: 'center', color: '#a6aeb8', fontSize: 11.5, textShadow: '0 1px 4px #000' }}>Aperçu de porté : taille estimée d’après des proportions moyennes, pas une mesure.</p>
  </div>
}
