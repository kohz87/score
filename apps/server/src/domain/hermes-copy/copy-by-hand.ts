import type { RepeatingJob } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { isHermesRuntime, runtimeOfAgent } from '../../engines/engine-of.ts'
import { HttpError } from '../../errors.ts'
import { getJob } from '../repeating/store.ts'
import { targetOf } from '../routine-targets.ts'
import { jobHave, putJobCopy } from './copied-work.ts'
import { isLiveJob, listedJobId, noteId, readNote } from './copy-notes.ts'
import { mapJob } from './map-job.ts'
import type { HermesJob } from './types.ts'

/**
 * One Hermes job given to another agent, without moving its own (`POST /api/routines/:id/move`). It is the copy of RT.R7-5,
 * with its note: so a later move of the agent finds it. What doesn't come along is refused with the words for it, until the
 * person `accepts` exactly these. The same request again finds the copy.
 */
export function copyJobByHand(
  tx: DatabaseSync,
  given: { owner: string; job: HermesJob; agentId: string; accepts: string | undefined },
  now: string,
): RepeatingJob {
  const { owner, job, agentId, accepts } = given
  const hermesId = listedJobId(owner, job.id)
  const note = readNote(tx, noteId('job', hermesId))
  if (note && isLiveJob(tx, note.scoreId)) {
    const copy = getJob(tx, note.scoreId)!
    if (copy.agentId === agentId) return copy
    throw new HttpError(
      409,
      'conflict',
      `Score has a copy of this job already: “${copy.title}”. Move or delete that one.`,
    )
  }
  const onHermes = isHermesRuntime(runtimeOfAgent(tx, agentId))
  const { job: next, why } = mapJob(job, { ...jobHave(tx, now), onHermes })
  if (!next) throw new HttpError(409, 'conflict', `Score can’t copy this job. ${why}`)
  if (why !== null && why !== accepts)
    throw new HttpError(409, 'job_changes', `This job changes when it moves. ${why}`, { why })
  const deliverTo = targetOf(tx, hermesId)?.roomId ?? null
  const id = putJobCopy(tx, { owner, agentId, hermesId, next: { ...next, deliverTo }, at: now })
  return getJob(tx, id)!
}
