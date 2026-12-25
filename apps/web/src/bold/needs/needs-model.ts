import type { AgentQuestion, Approval, CodeAsk, Exchange, Job, TaskSummary } from '@score/contract'
import { questionNeedsYou } from '../../data/question-queries.ts'
import { approvalNeedsYou, needsYou, reportBackWaiting } from '../room/room-model.ts'
import { needsPerson } from '../room/task-queries.ts'
import { runJob, type AskingRun } from './needs-runs.ts'

/** The home of an item that names no chat while there is no team room. */
export const NO_CHAT = ''
export const FENCE_KEY = 'global-fence'

export type NeedsSection = {
  id: string
  roomId: string
  /** A run that is on no chat's job has a section of its own. */
  run: AskingRun | null
  approvals: Approval[]
  questions: AgentQuestion[]
  /** The room's open jobs, for its report-back cards. */
  jobs: Job[]
  /** Jobs the server says wait on a decision: their paused exchanges are read and drawn. */
  exchangeJobs: Job[]
  /** One job per asking run that lives here, closed jobs included. */
  runJobs: Job[]
  /** Runs here that only a closed job links to: the chat won't show their cards. */
  closedRuns: AskingRun[]
  tasks: TaskSummary[]
  /** The pin keys of every card this section should draw. The badge counts exactly these. */
  keys: string[]
}

export type NeedsInput = {
  teamId: string | null
  roomIds: readonly string[] // the chats the list shows
  approvals: readonly Approval[]
  questions: readonly AgentQuestion[]
  tasks: readonly TaskSummary[]
  jobsByRoom: Readonly<Record<string, readonly Job[]>>
  exchanges: readonly Exchange[]
  runs: readonly AskingRun[]
  /** Questions of Code: they belong to a folder and to no chat (RT.U4-8). */
  asks: readonly CodeAsk[]
  fenced: boolean
}

// Every waiting item has exactly one home, so nothing shows twice (RT.U1-6). An item that names no room, or only
// rooms the list does not show, still lands somewhere: the first named room, else the team's default room.
export function homeRoom(
  named: readonly string[],
  roomIds: readonly string[],
  teamId: string,
): string {
  return named.find((id) => roomIds.includes(id)) ?? named[0] ?? teamId
}

/** The server marks a job that has a paused exchange or a report-back to allow; a closed job asks neither. */
export const waitingJob = (job: Job) => job.state !== 'closed' && job.needsYou === true

type Bucket = Omit<NeedsSection, 'id' | 'roomId' | 'run' | 'jobs' | 'exchangeJobs'>

const emptyBucket = (): Bucket => ({
  approvals: [],
  questions: [],
  runJobs: [],
  closedRuns: [],
  tasks: [],
  keys: [],
})

export function needsSections(input: NeedsInput): {
  sections: NeedsSection[]
  /** The open ones, the oldest first; each is one card. */
  asks: CodeAsk[]
  total: number
} {
  const { roomIds, jobsByRoom } = input
  const teamId = input.teamId ?? NO_CHAT
  const buckets = new Map<string, Bucket>()
  const bucketOf = (roomId: string): Bucket => {
    const found = buckets.get(roomId)
    if (found) return found
    const made = emptyBucket()
    buckets.set(roomId, made)
    return made
  }
  const home = (named: string[]) => homeRoom(named, roomIds, teamId)
  const seen = new Set<string>()
  const put = (bucket: Bucket, key: string): boolean => {
    if (seen.has(key)) return false
    seen.add(key)
    bucket.keys.push(key)
    return true
  }

  for (const approval of input.approvals) {
    if (!approvalNeedsYou(approval)) continue
    const named = approval.refs.flatMap((ref) => (ref.kind === 'room' ? [ref.roomId] : []))
    const bucket = bucketOf(home(named))
    if (put(bucket, `approval:${approval.id}`)) bucket.approvals.push(approval)
  }
  for (const question of input.questions) {
    if (!questionNeedsYou(question)) continue
    const bucket = bucketOf(home(question.roomId ? [question.roomId] : []))
    if (put(bucket, `question:${question.id}`)) bucket.questions.push(question)
  }
  // The server moves a task with a pending approval to `needs_you`. Unless Hermes itself blocked it, the approval is
  // the whole wait: one card, not that and an "Unblock".
  const approving = new Set(
    input.approvals
      .filter(approvalNeedsYou)
      .flatMap((approval) => approval.refs)
      .flatMap((ref) => (ref.kind === 'task' ? [ref.taskId] : [])),
  )
  for (const task of input.tasks) {
    if (!needsPerson(task) || (task.hermesStatus !== 'blocked' && approving.has(task.id))) continue
    const bucket = bucketOf(home([task.askedIn, task.roomId].flatMap((id) => (id ? [id] : []))))
    if (put(bucket, `task:${task.id}`)) bucket.tasks.push(task)
  }

  // The default room first, then the chats in their order, then rooms the list does not show, in first-seen order.
  const order = [...new Set([teamId, ...roomIds, ...buckets.keys(), ...Object.keys(jobsByRoom)])]

  for (const roomId of order) {
    const jobs = jobsByRoom[roomId] ?? []
    for (const job of reportBackWaiting(jobs)) put(bucketOf(roomId), `report-back:${job.id}`)
    const waiting = new Set(jobs.filter(waitingJob).map((job) => job.id))
    for (const exchange of input.exchanges)
      if (exchange.roomId === roomId && waiting.has(exchange.jobId) && needsYou(exchange))
        put(bucketOf(roomId), `exchange:${exchange.id}`)
  }

  // A run is answered once, wherever it is linked: an open job's chat first, else a closed one's (Stop job closes the
  // job at once, while its run may still ask).
  const linked = order.flatMap((roomId) =>
    (jobsByRoom[roomId] ?? []).map((job) => ({ roomId, job })),
  )
  linked.sort((a, b) => Number(a.job.state === 'closed') - Number(b.job.state === 'closed'))
  const loose: AskingRun[] = []
  for (const run of input.runs) {
    const link = linked.find((item) => item.job.recipe?.ref === run.id)
    if (!link) {
      loose.push(run)
      continue
    }
    const bucket = bucketOf(link.roomId)
    const added = run.keys.filter((key) => put(bucket, key))
    if (added.length === 0) continue
    bucket.runJobs.push(runJob(run, link.job.id))
    if (link.job.state === 'closed') bucket.closedRuns.push(run)
  }

  const sections: NeedsSection[] = []
  for (const roomId of order) {
    const bucket = buckets.get(roomId)
    if (!bucket || bucket.keys.length === 0) continue
    const jobs = jobsByRoom[roomId] ?? []
    sections.push({
      ...bucket,
      id: roomId,
      roomId,
      run: null,
      jobs: jobs.filter((job) => job.state !== 'closed'),
      exchangeJobs: jobs.filter(waitingJob),
    })
  }
  for (const run of loose) {
    const bucket = emptyBucket()
    const added = run.keys.filter((key) => put(bucket, key))
    if (added.length === 0) continue
    bucket.runJobs.push(runJob(run, run.id))
    sections.push({
      ...bucket,
      id: `run:${run.id}`,
      roomId: NO_CHAT,
      run,
      jobs: [],
      exchangeJobs: [],
    })
  }
  const asks = input.asks.filter(({ state }) => state === 'open')
  const total =
    sections.reduce((sum, section) => sum + section.keys.length, 0) +
    asks.length +
    (input.fenced ? 1 : 0)
  return { sections, asks, total }
}
