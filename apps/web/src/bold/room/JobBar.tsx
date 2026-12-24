import { RoomQueueResponseSchema, type AgentSummary, type Job } from '@score/contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, type ReactNode } from 'react'
import { apiFetch } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'
import { useStream, useStreamQuery } from '../../data/query-client.ts'
import { useRun, orchestrationsQuery } from '../../routes/orchestrations/orchestration-queries.ts'
import { workflowRunsQuery } from '../../routes/workflows/workflow-queries.ts'
import { agentDisplayName } from '../bold-agents.ts'
import { isRunOver } from '../../routes/orchestrations/orch-model.ts'
import { stepOf } from './RunCard.tsx'
import { jobStateLabel } from './room-model.ts'
import { useStopJob } from './StopJob.tsx'
import { recipeRun } from './thread-model.ts'
import { jobDot } from './job-dot.ts'
import { goToCard } from './needs-jump-dom.ts'
import { useNeedsJump } from './use-needs-jump.ts'
import { useJobSubagentRows } from '../subagents/subagent-queries.ts'
import { subagentJobLine } from '../subagents/subagent-model.ts'

const money = (usd: number) => `$${usd.toFixed(2)}`

function names(ids: string[], agents: AgentSummary[]): string {
  const list = ids.map((id) => {
    const agent = agents.find((item) => item.id === id)
    return agent ? agentDisplayName(agent) : id
  })
  if (list.length <= 1) return list[0] ?? ''
  return `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`
}

/** "lead is working · step 3 of 6 · $0.42 of $5.00": who, how far and how much, each only when known. */
export function jobBarLine(
  job: Job,
  agents: AgentSummary[],
  step: string | null,
  spentUsd: number | null,
  subagents: string | null = null,
): string {
  const parts: string[] = []
  const who =
    job.activeAgents.length > 0 ? job.activeAgents : job.holderAgentId ? [job.holderAgentId] : []
  if (job.needsYou)
    parts.push(who.length > 0 ? `${names(who.slice(0, 1), agents)} needs you` : 'Needs you')
  else if (job.state === 'waiting_on_you')
    parts.push(
      who.length > 0 ? `${names(who.slice(0, 1), agents)} is done · your turn` : 'Your turn',
    )
  else if (who.length > 0)
    parts.push(
      `${names(who, agents)} ${job.state === 'open' ? 'is up next' : who.length > 1 ? 'are working' : 'is working'}`,
    )
  else parts.push(jobStateLabel(job))
  if (step) parts.push(step)
  if (subagents) parts.push(subagents)
  if (job.spendCapUsd !== null && spentUsd !== null)
    parts.push(`${money(spentUsd)} of ${money(job.spendCapUsd)}`)
  else if (job.spendCapUsd !== null) parts.push(`cap ${money(job.spendCapUsd)}`)
  return parts.join(' · ')
}

/**
 * The job line (3.28.0; RT.U1-8: one line, no box): under the chat header while the chat has an active job. A state dot,
 * the title (its tooltip has all of it), who is working with the step and the spend when the run says so, "Show what
 * waits" when a card is out of view, Stop job (asks first, then ends the run and the work) and the job's ⋯ menu (which
 * holds Show graph). It asks the person to decide, so it carries data-protected.
 */
export function JobBar({
  job,
  agents,
  menu,
  moreOpen = 0,
  onShowMore,
  onStopped,
}: {
  job: Job
  agents: AgentSummary[]
  /** The job's ⋯ menu (rename, close, share, export, delete): the dividers that carried it are gone with one job. */
  menu?: ReactNode
  /** An older chat that still holds several open jobs: the bar is the newest one's, and "+N more open" opens Info. */
  moreOpen?: number
  onShowMore?: () => void
  /** Stop job finished: the bar is about to go, so the chat shows the result where it was. */
  onStopped?: (job: Job) => void
}) {
  const orchestrations = useStreamQuery(orchestrationsQuery).data ?? []
  const workflows = useStreamQuery(workflowRunsQuery).data ?? []
  const match = recipeRun(job.recipe, orchestrations, workflows)
  // The spend comes from the run's detail, read only while the run goes on (a finished run never fetches one).
  const going = match !== null && !isRunOver(match.summary.status)
  const detail = useRun(going && job.recipe?.kind === 'orchestration' ? job.recipe.ref : undefined)
  const budget = detail.data?.snapshot.orchestration.budget
  const spent = budget ? budget.settledUsd + budget.provisionalUsd : null
  const step = match
    ? match.kind === 'orchestration'
      ? stepOf(
          match.summary.status,
          match.summary.steps.succeeded,
          match.summary.steps.total,
          match.summary.untilStopped,
        )
      : stepOf(match.summary.status, match.summary.nodes.succeeded, match.summary.nodes.total)
    : null
  const rows = useJobSubagentRows(job.subagents ? job.id : null)
  const subagents = subagentJobLine(rows)
  return (
    <section
      className="bold-job-bar"
      aria-label="Current job"
      data-protected="block"
      data-job-id={job.id}
    >
      <JobBarBody
        job={job}
        line={jobBarLine(job, agents, step, spent, subagents)}
        menu={menu}
        moreOpen={moreOpen}
        onShowMore={onShowMore}
        onStopped={onStopped}
      />
    </section>
  )
}

