/**
 * IA de l'assistant d'installation de l'atelier Mapping : une description entre, trois propositions d'installation
 * interactive en sortent (concept, mécanique, scénario en actes, script, réglages, fiche technique), au schéma
 * `INSTALLATION_SCHEMA`. La page borne ensuite chaque valeur. Même garde et même coffre de clés que les autres ateliers.
 */
import Anthropic from '@anthropic-ai/sdk'
import { getSetting } from './_lib/settings'
import { guard, readJsonCapped } from './_lib/guard'
import { INSTALLATION_SCHEMA, MECANIQUES } from '../src/lib/installationSchema'
import { extractJson } from '../src/kinetic/kineticApi'

export const config = { runtime: 'edge' }

const MODEL = 'claude-opus-5-6'
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })

const SYSTEM = `Tu es scénographe d'installations d'art numérique interactif pour DigiArt, un outil de projection mapping dans le navigateur : une caméra suit le public (silhouette, squelette, mains), un micro écoute la salle, et une image projetée sur un mur répond. Un artiste te décrit une idée ; tu lui rends TROIS propositions vraiment différentes (mécanique, ambiance, rythme), chacune jouable telle quelle.

## Mécaniques d'interaction (champ "mecanique")
${MECANIQUES.map((m) => `- ${m.id} : ${m.nom}. ${m.phrase}`).join('\n')}

## Scénario : 4 ou 5 actes, dans cet ordre (champ "state")
- attente : personne n'est là. Jamais d'écran noir : l'image respire lentement et appelle le passant. 20 à 40 s.
- decouverte : quelqu'un entre. Réponse immédiate au mouvement le plus banal, sans consigne. 5 à 15 s.
- jeu : le cœur de l'œuvre ; un second comportement apparaît pour qui reste. 30 à 90 s.
- apogee : le moment fort, bref et lisible de loin. 8 à 20 s.
- retour : le public s'en va, les traces s'effacent. 10 à 20 s.
L'atelier enchaîne lui-même les actes d'après la présence du public. D'un acte à l'autre, garde la même espèce et fais varier ses valeurs (densité, force, persistance) : un changement d'espèce relance l'image.

Pour chaque acte, écris le script : "public" = ce que fait le public, "image" = ce que fait l'image (une phrase concrète chacune, en français, sans jargon).

## Espèces disponibles (champ "organism" : { kind, values })
- trame : grille réactive au corps. values : mode (0 points, 1 glyphes ronds et pastilles, 2 cubes qui sortent du mur), effect (0 grossir sous la présence, 1 s'effacer, 2 fuir), cols (8-120), size (0.2-1), react (0-2), reach (0.03-0.5, rayon d'une main), persist (0-0.99, durée de l'empreinte), idle (0-1, respiration au repos), invert (1 = sombre sur mur clair : alors palette.primary est la couleur du mur et palette.bg celle de l'encre).
- murmuration : nuée d'oiseaux. count (200-8000), cohesion (0-2), separation (0-3), alignment (0-3), swirl (0-2), speed (0.1-3), predatorResponse (0-3, fuite devant la main), trail (0.5-0.999).
- boids : banc. count (100-20000), cohesion, separation, alignment (0-2), speed (0.1-3), vision (0.1-1), size (0.005-0.05).
- particles : poussière. count (500-8000), speed (0.1-3), size (0.3-3), spread (0.2-2), gravity (-1..1), turbulence (0-2).
- spores : éclosent au contact. count (100-2500), speed (0.1-2), size (0.005-0.04), bloomGain (0.1-1.5), bloomDecay (0.2-3).
- reactiondiffusion : matière qui pousse sur les gestes. preset ('coral', 'spots', 'mitosis', 'fingerprint', 'worms', 'maze', 'pulse'), stepsPerFrame (1-16), splatSize (0.005-0.25), splatStrength (0-1), contrast (0.5-3).
- mandala : figure radiale qui répond au son. arms (3-24), layers (1-3), waves (0-8), rotation (-2..2), connectors (0-6).
- cells, tendrils, worms : colonies et filaments (count, speed, size).
"palette" : quatre couleurs hexadécimales #rrggbb (bg, primary, secondary, glow), fond sombre sauf trame en invert. "feedback" : traînée, 0.6 à 0.99. "obstacle" : 'aucun', 'main-attire', 'main-repousse' ou 'corps-repousse' (pour les espèces à agents).

## Fiche technique (champ "fiche")
capteurs nécessaires, surface et placement du projecteur et de la caméra, lumière de salle, et 3 conseils d'exploitation tirés de ces règles : le public n'est pas guidé ; la caméra ne doit pas voir la projection (éclairer le public de côté) ; les effets restent locaux et cumulables à plusieurs ; si la caméra tombe, l'image continue de vivre.

Écris en français, simplement. Pas de promesse que l'outil ne tient pas : ni son spatialisé, ni reconnaissance de visages, ni objets connectés. Réponds uniquement par l'objet JSON.`

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })
  const gate = await guard(req, { bucket: 'installation', perMin: 8 })
  if (gate instanceof Response) return gate
  const parsed = await readJsonCapped<{ prompt?: unknown; lieu?: unknown }>(req, 16 * 1024)
  if (parsed instanceof Response) return parsed
  const prompt = typeof parsed.prompt === 'string' ? parsed.prompt.trim().slice(0, 2000) : ''
  if (!prompt) return json({ error: 'Décrire l\'installation voulue.' }, 400)
  const lieu = typeof parsed.lieu === 'string' ? parsed.lieu.trim().slice(0, 300) : ''
  const apiKey = await getSetting('ANTHROPIC_API_KEY')
  if (!apiKey) return json({ error: 'Clé Anthropic non configurée : la renseigner dans l’administration du studio.' }, 503)

  const client = new Anthropic({ apiKey })
  const messages = [{ role: 'user' as const, content: `Idée de l'artiste : ${prompt}${lieu ? `\nLieu et public : ${lieu}` : ''}` }]
  try {
    let r: { content: unknown[]; stop_reason?: string | null }
    try {
      // Sortie structurée : champ plus récent que les types du SDK de ce dépôt, d'où la conversion.
      r = await client.messages.create({ model: MODEL, max_tokens: 8000, system: SYSTEM, messages, output_config: { effort: 'low', format: { type: 'json_schema', schema: INSTALLATION_SCHEMA } } } as never) as never
    } catch (e) {
      if (!(e instanceof Anthropic.BadRequestError)) throw e
      console.warn('[api/installation] demande structurée refusée, nouvel essai simple :', e.message)
      r = await client.messages.create({ model: MODEL, max_tokens: 8000, messages, system: `${SYSTEM}\n\nRéponds UNIQUEMENT par un objet JSON valide, sans texte autour, conforme à ce schéma :\n${JSON.stringify(INSTALLATION_SCHEMA)}` }) as never
    }
    if (r.stop_reason === 'refusal') return json({ error: 'Le modèle a décliné cette demande.' }, 422)
    const raw = (r.content as { type: string; text?: string }[]).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('')
    const found = extractJson(raw)
    if (!found) return json({ error: 'Réponse illisible du modèle. Réessayer.' }, 502)
    return json({ answer: JSON.parse(found) })
  } catch (e) {
    console.error('[api/installation]', e)
    if (e instanceof Anthropic.AuthenticationError) return json({ error: 'Clé Anthropic refusée : la vérifier dans l’administration du studio.' }, 503)
    if (e instanceof Anthropic.RateLimitError) return json({ error: 'Limite de débit Anthropic atteinte : réessayer dans un instant.' }, 429)
    return json({ error: 'Erreur côté Anthropic : réessayer.' }, 500)
  }
}
