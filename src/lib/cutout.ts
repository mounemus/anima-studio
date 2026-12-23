/**
 * Détourage d'une image de motif (un oiseau, une feuille…) : le fond uni devient transparent.
 * La couleur de fond est lue aux quatre coins ; si l'image a déjà de la transparence, elle est gardée telle quelle.
 * Les pixels rendus transparents prennent la couleur moyenne du sujet, pour qu'une image affichée en tout petit
 * ne se borde pas de la couleur du fond.
 */
export function keyOut(data: Uint8ClampedArray, w: number, h: number, soft = 60): { keyed: boolean; opaque: number } {
  const at = (x: number, y: number) => (y * w + x) * 4
  const corners = [at(1, 1), at(w - 2, 1), at(1, h - 2), at(w - 2, h - 2)]
  const total = w * h
  const count = () => { let n = 0; for (let i = 3; i < data.length; i += 4) if (data[i] > 127) n++; return n / total }
  // Déjà détourée : au moins un coin transparent.
  if (corners.some((c) => data[c + 3] < 128)) return { keyed: false, opaque: count() }
  // Fond uni seulement si les coins se ressemblent ; sinon on ne touche à rien (photo plein cadre).
  const k = corners[0]
  const far = (i: number, j: number) => Math.hypot(data[i] - data[j], data[i + 1] - data[j + 1], data[i + 2] - data[j + 2])
  if (corners.some((c) => far(c, k) > 40)) return { keyed: false, opaque: count() }
  const key = [0, 1, 2].map((c) => corners.reduce((n, i) => n + data[i + c], 0) / 4)
  let r = 0, g = 0, b = 0, n = 0
  for (let i = 0; i < data.length; i += 4) {
    const d = Math.hypot(data[i] - key[0], data[i + 1] - key[1], data[i + 2] - key[2])
    const a = Math.min(1, Math.max(0, (d - 18) / soft))
    data[i + 3] = Math.round(data[i + 3] * a)
    if (a > 0.9) { r += data[i]; g += data[i + 1]; b += data[i + 2]; n++ }
  }
  if (n) {
    r /= n; g /= n; b /= n
    // Le liseré à demi transparent perd la teinte du fond ; le vide prend la couleur moyenne du sujet.
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3] / 255
      if (a < 0.9) { data[i] = data[i] * a + r * (1 - a); data[i + 1] = data[i + 1] * a + g * (1 - a); data[i + 2] = data[i + 2] * a + b * (1 - a) }
    }
  }
  return { keyed: true, opaque: count() }
}

/** L'image détourée dans un canvas carré de `side` pixels au plus, ou null si le navigateur ne peut pas la lire. */
export function cutoutCanvas(image: CanvasImageSource & { width: number; height: number }, side = 256): HTMLCanvasElement | null {
  try {
    const s = Math.min(1, side / Math.max(image.width, image.height))
    const c = document.createElement('canvas')
    c.width = Math.max(2, Math.round(image.width * s)); c.height = Math.max(2, Math.round(image.height * s))
    const g = c.getContext('2d', { willReadFrequently: true })
    if (!g) return null
    g.drawImage(image, 0, 0, c.width, c.height)
    const px = g.getImageData(0, 0, c.width, c.height)
    keyOut(px.data, c.width, c.height)
    g.putImageData(px, 0, 0)
    return c
  } catch { return null }   // image d'un autre site sans droit de lecture : elle sert telle quelle
}
