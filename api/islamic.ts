/**
 * IA de l'atelier d'art islamique : une description, une image de référence éventuelle et les réglages actuels
 * entrent ; il en sort le mode à ouvrir, les réglages à changer (schéma `ASSIST_SCHEMA`) et un conseil de
 * fabrication. Le modèle ne calcule aucune géométrie : l'atelier borne sa réponse (`applyAssist`) et calcule tout.
 *
 * Même garde (origine, session admin, limite de débit) et même coffre de clés que les autres ateliers.
 */
import Anthropic from '@anthropic-ai/sdk'
import { getSetting } from './_lib/settings'
import { guard, readJsonCapped } from './_lib/guard'
import { ASSIST_SCHEMA } from '../src/islamic/assist'
import { extractJson } from '../src/kinetic/kineticApi'

export const config = { runtime: 'edge' }

const MODEL = 'claude-opus-5-5'
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })

const SYSTEM = `Tu assistes l'atelier d'art islamique de DigiArt, un outil qui dessine et fabrique des décors : panneaux, claustras, zelliges, stucs, voûtes. Un artiste-designer te décrit ce qu'il veut, parfois avec une image de référence. Tu choisis le mode et les réglages ; l'atelier calcule lui-même toute la géométrie, les pièces et les volumes. Ne renvoie que les réglages que tu veux changer : ceux que tu omets gardent leur valeur actuelle (fournie dans le message).

Quatre modes.

1. "motif" : motif géométrique par la méthode des polygones en contact (Hankin). Deux rayons quittent chaque arête d'un pavage à l'angle de contact et s'arrêtent où ils se rencontrent.
- tiling : "carres" (étoiles à 4), "hexagones" et "triangles" (à 6), "hex-tri", "hex-car-tri" (à 6, plus riches), "octogones" (octogones et carrés, étoiles à 8 : le grand classique du Maghreb), "decagones" (décagones et nœuds papillon, étoiles à 10 : le girih persan), "dodecagones" et "dodec-hex-car" (étoiles à 12).
- angle (20 à 80°) : petit = étoiles larges et obtuses, grand = étoiles fines et pointues. Valeurs classiques : 45 pour les carrés, 60 pour les hexagones, 67.5 pour les octogones, 54 ou 72 pour les décagones, 60 ou 75 pour les dodécagones.
- saut (1 à 4) : 1 = chaque rayon rejoint celui de l'arête voisine ; 2 ou 3 = il saute des arêtes, les brins se croisent à l'intérieur des polygones et les étoiles se referment (plus dense, plus « tressé »). Sans effet sur les carrés et les triangles.
- delta (0 à 0.4) : 0 = un point de contact par arête ; au-delà, deux points écartés, les bandes se dédoublent.
- module (10 à 400 mm) : longueur d'une arête du pavage. Un panneau montre environ largeur / (2 × module) étoiles.
- bande (1 à 60 mm) : largeur de la bande ; rotation (−90 à 90°).
- style : "entrelacs" (bandes qui passent dessus-dessous), "lignes" (filet simple), "zellige" (pièces colorées entre les bandes).

2. "arabesque" : rinceaux végétaux (islimi), volutes en spirale à feuilles en demi-palmette et fleurons.
- sym : "rosace" (n secteurs, 4 à 16), "miroir" (panneau symétrique), "tapis" (carreau répété n fois sur la largeur, 1 à 6), "frise" (bordure, n modules).
- tours (0.8 à 2.5), depth (ramifications, 1 à 3), branches (1 à 3), leaves (0 à 8), leafSize (0.2 à 1), stem (0.03 à 0.14), flower (pétales, 0 ou 3 à 8), seed (entier : change le tirage).

3. "calligraphie" : un texte arabe composé avec une police, puis vectorisé.
- texte : en arabe, lettres arabes réelles ; n'invente pas une traduction dont tu n'es pas sûr, et garde le texte actuel si on ne t'en demande pas d'autre.
- composition : "ligne", "miroir" (le texte et son reflet, muthanna), "cercle" (répété n fois autour d'un cercle), "arc" (courbé en arche), "rosace" (n copies autour du centre), "trame" (coufique carré : le texte est posé sur une trame de cases par l'alphabet de l'atelier, sans points diacritiques, puis retouché à la main).
- "kufic" (seulement avec la composition "trame") : disposition ("ligne" = un bandeau, "bloc" = lignes justifiées qui approchent le carré, "tournant" = le texte répété sur les quatre côtés d'un carré, tourné d'un quart de tour à chaque fois), hampe (4 à 14 cases au-dessus de la ligne d'écriture), dent (hauteur des dents, 1 à la hampe : plus haut = plus dense, moins lisible), espace (1 à 4 cases entre les mots), cadre (filet d'une case autour). Un panneau carré convient au bloc et au tournant.
- taille (0.3 à 1), graisse (0 à 0.06), mosaique (0 = lettres pleines ; 16 à 96 = pixellisé en tesselles carrées, effet brique « banna'i » ; ce n'est pas un vrai coufique carré).

4. "muqarnas" : voûte à stalactites en rangs de cellules en encorbellement.
- type : "dome" (coupole entière), "demi" (demi-coupole : niche de portail, iwan, mihrab), "trompe" (quart, dans un angle), "corniche" (frise droite).
- cells (1 à 48, cellules du premier rang), tiers (rangs, 1 à 14), rayon (mm ; pour la corniche : saillie totale), hauteur (mm), longueur (mm, corniche seulement).
- silhouette : "sphere", "ogive", "cone", "cloche". relief (0 à 1 : profondeur des cellules).
- onde (bord d'un rang vu en plan) : "pointe" (prismes en V), "arc" (niches festonnées), "lobe" (lobes arrondis).
- profil (coupe d'une cellule) : "quart" (quart de rond), "ogive", "facette" (chanfrein droit, style maghrébin), "gradin". facette (0 à 0.7 : part verticale au bas de chaque rang).
- alterne (rangs décalés d'une demi-cellule), reduction (moins de cellules vers le sommet), volume : "coque" (surface seule), "bloc" (matière pleine, à imprimer ou tailler), "noyau" (le vide, pour un contre-moule). paroi (mm).
- Repère traditionnel (al-Kashi) : la hauteur d'un rang vaut à peu près la largeur d'une cellule (le module). Vise ce rapport quand rien d'autre n'est demandé.

"panneau" (modes 1 à 3) : largeur et hauteur (mm), cadre (bordure pleine, mm), palette ("fes" bleu-vert-miel, "alhambra" rouge-bleu-or, "ispahan" turquoise-lapis, "bois", "platre", "nuit" or sur bleu nuit), rendu ("ajoure" = découpé à jour, claustra, pochoir ; "relief" = bas-relief ; "moule" = négatif du relief), epaisseur (mm), semelle (mm), adouci (0 à 1), inverse (matière et vide échangés), noeud (0 à 0.8, mode "motif" seulement : entrelacs en volume, les brins sont de vrais rubans tressés, celui du dessus passe par-dessus l'autre à chaque croisement ; 0 = bandes plates), profil (dessus des brins et des lettres en volume : "plat", "bombe" = arrondi en coussin, "biseau" = chanfreiné).

Si une image est jointe : dis en une phrase ce que tu y vois (type de décor, symétrie, nombre de branches des étoiles, région probable), puis choisis le mode et les réglages qui s'en approchent le plus. Compte les branches des étoiles avant de choisir le pavage. Si l'image montre quelque chose que l'atelier ne sait pas faire, dis-le dans "explication" et propose le plus proche.

"explication" : deux phrases au plus, en français simple : ce que tu as choisi et pourquoi.
"conseil" : un conseil de fabrication concret tiré des mesures fournies (largeur de bande trop fine pour l'épaisseur, pièces qui se détacheront en ajouré, hauteur de rang, matériau, procédé), ou une chaîne vide si tu n'as rien d'utile à dire. N'invente pas de chiffres : ne cite que ceux du message.`

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })
  const gate = await guard(req, { bucket: 'islamic', perMin: 12 })
  if (gate instanceof Response) return gate
  const parsed = await readJsonCapped<{ prompt?: unknown; image?: unknown; state?: unknown; mesures?: unknown }>(req, 1400 * 1024)
  if (parsed instanceof Response) return parsed
  const prompt = typeof parsed.prompt === 'string' ? parsed.prompt.trim().slice(0, 2000) : ''
  const image = typeof parsed.image === 'string' && parsed.image.length > 100 && /^[A-Za-z0-9+/=]+$/.test(parsed.image) ? parsed.image : ''
  if (!prompt && !image) return json({ error: 'Décrire le décor voulu ou joindre une image.' }, 400)
  const cap = (v: unknown, n: number) => (v && typeof v === 'object' ? JSON.stringify(v).slice(0, n) : '{}')
  const apiKey = await getSetting('ANTHROPIC_API_KEY')
  if (!apiKey) return json({ error: 'Clé Anthropic non configurée : la renseigner dans l’administration du studio.' }, 503)

  const client = new Anthropic({ apiKey })
  const text = `${prompt || 'Rapproche-toi de cette image.'}\n\nRéglages actuels : ${cap(parsed.state, 3000)}\nMesures calculées par l'atelier : ${cap(parsed.mesures, 1200)}`
  const messages = [{
    role: 'user' as const,
    content: [
      ...(image ? [{ type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/jpeg' as const, data: image } }] : []),
      { type: 'text' as const, text },
    ],
  }]
  try {
    let r: { content: unknown[]; stop_reason?: string | null }
    try {
      // Sortie structurée et repli côté serveur ; champs plus récents que les types du SDK de ce dépôt, d'où la conversion.
      r = await client.beta.messages.create({
        model: MODEL, max_tokens: 8000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', system: SYSTEM, messages,
        output_config: { effort: 'low', format: { type: 'json_schema', schema: ASSIST_SCHEMA } },
      } as never) as never
    } catch (e) {
      if (!(e instanceof Anthropic.BadRequestError)) throw e
      console.warn('[api/islamic] demande structurée refusée, nouvel essai simple :', e.message)
      r = await client.messages.create({
        model: MODEL, max_tokens: 8000, messages,
        system: `${SYSTEM}\n\nRéponds UNIQUEMENT par un objet JSON valide, sans texte autour, conforme à ce schéma :\n${JSON.stringify(ASSIST_SCHEMA)}`,
      }) as never
    }
    if (r.stop_reason === 'refusal') return json({ error: 'Le modèle a décliné cette demande.' }, 422)
    const raw = (r.content as { type: string; text?: string }[]).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('')
    const found = extractJson(raw)
    if (!found) return json({ error: 'Réponse illisible du modèle. Réessayer.' }, 502)
    return json({ answer: JSON.parse(found) })
  } catch (e) {
    console.error('[api/islamic]', e)
    if (e instanceof Anthropic.AuthenticationError) return json({ error: 'Clé Anthropic refusée : la vérifier dans l’administration du studio.' }, 503)
    if (e instanceof Anthropic.RateLimitError) return json({ error: 'Limite de débit Anthropic atteinte : réessayer dans un instant.' }, 429)
    return json({ error: 'Erreur côté Anthropic : réessayer.' }, 500)
  }
}
