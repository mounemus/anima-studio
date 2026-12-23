import { describe, it, expect } from 'vitest'
import { keyOut } from './cutout'

const image = (w: number, h: number, bg: number[], subject: number[]) => {
  const d = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const inside = x >= w / 4 && x < (3 * w) / 4 && y >= h / 4 && y < (3 * h) / 4
    d.set(inside ? subject : bg, (y * w + x) * 4)
  }
  return d
}

describe('détourage d\'une image de motif', () => {
  it('retire un fond uni et garde le sujet, sans liseré de la couleur du fond', () => {
    const d = image(16, 16, [255, 255, 255, 255], [40, 30, 60, 255])
    const r = keyOut(d, 16, 16)
    expect(r.keyed).toBe(true)
    expect(r.opaque).toBeCloseTo(0.25, 2)
    expect(d[3]).toBe(0)                                 // coin : transparent
    expect([d[0], d[1], d[2]]).toEqual([40, 30, 60])     // et de la couleur du sujet
    const mid = (8 * 16 + 8) * 4
    expect([...d.slice(mid, mid + 4)]).toEqual([40, 30, 60, 255])
  })
  it('ne touche ni à une image déjà détourée ni à une photo plein cadre', () => {
    const png = image(16, 16, [0, 0, 0, 0], [200, 100, 50, 255])
    expect(keyOut(png, 16, 16).keyed).toBe(false)
    expect(png[(8 * 16 + 8) * 4 + 3]).toBe(255)
    const photo = image(16, 16, [10, 10, 10, 255], [200, 100, 50, 255])
    photo.set([250, 240, 90, 255], (1 * 16 + 14) * 4)    // un coin d'une autre couleur
    const before = [...photo]
    expect(keyOut(photo, 16, 16).keyed).toBe(false)
    expect([...photo]).toEqual(before)
  })
})
