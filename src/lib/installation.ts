/**
 * Assistant d'installation : d'une phrase à une installation interactive complète.
 *
 * Une proposition = un concept, une mécanique d'interaction, un scénario en actes (attente, découverte,
 * jeu, apogée, retour au calme), le script de chaque acte (ce que fait le public, ce que fait l'image),
 * les réglages de chaque acte et une fiche technique. `buildScenes` en fait des scènes de l'atelier,
 * `nextAct` enchaîne les actes selon la présence du public. Tout est calcul pur.
 */
import type { OrganismKind, OrganismParams, Palette, Scene, Obstacle } from '../types/scene'
import { defaultMapping, defaultObstacle } from '../types/scene'
import { ORGANISM_DEFAULTS } from '../engine/OrganismFactory'
import { validateActions } from './aiActions'
import { MECANIQUES, STATES, STATE_LABEL, type ActState } from './installationSchema'

export { MECANIQUES, STATES, STATE_LABEL, type ActState }

export type ActObstacle = 'aucun' | 'main-attire' | 'main-repousse' | 'corps-repousse'
export interface Act {
  state: ActState
  title: string
  /** Durée en secondes (l'attente dure tant que personne n'est là quand la caméra est allumée). */
  duration: number
  /** Ce que fait le public. */
  public: string
  /** Ce que fait l'image. */
  image: string
  organism: OrganismParams
  palette: Palette
  feedback: number
  obstacle?: ActObstacle
}
export interface Fiche { capteurs: string[]; surface: string; lumiere: string; conseils: string[] }
export interface Proposal {
  title: string; concept: string; mecanique: string; acts: Act[]; fiche: Fiche; source: 'ia' | 'local'
  /** Description, en anglais, d'une photo de l'installation en salle : sert à en générer un aperçu. */
  visuel: string
}
/** Une installation enregistrée : sa conduite, qui renvoie aux scènes créées. */
export interface Installation {
  id: string
  name: string
  concept: string
  acts: { sceneId: string; state: ActState; title: string; duration: number; public: string; image: string }[]
}

export const SUGGESTIONS = [
  'Un mur de points blancs qui devient le miroir des passants, dans un hall sombre',
  'Une écriture inconnue en noir sur mur blanc qui se réécrit quand on s\'approche',
  'Des cubes qui sortent du mur autour de la main des visiteurs',
  'Une nuée d\'oiseaux dorés qui fuit les gestes brusques et revient vers ceux qui restent immobiles',
  'Un corail qui pousse sur les traces laissées par les enfants',
  'Une pluie de lumière qui s\'arrête autour des corps, pour une vitrine de nuit',
]

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

const PALETTES: { mots: string[]; nom: string; p: Palette }[] = [
  { nom: 'noir et blanc', mots: ['blanc', 'noir', 'monochrome', 'sobre', 'minimal', 'graphique', 'typograph', 'ecriture', 'signe'], p: { bg: '#000000', primary: '#ffffff', secondary: '#bfc4d0', glow: '#ffffff' } },
  { nom: 'océan', mots: ['ocean', 'mer', 'eau', 'pluie', 'plancton', 'bleu', 'vague', 'aquatique'], p: { bg: '#03060f', primary: '#39d0ff', secondary: '#1b6bff', glow: '#9af7ff' } },
  { nom: 'braise', mots: ['feu', 'braise', 'lave', 'rouge', 'chaud', 'soleil', 'couchant'], p: { bg: '#0c0303', primary: '#ff6a2b', secondary: '#ffb547', glow: '#ff2d55' } },
  { nom: 'forêt', mots: ['foret', 'vegetal', 'mousse', 'jardin', 'vert', 'feuille', 'corail', 'nature'], p: { bg: '#030a06', primary: '#4dff9a', secondary: '#b6f36a', glow: '#16c79a' } },
  { nom: 'or', mots: ['or', 'dore', 'doree', 'dores', 'miel', 'ambre', 'sable', 'oiseau', 'etourneau'], p: { bg: '#0a0612', primary: '#ffd54f', secondary: '#ff8c42', glow: '#ff6ba6' } },
  { nom: 'nuit', mots: ['nuit', 'etoile', 'cosmos', 'galaxie', 'violet', 'reve', 'onirique'], p: { bg: '#05030d', primary: '#b07cff', secondary: '#5a7bff', glow: '#ff7ac8' } },
]

