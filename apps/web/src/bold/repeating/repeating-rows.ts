import type { AgentSummary, RecipeSchedule, RepeatingJob } from '@score/contract'
import { routineModelText } from '../models/model-model.ts'
import { agentDisplayName } from '../bold-agents.ts'
import { agoWords, browserZone, scheduleWords } from './schedule-words.ts'

// Tasks › Repeating (TR.2): one list for the agents' jobs (Score's own and Hermes') and a recipe's schedules, in the order the page shows them.

export type Row = {
  key: string
  kind: 'job' | 'recipe'
  /** The job's id, or the recipe's workflow id. */
  id: string
  title: string
  what: string
  /** When, in words. */
  when: string
  nextRunAt: string | null
  agentId: string | null
  enabled: boolean
  /** The model cell: "its own · demo-model", "deep · pinned", or "per step" for a recipe. */
  model: string
  pinned: boolean
  /** The chat's name, or "Just the run"; empty when this browser may not know. */
  results: string
  /** What needs the person's eye: a run that was missed or failed, or why Score turned the job off. */
  problem: string | null
  /** The newest run when nothing is wrong: "Ran yesterday 09:00", or why it was left out. */
  last: string | null
  /** Hermes keeps this job, not Score. */
  hermes: boolean
  job: RepeatingJob | null
}

export const NO_CHAT = 'Just the run'

const bare = (text: string) => text.trim().replace(/[.\s]+$/, '')

/** The newest time a job of Score's was due, in words: what is wrong, or what is only good to know. */
function fireWords(job: RepeatingJob, now: Date): Pick<Row, 'problem' | 'last'> {
  const fire = job.lastFire
  const when = fire ? agoWords(new Date(fire.at), now) : ''
  const why = fire?.reason ? `: ${bare(fire.reason)}.` : '.'
  // Its one time is over: that is the plan, not a problem.
  const off = !job.enabled && job.pausedReason && !job.schedule.startsWith('at ')
  const said = {
    started: `Ran ${when}`,
    waiting: `Waits its turn since ${when}`,
    skipped: `Skipped ${when}${why}`,
    missed: `Missed ${when}${why} Run now starts it.`,
    failed: `Failed ${when}${why}`,
  }
  if (off) return { problem: `Score turned this off: ${bare(job.pausedReason!)}.`, last: null }
  if (!fire) return { problem: null, last: null }
  const wrong = fire.outcome === 'missed' || fire.outcome === 'failed'
  return { problem: wrong ? said[fire.outcome] : null, last: wrong ? null : said[fire.outcome] }
}

/** The schedule in words, with the name of its zone when that isn't the person's own. */
function whenWords({ schedule, timezone }: RepeatingJob): string {
  const words = scheduleWords(schedule)
  const timed = !/^(at|every) /.test(schedule)
  return timed && timezone && timezone !== browserZone() ? `${words} (${timezone})` : words
}

export function jobRow(
  job: RepeatingJob,
  agents: readonly AgentSummary[],
  directIds: ReadonlySet<string> = new Set(),
  now: Date = new Date(),
  /** This browser isn't paired: the model and the chat are left out of the job, not absent from it. */
  textsLeftOut = false,
): Row {
  const agent = agents.find((item) => item.id === job.agentId)
  const own = agent?.model?.id
  const ownChat =
    job.by === 'score' ? `${agent ? agentDisplayName(agent) : job.agentId} (direct)` : NO_CHAT
  const text = routineModelText(job.model, own)
  return {
    key: `job:${job.id}`,
    kind: 'job',
    id: job.id,
    title: job.title,
    what: job.description,
    when: whenWords(job),
    nextRunAt: job.nextRunAt,
    agentId: job.agentId,
    enabled: job.enabled,
    model: textsLeftOut ? '' : job.model ? `${text.model} · pinned` : text.model,
    pinned: Boolean(job.model),
    results: textsLeftOut
      ? ''
      : job.deliverTo
        ? directIds.has(job.deliverTo.roomId)
          ? `${job.deliverTo.roomName} (direct)`
          : job.deliverTo.roomName || NO_CHAT
        : ownChat,
    ...fireWords(job, now),
    hermes: job.by !== 'score',
    job,
  }
}

export function recipeRow(item: RecipeSchedule, now: Date): Row {
  const last = item.lastRun
  const when = last ? agoWords(new Date(last.at), now) : ''
  const problem =
    last?.outcome === 'missed'
      ? `Missed ${when}: Score wasn’t running. Run now starts it.`
      : last?.outcome === 'failed'
        ? `Failed ${when}: ${last.reason ?? 'Score couldn’t start it.'}`
        : null
  return {
    key: `recipe:${item.workflowId}`,
    kind: 'recipe',
    id: item.workflowId,
    title: item.recipeName,
    what: '',
    when: scheduleWords(item.schedule),
    nextRunAt: item.nextRunAt,
    agentId: null,
    enabled: item.enabled,
    model: 'per step',
    pinned: false,
    results: item.roomName || NO_CHAT,
    problem,
    last: null,
    hermes: false,
    job: null,
  }
}

export type RowFilter = string | null

export const RECIPES_FILTER = '\u0000recipes'

export const filterRows = (rows: readonly Row[], filter: RowFilter) =>
  rows.filter(
    (row) =>
      filter === null ||
      (filter === RECIPES_FILTER ? row.kind === 'recipe' : row.agentId === filter),
  )

/** Agents that have jobs, in the order they first appear, with their counts. */
export function agentCounts(rows: readonly Row[]) {
  const counts = new Map<string, number>()
  for (const row of rows)
    if (row.agentId) counts.set(row.agentId, (counts.get(row.agentId) ?? 0) + 1)
  return [...counts]
}
