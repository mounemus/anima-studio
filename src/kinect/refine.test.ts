import { describe, it, expect } from 'vitest'
import type { Mesh } from './core'
import { meshStats, keepLargest, fillHoles, smooth, decimate, removeSupport, refine, RECIPE_DEFAULTS, SMALL_HOLE } from './refine'
import { sanitizeAdvice, sanitizeRecipe, localAdvice } from './advice'

const mesh = (pos: number[], idx: number[], colors = false): Mesh => ({ positions: new Float32Array(pos), colors: colors ? new Float32Array(pos.length).fill(0.5) : null, indices: new Uint32Array(idx) })

/** Cube de côté 1, faces vers l'extérieur. `skip` = nombre de triangles retirés à la fin (2 = une face ouverte). */
function cube(ox = 0, oy = 0, oz = 0, skip = 0, s = 1): Mesh {
  const p: number[] = []
  for (const z of [0, 1]) for (const y of [0, 1]) for (const x of [0, 1]) p.push(ox + x * s, oy + y * s, oz + z * s)
  const f = [0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5]
  return mesh(p, f.slice(0, f.length - skip * 3), true)
}

/** Nappe plane de n x n sommets dans le plan z = `z`, pas `step`. `hole` = case laissée vide. */
function sheet(n: number, z = 0, step = 0.1, hole = -1): Mesh {
  const p: number[] = [], f: number[] = []
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) p.push(x * step, y * step, z)
  for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) {
    if (y * (n - 1) + x === hole) continue
    const a = y * n + x
    f.push(a, a + 1, a + n, a + 1, a + n + 1, a + n)
  }
  return mesh(p, f, true)
}

function sphere(rings = 16, seg = 32): Mesh {
  const p: number[] = [0, 1, 0], f: number[] = []
  for (let i = 1; i < rings; i++) for (let j = 0; j < seg; j++) { const t = Math.PI * i / rings, u = 2 * Math.PI * j / seg; p.push(Math.sin(t) * Math.cos(u), Math.cos(t), Math.sin(t) * Math.sin(u)) }
  const bottom = p.length / 3; p.push(0, -1, 0)
  const at = (i: number, j: number) => 1 + (i - 1) * seg + (j % seg)
  for (let j = 0; j < seg; j++) { f.push(0, at(1, j + 1), at(1, j)); f.push(bottom, at(rings - 1, j), at(rings - 1, j + 1)) }
  for (let i = 1; i < rings - 1; i++) for (let j = 0; j < seg; j++) f.push(at(i, j), at(i, j + 1), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j))
  return mesh(p, f)
}

const join = (a: Mesh, b: Mesh): Mesh => {
  const n = a.positions.length / 3
  return { positions: Float32Array.from([...a.positions, ...b.positions]), colors: a.colors && b.colors ? Float32Array.from([...a.colors, ...b.colors]) : null, indices: Uint32Array.from([...a.indices, ...Array.from(b.indices, (i) => i + n)]) }
}

function volume(m: Mesh): number {
  let v = 0
  const p = m.positions
  for (let i = 0; i < m.indices.length; i += 3) {
    const a = m.indices[i] * 3, b = m.indices[i + 1] * 3, c = m.indices[i + 2] * 3
    v += (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) / 6
  }
  return v
}

describe('mesures d\'un maillage', () => {
  it('un cube fermé : une pièce, aucun trou, 1 m de côté', () => {
    expect(meshStats(cube())).toEqual({ vertices: 8, triangles: 12, pieces: 1, holes: 0, openEdges: 0, size: [1000, 1000, 1000] })
    expect(volume(cube())).toBeCloseTo(1, 5)
  })
  it('une face ouverte : un trou de quatre arêtes ; un maillage vide ne casse rien', () => {
    const s = meshStats(cube(0, 0, 0, 2))
    expect([s.holes, s.openEdges]).toEqual([1, 4])
    expect(meshStats(mesh([], []))).toEqual({ vertices: 0, triangles: 0, pieces: 0, holes: 0, openEdges: 0, size: [0, 0, 0] })
  })
})

