import { describe, expect, it } from 'vitest'
import { fitOf, isPhone } from './phone'

describe('téléphone reconnu quelle que soit la largeur annoncée', () => {
  it('page à la largeur de l’écran : rien à grossir', () => {
    expect(fitOf({ coarse: true, iw: 412, ih: 800, sw: 412, sh: 915 })).toBe(1)
    expect(fitOf({ coarse: true, iw: 915, ih: 360, sw: 915, sh: 412 })).toBe(1)
  })
  it('« version pour ordinateur » (980 px sur un écran de 412) : grossir de 980 / 412', () => {
    const v = { coarse: true, iw: 980, ih: 1900, sw: 412, sh: 915 }
    expect(fitOf(v)).toBeCloseTo(980 / 412, 3)
    expect(isPhone(v)).toBe(true)
  })
  it('iPhone couché, dont screen.width reste celui du portrait : rien à grossir', () => {
    expect(fitOf({ coarse: true, iw: 844, ih: 390, sw: 390, sh: 844 })).toBe(1)
  })
  it('souris, écran inconnu, fenêtre partagée : 1 ; grossissement borné à 3', () => {
    expect(fitOf({ coarse: false, iw: 1920, ih: 1080, sw: 412, sh: 915 })).toBe(1)
    expect(fitOf({ coarse: true, iw: 980, ih: 1900, sw: 0, sh: 0 })).toBe(1)
    expect(fitOf({ coarse: true, iw: 200, ih: 800, sw: 412, sh: 915 })).toBe(1)
    expect(fitOf({ coarse: true, iw: 4000, ih: 8000, sw: 412, sh: 915 })).toBe(3)
  })
  it('tablette et PC tactile ne sont pas des téléphones', () => {
    expect(isPhone({ coarse: true, iw: 800, ih: 1280, sw: 800, sh: 1280 })).toBe(false)
    expect(isPhone({ coarse: false, iw: 400, ih: 800, sw: 400, sh: 800 })).toBe(false)
  })
})
