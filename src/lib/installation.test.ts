import { describe, it, expect } from 'vitest'
import { proposeLocal, sanitizeProposals, buildScenes, nextAct, previewPrompt, SUGGESTIONS, STATES } from './installation'
import { validateActions } from './aiActions'

describe('assistant d\'installation, sans modèle', () => {
  it('trois propositions distinctes, chacune avec ses cinq actes et son script', () => {
    for (const s of [...SUGGESTIONS, '', 'zzz']) {
      const ps = proposeLocal(s)
      expect(ps).toHaveLength(3)
      expect(new Set(ps.map((p) => p.mecanique)).size).toBe(3)
      for (const p of ps) {
        expect(p.acts.map((a) => a.state)).toEqual([...STATES])
        for (const a of p.acts) {
          expect(a.public.length).toBeGreaterThan(5)
          expect(a.image.length).toBeGreaterThan(5)
          // Les réglages proposés passent le même contrôle que ceux d'un modèle.
          expect(validateActions({ organism: a.organism }).organism?.kind).toBe(a.organism.kind)
        }
      }
    }
  })
  it('lit la description : mécanique et palette', () => {
    expect(proposeLocal('Des cubes qui sortent du mur autour de la main')[0].mecanique).toBe('relief')
    expect(proposeLocal('une écriture inconnue en noir sur mur blanc')[0].mecanique).toBe('signes')
    expect(proposeLocal('une nuée d\'oiseaux dorés qui fuit')[0].mecanique).toBe('fuite')
    expect(proposeLocal('un miroir de points couleur océan')[0].title).toContain('océan')
    // « or » ne doit pas être lu dans « corail » ni « forêt »
    expect(proposeLocal('un corail dans la forêt')[0].title).toContain('forêt')
  })
  it('fabrique une scène complète par acte et la conduite qui les relie', () => {
    const p = proposeLocal('une nuée d\'oiseaux')[0]
    const { scenes, installation } = buildScenes(p, 1234567)
    expect(scenes).toHaveLength(5)
    expect(new Set(scenes.map((s) => s.id)).size).toBe(5)
    expect(installation.acts.map((a) => a.sceneId)).toEqual(scenes.map((s) => s.id))
    expect(scenes[0].organism.kind).toBe('murmuration')
    expect(scenes[0].obstacles?.[0].kind).toBe('silhouette')
    expect(scenes[2].notes).toContain('Le public :')
    expect((scenes[3].organism.values as any).count).toBe(12000)
    expect((scenes[3].organism.values as any).flapSpeed).toBe(14)      // valeur de base gardée
  })
})

describe('réponse d\'un modèle', () => {
  it('borne tout et jette ce qui est inutilisable', () => {
    const act = (o: object) => ({ state: 'jeu', title: 'x'.repeat(200), duration: 99999, public: 'p', image: 'i', organism: { kind: 'trame', values: { cols: 5000, mode: 1 } }, palette: { bg: '#000000', primary: '#ffffff', secondary: '#cccccc', glow: '#ffffff' }, feedback: 7, ...o })
    const out = sanitizeProposals({ proposals: [
      { title: 'A', concept: 'c', mecanique: 'inconnue', acts: [act({}), act({ state: 'n\'importe' }), act({ organism: { kind: 'virus', values: {} } })], fiche: { capteurs: ['caméra', 3], conseils: 'non' } },
      { title: 'B', acts: [act({})] },
      null, 'x',
    ] })
    expect(out).toHaveLength(1)
    const a = out[0].acts
    expect(a).toHaveLength(2)
    expect(a[0].title).toHaveLength(40)
    expect(a[0].duration).toBe(600)
    expect(a[0].feedback).toBe(0.99)
    expect((a[0].organism.values as any).cols).toBe(120)
    expect(a[1].state).toBe('decouverte')
    expect(out[0].mecanique).toBe('reflet')
    expect(out[0].fiche.capteurs).toEqual(['caméra'])
    expect(out[0].fiche.conseils).toEqual([])
    expect(sanitizeProposals(null)).toEqual([])
    expect(sanitizeProposals({ proposals: 'x' })).toEqual([])
  })
})

