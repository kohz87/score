import type { AgentSummary, Approval, Message } from '@score/contract'
import { useMemo } from 'react'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { apiFetch } from '../../data/api.ts'
import { useStreamQuery } from '../../data/query-client.ts'
import { defineStreamQuery } from '../../data/resync.ts'
import { readApprovalsPage } from '../../data/unread-approvals.ts'
import { useAnswers, useApprovals, withAnswer } from '../../routes/chat/approval-answers.ts'
import { useRequests } from '../../routes/chat/approval-by-id.ts'
import { answeredAt, answerWords, approvalIdsOf } from '../room/approval-lines.ts'
import { byAge, shortCommand } from '../room/approval-queue.ts'
import { RequestRecord } from '../room/RequestLines.tsx'

// RT.U1-20: the record of every permission request. An allowed one leaves the chat without a trace, so this is where it is
// found again: who asked, the command, the answer, by whom and when.

const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

function Records({
  requests,
  agents,
  unread = 0,
  note,
}: {
  requests: readonly Approval[]
  agents: AgentSummary[]
  /** How many can't be shown here. */
  unread?: number
  note?: string | null
}) {
  return (
    <section className="bold-panel-card" aria-label="Permission requests">
      <h3>Requests for your permission</h3>
      <ol className="bold-activity-list">
        {requests.map((approval) => {
          const agent = agents.find((item) => item.id === approval.agentId)
          const at = answeredAt(approval)
          return (
            <li key={approval.id} className="bold-request-row">
              <details>
                <summary>
                  {agent && <AgentGlyph agent={agent} size="xs" />}
                  <code>{shortCommand(approval)}</code>
                  <span>
                    {answerWords(approval)}
                    {at && ` · ${clock(at)}`}
                  </span>
                </summary>
                <RequestRecord approval={approval} agents={agents} />
              </details>
            </li>
          )
        })}
      </ol>
      {unread > 0 && (
        <p className="bold-activity-older">
          {unread === 1 ? 'One request' : `${unread} requests`} couldn’t be shown here.
        </p>
      )}
      {note && <p className="bold-activity-older">{note}</p>}
    </section>
  )
}

/** Every request of one chat, as far back as its messages are loaded, and every one of it that the newest list holds. */
export function ChatRequests({
  roomId,
  messages,
  agents,
  older,
}: {
  roomId: string
  messages: readonly Message[]
  agents: AgentSummary[]
  older: boolean
}) {
  const here = useApprovals().data?.filter((approval) =>
    approval.refs.some((ref) => ref.kind === 'room' && ref.roomId === roomId),
  )
  const ids = [
    ...new Set([...messages.flatMap(approvalIdsOf), ...(here ?? []).map(({ id }) => id)]),
  ]
  const known = [...useRequests(ids).values()]
  const requests = known.filter((item) => typeof item !== 'string').toSorted(byAge)
  const unread = known.filter((item) => typeof item === 'string' && item !== 'loading').length
  if (requests.length === 0 && unread === 0) return null
  return (
    <Records
      requests={requests}
      agents={agents}
      unread={unread}
      note={older ? 'Requests of earlier messages show once you scroll up to them.' : null}
    />
  )
}

const PAGES = 20

/** The requests of one run, read back to when it started, and kept live. */
function runRequestsQuery(id: string, since: string, runIds: readonly string[]) {
  const ofRun = (approval: Approval) =>
    approval.refs.some((ref) => ref.kind === 'run' && runIds.includes(ref.runId))
  return defineStreamQuery<{ items: Approval[]; cut: boolean }>({
    key: ['run-requests', id, since, runIds.join()],
    async fetch(signal) {
      const items: Approval[] = []
      let cursor: string | null = null
      let asOfSeq: number | null = null
      for (let page = 0; page < PAGES; page += 1) {
        const params = new URLSearchParams({ status: 'all', ...(cursor ? { cursor } : {}) })
        const read = readApprovalsPage(await apiFetch(`approvals?${params}`, { signal }))
        asOfSeq ??= read.asOfSeq
        items.push(...read.items.filter(ofRun))
        const last = read.items.at(-1)
        cursor = last && last.createdAt < since ? null : read.nextCursor
        if (cursor === null) break
      }
      return { asOfSeq: asOfSeq ?? 0, data: { items, cut: cursor !== null } }
    },
    types: ['approval.requested', 'approval.updated'],
    reduce(data, event) {
      if (event.type !== 'approval.requested' && event.type !== 'approval.updated') return data
      const approval = event.data
      if (!ofRun(approval)) return data
      return { ...data, items: [approval, ...data.items.filter((item) => item.id !== approval.id)] }
    },
  })
}

/** Every request of one run. Drawn (and read) only once its details are open. */
export function RunRequests({
  id,
  since,
  runIds,
  agents,
}: {
  id: string
  since: string
  /** The agents' own runs under it. */
  runIds: readonly string[]
  agents: AgentSummary[]
}) {
  const key = [...new Set(runIds)].sort().join('\u0000')
  const definition = useMemo(
    () => runRequestsQuery(id, since, key ? key.split('\u0000') : []),
    [id, since, key],
  )
  const { data, status } = useStreamQuery(definition)
  const answers = useAnswers()
  if (status === 'error')
    return (
      <p className="small muted" role="alert">
        Couldn’t load this run’s permission requests.
      </p>
    )
  if (!data || data.items.length === 0) return null
  return (
    <Records
      requests={data.items.map((item) => withAnswer(item, answers)).toSorted(byAge)}
      agents={agents}
      note={data.cut ? 'Only the newest are listed: older ones couldn’t all be read.' : null}
    />
  )
}
