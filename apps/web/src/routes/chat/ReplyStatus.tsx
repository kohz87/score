import type { Message } from '@score/contract'
import { useContext } from 'react'
import { serverNow } from '../../data/server-clock.ts'
import { useClock } from '../../data/use-clock.ts'
import { StreamContext } from '../../data/query-client.ts'
import { StatusLine } from '../../live/StatusLine.tsx'
import { useStatusLine } from '../../live/use-activity.ts'
import { quietLine } from './stall.ts'
import { useWaitsForYou } from './use-waits-for-you.ts'

interface Reply {
  message: Message
  /** The coding program that writes it, by name. */
  program: string | null
}

const WAITS = {
  approval: 'Waiting for your approval',
  question: 'Waiting for your answer',
} as const

function useReplyLine({ message, program }: Reply): string | null {
  const now = useClock(5_000, serverNow)
  const line = useStatusLine(message.author.kind === 'agent' ? message.author.agentId : null, {
    working: true,
    parts: message.parts,
  })
  return quietLine(message, program, now) ?? line
}

function AskedStatus(reply: Reply) {
  const line = useReplyLine(reply)
  const waits = useWaitsForYou(reply.message)
  return <StatusLine line={waits ? WAITS[waits] : line} live />
}

function PlainStatus(reply: Reply) {
  return <StatusLine line={useReplyLine(reply)} live />
}

/**
 * The line under a reply that is being written. The stream only tells of approvals asked since the page opened, so what
 * the run waits for is read from the lists as well: a reply that waits for the person never says it is thinking.
 */
export function ReplyStatus(reply: Reply) {
  return useContext(StreamContext) ? <AskedStatus {...reply} /> : <PlainStatus {...reply} />
}