type Values = Record<string, number | string>
interface Recette {
  id: string
  mots: string[]
  kind: OrganismKind
  base: Values
  etats: Partial<Record<ActState, Values>>
  obstacle?: ActObstacle
  /** Le script : ce que fait le public et ce que fait l'image, au jeu et à l'apogée. */
  jeu: [string, string]
  apogee: string
  capteurs: string[]
  /** Ce qu'on verrait sur une photo de l'installation (en anglais, pour le générateur d'images). */
  visuel: string
}

const RECETTES: Recette[] = [
  { id: 'reflet', mots: ['miroir', 'reflet', 'point', 'trame', 'silhouette', 'demi-teinte', 'pixel', 'halftone'], kind: 'trame',
    base: { mode: 0, effect: 0, cols: 48, size: 0.3, react: 1, reach: 0.16, persist: 0.5, idle: 0.35, invert: 0 },
    etats: { attente: { idle: 0.7, size: 0.22 }, decouverte: { react: 0.8 }, jeu: { react: 1.2, persist: 0.75 }, apogee: { cols: 72, react: 1.6, persist: 0.9, size: 0.4 }, retour: { persist: 0.95, idle: 0.2 } },
    jeu: ['bouge, lève les bras, s\'approche et recule', 'les points grossissent sous le corps et gardent un instant sa trace'], apogee: 'la trame se resserre, le reflet devient net et lumineux',
    capteurs: ['caméra (silhouette et squelette)'], visuel: 'a grid of glowing dots whose sizes form the mirrored silhouette of the visitor' },
  { id: 'signes', mots: ['signe', 'ecriture', 'glyphe', 'lettre', 'texte', 'braille', 'morse', 'code', 'alphabet', 'typograph', 'mot'], kind: 'trame',
    base: { mode: 1, effect: 0, cols: 26, size: 0.5, react: 1, reach: 0.2, persist: 0.6, idle: 0.1, invert: 1 },
    etats: { attente: { idle: 0.25 }, decouverte: { react: 0.7 }, jeu: { react: 1.2, persist: 0.8 }, apogee: { cols: 40, react: 1.8, persist: 0.92 }, retour: { persist: 0.96, idle: 0.05 } },
    jeu: ['passe la main le long du mur, marche devant', 'les signes se réécrivent sur son passage, comme un texte qui hésite'], apogee: 'tout le mur se met à écrire en même temps',
    capteurs: ['caméra (silhouette et main)'], visuel: 'a white wall covered with a grid of black dot-and-pill glyphs, like braille or morse, rewriting themselves around the visitor' },
  { id: 'relief', mots: ['cube', 'relief', 'brique', 'pave', 'volume', 'sortir', 'sort', 'architecture', 'bloc', '3d'], kind: 'trame',
    base: { mode: 2, effect: 0, cols: 22, size: 0.6, react: 1.1, reach: 0.22, persist: 0.55, idle: 0.15, invert: 0 },
    etats: { attente: { idle: 0.4, react: 0.6 }, decouverte: { reach: 0.16 }, jeu: { react: 1.4, reach: 0.26, persist: 0.75 }, apogee: { cols: 30, react: 2, reach: 0.36, persist: 0.9 }, retour: { persist: 0.94 } },
    jeu: ['tend la main vers le mur, la déplace lentement', 'les pavés sortent autour de la main et rentrent derrière elle'], apogee: 'une vague de pavés traverse tout le mur',
    capteurs: ['caméra (main et squelette)'], visuel: 'white isometric cubes extruding out of the wall around the hand of the visitor' },
  { id: 'bulle', mots: ['pluie', 'efface', 'absence', 'vide', 'bulle', 'trou', 'ecarte', 'rideau'], kind: 'trame',
    base: { mode: 0, effect: 1, cols: 64, size: 0.55, react: 1.2, reach: 0.2, persist: 0.3, idle: 0.2, invert: 0 },
    etats: { attente: { idle: 0.5 }, decouverte: { react: 0.9 }, jeu: { reach: 0.26, persist: 0.5 }, apogee: { reach: 0.4, persist: 0.85, cols: 90 }, retour: { persist: 0.9 } },
    jeu: ['traverse le champ, s\'arrête, repart', 'la matière s\'ouvre autour du corps et se referme derrière lui'], apogee: 'les bulles de plusieurs personnes se rejoignent en une clairière',
    capteurs: ['caméra (silhouette)'], visuel: 'a dense field of light dots opening into an empty bubble around the body of the visitor' },
  { id: 'pose', mots: ['pose', 'posent', 'poser', 'pause', 'perche', 'atterri', 'nid', 'apprivois', 'confiance', 'oiseau'], kind: 'murmuration',
    base: { count: 5000, cohesion: 0.6, separation: 1.2, alignment: 1.8, swirl: 0.5, speed: 0.9, vision: 0.18, size: 0.016, flapSpeed: 12, flapAmplitude: 0.6, predatorResponse: 2, perch: 1, depthSpread: 0.6, trail: 0.9, gpu: 1 },
    etats: { attente: { speed: 0.6, swirl: 0.8, perch: 0.5 }, decouverte: { predatorResponse: 1.2 }, jeu: { predatorResponse: 2.4, speed: 1 }, apogee: { count: 8000, cohesion: 1, speed: 1.3, swirl: 0.9 }, retour: { speed: 0.5, swirl: 0.3, perch: 0.3 } },
    obstacle: 'aucun',
    jeu: ['tend la main et la garde immobile, puis bouge d\'un coup', 'les oiseaux viennent se poser sur la main immobile et s\'envolent tous au premier geste'], apogee: 'toute la nuée vient tourner autour de la main qui a su rester calme',
    capteurs: ['caméra (main)', 'micro (le son nourrit le battement d\'ailes)'], visuel: 'small birds landing on the open still hand of the visitor while a murmuration swirls above' },
  { id: 'fuite', mots: ['oiseau', 'nuee', 'fuit', 'fuir', 'murmuration', 'etourneau', 'banc', 'poisson', 'peur', 'predateur', 'envol'], kind: 'murmuration',
    base: { count: 6000, cohesion: 0.5, separation: 1.1, alignment: 2, swirl: 0.5, speed: 1, vision: 0.18, size: 0.014, flapSpeed: 14, flapAmplitude: 0.6, predatorResponse: 1.5, depthSpread: 0.7, trail: 0.92, gpu: 1 },
    etats: { attente: { speed: 0.6, swirl: 0.8 }, decouverte: { predatorResponse: 1 }, jeu: { predatorResponse: 2, speed: 1.2 }, apogee: { count: 12000, predatorResponse: 2.8, speed: 1.6, swirl: 1.1 }, retour: { speed: 0.5, swirl: 0.3 } },
    obstacle: 'corps-repousse',
    jeu: ['avance la main, fait de grands gestes', 'la nuée s\'écarte d\'un seul mouvement puis revient tourner autour de lui'], apogee: 'la nuée double et tourbillonne autour de la salle',
    capteurs: ['caméra (main et silhouette)', 'micro (le son nourrit le battement d\'ailes)'], visuel: 'a huge murmuration of thousands of small birds swirling away from the raised hand of the visitor' },
  { id: 'aimant', mots: ['suit', 'suivre', 'aimant', 'attire', 'essaim', 'luciole', 'poussiere', 'particule', 'compagnon'], kind: 'boids',
    base: { count: 4000, cohesion: 0.8, separation: 0.5, alignment: 0.6, speed: 0.7, vision: 0.4, size: 0.012, trail: 0.92, gpu: 0 },
    etats: { attente: { speed: 0.4, cohesion: 0.3 }, decouverte: { cohesion: 0.9 }, jeu: { cohesion: 1.3, speed: 0.9 }, apogee: { cohesion: 1.8, speed: 1.4, size: 0.018 }, retour: { speed: 0.3, cohesion: 0.2 } },
    obstacle: 'main-attire',
    jeu: ['promène la main, dessine dans l\'air', 'l\'essaim s\'agrège à la main et dessine son trajet'], apogee: 'l\'essaim se serre en une seule forme qui suit le visiteur',
    capteurs: ['caméra (main)'], visuel: 'a swarm of thousands of glowing particles gathering around the hand of the visitor' },
  { id: 'empreinte', mots: ['trace', 'empreinte', 'pousse', 'corail', 'mousse', 'cicatrice', 'memoire', 'peinture', 'encre', 'tache'], kind: 'reactiondiffusion',
    base: { preset: 'coral', F: 0.029, k: 0.057, du: 1, dv: 0.5, resolution: 512, stepsPerFrame: 8, splatSize: 0.04, splatStrength: 0.9, contrast: 1.5 },
    etats: { attente: { stepsPerFrame: 3 }, decouverte: { splatSize: 0.03 }, jeu: { splatSize: 0.05, stepsPerFrame: 10 }, apogee: { preset: 'mitosis', splatSize: 0.09, stepsPerFrame: 16, contrast: 2 }, retour: { stepsPerFrame: 2, splatStrength: 0.2 } },
    jeu: ['touche l\'air devant le mur, y laisse des gestes', 'chaque geste dépose une matière qui continue de pousser toute seule'], apogee: 'les traces se rejoignent et la matière se divise partout',
    capteurs: ['caméra (main)'], visuel: 'organic coral-like patterns growing on the wall along the traces of the visitor gestures' },
  { id: 'eclosion', mots: ['immobile', 'calme', 'eclos', 'fleur', 'spore', 'lent', 'meditat', 'respire', 'silence', 'patience'], kind: 'spores',
    base: { count: 1200, speed: 0.4, size: 0.012, bloomGain: 0.8, bloomDecay: 1.2, reactToObstacles: 1, trail: 0.92 },
    etats: { attente: { speed: 0.25, count: 600 }, decouverte: { bloomGain: 0.6 }, jeu: { bloomGain: 1.1, speed: 0.5 }, apogee: { count: 2400, bloomGain: 1.5, bloomDecay: 0.5 }, retour: { speed: 0.2, bloomDecay: 2.5 } },
    obstacle: 'corps-repousse',
    jeu: ['reste immobile, puis bouge d\'un coup', 'les spores éclosent sur le corps immobile et s\'envolent au moindre geste'], apogee: 'une floraison générale récompense ceux qui sont restés',
    capteurs: ['caméra (silhouette)'], visuel: 'luminous spores blooming like flowers on the still silhouette of the visitor' },
  { id: 'voix', mots: ['voix', 'son', 'chant', 'musique', 'souffle', 'cri', 'bruit', 'concert', 'rythme'], kind: 'mandala',
    base: { arms: 8, pointsPerArm: 64, outerRadius: 0.8, innerRadius: 0.05, waves: 3, freq: 1, rotation: 0.2, thickness: 0.008, layers: 2, connectors: 2, connectorOpacity: 0.4 },
    etats: { attente: { rotation: 0.08, waves: 1 }, decouverte: { waves: 2 }, jeu: { waves: 4, rotation: 0.3 }, apogee: { arms: 16, layers: 3, waves: 7, rotation: 0.8, connectors: 5 }, retour: { rotation: 0.05, waves: 1, layers: 1 } },
    jeu: ['parle, chante, frappe dans ses mains', 'la figure gonfle avec la voix et se déplace avec la main'], apogee: 'la figure se démultiplie sur les sons les plus forts',
    capteurs: ['micro', 'caméra (main)'], visuel: 'a large luminous radial mandala pulsing with sound in front of the visitor' },
]

