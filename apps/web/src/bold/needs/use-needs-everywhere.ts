import type { CodeAsk, Job, Room, StartedGoal } from '@score/contract'
import { useMemo, useState } from 'react'
import { useStreamQuery } from '../../data/query-client.ts'
import { questionsQuery } from '../../data/question-queries.ts'
import { useUnreadApprovals } from '../../data/unread-approvals.ts'
import { agentsQuery, roomsQuery } from '../../routes/chat/queries.ts'
import { useApprovals } from '../../routes/chat/approval-answers.ts'
import { orchestrationsQuery, useFence } from '../../routes/orchestrations/orchestration-queries.ts'
import { workflowRunsQuery } from '../../routes/workflows/workflow-queries.ts'
import { useAsks } from '../code/asks-queries.ts'
import type { WaitingProgram } from '../connectors/program-model.ts'
import { useWaitingConnectors } from '../connectors/sign-in-queries.ts'
import type { EndedSignIn } from '../connectors/sign-in-model.ts'
import { chatJobsQuery, useChatLists } from '../chats/chat-queries.ts'
import { useStartedGoals } from '../goal/goal-queries.ts'
import { isEveryoneRoom } from '../room/room-model.ts'
import { roomExchangesQuery, teamRoomsQuery } from '../room/room-queries.ts'
import { needsSections, waitingJob, type NeedsSection } from './needs-model.ts'
import { askingRuns } from './needs-runs.ts'
import { needsTasksQuery } from './needs-tasks-query.ts'

export type NeedsEverywhere = {
  sections: NeedsSection[]
  /** What waits in Code. */
  asks: CodeAsk[]
  /** Connectors that wait for a new sign-in. */
  signIns: EndedSignIn[]
  /** Programs on this computer that wait for a person's yes. */
  programs: WaitingProgram[]
  /** Goals that Score paused, or that wait for an answer. */
  goals: StartedGoal[]
  /** Cards, plus the fence: what the badge says and what the page shows. */
  total: number
  /** Every source has answered. */
  ready: boolean
  /** A source failed, or this tab can't read an approval, so the total may be short. */
  incomplete: boolean
  teamId: string | null
  fenced: boolean
  /** Every read chat's jobs, closed ones too. */
  jobsByRoom: Record<string, Job[]>
}

const NOTHING = {
  ...{ teamId: null, roomIds: [], approvals: [], questions: [], tasks: [] },
  ...{ jobsByRoom: {}, exchanges: [], runs: [] },
}

/** The last value read, so a query that re-registers under a new key never makes the count dip while it loads. */
function useKept<T>(value: T | undefined): T | undefined {
  const [kept, setKept] = useState(value)
  if (value !== undefined && value !== kept) setKept(value)
  return value ?? kept
}

function useJobsOf(roomIds: readonly string[]) {
  const key = [...roomIds].sort().join('\u0000')
  const definition = useMemo(() => chatJobsQuery(key ? key.split('\u0000') : []), [key])
  return useStreamQuery(definition)
}

