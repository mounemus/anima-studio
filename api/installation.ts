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
/** Fournisseur de secours, si la clé OpenAI est dans le coffre. */
const OPENAI_MODEL = 'gpt-5'
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })

const SYSTEM = `Tu es scénographe d'installations d'art numérique interactif pour DigiArt, un outil de projection mapping dans le navigateur : une caméra suit le public (silhouette, squelette, mains), un micro écoute la salle, et une image projetée sur un mur répond. Un artiste te décrit une idée ; tu lui rends TROIS propositions, chacune jouable telle quelle.

## Fidélité à l'idée (le plus important)
Chaque élément de la phrase de l'artiste doit se retrouver dans le script : ses sujets (oiseaux, lettres, pluie…), ses verbes (se poser, fuir, pousser…), sa condition (« si le spectateur bouge », « quand on s'approche »). La première proposition est la traduction la plus littérale de l'idée avec les moyens de l'outil ; la deuxième en change la matière ; la troisième en propose une lecture plus libre. Si l'outil ne sait pas faire un détail, choisis le comportement le plus proche et dis-le en une demi-phrase dans le concept, sans le promettre dans le script.

## Mécaniques d'interaction (champ "mecanique")
${MECANIQUES.map((m) => `- ${m.id} : ${m.nom}. ${m.phrase}`).join('\n')}

## Scénario : 5 actes, dans cet ordre (champ "state")
- attente : personne n'est là. Jamais d'écran noir : l'image vit lentement et appelle le passant. 20 à 40 s.
- decouverte : quelqu'un entre. Réponse immédiate au mouvement le plus banal, sans consigne. 5 à 15 s.
- jeu : le cœur de l'œuvre, là où l'idée de l'artiste se joue en entier. 30 à 90 s.
- apogee : le moment fort, bref et lisible de loin. 8 à 20 s.
- retour : le public s'en va, les traces s'effacent. 10 à 20 s.
L'atelier enchaîne lui-même les actes d'après la présence du public. Garde la même espèce d'un acte à l'autre et fais varier ses valeurs (densité, force, vitesse, persistance) : un changement d'espèce relance l'image. Donne à chaque acte un titre propre à cette œuvre (pas « Attente » ni « Jeu »).

Script de chaque acte : "public" = ce que fait le public (un geste précis, observable), "image" = ce que l'image fait en réponse (ce qu'on voit, où, à quelle vitesse). Une phrase concrète chacune, en français, sans jargon ni métaphore creuse.

## Espèces (champ "kind") et réglages (champ "values" : liste de paires { name, value } ; ne donne que des noms de la liste)
- trame : grille réactive au corps. mode (0 points, 1 glyphes en ronds et pastilles, 2 cubes qui sortent du mur), effect (0 grossir sous la présence, 1 s'effacer, 2 fuir), cols (8-120), size (0.2-1), react (0-2), reach (0.03-0.5, rayon d'une main), persist (0-0.99, durée de l'empreinte), idle (0-1, respiration au repos), invert (1 = sombre sur mur clair : alors palette.primary est la couleur du mur et palette.bg celle de l'encre).
- murmuration : nuée de milliers d'oiseaux. count (200-8000), cohesion (0-2), separation (0-3), alignment (0-3), swirl (0-2), speed (0.1-3), size (0.005-0.04), flapSpeed (1-30), predatorResponse (0-3 : fuite devant une main qui bouge), perch (0-1 : les oiseaux viennent se poser sur une main restée immobile une seconde et s'envolent dès qu'elle bouge ; avec perch, mets obstacle 'aucun'), trail (0.5-0.999).
- boids : banc d'agents. count (100-20000), cohesion, separation, alignment (0-2), speed (0.1-3), vision (0.1-1), size (0.005-0.05).
- particles : poussière. count (500-8000), speed (0.1-3), size (0.3-3), spread (0.2-2), gravity (-1..1), turbulence (0-2).
- spores : éclosent au contact du corps. count (100-2500), speed (0.1-2), size (0.005-0.04), bloomGain (0.1-1.5), bloomDecay (0.2-3).
- reactiondiffusion : matière qui pousse sur les gestes. stepsPerFrame (1-16), splatSize (0.005-0.25), splatStrength (0-1), contrast (0.5-3) ; champ "variante" : 'coral', 'spots', 'mitosis', 'fingerprint', 'worms', 'maze' ou 'pulse'.
- mandala : figure radiale qui répond au son. arms (3-24), layers (1-3), waves (0-8), rotation (-2..2), connectors (0-6).
- cells, tendrils, worms : colonies et filaments. count, speed, size.
"variante" : chaîne vide sauf pour reactiondiffusion. "palette" : quatre couleurs #rrggbb (bg, primary, secondary, glow), fond sombre sauf trame en invert. "feedback" : traînée, 0.6 à 0.99. "obstacle" : 'aucun', 'main-attire', 'main-repousse' ou 'corps-repousse' (espèces à agents seulement).

## Aperçu (champ "visuel")
En anglais, une demi-phrase qui décrit ce qu'on verrait projeté sur le mur pendant l'acte de jeu (matière, couleurs, rapport au corps du visiteur). Elle sert à générer une photo de l'installation.

## Fiche technique (champ "fiche")
capteurs nécessaires, surface et placement du projecteur et de la caméra, lumière de salle, et 3 conseils d'exploitation propres à cette œuvre, tirés de ces règles : le public n'est pas guidé ; la caméra ne doit pas voir la projection (éclairer le public de côté) ; les effets restent locaux et cumulables à plusieurs ; si la caméra tombe, l'image continue de vivre.

Écris en français, simplement. Pas de promesse que l'outil ne tient pas : ni son spatialisé, ni reconnaissance de visages, ni objets connectés, ni oiseaux dessinés en détail par défaut (ce sont de petits triangles qui battent des ailes ; l'artiste peut ensuite leur donner une image dans l'onglet Image, ce que tu peux lui conseiller dans la fiche). Réponds uniquement par l'objet JSON.`