describe('fidélité à l\'idée et format du modèle', () => {
  it('« des oiseaux se posent sur la main et s\'envolent s\'il bouge » → la nuée qui se pose', () => {
    const p = proposeLocal('des oiseaux vols et pause sur les mains de spectateur et s\'envole ci il bouge')[0]
    expect(p.mecanique).toBe('pose')
    const jeu = p.acts.find((a) => a.state === 'jeu')!
    expect((jeu.organism.values as any).perch).toBe(1)
    expect(jeu.obstacle).toBe('aucun')                    // un obstacle « corps » chasserait les oiseaux de la main
    expect(jeu.image).toContain('se poser')
    expect(validateActions({ organism: jeu.organism }).organism).toBeTruthy()
  })
  it('lit les réglages en paires nom / valeur et la variante', () => {
    const base = { state: 'jeu', title: 'Envol', duration: 40, public: 'p', image: 'i', palette: { bg: '#000000', primary: '#ffffff', secondary: '#cccccc', glow: '#ffffff' }, feedback: 0.9, obstacle: 'aucun' }
    const out = sanitizeProposals({ proposals: [{ title: 'T', concept: 'c', mecanique: 'pose', visuel: 'birds on a hand', fiche: {}, acts: [
      { ...base, kind: 'murmuration', variante: '', values: [{ name: 'perch', value: 4 }, { name: 'count', value: 3000 }, { name: 'inconnu', value: 1 }, { name: 'speed', value: 'vite' }] },
      { ...base, kind: 'reactiondiffusion', variante: 'mitosis', values: [{ name: 'contrast', value: 2 }] },
    ] }] })
    expect(out[0].visuel).toBe('birds on a hand')
    const v = out[0].acts[0].organism.values as any
    expect(v.perch).toBe(1)
    expect(v.count).toBe(3000)
    expect(v.inconnu).toBeUndefined()
    expect((out[0].acts[1].organism.values as any).preset).toBe('mitosis')
    expect(previewPrompt(out[0])).toContain('birds on a hand')
  })
})

describe('conduite', () => {
  const acts = STATES.map((state) => ({ state, duration: 10 }))
  const cam = (present: boolean, absentFor = 0) => ({ camera: true, present, absentFor })
  it('sans caméra : les durées, en boucle', () => {
    const off = { camera: false, present: false, absentFor: 99 }
    expect(nextAct(acts, 0, 5, off)).toBe(0)
    expect(nextAct(acts, 0, 10, off)).toBe(1)
    expect(nextAct(acts, 4, 10, off)).toBe(0)
  })
  it('avec caméra : la présence mène', () => {
    expect(nextAct(acts, 0, 500, cam(false, 500))).toBe(0)      // personne : on attend
    expect(nextAct(acts, 0, 1, cam(true))).toBe(0)              // un passage furtif ne suffit pas
    expect(nextAct(acts, 0, 3, cam(true))).toBe(1)              // quelqu'un : découverte
    expect(nextAct(acts, 2, 4, cam(false, 3))).toBe(2)          // sorti un instant : le jeu continue
    expect(nextAct(acts, 2, 4, cam(false, 9))).toBe(4)          // parti : retour au calme
    expect(nextAct(acts, 3, 10, cam(true))).toBe(2)             // après l'apogée, le jeu reprend
    expect(nextAct(acts, 4, 10, cam(false, 30))).toBe(0)        // puis l'attente
  })
  it('tient avec une conduite courte ou vide', () => {
    expect(nextAct([], 0, 1, cam(true))).toBe(0)
    expect(nextAct([{ state: 'jeu', duration: 5 }], 0, 9, cam(true))).toBe(0)
    expect(nextAct([{ state: 'jeu', duration: 5 }, { state: 'apogee', duration: 5 }], 0, 1, cam(false, 20))).toBe(0)
  })
})
