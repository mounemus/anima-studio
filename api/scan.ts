/**
 * IA de l'atelier Kinect : on lui montre un scan 3D (une image de la vue + ses mesures), elle répond ce que
 * c'est, ce qui manque et quelle recette de finition appliquer (schéma `ADVICE_SCHEMA`). L'atelier borne
 * tout ce qu'il reçoit (`sanitizeAdvice`) : une mauvaise réponse coûte un nouvel essai, jamais un maillage cassé.
 *
 * Même garde (origine, session admin, limite de débit) et même coffre de clés que les autres ateliers :
 * la clé Anthropic vient de l'administration (ANTHROPIC_API_KEY) et n'atteint jamais le navigateur.
 */
import Anthropic from '@anthropic-ai/sdk'
import { getSetting } from './_lib/settings'
import { guard, readJsonCapped } from './_lib/guard'
import { ADVICE_SCHEMA } from '../src/kinect/advice'
import { extractJson } from '../src/kinetic/kineticApi'

export const config = { runtime: 'edge' }

const MODEL = 'claude-opus-5-5'
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })

const SYSTEM = `Tu assistes l'atelier de scan 3D de DigiArt. Un artiste scanne des objets et des personnes avec un Kinect de Xbox 360 : capteur de profondeur peu précis (quelques millimètres de bruit, rien à moins de 0,8 m), qui laisse des trous sur les surfaces brillantes, noires ou vues de biais.

Tu reçois une image du scan tel qu'il s'affiche (maillage coloré sur fond sombre, parfois avec un bout de mur, de table ou de sol autour de l'objet) et ses mesures. Deux sortes de scan :
- « une vue » : le capteur était posé, on n'a que la face tournée vers lui. C'est un relief ouvert derrière, pas un objet fermé.
- « autour d'un objet » : le capteur a tourné autour de l'objet, on a un volume, avec des manques là où il n'est pas passé (souvent le dessus, le dessous, les creux).

Le scan peut aussi venir de photos prises au téléphone, sans Kinect ; le message le dit alors :
- « photogrammétrie » : surface mesurée d'après des dizaines de photos, fidèle mais granuleuse là où l'objet est lisse, brillant ou mince, avec parfois un reste de table.
- « silhouettes » : volume sculpté d'après les contours de l'objet sur chaque photo. Pas de bruit ni de trou, mais les creux que les contours ne montrent pas sont comblés (intérieur d'un bol, d'un vase), le dessus et le dessous peuvent finir en pointe ou en cône s'ils n'ont pas été photographiés, et les couleurs sont floues. Pour lui : support false, holes "aucun", smooth 1 ou 2, et dis dans "manque" ce que cette méthode a dû combler.

Dis ce que tu vois, puis choisis la recette de finition que l'atelier appliquera lui-même par calcul :
- support : true s'il y a autour de l'objet une grande surface plane qui n'en fait pas partie (mur derrière, table ou sol dessous) et qu'il faut retirer pour isoler l'objet. false si le plan fait partie du sujet ou s'il n'y en a pas.
- debris : true pour retirer les petits morceaux flottants détachés du sujet. false seulement si le sujet est lui-même fait de plusieurs pièces séparées qu'il faut garder.
- smooth : de 0 à 3 passes de lissage. 0 ou 1 pour un objet à arêtes vives ou à petits détails (mécanique, texte, outil), 2 pour un visage, un corps ou une forme organique, 3 seulement si le bruit est très fort.
- holes : "aucun" pour ne rien boucher, "petits" pour boucher les manques du capteur en gardant les vraies ouvertures, "tous" pour fermer aussi le grand bord (sur un scan « une vue », cela pose un dos plat et donne un objet imprimable ; sur un objet qui a une vraie ouverture, comme un vase ou une tasse, cela la boucherait).
- target : nombre de triangles visé pour alléger, ou 0 pour ne pas alléger. Au-delà de 300 000 triangles, vise 150 000 ; ne descends pas sous 20 000, les détails y passent.

Dans "manque", dis franchement ce que le scan n'a pas saisi et que le calcul ne pourra pas inventer (un dos jamais vu reste un dos plat). Dans "conseil", une ou deux actions concrètes pour refaire un meilleur scan (distance, lumière, tourner plus lentement, poudrer une surface brillante, surélever l'objet). "confiance" : de 0 à 1, ta certitude sur ce qu'est l'objet ; si tu ne le reconnais pas, dis-le dans "nom" (« objet non reconnu ») avec une confiance basse plutôt que de deviner. "symetrie" : "gauche-droite" si le sujet a un plan de symétrie, "revolution" s'il est tourné (vase, bol), sinon "aucune".

Réponds en français, phrases courtes, sans jargon.`

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })
  const gate = await guard(req, { bucket: 'scan', perMin: 10 })
  if (gate instanceof Response) return gate
  // Une vue réduite à 1024 px en JPEG pèse 60 à 300 ko en base64.
  const parsed = await readJsonCapped<{ image?: unknown; stats?: unknown; around?: unknown; origine?: unknown }>(req, 1400 * 1024)
  if (parsed instanceof Response) return parsed
  const image = typeof parsed.image === 'string' && parsed.image.length > 100 && /^[A-Za-z0-9+/=]+$/.test(parsed.image) ? parsed.image : ''
  if (!image) return json({ error: 'Image du scan manquante.' }, 400)
  // Les mesures ne sont que des nombres : on les borne en taille.
  const stats = parsed.stats && typeof parsed.stats === 'object' ? JSON.stringify(parsed.stats).slice(0, 400) : '{}'
  const apiKey = await getSetting('ANTHROPIC_API_KEY')
  if (!apiKey) return json({ error: 'Clé Anthropic non configurée : la renseigner dans l’administration du studio.' }, 503)

  const client = new Anthropic({ apiKey })
  const messages = [{
    role: 'user' as const,
    content: [
      { type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/jpeg' as const, data: image } },
      { type: 'text' as const, text: `Scan ${parsed.origine === 'silhouettes' ? '« silhouettes », d’après des photos' : parsed.origine === 'photogrammetrie' ? '« photogrammétrie », d’après des photos' : parsed.around === true ? '« autour d\'un objet »' : '« une vue »'}. Mesures (tailles en millimètres, "holes" = nombre de trous, "pieces" = morceaux séparés) : ${stats}` },
    ],
  }]
  try {
    let r: { content: unknown[]; stop_reason?: string | null }
    try {
      // Sortie structurée (la réponse suit le schéma) et repli côté serveur si le modèle décline.
      // Ces champs sont plus récents que les types du SDK de ce dépôt, d'où la conversion.
      r = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 8000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: SYSTEM,
        messages,
        output_config: { effort: 'low', format: { type: 'json_schema', schema: ADVICE_SCHEMA } },
      } as never) as never
    } catch (e) {
      if (!(e instanceof Anthropic.BadRequestError)) throw e
      // L'API a refusé une de ces options : même demande sans elles, le JSON est alors demandé dans la consigne.
      console.warn('[api/scan] demande structurée refusée, nouvel essai simple :', e.message)
      r = await client.messages.create({
        model: MODEL,
        max_tokens: 8000,
        system: `${SYSTEM}\n\nRéponds UNIQUEMENT par un objet JSON valide, sans texte autour, conforme à ce schéma :\n${JSON.stringify(ADVICE_SCHEMA)}`,
        messages,
      }) as never
    }
    if (r.stop_reason === 'refusal') return json({ error: 'Le modèle a décliné cette image.' }, 422)
    const raw = (r.content as { type: string; text?: string }[]).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('')
    const found = extractJson(raw)
    if (!found) return json({ error: 'Réponse illisible du modèle. Réessayer.' }, 502)
    return json({ advice: JSON.parse(found) })
  } catch (e) {
    console.error('[api/scan]', e)
    if (e instanceof Anthropic.AuthenticationError) return json({ error: 'Clé Anthropic refusée : la vérifier dans l’administration du studio.' }, 503)
    if (e instanceof Anthropic.RateLimitError) return json({ error: 'Limite de débit Anthropic atteinte : réessayer dans un instant.' }, 429)
    return json({ error: 'Erreur côté Anthropic : réessayer.' }, 500)
  }
}
