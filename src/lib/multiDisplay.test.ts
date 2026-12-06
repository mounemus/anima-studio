import { describe, expect, it } from 'vitest'
import { renderRatio, stageRatio } from './multiDisplay'

const UHD = 3840 * 2160

describe('sortie miroir : proportions et densité', () => {
  it('la scène prend les proportions de la sortie reliée, ou celles du format choisi', () => {
    expect(stageRatio('auto', null)).toBeNull()                       // sans projecteur : toute la place
    expect(stageRatio('auto', { w: 1920, h: 1080 })).toBeCloseTo(16 / 9)
    expect(stageRatio('auto', { w: 0, h: 0 })).toBeNull()             // fenêtre réduite : on ne divise pas par zéro
    expect(stageRatio('4:3', { w: 1920, h: 1080 })).toBeCloseTo(4 / 3) // un format choisi l'emporte
    expect(stageRatio('16:10', null)).toBeCloseTo(1.6)
  })

  it('le moteur rend à la définition du projecteur, jamais moins net que l\'écran, jamais au-delà de la 4K', () => {
    expect(renderRatio(1, 800, 450, null, UHD)).toBe(1)
    expect(renderRatio(2.5, 800, 450, null, UHD)).toBe(2)                              // écran : plafond de 2
    expect(renderRatio(2, 640, 360, { w: 1920, h: 1080 }, UHD)).toBe(3)                // 640 → 1920 pixels
    expect(renderRatio(2, 1280, 720, { w: 1280, h: 720 }, UHD)).toBe(2)                // sortie plus petite : l'écran décide
    expect(renderRatio(1, 800, 600, { w: 1920, h: 1080 }, UHD)).toBeCloseTo(1.8)       // formats différents : image entière
    const r = renderRatio(2, 1000, 1000, { w: 7680, h: 4320 }, UHD)
    expect(r * 1000 * r * 1000).toBeLessThanOrEqual(UHD + 1)                           // plafond total
  })
})
