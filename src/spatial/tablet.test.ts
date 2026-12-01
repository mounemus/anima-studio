import { describe, it, expect } from 'vitest'
import { devicePose, angleDiff, twoFinger, pressureScale, pressureWidth, smoothWidths, stretch, steerDelta, penRubber, penNormal } from './tablet'

const deg = (r: number) => r * 180 / Math.PI

describe('tablette : pose d\'après le gyroscope', () => {
  it('à plat = vue de dessus, debout = vue de face, écran vers le bas = vue de dessous', () => {
    expect(deg(devicePose(0, 0, 0).tilt)).toBeCloseTo(90)
    expect(deg(devicePose(0, 90, 0).tilt)).toBeCloseTo(0)
    expect(deg(devicePose(0, 45, 0).tilt)).toBeCloseTo(45)
    expect(deg(devicePose(0, 180, 0).tilt)).toBeCloseTo(-90)
  })
  it('en paysage aussi : debout = vue de face, quel que soit le côté où l\'on a tourné l\'appareil', () => {
    expect(deg(devicePose(0, 0, -90, 90).tilt)).toBeCloseTo(0)
    expect(deg(devicePose(0, 0, 90, 270).tilt)).toBeCloseTo(0)
    expect(deg(devicePose(0, 0, -45, 90).tilt)).toBeCloseTo(45)
  })
  it('se tourner fait tourner le cap d\'autant, à plat comme debout', () => {
    for (const beta of [0, 40, 90]) for (const turn of [10, 60, 170, -120]) {
      expect(deg(angleDiff(devicePose(30 + turn, beta, 0).heading, devicePose(30, beta, 0).heading))).toBeCloseTo(turn, 6)
    }
  })
  it('coucher ou redresser la tablette ne change pas le cap', () => {
    const upright = devicePose(75, 90, 0).heading
    for (const beta of [0, 20, 60, 89]) expect(deg(angleDiff(devicePose(75, beta, 0).heading, upright))).toBeCloseTo(0, 6)
    // en paysage, pencher vers l'avant ou l'arrière fait varier gamma, pas beta
    const land = devicePose(75, 0, -90, 90).heading
    for (const gamma of [-80, -45, -10]) expect(Math.abs(deg(angleDiff(devicePose(75, 0, gamma, 90).heading, land)))).toBeLessThan(1e-6)
  })
  it('écart d\'angles : toujours le plus court chemin', () => {
    expect(deg(angleDiff(Math.PI * 0.95, -Math.PI * 0.95))).toBeCloseTo(-18)
    expect(angleDiff(0.3, 0.1)).toBeCloseTo(0.2)
  })
})