const DUREES: Record<ActState, number> = { attente: 30, decouverte: 10, jeu: 60, apogee: 12, retour: 15 }

const scriptOf = (r: Recette, state: ActState): [string, string] => ({
  attente: ['personne, ou des passants au loin', 'l\'image respire lentement, sans écran noir, pour appeler le passant'] as [string, string],
  decouverte: ['entre dans le champ, remarque que l\'image lui répond', 'réponse immédiate et douce au premier mouvement, sans consigne'] as [string, string],
  jeu: r.jeu,
  apogee: ['insiste, ou d\'autres personnes le rejoignent', r.apogee] as [string, string],
  retour: ['s\'éloigne', 'les traces s\'effacent peu à peu, l\'image revient à sa respiration'] as [string, string],
}[state])

function fromRecette(r: Recette, pal: { nom: string; p: Palette }, sujet: string): Proposal {
  const m = MECANIQUES.find((x) => x.id === r.id)!
  // Sombre sur clair : le « fond » de la palette est l'encre, la couleur primaire est le mur.
  const palette = r.base.invert ? { ...pal.p, bg: '#0a0a0a', primary: '#f4f4f1' } : pal.p
  return {
    source: 'local',
    visuel: r.visuel,
    title: `${m.nom} · ${pal.nom}`,
    mecanique: r.id,
    concept: `${m.phrase} ${sujet ? `Pour : « ${sujet} ». ` : ''}Le mur n'attend aucune consigne : il répond au premier mouvement, puis révèle un second comportement à qui reste.`,
    acts: STATES.map((state) => {
      const [pub, img] = scriptOf(r, state)
      return {
        state, title: STATE_LABEL[state], duration: DUREES[state], public: pub, image: img,
        organism: { kind: r.kind, values: { ...r.base, ...(r.etats[state] ?? {}) } } as unknown as OrganismParams,
        palette, feedback: state === 'retour' ? 0.96 : state === 'apogee' ? 0.94 : 0.9,
        obstacle: r.obstacle ?? 'aucun',
      }
    }),
    fiche: {
      capteurs: r.capteurs,
      surface: 'Mur clair et mat, vidéoprojecteur de face ou en légère plongée ; la caméra à côté de l\'objectif, à hauteur de poitrine.',
      lumiere: 'Lumière de salle basse et constante. Si la caméra voit la projection, le suivi se trouble : éclairer le public de côté, pas le mur.',
      conseils: [
        'Régler « Projection » sur la surface réelle avant tout (zones, mire).',
        'Essayer à plusieurs : chaque effet reste local, personne n\'est « propriétaire » de l\'image.',
        'Caméra perdue ou coupée : la conduite retombe sur les durées et l\'image continue de respirer.',
      ],
    },
  }
}

