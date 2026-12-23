/**
 * IA de l'atelier UbJewel : une description, une image éventuelle et les réglages actuels entrent ; il en sort les
 * réglages à changer (schéma `ASSIST_SCHEMA`), une explication et un conseil de fabrication. Le modèle ne calcule
 * aucune géométrie. Même garde (origine, session, limite de débit) et même coffre de clés que les autres ateliers.
 */
import Anthropic from '@anthropic-ai/sdk'
import { getSetting } from './_lib/settings'
import { guard, readJsonCapped } from './_lib/guard'
import { ASSIST_SCHEMA } from '../src/jewel/assist'
import { extractJson } from '../src/kinetic/kineticApi'

export const config = { runtime: 'edge' }

const MODEL = 'claude-opus-5-6'
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })

const SYSTEM = `Tu assistes UbJewel, un atelier qui transforme une écriture (surtout arabe) en bijou : l'écriture est réduite à ses traits (axe et largeur de la plume), chaque trait devient un ruban de métal, les rubans sont tressés à leurs croisements, les parties détachées sont reliées par des ponts, et l'atelier ajoute bélière, cadre, corps de bague, pierres. Un créateur te décrit ce qu'il veut, parfois avec une image. Tu choisis les réglages ; l'atelier calcule toute la géométrie, les masses et les contrôles. Ne renvoie dans "reglages" que ce que tu veux changer : le reste garde sa valeur actuelle (fournie).

Réglages.
- texte : le mot à écrire, en écriture arabe si le prénom est arabe (translittère toi-même : « Joud » → جود, « Nour » → نور). Garde le texte actuel si on ne te demande pas de le changer. police : une de la liste ; ce sont des interprétations (il n'y a ni vrai diwani ni vrai thuluth : dis-le si on en demande un, et prends Aref Ruqaa pour un geste souple, Amiri pour un classique, Reem Kufi pour un géométrique).
- source : texte (une écriture, par défaut) ou un motif génératif sans écriture : cellules (réseau de cellules), veines (nervures de feuille qui partent d'un pied), corail (ramifications depuis le centre), labyrinthe (méandres de réaction-diffusion), spirales (deux familles de spirales croisées, à tresser), ondes (anneaux festonnés croisés, à tresser). Avec un motif : graine (0 à 9999, change le tirage), densite (0 à 1), desordre (0 à 1), points false, comp ligne, tresse fusion sauf spirales et ondes. Ne choisis un motif que si la demande ne porte pas sur un mot ou un prénom.
- bijou : pendentif, collier (deux attaches), boucles (paire en miroir), bague, bracelet, cles (porte-clés), broche (deux tenons au dos), manchettes (paire de boutons de manchette, 15 à 20 mm, fond plein conseillé), peigne (peigne à cheveux, 40 à 60 mm).
- comp (pendentif) : ligne, miroir (muthanna), arc, cercle (le mot répété n fois en couronne), rosace (n copies tournées autour du centre), spirale. chev (0 à 0.9) : chevauchement des copies, c'est lui qui crée des croisements à tresser. n : nombre de copies.
- taille (mm, plus grande dimension d'un pendentif), largeur (1 = largeur de la police), contraste (0 = trait de largeur constante, 1 = pleins et déliés de la police), epaisseur (mm), modele (0 à 1 : l'épaisseur suit la largeur), plancher (mm : plus fine section admise), torsion (degrés), galbe (mm de bombé d'un pendentif), adouci (0 à 1 : congés aux jonctions).
- section : ovale, fil (rond), plat (ruban), bombe (dos plat, dessus bombé : le plus confortable à porter), arete.
- tresse : fusion (croisements soudés à plat), tresse (alternance dessus-dessous), niveaux. leve (mm) : hauteur du passage. Garde leve inférieur à l'épaisseur pour que le bijou reste d'une seule pièce.
- pont : organique, discret, arriere, aucun. pontD (mm).
- cadre : aucun, cercle, ovale, coussin, losange ; cadreL (mm), cadreRatio. fond : ouvert, plein, girih (treillis géométrique ajouré : maille, module mm, bande mm).
- beliere : profil, face, aucune ; belD (mm de passage de chaîne).
- bague et bracelet : support = anneau (le mot porté par un jonc fin), ajoure (le mot entre deux joncs), bandeau (le mot en relief sur un bandeau), grave (le mot gravé en creux). doigt (diamètre intérieur mm ; 17.3 = taille 54), poignet (tour en mm), ovale (0.7 à 1), corpsL (hauteur mm), corpsE (épaisseur mm), couvre (degrés couverts par le texte), repet (répétitions autour), ouverture (mm ; 0 = fermé), gravure (texte gravé à l'intérieur).
- pierres : points (true : chaque point diacritique devient une pierre sertie), pierre (taille), gemme, serti (clos, demi, griffes, grain, siege), pierreD (mm ; 0 = d'après le point), paves (nombre de pierres le long du plus long trait, ou autour d'un bandeau sans texte), paveD (mm).
- metal, metal2 (second métal pour le cadre ou le corps ; "" = le même), fini.

Repères de bon sens à rappeler quand ils servent, sans en faire des normes : une section de fonte sous 0,8 mm est fragile ; une pierre ronde de d mm demande une épaisseur d'au moins 0,6 d sous elle ; un pendentif en or de plus de 34 mm et 2 mm d'épaisseur devient lourd.

Si une image est jointe : dis en une phrase ce que tu y vois (type de bijou, style d'écriture, métal, pierres), puis choisis les réglages les plus proches. Tu ne peux pas lire le tracé exact de l'image : pour reprendre un dessin tel quel, l'utilisateur doit l'importer dans l'onglet Écriture ; dis-le.

"explication" : deux phrases au plus, en français simple. "conseil" : un conseil de fabrication tiré des mesures fournies (masse, épaisseur la plus fine, pièces séparées), ou une chaîne vide. N'invente pas de chiffres : ne cite que ceux du message.`

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })
  const gate = await guard(req, { bucket: 'jewel', perMin: 12 })
  if (gate instanceof Response) return gate
  const parsed = await readJsonCapped<{ prompt?: unknown; image?: unknown; reglages?: unknown; mesures?: unknown }>(req, 1400 * 1024)
  if (parsed instanceof Response) return parsed
  const prompt = typeof parsed.prompt === 'string' ? parsed.prompt.trim().slice(0, 2000) : ''
  const image = typeof parsed.image === 'string' && parsed.image.length > 100 && /^[A-Za-z0-9+/=]+$/.test(parsed.image) ? parsed.image : ''
  if (!prompt && !image) return json({ error: 'Décrire le bijou voulu ou joindre une image.' }, 400)
  const cap = (v: unknown, n: number) => (v && typeof v === 'object' ? JSON.stringify(v).slice(0, n) : '{}')
  const apiKey = await getSetting('ANTHROPIC_API_KEY')
  if (!apiKey) return json({ error: 'Clé Anthropic non configurée : la renseigner dans l’administration du studio.' }, 503)

  const client = new Anthropic({ apiKey })
  const text = `${prompt || 'Rapproche-toi de cette image.'}\n\nRéglages actuels : ${cap(parsed.reglages, 3000)}\nMesures calculées par l'atelier : ${cap(parsed.mesures, 1200)}`
  const messages = [{ role: 'user' as const, content: [...(image ? [{ type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/jpeg' as const, data: image } }] : []), { type: 'text' as const, text }] }]
  try {
    let r: { content: unknown[]; stop_reason?: string | null }
    try {
      // Sortie structurée : champ plus récent que les types du SDK de ce dépôt, d'où la conversion.
      r = await client.messages.create({ model: MODEL, max_tokens: 4000, system: SYSTEM, messages, output_config: { effort: 'low', format: { type: 'json_schema', schema: ASSIST_SCHEMA } } } as never) as never
    } catch (e) {
      if (!(e instanceof Anthropic.BadRequestError)) throw e
      console.warn('[api/jewel] demande structurée refusée, nouvel essai simple :', e.message)
      r = await client.messages.create({ model: MODEL, max_tokens: 4000, messages, system: `${SYSTEM}\n\nRéponds UNIQUEMENT par un objet JSON valide, sans texte autour, conforme à ce schéma :\n${JSON.stringify(ASSIST_SCHEMA)}` }) as never
    }
    if (r.stop_reason === 'refusal') return json({ error: 'Le modèle a décliné cette demande.' }, 422)
    const raw = (r.content as { type: string; text?: string }[]).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('')
    const found = extractJson(raw)
    if (!found) return json({ error: 'Réponse illisible du modèle. Réessayer.' }, 502)
    return json({ answer: JSON.parse(found) })
  } catch (e) {
    console.error('[api/jewel]', e)
    if (e instanceof Anthropic.AuthenticationError) return json({ error: 'Clé Anthropic refusée : la vérifier dans l’administration du studio.' }, 503)
    if (e instanceof Anthropic.RateLimitError) return json({ error: 'Limite de débit Anthropic atteinte : réessayer dans un instant.' }, 429)
    return json({ error: 'Erreur côté Anthropic : réessayer.' }, 500)
  }
}