describe('boucher les trous', () => {
  it('referme le cube, faces dans le bon sens, couleur du bouchon = moyenne du bord', () => {
    const m = fillHoles(cube(0, 0, 0, 2))
    const s = meshStats(m)
    expect([s.holes, s.openEdges, s.triangles, s.vertices]).toEqual([0, 0, 14, 9])
    expect(volume(m)).toBeCloseTo(1, 5)
    expect(m.colors![8 * 3]).toBeCloseTo(0.5)
  })
  it('« petits » laisse le grand bord et bouche le manque', () => {
    const m = sheet(30, 0, 0.1, 200)   // bord extérieur : 116 arêtes, plus qu'un petit trou
    expect(meshStats(m).holes).toBe(2)
    expect(meshStats(fillHoles(m, SMALL_HOLE)).holes).toBe(1)
    expect(meshStats(fillHoles(m, 3)).holes).toBe(2)
    expect(meshStats(fillHoles(m)).holes).toBe(0)
  })
  it('rien à boucher : le maillage est rendu tel quel', () => { const c = cube(); expect(fillHoles(c)).toBe(c) })
  it('deux trous qui se touchent par un coin sont bouchés tous les deux', () => {
    const m = sheet(10)
    const keep = Array.from(m.indices).filter((_, i) => Math.floor(i / 6) !== 20 && Math.floor(i / 6) !== 30)   // cases (2,2) et (3,3)
    const out = fillHoles({ ...m, indices: Uint32Array.from(keep) })
    expect(meshStats(out)).toMatchObject({ holes: 0, openEdges: 0 })
  })
})

describe('débris', () => {
  it('retire le petit morceau, garde deux pièces de même taille', () => {
    const speck = mesh([5, 5, 5, 5.1, 5, 5, 5, 5.1, 5], [0, 1, 2])
    const m = keepLargest(join(sheet(20), { ...speck, colors: new Float32Array(9) }))   // 722 triangles et un débris d'un seul
    expect(meshStats(m)).toMatchObject({ triangles: 722, vertices: 400, pieces: 1 })
    expect(meshStats(keepLargest(join(cube(), cube(3)))).pieces).toBe(2)
  })
})

describe('lissage', () => {
  it('aplanit le bruit sans toucher au bord', () => {
    const m = sheet(20)
    let seed = 7
    for (let v = 0; v < 400; v++) { seed = (seed * 1664525 + 1013904223) >>> 0; m.positions[v * 3 + 2] = (seed / 4294967296 - 0.5) * 0.02 }   // bruit blanc de 1 cm
    const out = smooth(m, 2)
    const rough = (q: Mesh) => { let s = 0; for (let y = 1; y < 19; y++) for (let x = 1; x < 19; x++) s += Math.abs(q.positions[(y * 20 + x) * 3 + 2]); return s }
    expect(rough(out)).toBeLessThan(rough(m) * 0.5)
    expect(out.positions[2]).toBe(m.positions[2]); expect(out.positions[19 * 3 + 2]).toBe(m.positions[19 * 3 + 2])
    expect(m.positions[(5 * 20 + 5) * 3 + 2]).not.toBe(out.positions[(5 * 20 + 5) * 3 + 2])   // l'original n'est pas modifié en place
  })
  it('une sphère ne maigrit pas', () => {
    const out = smooth(sphere(), 3)
    let r = 0
    for (let v = 0; v < out.positions.length / 3; v++) r += Math.hypot(out.positions[v * 3], out.positions[v * 3 + 1], out.positions[v * 3 + 2])
    expect(r / (out.positions.length / 3)).toBeGreaterThan(0.97)
  })
  it('zéro passe : rendu tel quel', () => { const c = cube(); expect(smooth(c, 0)).toBe(c) })
})

describe('allègement', () => {
  it('approche le nombre de triangles visé, garde l\'étendue et les couleurs, sans triangle écrasé', () => {
    const m = sheet(60, 0, 0.02)   // 6 962 triangles
    const out = decimate(m, 500), s = meshStats(out)
    expect(s.triangles).toBeGreaterThan(250); expect(s.triangles).toBeLessThan(1000)
    expect(s.size[0]).toBeGreaterThan(1000); expect(out.colors![0]).toBeCloseTo(0.5)
    for (let i = 0; i < out.indices.length; i += 3) expect(new Set([out.indices[i], out.indices[i + 1], out.indices[i + 2]]).size).toBe(3)
    expect(s.pieces).toBe(1)
  })
  it('déjà assez léger, ou cible nulle : rendu tel quel', () => { const c = cube(); expect(decimate(c, 100)).toBe(c); expect(decimate(c, 0)).toBe(c) })
})

