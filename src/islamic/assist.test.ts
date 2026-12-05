import { describe, it, expect } from 'vitest'
import { STATE_DEFAULTS, sanitiseState, sanitiseMuq, sanitiseCalli, sanitiseMotif, sanitiseKufic, sanitisePanneau, applyAssist, localAssist, ASSIST_SCHEMA } from './assist'
import { TILINGS } from './girih'
import { muqarnas } from './muqarnas'

describe('bornage', () => {
  it('rien ou n\'importe quoi -> l\'état par défaut', () => {
    for (const raw of [undefined, null, 42, 'x', [], {}, { mode: 'pirate', motif: 7, muqarnas: 'non' }]) expect(sanitiseState(raw)).toEqual(STATE_DEFAULTS)
  })
  it('ce qui manque garde la valeur en place, le reste est borné', () => {
    const prev = sanitiseState({ mode: 'muqarnas', muqarnas: { tiers: 9 } })
    const s = sanitiseState({ muqarnas: { cells: 9999, relief: -3, type: 'pagode', hauteur: NaN } }, prev)
    expect(s.mode).toBe('muqarnas')
    expect(s.muqarnas.tiers).toBe(9); expect(s.muqarnas.cells).toBe(48); expect(s.muqarnas.relief).toBe(0)
    expect(s.muqarnas.type).toBe(prev.muqarnas.type); expect(s.muqarnas.hauteur).toBe(prev.muqarnas.hauteur)
    expect(s.motif).toBe(prev.motif)
  })
  it('clés piégées et pavage inconnu ignorés', () => {
    const s = sanitiseState(JSON.parse('{"__proto__":{"mode":"muqarnas"},"motif":{"tiling":"__proto__","angle":"60"},"panneau":{"palette":"constructor"}}'))
    expect(s.mode).toBe('motif'); expect(s.motif.tiling).toBe(STATE_DEFAULTS.motif.tiling); expect(s.motif.angle).toBe(STATE_DEFAULTS.motif.angle)
    expect(s.panneau.palette).toBe('fes')
    expect(({} as Record<string, unknown>).mode).toBeUndefined()
  })
  it('texte de calligraphie : gardé, raccourci, sans caractères de commande ; police douteuse refusée', () => {
    const c = sanitiseCalli({ texte: `نور\u0000\u0007\nسلام${'ا'.repeat(400)}`, police: 'Amiri"; drop', mosaique: 5 })
    expect(c.texte.startsWith('نور\nسلام')).toBe(true); expect(c.texte.length).toBe(200)
    expect(c.police).toBe('Amiri'); expect(c.mosaique).toBe(16)
    expect(sanitiseCalli({ texte: '   ' }).texte).toBe('السلام')
  })
  it('coufique : dents bornées par la hampe ; une trame incohérente ou piégée est oubliée', () => {
    expect(sanitiseKufic({ hampe: 5, dent: 12, espace: 9, disposition: 'spirale', sym: '__proto__' })).toMatchObject({ hampe: 5, dent: 5, espace: 4, disposition: 'bloc', sym: 'aucune' })
    expect(sanitiseKufic({ manuel: true, cols: 2, rows: 2, cells: '0110' })).toMatchObject({ manuel: true, cols: 2, rows: 2, cells: '0110' })
    for (const bad of [{ manuel: true, cols: 2, rows: 2, cells: '011' }, { manuel: true, cols: 2, rows: 2, cells: '01x0' }, { manuel: true, cols: 1e9, rows: 1e9, cells: '1' }, { manuel: true, cols: 2, rows: 2, cells: 7 }]) expect(sanitiseKufic(bad)).toMatchObject({ manuel: false, cols: 0, rows: 0, cells: '' })
    expect(sanitisePanneau({ noeud: 5 }).noeud).toBe(0.8); expect(sanitisePanneau({ noeud: -1 }).noeud).toBe(0); expect(sanitisePanneau({}).noeud).toBe(0.5)
  })
  it('tout réglage borné donne une voûte fermée', () => {
    for (const raw of [{ cells: 0, tiers: 0, rayon: 0, hauteur: 0, paroi: 0 }, { cells: 1e9, tiers: 1e9, rayon: 1e9, hauteur: 1e9, longueur: 1e9, relief: 9, facette: 9 }]) for (const type of ['dome', 'demi', 'trompe', 'corniche']) {
      const m = muqarnas(sanitiseMuq({ ...raw, type, volume: 'bloc' }))
      expect(m.stats.ferme).toBe(true); expect(m.stats.volume).toBeGreaterThan(0)
    }
  })
  it('le schéma et le bornage parlent des mêmes pavages', () => {
    expect((ASSIST_SCHEMA.properties.motif.properties.tiling as { enum: string[] }).enum).toEqual(TILINGS.map((t) => t.id))
    for (const t of TILINGS) expect(sanitiseMotif({ tiling: t.id }).tiling).toBe(t.id)
  })
})