type Answer = { answer: unknown; provider: string } | { error: string }

async function askAnthropic(apiKey: string, user: string): Promise<unknown> {
  const client = new Anthropic({ apiKey })
  const messages = [{ role: 'user' as const, content: user }]
  let r: { content: unknown[]; stop_reason?: string | null }
  try {
    // Sortie structurée : champ plus récent que les types du SDK de ce dépôt, d'où la conversion.
    r = await client.messages.create({ model: MODEL, max_tokens: 9000, system: SYSTEM, messages, output_config: { effort: 'medium', format: { type: 'json_schema', schema: INSTALLATION_SCHEMA } } } as never) as never
  } catch (e) {
    if (!(e instanceof Anthropic.BadRequestError)) throw e
    console.warn('[api/installation] demande structurée refusée, nouvel essai simple :', e.message)
    r = await client.messages.create({ model: MODEL, max_tokens: 9000, messages, system: `${SYSTEM}\n\nRéponds UNIQUEMENT par un objet JSON valide, sans texte autour, conforme à ce schéma :\n${JSON.stringify(INSTALLATION_SCHEMA)}` }) as never
  }
  if (r.stop_reason === 'refusal') throw new Error('le modèle a décliné cette demande')
  const raw = (r.content as { type: string; text?: string }[]).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('')
  const found = extractJson(raw)
  if (!found) throw new Error('réponse illisible')
  return JSON.parse(found)
}

async function askOpenAI(apiKey: string, user: string): Promise<unknown> {
  const call = (format: unknown, system: string) => fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model: OPENAI_MODEL, response_format: format, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
  })
  let res = await call({ type: 'json_schema', json_schema: { name: 'installation', strict: true, schema: INSTALLATION_SCHEMA } }, SYSTEM)
  if (res.status === 400) res = await call({ type: 'json_object' }, `${SYSTEM}\n\nRéponds par un objet JSON conforme à ce schéma :\n${JSON.stringify(INSTALLATION_SCHEMA)}`)
  if (!res.ok) throw new Error(`OpenAI ${res.status}`)
  const body = await res.json() as { choices?: { message?: { content?: string } }[] }
  const found = extractJson(body.choices?.[0]?.message?.content ?? '')
  if (!found) throw new Error('réponse illisible')
  return JSON.parse(found)
}

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })
  const gate = await guard(req, { bucket: 'installation', perMin: 8 })
  if (gate instanceof Response) return gate
  const parsed = await readJsonCapped<{ prompt?: unknown; lieu?: unknown }>(req, 16 * 1024)
  if (parsed instanceof Response) return parsed
  const prompt = typeof parsed.prompt === 'string' ? parsed.prompt.trim().slice(0, 2000) : ''
  if (!prompt) return json({ error: 'Décrire l\'installation voulue.' }, 400)
  const lieu = typeof parsed.lieu === 'string' ? parsed.lieu.trim().slice(0, 300) : ''
  const [anthropic, openai] = await Promise.all([getSetting('ANTHROPIC_API_KEY'), getSetting('OPENAI_API_KEY')])
  if (!anthropic && !openai) return json({ error: 'Aucune clé de modèle (Anthropic ou OpenAI) : en renseigner une dans l’administration du studio.' }, 503)
  const user = `Idée de l'artiste : ${prompt}${lieu ? `\nLieu et public : ${lieu}` : ''}`

  // Les fournisseurs du coffre, dans l'ordre ; le suivant prend le relais si le premier échoue.
  const work = async (): Promise<Answer> => {
    const errors: string[] = []
    for (const [name, key, ask] of [['Claude', anthropic, askAnthropic], ['OpenAI', openai, askOpenAI]] as const) {
      if (!key) continue
      try { return { answer: await ask(key, user), provider: name } } catch (e) {
        console.error(`[api/installation] ${name}`, e)
        errors.push(`${name} : ${e instanceof Anthropic.AuthenticationError ? 'clé refusée' : e instanceof Anthropic.RateLimitError ? 'limite de débit atteinte' : (e as Error)?.message?.slice(0, 120) ?? 'erreur'}`)
      }
    }
    return { error: errors.join(' ; ') || 'Aucun fournisseur n\'a répondu.' }
  }

  // L'écriture de trois scénarios prend jusqu'à une minute : la réponse part tout de suite et reste ouverte
  // (des espaces toutes les quatre secondes), le JSON arrive à la fin. Sans cela la plateforme coupe la requête.
  const enc = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(ctrl) {
      ctrl.enqueue(enc.encode(' '))
      const beat = setInterval(() => { try { ctrl.enqueue(enc.encode(' ')) } catch { /* flux fermé */ } }, 4000)
      let out: Answer
      try { out = await work() } catch (e) { console.error('[api/installation]', e); out = { error: 'Erreur du serveur : réessayer.' } }
      clearInterval(beat)
      try { ctrl.enqueue(enc.encode(JSON.stringify(out))); ctrl.close() } catch { /* page partie */ }
    },
  })
  return new Response(stream, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
}