describe('tablette : gestes à deux doigts et stylet', () => {
  it('glisser ensemble déplace, sans zoom ni rotation', () => {
    const g = twoFinger({ x: 100, y: 100 }, { x: 200, y: 100 }, { x: 130, y: 80 }, { x: 230, y: 80 })
    expect(g.dx).toBe(30); expect(g.dy).toBe(-20); expect(g.scale).toBeCloseTo(1); expect(g.twist).toBeCloseTo(0)
  })
  it('écarter zoome autour du milieu, tourner donne l\'angle (sens des aiguilles = positif)', () => {
    const z = twoFinger({ x: 100, y: 100 }, { x: 200, y: 100 }, { x: 50, y: 100 }, { x: 250, y: 100 })
    expect(z.scale).toBeCloseTo(2); expect(z.cx).toBe(150); expect(z.dx).toBe(0); expect(z.twist).toBeCloseTo(0)
    const t = twoFinger({ x: 100, y: 100 }, { x: 200, y: 100 }, { x: 150, y: 50 }, { x: 150, y: 150 })   // quart de tour, y vers le bas
    expect(deg(t.twist)).toBeCloseTo(90); expect(t.scale).toBeCloseTo(1)
    expect(twoFinger({ x: 5, y: 5 }, { x: 5, y: 5 }, { x: 9, y: 9 }, { x: 9, y: 9 }).scale).toBe(1)        // doigts confondus : rien d'absurde
  })
  it('pression du stylet : léger = plus fin, appuyé = plus épais, sans capteur = inchangé', () => {
    expect(pressureScale(0.5)).toBeCloseTo(1); expect(pressureScale(0.1)).toBeLessThan(0.7); expect(pressureScale(1)).toBeGreaterThan(1.4)
    expect(pressureScale(7)).toBe(pressureScale(1))
  })
  it('pleins et déliés : la largeur suit la pression en chaque point, sans capteur = inchangé, valeurs folles bornées', () => {
    expect(pressureWidth(0.5)).toBeCloseTo(1); expect(pressureWidth(0)).toBeCloseTo(0.35); expect(pressureWidth(1)).toBeCloseTo(1.65)
    expect(pressureWidth(-3)).toBe(pressureWidth(0)); expect(pressureWidth(9)).toBe(pressureWidth(1))
  })
  it('largeurs lissées : une bosse isolée s\'aplatit, les bouts et un trait régulier ne changent pas', () => {
    const s = smoothWidths([1, 1, 1, 1.6, 1, 1, 1])
    expect(s[3]).toBeLessThan(1.3); expect(s[3]).toBeGreaterThan(1); expect(s[0]).toBe(1); expect(s[6]).toBe(1)
    expect(smoothWidths([0.8, 0.8, 0.8, 0.8])).toEqual([0.8, 0.8, 0.8, 0.8]); expect(smoothWidths([0.5, 1.5])).toEqual([0.5, 1.5]); expect(smoothWidths([])).toEqual([])
  })
  it('largeurs réparties sur un autre nombre de points : mêmes bouts, même milieu', () => {
    expect(stretch([0.4, 1, 1.6], 5)).toEqual([0.4, 0.7, 1, 1.3, 1.6])
    expect(stretch([0.4, 0.7, 1, 1.3, 1.6], 3)).toEqual([0.4, 1, 1.6])
    expect(stretch([1, 2], 2)).toEqual([1, 2]); expect(stretch([1.2], 3)).toEqual([1.2, 1.2, 1.2]); expect(stretch([], 3)).toEqual([])
  })
  it('bouton du stylet tenu : le geste efface ; jamais pour un doigt ni pour la souris', () => {
    expect(penRubber({ pointerType: 'pen', buttons: 1, button: 0 })).toBe(false)                // stylet posé, sans bouton
    expect(penRubber({ pointerType: 'pen', buttons: 2, button: 2 })).toBe(true); expect(penRubber({ pointerType: 'pen', buttons: 3, button: 0 })).toBe(true)   // bouton latéral, seul ou avec la pointe
    expect(penRubber({ pointerType: 'pen', buttons: 32, button: 5 })).toBe(true)                // côté gomme
    expect(penRubber({ pointerType: 'mouse', buttons: 2, button: 2 })).toBe(false); expect(penRubber({ pointerType: 'touch', buttons: 2, button: 2 })).toBe(false)
  })
  it('inclinaison du stylet : droit = face à l\'écran ; penché à droite ou vers soi = le ruban penche du même côté', () => {
    expect(penNormal(0, 0)).toEqual([0, 0, 1])
    const right = penNormal(45, 0); expect(right[0]).toBeCloseTo(Math.SQRT1_2); expect(right[1]).toBeCloseTo(0); expect(right[2]).toBeCloseTo(Math.SQRT1_2)
    expect(penNormal(0, 30)[1]).toBeLessThan(0)                                    // vers soi = vers le bas de l'écran
    for (const n of [penNormal(80, -80), penNormal(NaN, 12), penNormal(-999, 999)]) { expect(Math.hypot(...n)).toBeCloseTo(1); expect(n[2]).toBeGreaterThan(0.3) }   // jamais à plat, jamais d'infini
  })
  it('gyroscope à embrayage : mêmes sens que la vue qui suit la tablette, et rien si l\'appareil ne bouge pas', () => {
    const a = { heading: 0.2, tilt: 0.3 }
    expect(steerDelta(a, a)).toEqual({ yaw: -0, pitch: 0 })
    const d = steerDelta(a, { heading: 0.5, tilt: 0.1 })
    expect(d.yaw).toBeCloseTo(-0.3); expect(d.pitch).toBeCloseTo(-0.2)                     // tourné de 0,3 rad, redressé de 0,2 rad
    expect(steerDelta({ heading: 3.1, tilt: 0 }, { heading: -3.1, tilt: 0 }).yaw).toBeCloseTo(-(2 * Math.PI - 6.2))   // passage par ±π : le petit côté
  })
})