describe('réponse du modèle', () => {
  it('appliquée par-dessus l\'état, bornée, avec ses deux phrases', () => {
    const a = applyAssist({ mode: 'motif', explication: '  Étoiles à dix.  ', conseil: 'Bande de 8 mm au moins.', motif: { tiling: 'decagones', angle: 54, bande: 500 }, panneau: { rendu: 'ajoure' }, intrus: 1 }, STATE_DEFAULTS)!
    expect(a.state.motif.tiling).toBe('decagones'); expect(a.state.motif.bande).toBe(60); expect(a.state.motif.module).toBe(STATE_DEFAULTS.motif.module)
    expect(a.explication).toBe('Étoiles à dix.'); expect(a.source).toBe('modele')
  })
  it('un nouveau texte ou des réglages de coufique recomposent la trame dessinée à la main', () => {
    const prev = sanitiseState({ mode: 'calligraphie', calligraphie: { composition: 'trame' }, kufic: { manuel: true, cols: 2, rows: 2, cells: '0110' } })
    expect(prev.kufic.manuel).toBe(true)
    expect(applyAssist({ mode: 'calligraphie', explication: '', conseil: '', panneau: { palette: 'nuit' } }, prev)!.state.kufic.manuel).toBe(true)
    expect(applyAssist({ mode: 'calligraphie', explication: '', conseil: '', calligraphie: { texte: 'نور' } }, prev)!.state.kufic.manuel).toBe(false)
    expect(applyAssist({ mode: 'calligraphie', explication: '', conseil: '', kufic: { disposition: 'tournant', cells: '1111', manuel: true } }, prev)!.state.kufic).toMatchObject({ manuel: false, disposition: 'tournant' })
  })
  it('sans mode valable : refusée', () => {
    expect(applyAssist({ explication: 'x' }, STATE_DEFAULTS)).toBeNull(); expect(applyAssist('bonjour', STATE_DEFAULTS)).toBeNull()
  })
})

describe('interprète local', () => {
  const ask = (t: string) => localAssist(t, STATE_DEFAULTS)
  it('muqarnas : emploi, rangs, cellules, volume', () => {
    const a = ask('une coupole à stalactites de 9 rangs, 24 cellules, festonnée, en bloc plein').state.muqarnas
    expect(a).toMatchObject({ type: 'dome', tiers: 9, cells: 24, onde: 'arc', volume: 'bloc' })
    expect(ask('niche de mihrab').state.muqarnas.type).toBe('demi'); expect(ask('une corniche en gradins').state.muqarnas).toMatchObject({ type: 'corniche', profil: 'gradin' })
  })
  it('motif : nombre de branches, style, rendu', () => {
    const a = ask('un claustra de bois à étoiles à 10 branches, entrelacs').state
    expect(a.mode).toBe('motif'); expect(a.motif.tiling).toBe('decagones'); expect(a.motif.angle).toBe(54); expect(a.panneau.rendu).toBe('ajoure'); expect(a.panneau.palette).toBe('bois')
    expect(ask('zellige à étoiles à 8 pointes').state.motif).toMatchObject({ tiling: 'octogones', style: 'zellige' })
  })
  it('calligraphie : reprend le texte arabe et la composition', () => {
    const a = ask('écris « نور على نور » en cercle').state
    expect(a.mode).toBe('calligraphie'); expect(a.calligraphie.texte).toBe('نور على نور'); expect(a.calligraphie.composition).toBe('cercle')
  })
  it('coufique carré : la trame, sa disposition, et pas la mosaïque', () => {
    const a = ask('« نور » en coufique carré tournant').state
    expect(a.calligraphie.composition).toBe('trame'); expect(a.kufic.disposition).toBe('tournant'); expect(a.calligraphie.mosaique).toBe(0); expect(a.calligraphie.texte).toBe('نور')
    expect(ask('un texte en mosaïque de briques').state.calligraphie.mosaique).toBe(40)
  })
  it('entrelacs en volume demandé ou refusé', () => {
    expect(ask('des étoiles à 8 branches en nœud celtique, en relief').state.panneau).toMatchObject({ noeud: 0.6, rendu: 'relief' })
    expect(ask('étoiles à 8 branches, bandes plates').state.panneau.noeud).toBe(0)
    expect(ask('un entrelacs aux brins bombés').state.panneau.profil).toBe('bombe'); expect(ask('lettres biseautées').state.panneau.profil).toBe('biseau')
    expect(sanitisePanneau({ profil: 'quart' }).profil).toBe('plat'); expect(sanitisePanneau({ profil: 'bombe' }).profil).toBe('bombe')
  })
  it('arabesque', () => {
    expect(ask('une frise de rinceaux dense').state).toMatchObject({ mode: 'arabesque', arabesque: { sym: 'frise', depth: 3 } })
  })
  it('aucun mot connu : rien ne change, et il le dit', () => {
    const a = ask('quelque chose de joli')
    expect(a.state).toEqual(STATE_DEFAULTS); expect(a.explication).toMatch(/rien n'a changé/)
  })
  it('un mot court ne se trouve pas dans un mot plus long', () => {
    expect(ask('un décor').state.mode).toBe('motif')            // « or » dans « décor » ne choisit pas la palette dorée
    expect(ask('un décor').state.panneau.palette).toBe('fes')
  })
})
