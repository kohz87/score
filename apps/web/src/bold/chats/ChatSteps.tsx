import type { AgentSummary, Message } from '@score/contract'
import { useEffect, useMemo, type ReactNode } from 'react'
import { MessagePageCollector, pageKey } from '../room/room-message-pages.tsx'
import { useMessagePages } from '../room/use-message-pages.ts'
import { ActivityTab } from './ActivityTab.tsx'
import { ChatRequests } from './RequestsRecord.tsx'
import { useLoadedOlder } from './loaded-pages.ts'
import { stepCount } from './step-activity.ts'

/** The chat whose messages the panel reads. */
export type ChatSource = { roomId: string; defaultJobId: string | null }

/** The messages the room has loaded: its newest page and every older one the stream has paged back to. */
function LoadedMessages({
  roomId,
  defaultJobId,
  children,
}: ChatSource & { children: (messages: Message[], older: boolean) => ReactNode }) {
  const cursors = useLoadedOlder(roomId)
  const refs = useMemo(() => [null, ...cursors], [cursors])
  const { pages, onPage, items } = useMessagePages(refs)
  const older = Boolean(pages[pageKey(refs.at(-1) ?? null)]?.data?.nextCursor)
  return (
    <>
      {refs.map((ref) => (
        <MessagePageCollector
          key={pageKey(ref)}
          roomId={roomId}
          before={ref}
          defaultJobId={defaultJobId}
          onPage={onPage}
        />
      ))}
      {children(items, older)}
    </>
  )
}

type Counted = { source: ChatSource; onCount: (count: number) => void }

function Report({ messages, onCount }: { messages: Message[]; onCount: Counted['onCount'] }) {
  const count = stepCount(messages)
  useEffect(() => onCount(count), [count, onCount])
  return null
}

/** Draws nothing: only the number of steps reaches the tab row, so a streamed word never redraws the panel. */
export function StepCount({ source, onCount }: Counted) {
  return (
    <LoadedMessages key={source.roomId} {...source}>
      {(messages) => <Report messages={messages} onCount={onCount} />}
    </LoadedMessages>
  )
}

/** The Activity tab. It reports its own count, so the messages are read once while it is open. */
export function ChatActivity({
  source,
  agents,
  onCount,
  children,
}: Counted & { agents: AgentSummary[]; children?: ReactNode }) {
  return (
    <LoadedMessages key={source.roomId} {...source}>
      {(messages, older) => (
        <>
          <ActivityTab messages={messages} agents={agents} older={older}>
            {children}
            <ChatRequests
              roomId={source.roomId}
              messages={messages}
              agents={agents}
              older={older}
            />
          </ActivityTab>
          <Report messages={messages} onCount={onCount} />
        </>
      )}
    </LoadedMessages>
  )
}
