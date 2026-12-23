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
  { id: 'fuite', nom: 'Nuée qui fuit', phrase: 'Une nuée s\'écarte du geste puis revient, curieuse.' },
  { id: 'aimant', nom: 'Essaim aimanté', phrase: 'Les éléments s\'agrègent à la main et la suivent.' },
  { id: 'empreinte', nom: 'Empreinte vivante', phrase: 'Le geste laisse une trace qui continue de pousser après lui.' },
  { id: 'eclosion', nom: 'Éclosion calme', phrase: 'L\'immobilité est récompensée : rester fait éclore, s\'agiter disperse.' },
  { id: 'voix', nom: 'Voix en matière', phrase: 'Le son de la salle devient une forme que le corps déplace.' },
]

const str = (max: number) => ({ type: 'string', maxLength: max })

/** Schéma de la réponse du modèle : trois propositions, chacune avec son scénario en actes. */
export const INSTALLATION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['proposals'],
  properties: {
    proposals: {
      type: 'array', minItems: 1, maxItems: 3,
      items: {
        type: 'object', additionalProperties: false,
        required: ['title', 'concept', 'mecanique', 'acts', 'fiche'],
        properties: {
          title: str(60),
          concept: str(400),
          mecanique: { type: 'string', enum: MECANIQUES.map((m) => m.id) },
          acts: {
            type: 'array', minItems: 3, maxItems: 6,
            items: {
              type: 'object', additionalProperties: false,
              required: ['state', 'title', 'duration', 'public', 'image', 'organism', 'palette', 'feedback'],
              properties: {
                state: { type: 'string', enum: [...STATES] },
                title: str(40),
                duration: { type: 'number' },
                public: str(200),
                image: str(200),
                organism: { type: 'object', required: ['kind', 'values'], properties: { kind: { type: 'string' }, values: { type: 'object' } } },
                palette: { type: 'object', additionalProperties: false, required: ['bg', 'primary', 'secondary', 'glow'], properties: { bg: str(7), primary: str(7), secondary: str(7), glow: str(7) } },
                feedback: { type: 'number' },
                obstacle: { type: 'string', enum: ['aucun', 'main-attire', 'main-repousse', 'corps-repousse'] },
              },
            },
          },
          fiche: {
            type: 'object', additionalProperties: false,
            required: ['capteurs', 'surface', 'lumiere', 'conseils'],
            properties: {
              capteurs: { type: 'array', maxItems: 5, items: str(80) },
              surface: str(200),
              lumiere: str(200),
              conseils: { type: 'array', maxItems: 5, items: str(200) },
            },
          },
        },
      },
    },
  },
} as const
