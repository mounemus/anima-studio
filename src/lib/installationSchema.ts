/**
 * Ce que la page et le serveur partagent pour l'assistant d'installation : les états d'un scénario,
 * les mécaniques d'interaction, le schéma de la réponse du modèle. Aucun import du moteur ici
 * (ce fichier est aussi chargé par la fonction serveur).
 */

export const STATES = ['attente', 'decouverte', 'jeu', 'apogee', 'retour'] as const
export type ActState = (typeof STATES)[number]
export const STATE_LABEL: Record<ActState, string> = { attente: 'Attente', decouverte: 'Découverte', jeu: 'Jeu', apogee: 'Apogée', retour: 'Retour au calme' }

/** Mécaniques d'interaction relevées sur les installations de référence (Rozin, Utterback, Snibbe, Weckert, Random International, teamLab…). */
export const MECANIQUES: { id: string; nom: string; phrase: string }[] = [
  { id: 'reflet', nom: 'Reflet tramé', phrase: 'La silhouette module la taille des points d\'une grille : le mur devient un miroir.' },
  { id: 'signes', nom: 'Mur de signes', phrase: 'Une écriture de ronds et de pastilles se réécrit là où l\'on passe.' },
  { id: 'relief', nom: 'Relief qui sort', phrase: 'Des pavés sortent du mur autour de la main qui s\'en approche.' },
  { id: 'bulle', nom: 'Bulle d\'absence', phrase: 'La matière s\'efface autour du corps, comme une pluie qui s\'arrête.' },
  { id: 'pose', nom: 'Oiseaux qui se posent', phrase: 'La nuée vient se poser sur une main immobile et s\'envole au premier geste.' },
  { id: 'fuite', nom: 'Nuée qui fuit', phrase: 'Une nuée s\'écarte du geste puis revient, curieuse.' },
  { id: 'aimant', nom: 'Essaim aimanté', phrase: 'Les éléments s\'agrègent à la main et la suivent.' },
  { id: 'empreinte', nom: 'Empreinte vivante', phrase: 'Le geste laisse une trace qui continue de pousser après lui.' },
  { id: 'eclosion', nom: 'Éclosion calme', phrase: 'L\'immobilité est récompensée : rester fait éclore, s\'agiter disperse.' },
  { id: 'voix', nom: 'Voix en matière', phrase: 'Le son de la salle devient une forme que le corps déplace.' },
]

const str = { type: 'string' } as const

/** Espèces que l'assistant peut choisir. */
export const ESPECES = ['trame', 'murmuration', 'boids', 'particles', 'spores', 'reactiondiffusion', 'mandala', 'cells', 'tendrils', 'worms'] as const

/**
 * Schéma de la réponse du modèle : des propositions, chacune avec son scénario en actes.
 * Rien que ce que les sorties structurées acceptent : pas de bornes de longueur ni de nombre, pas d'objet libre
 * (les réglages d'une espèce sont donc une liste de paires nom / valeur). La page borne tout ensuite.
 */
export const INSTALLATION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['proposals'],
  properties: {
    proposals: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['title', 'concept', 'mecanique', 'visuel', 'acts', 'fiche'],
        properties: {
          title: str,
          concept: str,
          mecanique: { type: 'string', enum: MECANIQUES.map((m) => m.id) },
          visuel: str,
          acts: {
            type: 'array',
            items: {
              type: 'object', additionalProperties: false,
              required: ['state', 'title', 'duration', 'public', 'image', 'kind', 'variante', 'values', 'palette', 'feedback', 'obstacle'],
              properties: {
                state: { type: 'string', enum: [...STATES] },
                title: str,
                duration: { type: 'number' },
                public: str,
                image: str,
                kind: { type: 'string', enum: [...ESPECES] },
                variante: str,
                values: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'value'], properties: { name: str, value: { type: 'number' } } } },
                palette: { type: 'object', additionalProperties: false, required: ['bg', 'primary', 'secondary', 'glow'], properties: { bg: str, primary: str, secondary: str, glow: str } },
                feedback: { type: 'number' },
                obstacle: { type: 'string', enum: ['aucun', 'main-attire', 'main-repousse', 'corps-repousse'] },
              },
            },
          },
          fiche: {
            type: 'object', additionalProperties: false,
            required: ['capteurs', 'surface', 'lumiere', 'conseils'],
            properties: {
              capteurs: { type: 'array', items: str },
              surface: str,
              lumiere: str,
              conseils: { type: 'array', items: str },
            },
          },
        },
      },
    },
  },
} as const
