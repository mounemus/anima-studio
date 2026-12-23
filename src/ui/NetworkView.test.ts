import { describe, it, expect } from 'vitest'
import { networkOf } from './NetworkView'
import { timecode } from './StatusBar'
import { defaultScenes } from '../lib/defaultScenes'
import { defaultShape } from '../types/scene'

describe('vue réseau', () => {
  it('six étapes, dans l\'ordre du signal, pour chaque scène de départ', () => {
    for (const s of defaultScenes) {
      const cols = networkOf(s, null, 'live')
      expect(cols.map((c) => c.family)).toEqual(['in', 'link', 'life', 'image', 'map', 'out'])
      for (const c of cols) expect(c.nodes.length).toBeGreaterThan(0)
      expect(cols[2].nodes[0].title).toBe(s.organism.kind)
    }
  })
  it('montre les zones, la mire et le projecteur', () => {
    const s = JSON.parse(JSON.stringify(defaultScenes[0]))
    s.mapping.enabled = true
    s.mapping.shapes = Array.from({ length: 9 }, (_, i) => defaultShape(i, 'quad'))
    s.mapping.shapes[1].enabled = false
    s.mapping.testPattern = 'grid'
    const cols = networkOf(s, { w: 1920, h: 1080 }, 'black')
    const map = cols[4].nodes
    expect(map).toHaveLength(9)                       // 7 zones, « + 2 zones », la mire
    expect(map[1].off).toBe(true)
    expect(map[7].title).toBe('+ 2 zones')
    expect(map[8].lines).toEqual(['grid'])
    expect(cols[5].nodes[0].lines).toEqual(['1920×1080', 'au noir'])
  })
})

describe('temps de la scène', () => {
  it('heures, minutes, secondes, images à 25 par seconde', () => {
    expect(timecode(0)).toBe('00:00:00.00')
    expect(timecode(83.4)).toBe('00:01:23.10')
    expect(timecode(3725.96)).toBe('01:02:05.24')
  })
})