/**
 * A finished job the person opened from Past jobs (`?job=`): the same line without Stop job, with its ⋯ menu (Show
 * graph, Reopen, Rename, Share, Export, Delete), since the divider that used to carry that menu is gone.
 */
export function PastJobBar({ job, menu }: { job: Job; menu?: ReactNode }) {
  return (
    <section
      className="bold-job-bar is-past"
      aria-label="Past job"
      data-protected="block"
      data-job-id={job.id}
    >
      <div className="bold-job-bar-row">
        <span
          className="bold-job-bar-dot"
          aria-hidden="true"
          style={{ background: jobDot(job.state, job.needsYou) }}
        />
        <div className="bold-job-bar-text">
          <b className="bold-job-bar-title" title={job.title}>
            {job.title}
          </b>
          <span className="bold-job-bar-line">
            Past job · {jobStateLabel(job)} · opened read-only
          </span>
        </div>
        {menu}
      </div>
    </section>
  )
}

function JobBarBody({
  job,
  line,
  menu,
  moreOpen,
  onShowMore,
  onStopped,
}: {
  job: Job
  line: string
  menu: ReactNode
  moreOpen: number
  onShowMore: (() => void) | undefined
  onStopped: ((job: Job) => void) | undefined
}) {
  const stop = useStopJob(job, { onStopped: () => onStopped?.(job) })
  const { jump, others } = useNeedsJump(job.needsYou ? 1 : 0, job.id)
  return (
    <>
      <div className="bold-job-bar-row">
        <span
          className="bold-job-bar-dot"
          aria-hidden="true"
          style={{ background: jobDot(job.state, job.needsYou) }}
        />
        <div className="bold-job-bar-text">
          <b className="bold-job-bar-title" title={job.title}>
            {job.title}
          </b>
          <span className="bold-job-bar-line">{line}</span>
          {moreOpen > 0 && onShowMore && (
            <button type="button" className="bold-job-bar-more" onClick={onShowMore}>
              +{moreOpen} more
            </button>
          )}
        </div>
        {job.needsYou && jump && (
          <button
            type="button"
            className="bold-job-bar-needs"
            data-protected="inline-flex"
            data-covers={others ? 'job' : 'all'}
            onClick={() => goToCard(jump.key)}
          >
            Show what waits
          </button>
        )}
        {stop.button}
        {menu}
      </div>
      {stop.confirm}
    </>
  )
}

/** Next up (3.28.0): a trigger call waiting for this chat's job to end, one line each, with Skip. */
/** `fold`: only the first, with a button for the rest, where they are not what the chat is about (an agent's own chat). */
export function NextUp({ roomId, fold = false }: { roomId: string; fold?: boolean }) {
  const queryClient = useQueryClient()
  const stream = useStream()
  const key = ['bold', 'room-queue', roomId]
  const queue = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) =>
      RoomQueueResponseSchema.parse(
        await apiFetch(`rooms/${encodeURIComponent(roomId)}/queue`, { signal }),
      ).items,
  })
  // Queue changes are announced as the room's `room.upserted`; the list is read again then.
  useEffect(
    () =>
      stream.subscribe((event) => {
        if (event.type === 'room.upserted' && event.data.id === roomId)
          void queryClient.invalidateQueries({ queryKey: ['bold', 'room-queue', roomId] })
      }),
    [queryClient, roomId, stream],
  )
  const [skipping, setSkipping] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  async function skip(itemId: string) {
    setSkipping(itemId)
    setError(null)
    try {
      await apiFetch(`rooms/${encodeURIComponent(roomId)}/queue/${encodeURIComponent(itemId)}`, {
        method: 'DELETE',
        headers: { 'Idempotency-Key': newId() },
      })
    } catch {
      setError('Couldn’t skip that. Try again.')
    } finally {
      setSkipping(null)
      await queryClient.invalidateQueries({ queryKey: ['bold', 'room-queue', roomId] })
    }
  }
  const [unfolded, setUnfolded] = useState(false)
  const items = queue.data ?? []
  if (items.length === 0 && !error) return null
  const more = fold ? items.length - 1 : 0
  const lines = (more > 0 && !unfolded ? items.slice(0, 1) : items).map((item) => (
    <section key={item.id} className="bold-next-up" aria-label="Next up" data-protected="block">
      <span className="bold-next-up-dot" aria-hidden="true" />
      <span className="bold-next-up-text">
        <b>Next up:</b> “{item.title}” from {item.source.app} waits until this job ends.
      </span>
      <button
        type="button"
        className="btn sm"
        disabled={skipping === item.id}
        aria-label={`Skip “${item.title}”`}
        onClick={() => void skip(item.id)}
      >
        Skip
      </button>
    </section>
  ))
  return (
    <>
      {more > 0 && unfolded ? <div className="bold-next-up-all">{lines}</div> : lines}
      {more > 0 && (
        <button
          type="button"
          className="link bold-next-up-more"
          aria-expanded={unfolded}
          onClick={() => setUnfolded(!unfolded)}
        >
          {unfolded ? 'Show only the first' : `${more} more ${more === 1 ? 'waits' : 'wait'}`}
        </button>
      )}
      {error && (
        <p className="bold-thread-error bold-next-up-error" role="alert">
          {error}
        </p>
      )}
    </>
  )
}
