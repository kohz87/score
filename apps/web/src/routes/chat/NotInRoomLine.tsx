import { MessageSchema, type AgentSummary, type Message, type MessagePart } from '@score/contract'
import { useState } from 'react'
import { ApiError, apiFetch } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'
import { nameIn } from './hand-off-words.ts'

type Notice = Extract<MessagePart, { kind: 'notice' }>

/**
 * Under a message that names an agent who isn't in the room (decision 233): they got no turn. One press adds them and passes
 * the message on. The line itself says when it is done, in every window: the server changes the message.
 */
export function NotInRoomLine({
  part,
  message,
  agents,
  readOnly,
}: {
  part: Notice
  message: Pick<Message, 'id' | 'roomId'>
  agents: AgentSummary[]
  readOnly: boolean
}) {
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { add } = part
  async function press(agentId: string) {
    setAdding(true)
    setError(null)
    try {
      MessageSchema.parse(
        await apiFetch(
          `rooms/${encodeURIComponent(message.roomId)}/messages/${encodeURIComponent(message.id)}/add`,
          {
            method: 'POST',
            headers: { 'Idempotency-Key': newId() },
            body: JSON.stringify({ agentId }),
          },
        ),
      )
    } catch (failure) {
      setAdding(false)
      setError(failure instanceof ApiError ? failure.message : 'Score didn’t answer. Try again.')
    }
  }
  return (
    <p className="chat-not-in-room small muted" role="note" data-protected="block">
      {part.text}
      {add?.state === 'open' && !readOnly && (
        <>
          {' '}
          <button
            type="button"
            className="link"
            aria-disabled={adding || undefined}
            onClick={() => {
              if (!adding) void press(add.agentId)
            }}
          >
            {adding ? 'Adding…' : `Add ${nameIn(agents)(add.agentId)}`}
          </button>
        </>
      )}
      {error && <span role="alert"> {error}</span>}
    </p>
  )
}
