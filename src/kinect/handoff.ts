/**
 * Kinect — passage d'un scan à un autre atelier sans passer par un fichier sur le disque.
 * L'atelier Acquisition 3D dépose le scan ici puis ouvre l'autre atelier, qui le prend à son ouverture.
 * La navigation se fait dans la même page (pas de rechargement), donc une simple variable suffit.
 */
let waiting: File | null = null
export const giveScan = (f: File) => { waiting = f }
export const takeScan = (): File | null => { const f = waiting; waiting = null; return f }
