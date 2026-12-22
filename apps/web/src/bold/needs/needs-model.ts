import type { AgentQuestion, Approval, Exchange, Job, TaskSummary } from '@score/contract'
import { questionNeedsYou } from '../../data/question-queries.ts'
import { approvalNeedsYou, needsYou, reportBackWaiting } from '../room/room-model.ts'
import { blockedTask } from '../room/task-queries.ts'

export type NeedsSection = {
  roomId: string
  approvals: Approval[]
  questions: AgentQuestion[]
  jobs: Job[]
  exchanges: number
  reportBacks: number
  runNeeds: number
  tasks: number
  total: number
}

export type NeedsInput = {
  teamId: string
  roomIds: readonly string[] // the chats the list shows
  approvals: readonly Approval[]
  questions: readonly AgentQuestion[]
  tasks: readonly TaskSummary[]
  jobsByRoom: Readonly<Record<string, readonly Job[]>>
  exchanges: readonly Exchange[]
  runNeedsOf: (job: Job) => number
  fenced: boolean
}

type Bucket = Pick<NeedsSection, 'approvals' | 'questions' | 'exchanges' | 'tasks'>

// Every waiting item has exactly one home, so nothing shows twice (RT.U1-6). An item that names no room, or only
// rooms the list does not show, still lands somewhere: the first named room, else the team's default room.
export function homeRoom(
  named: readonly string[],
  roomIds: readonly string[],
  teamId: string,
): string {
  return named.find((id) => roomIds.includes(id)) ?? named[0] ?? teamId
}

const emptyBucket = (): Bucket => ({ approvals: [], questions: [], exchanges: 0, tasks: 0 })

// An exchange waits on a job that is still moving; a closed or finished job asks nothing.
const isLive = (job: Job) => job.state === 'working' || job.state === 'waiting_on_you'

// The default room first, then the chats in their order, then rooms the list does not show, in first-seen order.
function roomOrder(teamId: string, roomIds: readonly string[], seen: readonly string[]): string[] {
  return [...new Set([teamId, ...roomIds, ...seen])]
}

function sectionFor(
  roomId: string,
  bucket: Bucket,
  roomJobs: readonly Job[],
  runNeedsOf: (job: Job) => number,
): NeedsSection {
  const jobs = roomJobs.filter((job) => job.state !== 'closed')
  const reportBacks = reportBackWaiting(jobs).length
  const runNeeds = jobs.reduce((sum, job) => sum + runNeedsOf(job), 0)
  const total =
    bucket.approvals.length +
    bucket.questions.length +
    bucket.exchanges +
    reportBacks +
    runNeeds +
    bucket.tasks
  return {
    roomId,
    approvals: bucket.approvals,
    questions: bucket.questions,
    jobs,
    exchanges: bucket.exchanges,
    reportBacks,
    runNeeds,
    tasks: bucket.tasks,
    total,
  }
}

export function needsSections(input: NeedsInput): { sections: NeedsSection[]; total: number } {
  const { teamId, roomIds, jobsByRoom, runNeedsOf } = input
  const buckets = new Map<string, Bucket>()
  const bucketOf = (roomId: string): Bucket => {
    const found = buckets.get(roomId)
    if (found) return found
    const made = emptyBucket()
    buckets.set(roomId, made)
    return made
  }
  const home = (named: string[]) => homeRoom(named, roomIds, teamId)

  for (const approval of input.approvals) {
    if (!approvalNeedsYou(approval)) continue
    const named = approval.refs.flatMap((ref) => (ref.kind === 'room' ? [ref.roomId] : []))
    bucketOf(home(named)).approvals.push(approval)
  }
  for (const question of input.questions) {
    if (!questionNeedsYou(question)) continue
    bucketOf(home(question.roomId ? [question.roomId] : [])).questions.push(question)
  }
  for (const task of input.tasks) {
    if (!blockedTask(task)) continue
    bucketOf(home(task.roomId ? [task.roomId] : [])).tasks += 1
  }
  for (const exchange of input.exchanges) {
    if (!needsYou(exchange)) continue
    const live = (jobsByRoom[exchange.roomId] ?? []).some(
      (job) => job.id === exchange.jobId && isLive(job),
    )
    if (live) bucketOf(exchange.roomId).exchanges += 1
  }

  const order = roomOrder(teamId, roomIds, [...buckets.keys(), ...Object.keys(jobsByRoom)])
  const sections: NeedsSection[] = []
  for (const roomId of order) {
    const section = sectionFor(
      roomId,
      buckets.get(roomId) ?? emptyBucket(),
      jobsByRoom[roomId] ?? [],
      runNeedsOf,
    )
    if (section.total > 0) sections.push(section)
  }
  const total = sections.reduce((sum, section) => sum + section.total, 0) + (input.fenced ? 1 : 0)
  return { sections, total }
}
