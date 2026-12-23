import type { AgentSummary, KnowledgeNoteSummary } from '@score/contract'
import { Link } from 'react-router'
import { useStreamQuery } from '../data/query-client.ts'
import { roomsQuery } from '../routes/chat/queries.ts'
import { timeAgo } from '../routes/knowledge/knowledge-paths.ts'
import { boldChatLink, boldMessageLink } from './bold-links.ts'
import { linkNames, useNoteUses } from './knowledge-used-in.ts'

/** The right column's "Used in": the chats with a message that links this note; each row opens that message. */
export function KnowledgeUsedIn({
  path,
  notes,
  agents,
}: {
  path: string
  notes: readonly KnowledgeNoteSummary[]
  agents: AgentSummary[]
}) {
  const uses = useNoteUses(
    path,
    linkNames(
      path,
      notes.map((note) => note.path),
    ),
  )
  const rooms = useStreamQuery(roomsQuery).data?.rooms ?? []
  return (
    <section className="kn-panel" aria-labelledby="kn-used-in">
      <h3 id="kn-used-in">Used in</h3>
      {uses.isPending && <p role="status">Looking in the chats…</p>}
      {uses.isError && <p role="alert">Couldn’t look in the chats.</p>}
      {uses.data?.length === 0 && <p className="kn-muted">No chat links this note yet.</p>}
      {uses.data && uses.data.length > 0 && (
        <ul>
          {uses.data.map((hit) => {
            const room = rooms.find((item) => item.id === hit.roomId)
            const direct = room?.kind === 'direct' ? room.members[0] : undefined
            const { author } = hit
            const who =
              author.kind === 'you'
                ? 'you'
                : (agents.find((agent) => agent.id === author.agentId)?.name ?? author.agentId)
            return (
              <li key={hit.messageId}>
                <Link
                  to={
                    direct
                      ? boldChatLink(direct, hit.jobId!, hit.messageId)
                      : boldMessageLink(hit.jobId!, hit.messageId)
                  }
                >
                  {hit.roomName}
                </Link>
                <span className="kn-muted">
                  {' '}
                  · linked by {who} · {timeAgo(hit.createdAt)}
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
