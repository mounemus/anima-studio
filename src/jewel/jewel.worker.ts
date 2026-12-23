/// <reference lib="webworker" />
/** Le métal est calculé hors du fil d'affichage : plan de pièce reçu, maillage et mesures rendus. */
import { build, maille } from './solid'
import type { Plan } from './model'

self.onmessage = (e: MessageEvent<{ id: number; plan: Plan; cases: number; seuil: number }>) => {
  const { id, plan, cases, seuil } = e.data, post = (self as unknown as Worker).postMessage.bind(self)
  let last = -1
  try {
    const b = build(plan, maille(plan, cases), seuil, (t) => { const pc = Math.round(t * 100); if (pc !== last) { last = pc; post({ id, progress: pc }) } })
    post({ id, ...b }, [b.pos.buffer, b.nrm.buffer, b.idx.buffer, b.own.buffer, b.ep.buffer, b.piece.buffer])
  } catch (err) { post({ id, error: String((err as Error)?.message ?? err) }) }
}