describe('support', () => {
  it('retire le mur et garde l\'objet posé devant', () => {
    const scene = join(sheet(40, 0, 0.05), cube(0.8, 0.8, -0.6, 0, 0.3))
    const out = removeSupport(scene)
    expect(meshStats(out)).toMatchObject({ triangles: 12, pieces: 1 })
    expect(Math.max(...out.positions.filter((_, i) => i % 3 === 2))).toBeLessThan(-0.2)
  })
  it('retire aussi ce qui traîne de l\'autre côté du plan', () => {
    const scene = join(join(sheet(40, 0, 0.05), cube(0.8, 0.8, -0.6, 0, 0.3)), cube(0.2, 0.2, 0.1, 0, 0.05))
    expect(meshStats(removeSupport(scene)).triangles).toBe(12)
  })
  it('pas de plan net : ne touche à rien', () => { const s = sphere(); expect(removeSupport(s)).toBe(s) })
})

describe('recette complète', () => {
  it('« tous » rend un relief ouvert fermé ; la recette par défaut garde le grand bord', () => {
    const open = cube(0, 0, 0, 2)
    expect(meshStats(refine(open, { ...RECIPE_DEFAULTS, holes: 'tous', smooth: 0 })).openEdges).toBe(0)
    const relief = sheet(30)
    expect(meshStats(refine(relief, RECIPE_DEFAULTS)).holes).toBe(1)
  })
  it('scène entière : mur retiré, débris retirés, objet fermé', () => {
    const speck = mesh([0.5, 0.5, -4, 0.52, 0.5, -4, 0.5, 0.52, -4], [0, 1, 2])
    const ball = sphere()
    for (let v = 0; v < ball.positions.length / 3; v++) { ball.positions[v * 3] += 1; ball.positions[v * 3 + 1] += 1; ball.positions[v * 3 + 2] -= 2 }
    const wall = { ...sheet(40, 0, 0.05), colors: null }
    const s = meshStats(refine(join(join(wall, ball), speck), { support: true, debris: true, smooth: 1, holes: 'tous', target: 0 }))
    expect(s).toMatchObject({ pieces: 1, holes: 0, openEdges: 0, triangles: 960 })
  })
})

describe('avis du modèle', () => {
  it('borne tout ce qui vient du modèle', () => {
    const a = sanitizeAdvice({ nom: '  Buste   en plâtre ', categorie: 'sculpture', description: 'x'.repeat(900), confiance: 7, symetrie: 'diagonale', manque: 'le dos', conseil: 3, recette: { support: 'oui', debris: false, smooth: 12, holes: 'partout', target: 150.7 } })!
    expect(a.nom).toBe('Buste en plâtre'); expect(a.description.length).toBe(400); expect(a.confiance).toBe(1); expect(a.symetrie).toBe('aucune'); expect(a.conseil).toBe('')
    expect(a.recette).toEqual({ support: false, debris: false, smooth: 3, holes: 'petits', target: 2000 })
  })
  it('sans nom, ou sans objet : pas d\'avis', () => {
    expect(sanitizeAdvice({ nom: '   ', recette: {} })).toBeNull(); expect(sanitizeAdvice(null)).toBeNull(); expect(sanitizeAdvice('texte')).toBeNull()
  })
  it('recette absente ou farfelue : valeurs par défaut', () => {
    expect(sanitizeRecipe(undefined)).toEqual(RECIPE_DEFAULTS)
    expect(sanitizeRecipe({ smooth: NaN, target: -5, holes: 'tous' })).toEqual({ ...RECIPE_DEFAULTS, holes: 'tous' })
  })
  it('sans modèle : recette d\'après les mesures', () => {
    expect(localAdvice({ vertices: 9, triangles: 400_000, pieces: 12, holes: 3, openEdges: 40, size: [1, 1, 1] })).toEqual({ support: false, debris: true, smooth: 1, holes: 'petits', target: 150_000 })
    expect(localAdvice({ vertices: 9, triangles: 5000, pieces: 1, holes: 0, openEdges: 0, size: [1, 1, 1] })).toEqual({ support: false, debris: false, smooth: 1, holes: 'aucun', target: 0 })
  })
})
