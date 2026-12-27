/**
 * IA de l'atelier Motifs : une description, une image de référence éventuelle et les réglages en place entrent ;
 * il en sort un style, des réglages, des couleurs et, au besoin, une figure emboîtée dessinée (schéma `ASSIST_SCHEMA`).
 * Le modèle ne calcule aucun pavage : la page borne sa réponse (`applyAssist`) et calcule tout.
 * Même garde et même coffre de clés que les autres ateliers.
 */
import Anthropic from '@anthropic-ai/sdk'
import { getSetting } from './_lib/settings'
import { guard, readJsonCapped } from './_lib/guard'
import { ASSIST_SCHEMA } from '../src/pattern/assist'
import { CREATURES, STYLES } from '../src/pattern/motifs'
import { extractJson } from '../src/kinetic/kineticApi'

export const config = { runtime: 'edge' }

const MODEL = 'claude-opus-5-6'
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })
const exemple = (n: string) => { const c = CREATURES[n]; return `${n} : ${JSON.stringify({ sym: c.sym, lisse: c.lisse, bords: c.bords.map((l) => l.map(([u, v]) => ({ u, v }))), yeux: c.yeux.map(([x, y]) => ({ x, y })) })}` }

const SYSTEM = `Tu assistes l'atelier Motifs de DigiArt : un outil qui dessine des motifs répétés (rubans, blobs, isométrie, géométrie, pavages inspirés des procédés d'Escher). Un artiste te décrit ce qu'il veut, parfois avec une image. Tu choisis le style, les réglages et les couleurs ; l'atelier calcule la géométrie. S'il demande une retouche (« plus fin », « en bleu »), garde le style en place et ne change que ce qu'il faut.

Styles (champ "style") et réglages qui y agissent :
- hexagones : rubans courbes sur trame hexagonale. epais (0.2-0.95), brins (1-5 rubans parallèles), melange (0-1, part de lignes droites), croix (0-1, croisements dessus-dessous), coupes (0-0.8, coupures où la couleur change), seed.
- carres : rubans en quarts de cercle sur trame carrée. epais, brins, croix, coupes, seed.
- labyrinthe : diagonales au hasard. epais, seed. — vannerie : brins croisés. epais, niveaux (2 toile, 3 à 5 sergé).
- meandres : blobs sinueux et organiques, percés de trous, comme un motif de Turing. epais (part de plein : 0.35 vermisseaux, 0.6 labyrinthe mou, 0.85 nappe à trous), desordre (0 largeur constante, 1 grandes taches inégales), coupes (0 longs méandres, 0.4 petits morceaux emboîtés, chacun sa couleur), decor, seed. module : 40 à 80.
- galets : blobs mous séparés, un par germe. jeu (0-0.4, vide entre eux), desordre (0 cailloux ronds, 1 amibes), brins (1 plein, 2 à 5 anneaux emboîtés), decor, seed. module : 80 à 130.
  Pour ces deux styles, contour 0 le plus souvent, et champ "decor" : "aucun", "lisere" (trait décalé), "pois" (confettis dans le vide), "grille" (quadrillage à la main derrière). "aucun" pour les autres styles.
- triades : Y emboîtés. jeu (0-0.4, vide entre pièces). — briques : barres isométriques qui tournent trois par trois. jeu.
- cubes : cubes en trompe-l'œil, niveaux - 1 lames par face. — empilement : tas de cubes au hasard. desordre (0-1), seed. — tribar : triangles impossibles. niveaux (taille du trou).
- creature : figures emboîtées, voir plus bas ; morphe ("x", "y", "centre") fait passer du polygone à la figure, "non" sinon.
- limite : disque hyperbolique où les figures rapetissent vers le bord. hp (3-8, figures autour du centre), hq (3-8), figure "poissons" ou "triangles", force (courbure des poissons).
- damier ; chevrons (niveaux = nombre de couleurs) ; poule (pied-de-poule) ; ecailles (niveaux) ; asanoha (feuille de chanvre) ; gigognes (hexagones concentriques, niveaux).
Réglages communs (liste "reglages" de paires nom / valeur, seulement ceux à changer) : module (6-300 mm, taille d'une maille ; le panneau mesure souvent 600 mm), rotation (degrés), contour (0-12 mm).
deform : "plat", "spirale" (tours 1-24 répétitions autour du centre, bras -8 à 8), "bulle", "vague" (force 0-0.95). Pas de spirale avec une métamorphose. "plat" par défaut.

Couleurs : fond, trait (contours) et couleurs (1 à 8), toutes en #rrggbb, choisies pour l'idée. Remplis-les toujours ; reprends celles en place si rien ne demande d'en changer. Styles isométriques : trois couleurs, claire, moyenne, foncée, pour que le volume se lise. creature : deux couleurs contrastées, trois pour la symétrie "tiers". La première couleur est la plus haute dans le relief 3D.

Figures (style creature, champ "creature") : "actuelle" garde celle en place ; un nom de la liste prend une figure toute faite (${Object.keys(CREATURES).join(', ')}) ; "nouvelle" prend celle que tu dessines dans "dessin". Si tu ne dessines pas, donne quand même un "dessin" vide : sym "glisse", lisse true, bords [], yeux [].
Dessiner une figure : tu ne déformes que les bords libres, l'atelier recopie les autres par symétrie. Chaque bord est une liste de 3 à 9 points {u, v} : u va de 0 à 1 le long du bord droit, v est l'écart en part de sa longueur, NÉGATIF vers l'extérieur de la tuile, POSITIF vers l'intérieur. Les bouts (0,0) et (1,0) sont ajoutés. Repère x vers la droite, y vers le BAS.
- "glisse" : carré (0,0)-(1,1). 2 bords : le haut (de gauche à droite), puis la droite (de haut en bas). Le bas reçoit la copie du haut, la gauche celle de la droite : une bosse en haut fait un creux identique en bas. Bon pour un animal de profil tourné à droite.
- "reflet" : même tuile, mais une rangée sur deux est en miroir ; le bas reçoit le haut retourné gauche-droite.
- "quart" : même carré, 2 bords (haut, droite), copies par quart de tour.
- "tiers" : hexagone de rayon 1 centré en (0,0). 3 bords : bas-droite, bas-gauche, haut ; chacun se recopie en creux sur le bord voisin. Bon pour un animal vu de dessus, tête en haut.
- "demi" : triangle, 3 demi-bords.
La figure ne doit pas se recouper : une bosse et le creux qu'elle provoque ne doivent pas se rencontrer dans la tuile (garde |v| sous 0.5 environ, et décale les bosses de côtés opposés). Vise une silhouette reconnaissable avant tout : oreilles, bec, queue, pattes. yeux : 1 ou 2 positions {x, y} dans le repère de la tuile, à l'intérieur de la tête.
Exemples justes :
${['Oiseau', 'Poisson', 'Chat', 'Tortue'].map(exemple).join('\n')}

Si une image est jointe : regarde le type de trame (carrée, triangulaire, hexagonale), le nombre de couleurs et leurs valeurs, l'épaisseur des traits, puis choisis ce qui s'en approche le plus. Ne prétends pas la reproduire à l'identique.

"explication" : deux phrases au plus, en français simple, ce que tu as choisi et pourquoi ; dis franchement si l'atelier ne sait pas faire ce qui est demandé. "conseil" : une idée concrète pour aller plus loin dans l'atelier, ou une chaîne vide. Réponds uniquement par l'objet JSON.`

