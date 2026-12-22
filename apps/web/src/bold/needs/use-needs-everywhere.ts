import type { Job } from '@score/contract'
import { useMemo, useState } from 'react'
import { useStreamQuery } from '../../data/query-client.ts'
import { questionsQuery } from '../../data/question-queries.ts'
import { agentsQuery, approvalsQuery, roomsQuery } from '../../routes/chat/queries.ts'
import { orchestrationsQuery, useFence } from '../../routes/orchestrations/orchestration-queries.ts'
import { workflowRunsQuery } from '../../routes/workflows/workflow-queries.ts'
import { chatJobsQuery, useChatLists } from '../chats/chat-queries.ts'
import { roomExchangesQuery, teamRoomQuery, teamRoomsQuery } from '../room/room-queries.ts'
import { allTasksQuery } from '../room/task-queries.ts'
import { needsSections, type NeedsSection } from './needs-model.ts'
import { orphanRuns, runNeedsCounter, type OrphanRun } from './needs-runs.ts'

export type NeedsEverywhere = {
  sections: NeedsSection[]
  orphans: OrphanRun[]
  /** Cards and run lines, plus the fence: what the badge says and what the page shows. */
  total: number
  /** Every source has answered. */
  ready: boolean
  /** A source failed, so the total may be short. */
  incomplete: boolean
  teamId: string | null
  fenced: boolean
  /** Every listed chat's jobs, closed ones too. */
  jobsByRoom: Record<string, Job[]>
}

/** The last value read, so a query that re-registers under a new key never makes the count dip while it loads. */
function useKept<T>(value: T | undefined): T | undefined {
  const [kept, setKept] = useState(value)
  if (value !== undefined && value !== kept) setKept(value)
  return value ?? kept
}

/** Everything waiting on the person, from every chat and run: the Needs you page and its badge read this one hook. */
export function useNeedsEverywhere(): NeedsEverywhere {
  const lists = useChatLists()
  const team = useStreamQuery(teamRoomQuery(null))
  const rooms = useStreamQuery(roomsQuery)
  const teamRooms = useStreamQuery(teamRoomsQuery)
  const agents = useStreamQuery(agentsQuery)
  const approvals = useStreamQuery(approvalsQuery)
  const questions = useStreamQuery(questionsQuery)
  const tasks = useStreamQuery(allTasksQuery)
  const orchestrations = useStreamQuery(orchestrationsQuery)
  const workflows = useStreamQuery(workflowRunsQuery)
  const fence = useFence()

  const teamId = team.data?.room.id ?? null
  const roomIds = [...lists.groups, ...lists.directs].flatMap((entry) =>
    entry.room ? [entry.room.id] : [],
  )
  const jobsByRoom: Record<string, Job[]> = lists.jobsByRoom
  // The list's own jobs read (same key, so one registration), for its status: a failed reread keeps the old jobs.
  const roomKey = roomIds.join('\u0000')
  const jobsDefinition = useMemo(
    () => chatJobsQuery(roomKey ? roomKey.split('\u0000') : []),
    [roomKey],
  )
  const jobsRead = useStreamQuery(jobsDefinition)
  const jobsKnown = lists.ready && lists.jobsSettled && roomIds.every((id) => id in jobsByRoom)
  const live = roomIds
    .flatMap((id) => jobsByRoom[id] ?? [])
    .filter((job) => job.state === 'working' || job.state === 'waiting_on_you')
    .map((job) => job.id)
    .sort()
    .join('\u0000')
  const exchanges = useStreamQuery(roomExchangesQuery(live ? live.split('\u0000') : []))
  const exchangeData = useKept(exchanges.data)
  const orphansNow = useKept(
    useStable(
      jobsKnown ? orphanRuns(orchestrations.data ?? [], workflows.data ?? [], jobsByRoom) : null,
    ),
  )

  const fenced = fence.data?.fenced === true
  const { sections, total } =
    teamId === null
      ? { sections: [], total: 0 }
      : needsSections({
          teamId,
          roomIds,
          approvals: approvals.data ?? [],
          questions: questions.data ?? [],
          tasks: tasks.data?.tasks ?? [],
          jobsByRoom,
          exchanges: exchangeData ?? [],
          runNeedsOf: runNeedsCounter(orchestrations.data ?? [], workflows.data ?? []),
          fenced,
        })
  const orphans = teamId === null ? [] : (orphansNow ?? [])

  const reads = [
    team,
    rooms,
    teamRooms,
    agents,
    approvals,
    questions,
    tasks,
    jobsRead,
    exchanges,
    orchestrations,
    workflows,
  ]
  return {
    sections,
    orphans,
    total: total + orphans.length,
    ready: jobsKnown && !fence.isPending && reads.every((read) => read.status === 'success'),
    // A listed chat with no jobs after the read finished is a failed read, not an empty chat.
    incomplete:
      fence.isError ||
      reads.some((read) => read.status === 'error') ||
      (lists.ready && lists.jobsSettled && !jobsKnown),
    teamId,
    fenced,
    jobsByRoom,
  }
}

/** The same value while its content is the same, so `useKept` doesn't set state on every render. */
function useStable<T>(value: T | null): T | undefined {
  const [held, setHeld] = useState<{ key: string; value: T } | undefined>(undefined)
  if (value === null) return undefined
  const key = JSON.stringify(value)
  if (held?.key === key) return held.value
  setHeld({ key, value })
  return value
}