/** Everything waiting on the person, from every chat and run: the bell and its panel read this one hook. */
export function useNeedsEverywhere(): NeedsEverywhere {
  const lists = useChatLists()
  const rooms = useStreamQuery(roomsQuery)
  const teamRooms = useStreamQuery(teamRoomsQuery)
  const agents = useStreamQuery(agentsQuery)
  const approvals = useApprovals()
  const questions = useStreamQuery(questionsQuery)
  const tasks = useStreamQuery(needsTasksQuery)
  const orchestrations = useStreamQuery(orchestrationsQuery)
  const workflows = useStreamQuery(workflowRunsQuery)
  const fence = useFence()
  const code = useAsks()
  const connectors = useWaitingConnectors()
  const started = useStartedGoals()
  // One that the person stopped waits for nothing: they know, and go on when they like.
  const goals = (started.data ?? []).filter(({ paused }) => paused && paused.reason !== 'you')
  const unread = useUnreadApprovals()

  // From the list of team rooms, which is empty (not an error) until Score has a team room.
  const teamId = teamRooms.data?.find(isEveryoneRoom)?.id ?? null
  const roomIds = [...lists.groups, ...lists.directs].flatMap((entry) =>
    entry.room ? [entry.room.id] : [],
  )
  // The list's own jobs read (same key, so one registration), for its status: a failed reread keeps the old jobs.
  const listed = useJobsOf(roomIds)
  // Chats the list leaves out (archived, imported, a direct with an agent that isn't ready) can still hold a waiting
  // job. A room on @mentions never does: only its one default job, with no exchange, report-back or recipe.
  const holdsJobs = (room: Room) => room.kind === 'direct' || room.routing !== 'mentions'
  const others = lists.ready
    ? [
        ...new Set(
          [
            ...(teamRooms.data ?? []),
            ...(rooms.data?.rooms ?? []).filter(holdsJobs),
            ...(rooms.data?.directs ?? []),
          ].map((room) => room.id),
        ),
      ].filter((id) => !roomIds.includes(id))
    : []
  const unlisted = useJobsOf(others)
  const unlistedData = useKept(unlisted.data)
  const jobsByRoom: Record<string, Job[]> = { ...unlistedData, ...lists.jobsByRoom }
  const jobsSettled = lists.ready && lists.jobsSettled && unlisted.status !== 'pending'
  const jobsKnown = jobsSettled && [...roomIds, ...others].every((id) => id in jobsByRoom)
  // Until the jobs are first read a run's chat isn't known. Later rereads keep the runs where they are.
  const [hasSettled, setHasSettled] = useState(false)
  if (jobsSettled && !hasSettled) setHasSettled(true)

  const waiting = Object.values(jobsByRoom)
    .flat()
    .filter(waitingJob)
    .map((job) => job.id)
    .sort()
    .join('\u0000')
  const exchanges = useStreamQuery(roomExchangesQuery(waiting ? waiting.split('\u0000') : []))
  const exchangeData = useKept(exchanges.data)

  // With the chats unreadable the jobs never settle: asking runs show on their own rather than not at all.
  const listFailed = [rooms, teamRooms, agents].some((read) => read.status === 'error')

  const fenced = fence.data?.fenced === true
  // Before the rooms are known an item that names none has no home yet, and would be drawn twice over.
  const codeAsks = code.data?.asks ?? []
  const { sections, asks, total } =
    teamRooms.data === undefined && teamRooms.status === 'pending'
      ? needsSections({ ...NOTHING, asks: codeAsks, fenced })
      : needsSections({
          teamId,
          roomIds,
          approvals: approvals.data ?? [],
          questions: questions.data ?? [],
          tasks: tasks.data ?? [],
          jobsByRoom,
          exchanges: exchangeData ?? [],
          runs:
            jobsSettled || hasSettled || listFailed
              ? askingRuns(orchestrations.data ?? [], workflows.data ?? [])
              : [],
          asks: codeAsks,
          fenced,
        })

  const reads = [
    rooms,
    teamRooms,
    agents,
    approvals,
    questions,
    tasks,
    listed,
    unlisted,
    exchanges,
    orchestrations,
    workflows,
    started,
  ]
  return {
    sections,
    asks,
    signIns: connectors.signIns,
    programs: connectors.programs,
    goals,
    total: total + connectors.signIns.length + connectors.programs.length + goals.length,
    ready:
      jobsKnown &&
      !fence.isPending &&
      !code.isPending &&
      !connectors.isPending &&
      reads.every((read) => read.status === 'success'),
    // A chat with no jobs after the read finished is a failed read, not an empty chat.
    incomplete:
      fence.isError ||
      code.isError ||
      connectors.isError ||
      code.data?.hidden === true ||
      unread > 0 ||
      reads.some((read) => read.status === 'error') ||
      (jobsSettled && !jobsKnown),
    teamId,
    fenced,
    jobsByRoom,
  }
}
