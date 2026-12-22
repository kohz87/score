import type { AgentSummary, Message } from '@score/contract'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { usePendingDeletes } from '../../routes/chat/message-deletion.ts'
import { MessagePageCollector, pageKey, type PageState } from '../room/room-message-pages.tsx'
import { ActivityTab } from './ActivityTab.tsx'
import { useLoadedOlder } from './loaded-pages.ts'
import { activityRows } from './step-activity.ts'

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
  const [pages, setPages] = useState<Record<string, PageState>>({})
  const onPage = useCallback((key: string, state: PageState) => {
    setPages((current) =>
      current[key]?.data === state.data && current[key]?.status === state.status
        ? current
        : { ...current, [key]: state },
    )
  }, [])
  const hidden = usePendingDeletes().hidden
  const messages = useMemo(() => {
    const byId = new Map<string, Message>()
    for (const ref of refs)
      for (const message of pages[pageKey(ref)]?.data?.items ?? []) byId.set(message.id, message)
    return [...byId.values()]
      .filter((message) => !hidden.has(message.id))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  }, [hidden, pages, refs])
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
      {children(messages, older)}
    </>
  )
}

function Report({ count, onCount }: { count: number; onCount: (count: number) => void }) {
  useEffect(() => onCount(count), [count, onCount])
  return null
}

/** Draws nothing: only the number of steps reaches the tab row, so a streamed word never redraws the panel. */
export function StepCount({
  source,
  onCount,
}: {
  source: ChatSource
  onCount: (n: number) => void
}) {
  return (
    <LoadedMessages key={source.roomId} {...source}>
      {(messages) => <Report count={activityRows(messages).length} onCount={onCount} />}
    </LoadedMessages>
  )
}

export function ChatActivity({ source, agents }: { source: ChatSource; agents: AgentSummary[] }) {
  return (
    <LoadedMessages key={source.roomId} {...source}>
      {(messages, older) => <ActivityTab messages={messages} agents={agents} older={older} />}
    </LoadedMessages>
  )
}
