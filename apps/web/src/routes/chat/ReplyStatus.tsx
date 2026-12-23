import type { Message } from '@score/contract'
import { useContext } from 'react'
import { StreamContext } from '../../data/query-client.ts'
import { StatusLine } from '../../live/StatusLine.tsx'
import { useStatusLine } from '../../live/use-activity.ts'
import { useWaitsForYou } from './use-waits-for-you.ts'

const WAITS = {
  approval: 'Waiting for your approval',
  question: 'Waiting for your answer',
} as const

function useReplyLine(message: Message): string | null {
  return useStatusLine(message.author.kind === 'agent' ? message.author.agentId : null, {
    working: true,
    parts: message.parts,
  })
}

function AskedStatus({ message }: { message: Message }) {
  const line = useReplyLine(message)
  const waits = useWaitsForYou(message)
  return <StatusLine line={waits ? WAITS[waits] : line} live />
}

function PlainStatus({ message }: { message: Message }) {
  return <StatusLine line={useReplyLine(message)} live />
}

/**
 * The line under a reply that is being written. The stream only tells of approvals asked since the page opened, so what
 * the run waits for is read from the lists as well: a reply that waits for the person never says it is thinking.
 */
export function ReplyStatus({ message }: { message: Message }) {
  return useContext(StreamContext) ? (
    <AskedStatus message={message} />
  ) : (
    <PlainStatus message={message} />
  )
}