/** Trois propositions tirées de la description, sans modèle : mots-clés → mécaniques et palette. */
export function proposeLocal(prompt: string): Proposal[] {
  const text = plain(prompt)
  const has = (mots: string[]) => mots.reduce((n, w) => n + (new RegExp(`(^|[^a-z])${w}`).test(text) ? 1 : 0), 0)
  const best = PALETTES.map((p) => ({ p, n: has(p.mots) })).sort((a, b) => b.n - a.n)[0]
  const ranked = RECETTES.map((r, i) => ({ r, n: has(r.mots), i })).sort((a, b) => b.n - a.n || a.i - b.i).slice(0, 3)
  const sujet = prompt.trim().slice(0, 120)
  // La palette nommée dans la description pour les trois ; sinon une par proposition, pour trois ambiances distinctes.
  return ranked.map(({ r }, i) => fromRecette(r, best.n > 0 ? best.p : PALETTES[[0, 1, 4][i]], sujet))
}

const cut = (v: unknown, n: number, d = '') => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : d)
const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d)
const DEFAULT_PALETTE = PALETTES[1].p

/** Borne la réponse du modèle : rien n'entre dans l'atelier sans passer ici. */
export function sanitizeProposals(raw: unknown): Proposal[] {
  const list = (raw as { proposals?: unknown })?.proposals
  if (!Array.isArray(list)) return []
  const out: Proposal[] = []
  for (const p of list.slice(0, 3)) {
    if (!p || typeof p !== 'object') continue
    const acts: Act[] = []
    for (const [i, a] of (Array.isArray(p.acts) ? p.acts : []).slice(0, 6).entries()) {
      if (!a || typeof a !== 'object') continue
      // Le modèle rend les réglages en paires nom / valeur (seule forme que la sortie structurée accepte).
      const values: Record<string, number | string> = {}
      for (const v of Array.isArray(a.values) ? a.values.slice(0, 40) : []) if (v && typeof v.name === 'string' && typeof v.value === 'number') values[v.name] = v.value
      if (typeof a.variante === 'string' && a.variante) { values.preset = a.variante; values.formula = a.variante; values.rule = a.variante }
      const safe = validateActions({ organism: a.organism ?? { kind: a.kind, values }, palette: a.palette })
      if (!safe.organism) continue
      const state: ActState = STATES.includes(a.state) ? a.state : STATES[Math.min(i, STATES.length - 1)]
      acts.push({
        state, title: cut(a.title, 40, STATE_LABEL[state]), duration: num(a.duration, 5, 600, DUREES[state]),
        public: cut(a.public, 200), image: cut(a.image, 200),
        organism: safe.organism, palette: safe.palette ?? DEFAULT_PALETTE, feedback: num(a.feedback, 0.6, 0.99, 0.9),
        obstacle: ['main-attire', 'main-repousse', 'corps-repousse'].includes(a.obstacle) ? a.obstacle : 'aucun',
      })
    }
    if (acts.length < 2) continue
    const f = p.fiche && typeof p.fiche === 'object' ? p.fiche : {}
    const strs = (v: unknown, n: number) => (Array.isArray(v) ? v.map((x) => cut(x, n)).filter(Boolean).slice(0, 5) : [])
    out.push({
      source: 'ia', title: cut(p.title, 60, 'Installation'), concept: cut(p.concept, 600), visuel: cut(p.visuel, 400),
      mecanique: MECANIQUES.some((m) => m.id === p.mecanique) ? p.mecanique : 'reflet', acts,
      fiche: { capteurs: strs(f.capteurs, 80), surface: cut(f.surface, 200), lumiere: cut(f.lumiere, 200), conseils: strs(f.conseils, 200) },
    })
  }
  return out
}