async function ask(apiKey: string, content: unknown): Promise<unknown> {
  const client = new Anthropic({ apiKey }), messages = [{ role: 'user', content }]
  let r: { content: unknown[]; stop_reason?: string | null }
  try {
    // Sortie structurée : champ plus récent que les types du SDK de ce dépôt, d'où la conversion.
    r = await client.messages.create({ model: MODEL, max_tokens: 9000, system: SYSTEM, messages, output_config: { effort: 'medium', format: { type: 'json_schema', schema: ASSIST_SCHEMA } } } as never) as never
  } catch (e) {
    if (!(e instanceof Anthropic.BadRequestError)) throw e
    console.warn('[api/pattern] demande structurée refusée, nouvel essai simple :', e.message)
    r = await client.messages.create({ model: MODEL, max_tokens: 9000, messages, system: `${SYSTEM}\n\nRéponds UNIQUEMENT par un objet JSON valide, sans texte autour, conforme à ce schéma :\n${JSON.stringify(ASSIST_SCHEMA)}` } as never) as never
  }
  if (r.stop_reason === 'refusal') throw new Error('le modèle a décliné cette demande')
  const found = extractJson((r.content as { type: string; text?: string }[]).filter((c) => c.type === 'text').map((c) => c.text ?? '').join(''))
  if (!found) throw new Error('réponse illisible du modèle')
  return JSON.parse(found)
}

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })
  const gate = await guard(req, { bucket: 'pattern', perMin: 10 })
  if (gate instanceof Response) return gate
  const parsed = await readJsonCapped<{ prompt?: unknown; image?: unknown; state?: unknown }>(req, 1400 * 1024)
  if (parsed instanceof Response) return parsed
  const prompt = typeof parsed.prompt === 'string' ? parsed.prompt.trim().slice(0, 2000) : ''
  const image = typeof parsed.image === 'string' && parsed.image.length > 100 && /^[A-Za-z0-9+/=]+$/.test(parsed.image) ? parsed.image : ''
  if (!prompt && !image) return json({ error: 'Décrire le motif voulu ou joindre une image.' }, 400)
  const apiKey = await getSetting('ANTHROPIC_API_KEY')
  if (!apiKey) return json({ error: 'Clé Anthropic non configurée : la renseigner dans l’administration du studio.' }, 503)
  const s = (parsed.state && typeof parsed.state === 'object' ? parsed.state : {}) as Record<string, unknown>
  const nom = typeof s.style === 'string' && Object.hasOwn(STYLES, s.style) ? STYLES[s.style].nom : 'aucun'
  const content = [
    ...(image ? [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } }] : []),
    { type: 'text', text: `${prompt || 'Rapproche-toi de cette image.'}\n\nStyle en place : ${nom}. Réglages en place : ${JSON.stringify(s).slice(0, 5000)}` },
  ]
  // Dessiner une figure peut prendre plus que le délai de la plateforme : la réponse part tout de suite et reste
  // ouverte (un espace toutes les quatre secondes), le JSON arrive à la fin.
  const enc = new TextEncoder()
  return new Response(new ReadableStream<Uint8Array>({
    async start(ctrl) {
      ctrl.enqueue(enc.encode(' '))
      const beat = setInterval(() => { try { ctrl.enqueue(enc.encode(' ')) } catch { /* flux fermé */ } }, 4000)
      let out: unknown
      try { out = { answer: await ask(apiKey, content) } } catch (e) {
        console.error('[api/pattern]', e)
        out = { error: e instanceof Anthropic.AuthenticationError ? 'clé Anthropic refusée' : e instanceof Anthropic.RateLimitError ? 'limite de débit Anthropic atteinte, réessayer dans un instant' : (e as Error)?.message?.slice(0, 160) || 'erreur du serveur' }
      }
      clearInterval(beat)
      try { ctrl.enqueue(enc.encode(JSON.stringify(out))); ctrl.close() } catch { /* page partie */ }
    },
  }), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
}
