import { describe, it, expect } from 'vitest'
import { drawHand, handFrame, PALM } from './hands'
import { isPinching } from '../senses/Leap'
import { parsePeople, type Person, type HandPtr } from './core'

const hand = (type: number, x: number, y: number, shut: number, active = 1, tracked = 1, press = 0): HandPtr => [type, tracked, active, x, y, press, shut, 0, 1]
const person = (z: number, h: HandPtr[]): Person => ({ i: 1, id: 1, k: 2, p: [0, 0, z], h })

describe('main dessinée à la place du curseur', () => {
  it('21 jalons ; le curseur (milieu pouce-index) ne bouge pas quand la main se ferme', () => {
    const open = drawHand(0.4, 0.6, false, false, 0, 16 / 9), shut = drawHand(0.4, 0.6, true, false, 0, 16 / 9)
    expect(open.length).toBe(21); expect(shut.length).toBe(21)
    const mid = (l: typeof open) => [(l[4].x + l[8].x) / 2, (l[4].y + l[8].y) / 2]
    expect(mid(open)[0]).toBeCloseTo(0.4, 6); expect(mid(open)[1]).toBeCloseTo(0.6, 6)
    expect(mid(shut)[0]).toBeCloseTo(0.4, 6); expect(mid(shut)[1]).toBeCloseTo(0.6, 6)
  })
  it('les ateliers y lisent la pince comme sur une main de caméra : ouverte non, fermée oui, et elle tient', () => {
    for (const aspect of [16 / 9, 4 / 3, 9 / 16]) {
      const f = (shut: number) => handFrame([person(2, [hand(2, 0.5, 0.5, shut)])], aspect)
      expect(isPinching(f(0), 0, false)).toBe(false)
      expect(isPinching(f(1), 0, false)).toBe(true)
      expect(isPinching(f(1), 0, true)).toBe(true)
      expect(isPinching(f(0), 0, true)).toBe(false)
    }
  })
  it('main gauche : le pouce est de l\'autre côté ; main poussée : plus grande', () => {
    const r = drawHand(0.5, 0.5, false, false, 0, 1), l = drawHand(0.5, 0.5, false, true, 0, 1)
    expect(Math.sign(r[4].x - r[20].x)).toBe(-Math.sign(l[4].x - l[20].x))
    const size = (q: typeof r) => Math.hypot(q[0].x - q[9].x, q[0].y - q[9].y)
    expect(size(r)).toBeCloseTo(PALM, 6)
    expect(size(drawHand(0.5, 0.5, false, false, 1, 1))).toBeCloseTo(PALM * 1.6, 6)
  })
})

describe('trame de mains pour les ateliers', () => {
  it('la droite de la personne est à gauche de l\'image (non miroir), le haut reste en haut', () => {
    const f = handFrame([person(2, [hand(2, 0.9, 0.2, 1)])], 1)
    expect(f.landmarks[0][8].x).toBeCloseTo(0.1, 6); expect(f.landmarks[0][8].y).toBeCloseTo(0.2, 6)
    expect(f.gestures[0][0].categoryName).toBe('None')
  })
  it('seules les mains suivies et levées comptent ; personne ne lève la main : trame vide', () => {
    expect(handFrame([person(2, [hand(1, 0.3, 0.5, 0, 0), hand(2, 0.7, 0.5, 0)])], 1).landmarks.length).toBe(1)
    expect(handFrame([person(2, [hand(1, 0.3, 0.5, 0, 1, 0)])], 1).landmarks.length).toBe(0)
    expect(handFrame([person(2, [])], 1)).toEqual({ landmarks: [], gestures: [] })
    expect(handFrame([{ i: 1, id: 1, k: 2, p: [0, 0, 2] }], 1).landmarks.length).toBe(0)
    expect(handFrame([], 1).landmarks.length).toBe(0)
  })
  it('deux mains levées : deux mains ; deux personnes : la plus proche qui lève la main', () => {
    expect(handFrame([person(2, [hand(1, 0.3, 0.5, 0), hand(2, 0.7, 0.5, 1)])], 1).landmarks.length).toBe(2)
    const f = handFrame([person(3, [hand(2, 0.2, 0.5, 0)]), person(1.5, [hand(2, 0.8, 0.5, 0)]), person(1, [hand(2, 0.5, 0.5, 0, 0)])], 1)
    expect(f.landmarks.length).toBe(1)
    expect((f.landmarks[0][4].x + f.landmarks[0][8].x) / 2).toBeCloseTo(0.2, 6)   // celle à 1,5 m : la personne à 1 m a le bras baissé
  })
  it('une main sortie de la zone reste près du bord', () => {
    const f = handFrame([person(2, [hand(2, 5, -3, 0)])], 1)
    expect((f.landmarks[0][4].x + f.landmarks[0][8].x) / 2).toBeCloseTo(-0.1, 6)
    expect((f.landmarks[0][4].y + f.landmarks[0][8].y) / 2).toBeCloseTo(-0.1, 6)
  })
})

describe('mains dans le message du pont', () => {
  it('garde des mains bien formées, retire des mains mal formées sans perdre la personne', () => {
    const ok = parsePeople({ people: [{ i: 1, id: 1, k: 2, p: [0, 0, 2], h: [[2, 1, 1, 0.5, 0.5, 0, 1, 0, 1]] }] })
    expect(ok[0].h![0][6]).toBe(1)
    const bad = parsePeople({ people: [{ i: 1, id: 1, k: 2, p: [0, 0, 2], h: [[2, 1, 'x']] }, { i: 2, id: 2, k: 2, p: [0, 0, 2], h: 'oui' }] })
    expect(bad.length).toBe(2); expect(bad[0].h).toBeUndefined(); expect(bad[1].h).toBeUndefined()
  })
})