/** Une scène de l'atelier par acte, et la conduite qui les relie. */
export function buildScenes(p: Proposal, now = Date.now()): { scenes: Scene[]; installation: Installation } {
  const key = now.toString(36)
  const scenes = p.acts.map((a, i): Scene => {
    const kind = a.organism.kind
    const values = { ...(ORGANISM_DEFAULTS[kind] ?? {}), ...(a.organism.values as unknown as Record<string, number>) }
    const obstacles: Obstacle[] = []
    if (a.obstacle === 'main-attire' || a.obstacle === 'main-repousse') obstacles.push({ ...defaultObstacle('hand', 0), interaction: a.obstacle === 'main-attire' ? 'attract' : 'avoid', strength: 1.2, margin: 0.14 })
    // Le calque de contrôle de la silhouette reste discret : il n'est qu'un repère de réglage, jamais projeté.
    if (a.obstacle === 'corps-repousse') obstacles.push({ ...defaultObstacle('silhouette', 0), interaction: 'avoid', strength: 1.2, margin: 0.08, silhouette: { invert: false, overlayOpacity: 0.15 } })
    return {
      id: `inst-${key}-${i}`,
      name: `${p.title} · ${i + 1} ${a.title}`,
      createdAt: now, updatedAt: now,
      organism: { kind, values } as unknown as OrganismParams,
      visual: { palette: a.palette, bloom: 0.5, feedback: a.feedback, blendMode: kind === 'trame' ? 'normal' : 'add', texture: null },
      senses: { hands: true, audio: true, light: false, bindings: [] },
      evolution: { enabled: false, driftSpeed: 0.03, amplitude: 0.1 },
      mapping: defaultMapping(),
      obstacles,
      notes: `${p.title} — acte ${i + 1} sur ${p.acts.length} (${STATE_LABEL[a.state]}, ${Math.round(a.duration)} s)\nLe public : ${a.public}\nL'image : ${a.image}\n\n${p.concept}`,
    }
  })
  return {
    scenes,
    installation: {
      id: `inst-${key}`, name: p.title, concept: p.concept,
      acts: p.acts.map((a, i) => ({ sceneId: scenes[i].id, state: a.state, title: a.title, duration: a.duration, public: a.public, image: a.image })),
    },
  }
}

