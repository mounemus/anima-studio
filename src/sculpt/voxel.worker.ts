/** Remaillage par voxels hors du fil d'affichage (voir voxel.ts). */
/// <reference lib="webworker" />
import { voxelize, type VoxelJob } from './voxel'

self.onmessage = (e: MessageEvent<{ id: number; job: VoxelJob }>) => {
  const { id, job } = e.data, post = (self as unknown as Worker).postMessage.bind(self)
  let last = -1
  try {
    const m = voxelize(job, (t) => { const p = Math.round(t * 100); if (p !== last) { last = p; post({ id, progress: p }) } })
    if (!m) { post({ id, error: 'il ne resterait rien' }); return }
    post({ id, mesh: m }, [m.pos.buffer, m.idx.buffer, m.mask.buffer, m.paint.buffer, m.grp.buffer] as Transferable[])
  } catch (err) { post({ id, error: String((err as Error)?.message ?? err) }) }
}
