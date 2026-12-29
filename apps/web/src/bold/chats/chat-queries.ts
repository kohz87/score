import { JobSchema, type Job, type Room } from '@score/contract'
import { useMemo } from 'react'
import { useStreamQuery, useStreamQueryList } from '../../data/query-client.ts'
import { defineStreamQuery } from '../../data/resync.ts'
import { questionsQuery } from '../../data/question-queries.ts'
import { agentsQuery, roomsQuery } from '../../routes/chat/queries.ts'
import { useApprovals } from '../../routes/chat/approval-answers.ts'
import { fetchAllJobs } from '../bold-job-reads.ts'
import {
  roomJobsQuery,
  teamRoomQuery,
  teamRoomsQuery,
  withJob,
  withoutJob,
} from '../room/room-queries.ts'
import { withChangedSubagents } from '../subagents/job-subagent-cache.ts'
import { canTalkTo } from '../bold-agents.ts'
import { buildChatLists, isChatGroup, type ChatLists } from './chat-model.ts'

/** The jobs of every room where people talk, read at once: a request for each made a page wait longer with every chat. */
export const allJobsQuery = defineStreamQuery<Record<string, Job[]>>({
  key: ['bold', 'all-jobs'],
  fetch: fetchAllJobs,
  types: ['job.upserted', 'job.deleted', 'subagents.changed'],
  reduce(data, event) {
    if (
      event.type !== 'job.upserted' &&
      event.type !== 'job.deleted' &&
      event.type !== 'subagents.changed'
    )
      return data
    const { roomId } = event.data
    // The room of a run, or one made since: that one is read on its own once it is listed (`useJobsOf`).
    const jobs = data[roomId]
    if (!jobs) return data
    if (event.type === 'job.deleted') return { ...data, [roomId]: withoutJob(jobs, event.data.id) }
    if (event.type === 'subagents.changed')
      return { ...data, [roomId]: withChangedSubagents(jobs, event.data) }
    return { ...data, [roomId]: withJob(jobs, JobSchema.parse(event.data)) }
  },
})

const idsOf = (key: string) => (key === '' ? [] : key.split(' '))

/**
 * The jobs of these rooms, from the one read that all share. A room that was made since that read isn't in it: its jobs are read
 * on their own, tried again when that fails and kept live as any read, until the shared read has the room. `settled`: every
 * read has answered or failed.
 */
export function useJobsOf(roomIds: readonly string[]) {
  const key = [...new Set(roomIds)].sort().join(' ')
  const { data, status } = useStreamQuery(allJobsQuery)
  const missing = data
    ? idsOf(key)
        .filter((id) => !data[id])
        .join(' ')
    : ''
  const added = useStreamQueryList(useMemo(() => idsOf(missing).map(roomJobsQuery), [missing]))
  const jobs = useMemo(() => {
    const own = new Map(idsOf(missing).map((id, index) => [id, added[index]?.data]))
    return Object.fromEntries(
      idsOf(key).flatMap((id) => {
        const found = data?.[id] ?? own.get(id)
        return found ? [[id, found] as const] : []
      }),
    )
  }, [added, data, key, missing])
  const settled =
    status !== 'pending' &&
    added.every((read) => read.data !== undefined || read.status === 'error')
  return { jobs, status, settled }
}

/** The chat list's two groups, from reads the shell already makes (rooms, team rooms, agents, approvals, questions). */
export function useChatLists(): ChatLists & {
  ready: boolean
  /** Every listed chat's jobs by room id, and whether that read has finished (or failed). */
  jobsByRoom: Record<string, Job[]>
  jobsSettled: boolean
} {
  const rooms = useStreamQuery(roomsQuery).data
  const teamRooms = useStreamQuery(teamRoomsQuery).data
  const agents = useStreamQuery(agentsQuery).data
  const approvals = useApprovals().data
  const questions = useStreamQuery(questionsQuery).data
  // Only the chats the list shows: a hidden run room or an archived one is never read, and a direct room is read for
  // the agents that are listed.
  const listedDirects = (rooms?.directs ?? []).filter((room) =>
    (agents ?? []).some((agent) => canTalkTo(agent) && room.members.includes(agent.id)),
  )
  const roomIds = [
    ...[...(teamRooms ?? []), ...(rooms?.rooms ?? [])].filter(isChatGroup),
    ...listedDirects,
  ].map((room) => room.id)
  const { jobs, settled } = useJobsOf(roomIds)
  return useMemo(
    () => ({
      ...buildChatLists({
        rooms: rooms?.rooms ?? [],
        teamRooms: teamRooms ?? [],
        directRooms: rooms?.directs ?? [],
        agents: agents ?? [],
        jobsByRoom: jobs,
        approvals: approvals ?? [],
        questions: questions ?? [],
      }),
      ready: rooms !== undefined && teamRooms !== undefined && agents !== undefined,
      jobsByRoom: jobs,
      jobsSettled: settled,
    }),
    [rooms, teamRooms, agents, jobs, settled, approvals, questions],
  )
}

/** The group chat the address names: `?room=` or, without it, the team room (the same rule the room column uses). */
export function useOpenGroup(override: string | null): Room | null {
  const definition = useMemo(() => teamRoomQuery(override), [override])
  const read = useStreamQuery(definition).data
  const teamDefinition = useMemo(() => teamRoomQuery(null), [])
  const team = useStreamQuery(teamDefinition).data
  const rooms = useStreamQuery(roomsQuery).data?.rooms ?? []
  const teamRooms = useStreamQuery(teamRoomsQuery).data ?? []
  return (
    read?.room ??
    (override === null
      ? (team?.room ?? null)
      : (rooms.find((item) => item.id === override) ??
        teamRooms.find((item) => item.id === override) ??
        null))
  )
}
