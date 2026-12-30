import type { Message } from '@score/contract'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { ApiError } from '../data/api.ts'
import { useStreamQuery } from '../data/query-client.ts'
import { useApprovals } from '../routes/chat/approval-answers.ts'
import {
  fetchCurrentSession,
  pendingApprovalsQuery,
  useAgentPause,
  useWatchLiveRefresh,
  useWatchOverview,
  watchQuery,
} from '../routes/watch/watch-queries.ts'
import { BoldScreenView } from './BoldScreen.tsx'
import { roomMessagesQuery, teamRoomQuery } from './room/room-queries.ts'
import { useLiveScreen } from './screens/use-live-screen.ts'

/** Reads one job's latest message page; the screen needs the page that holds an approval's card message. */
function ApprovalMessagesCollector({
  roomId,
  jobId,
  onMessages,
}: {
  roomId: string
  jobId: string
  onMessages: (messages: Message[]) => void
}) {
  const definition = useMemo(() => roomMessagesQuery(roomId, jobId, null, jobId), [jobId, roomId])
  const page = useStreamQuery(definition)
  useEffect(() => {
    if (page.data) onMessages(page.data.items)
  }, [onMessages, page.data])
  return null
}

export function BoldScreenPage() {
  const { agentId = '' } = useParams()
  return <BoldScreenAgent key={agentId} agentId={agentId} />
}

function BoldScreenAgent({ agentId }: { agentId: string }) {
  // ?from=<seq> (History's Replay link) opens the replay at that moment; the frame window starts at the newest frames,
  // so a moment outside it re-anchors the window there.
  const [params] = useSearchParams()
  const fromParam = /^\d{1,12}$/.test(params.get('from') ?? '') ? Number(params.get('from')) : null
  const [anchor, setAnchor] = useState<number | null>(fromParam)
  const watch = useStreamQuery(watchQuery(agentId, anchor))
  // Moving the frame window re-fetches under a new key; keep the last page on screen so the replay position survives.
  const [kept, setKept] = useState(watch.data)
  if (watch.data && watch.data !== kept) setKept(watch.data)
  const data = watch.data ?? kept
  const overview = useWatchOverview()
  const desktop = useLiveScreen(agentId)
  const pause = useAgentPause(agentId)
  const team = useStreamQuery(teamRoomQuery(null))
  const teamData = team.data
  const jobs = teamData?.jobs ?? []
  const [messagesByJob, setMessagesByJob] = useState<Record<string, Message[] | undefined>>({})
  const reportMessages = useCallback((jobId: string, items: Message[]) => {
    setMessagesByJob((current) =>
      current[jobId] === items ? current : { ...current, [jobId]: items },
    )
  }, [])
  const messages = useMemo(
    () => Object.values(messagesByJob).flatMap((items) => items ?? []),
    [messagesByJob],
  )
  const first = data?.frames[0]?.seq
  const last = data?.frames.at(-1)?.seq
  const onMoment = useCallback(
    (seq: number) => {
      if (first !== undefined && last !== undefined && (seq < first || seq > last)) setAnchor(seq)
    },
    [first, last],
  )
  const onLive = useCallback(() => setAnchor(null), [])
  useWatchLiveRefresh(agentId, anchor, data?.agent.status === 'paused')
  const all = useApprovals()
  const pending = useStreamQuery(pendingApprovalsQuery(agentId))
  const approvals = useMemo(() => {
    const open = pending.data ?? []
    const ids = new Set(open.map((item) => item.id))
    return [
      ...open,
      ...(all.data ?? []).filter((item) => item.agentId === agentId && !ids.has(item.id)),
    ]
  }, [all.data, pending.data, agentId])

  if (!data) {
    const missing = watch.error instanceof ApiError && watch.error.status === 404
    return (
      <section className="page bold-screen">
        <p className="bold-screen-state" role={watch.status === 'error' ? 'alert' : 'status'}>
          {watch.status === 'error'
            ? missing
              ? 'That agent doesn’t exist.'
              : 'Couldn’t load this screen.'
            : 'Loading the screen…'}{' '}
          {watch.status === 'error' && <Link to="/b">Back to the team room</Link>}
        </p>
      </section>
    )
  }
  return (
    <>
      {teamData?.jobs.map((job) => (
        <ApprovalMessagesCollector
          key={job.id}
          roomId={teamData.room.id}
          jobId={job.id}
          onMessages={(items) => reportMessages(job.id, items)}
        />
      ))}
      <BoldScreenView
        desktop={desktop}
        agent={data.agent}
        working={data.live}
        frames={data.frames}
        markers={data.markers}
        approvals={approvals}
        jobs={jobs}
        messages={messages}
        gaps={data.gaps.length}
        from={fromParam}
        onMoment={onMoment}
        onLive={onLive}
        pause={{
          pending: pause.isPending,
          failed: pause.isError,
          onToggle: () => pause.mutate(data?.agent.status === 'paused' ? 'resume' : 'pause'),
        }}
        resumeSession={() => fetchCurrentSession(agentId).catch(() => data?.sessionId ?? null)}
        others={overview.items}
      />
    </>
  )
}