/** La consigne d'image pour un aperçu réaliste de l'installation en salle (générateur d'images). */
export function previewPrompt(p: Proposal): string {
  const a = p.acts.find((x) => x.state === 'jeu') ?? p.acts[0]
  const light = a.organism.kind === 'trame' && (a.organism.values as unknown as Record<string, number>).invert ? 'bright white wall, black graphics' : `dark room, glowing ${a.palette.primary} and ${a.palette.glow} light on the wall`
  return `Photograph of an interactive art installation in a contemporary art gallery: a large video projection on a wall, ${p.visuel || 'reactive generative graphics following the visitor'}. One visitor seen from behind, standing close to the wall, reaching a hand towards the projection. ${light}, concrete floor, realistic documentary photo, wide shot, no text, no logo.`
}

/** Au bout de combien de secondes sans personne l'installation revient au calme. */
export const ABSENCE = 8

/**
 * L'acte suivant. Avec une caméra, la présence mène : l'attente dure tant que personne n'est là,
 * le jeu reprend après l'apogée tant qu'il reste quelqu'un, le départ du public ramène au calme.
 * Sans caméra, les actes s'enchaînent sur leurs durées, en boucle.
 */
export function nextAct(acts: { state: ActState; duration: number }[], i: number, elapsed: number, sense: { camera: boolean; present: boolean; absentFor: number }): number {
  const n = acts.length
  const a = acts[i]
  if (!a || n < 2) return 0
  const find = (s: ActState) => acts.findIndex((x) => x.state === s)
  if (sense.camera) {
    if (a.state === 'attente') return sense.present && elapsed >= 2 ? (i + 1) % n : i
    if (!sense.present && sense.absentFor >= ABSENCE && a.state !== 'retour') {
      const r = find('retour')
      return r >= 0 ? r : Math.max(0, find('attente'))
    }
    if (elapsed >= a.duration && a.state === 'apogee' && sense.present && find('jeu') >= 0) return find('jeu')
  }
  return elapsed >= a.duration ? (i + 1) % n : i
}
