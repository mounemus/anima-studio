/**
 * Kinect — passage d'un scan à un autre atelier sans passer par un fichier sur le disque.
 * L'atelier Acquisition 3D dépose le scan ici puis ouvre l'autre atelier, qui le prend à son ouverture.
 * La navigation se fait dans la même page (pas de rechargement), donc une simple variable suffit.
 */
let waiting: File | null = null
export const giveScan = (f: File) => { waiting = f }
export const takeScan = (): File | null => { const f = waiting; waiting = null; return f }

/** Photos prises sur ce même appareil (page `/capture`, mode « sans PC »), avec l'orientation de l'appareil pour
 *  chacune quand son gyroscope la donne : l'atelier les prend à son ouverture et reconstruit sur place. */
export interface PhotoSet { photos: Blob[]; bases: (number[] | null)[]; sujet?: string; forme?: string
  /** `prise` : « main » ou « table » (table tournante) ; `tours` : part de tour de chaque image d'un tour filmé. */
  prise?: string; tours?: number[] }
let shots: PhotoSet | null = null
export const givePhotos = (p: PhotoSet) => { shots = p }
export const hasPhotos = () => !!shots
export const takePhotos = (): PhotoSet | null => { const p = shots; shots = null; return p }
