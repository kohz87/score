import { useCallback } from 'react'
import { useSearchParams } from 'react-router'
import { useRemovedChats } from '../bold-search-queries.ts'
import { RoomHead } from '../chats/RoomHead.tsx'
import type { HeadSlots } from '../chats/room-head-slots.ts'
import { useFollowEnd } from '../room/follow-end.ts'
import { NeedsSlotsProvider } from '../room/needs-slots.tsx'
import { RoomMessageStream } from '../room/RoomMessageStream.tsx'
import '../room/bold-room.css'
import './bold-direct.css'

/**
 * The one-to-one of an agent that isn't on the team any more (RT-runtime.md 11.3): in no list, opened by Search or a link,
 * and only read. The head keeps the picker, so another chat can be opened.
 */
export function RemovedDirect({ agentId, head }: { agentId: string; head: HeadSlots }) {
  const [params, setParams] = useSearchParams()
  const removed = useRemovedChats()
  const seek = params.get('message')
  const chatId = params.get('chat')
  // An id can have been removed more than once: the chat in the address says which of its rooms is meant.
  const rooms = removed.data?.filter((item) => item.agentId === agentId)
  const chat = rooms?.find((item) => item.chats.some((one) => one.id === chatId)) ?? rooms?.[0]
  const streamRef = useFollowEnd(`${chat?.room.id ?? agentId}:removed`, seek !== null)
  const clearSeek = useCallback(
    () =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current)
          next.delete('message')
          return next
        },
        { replace: true },
      ),
    [setParams],
  )
  const bar = (
    <RoomHead
      kicker="Direct chat"
      title={chat?.name ?? 'Chats'}
      select={head.picker}
      chips={null}
      menu={null}
      panel={null}
    />
  )
  if (!chat)
    return (
      <>
        {bar}
        <p className="bold-stream-note bold-dm-status" role={removed.isError ? 'alert' : 'status'}>
          {removed.isPending
            ? 'Opening your chats…'
            : removed.isError
              ? 'Couldn’t load this chat. Try again.'
              : 'That agent isn’t on your team any more.'}
        </p>
      </>
    )
  return (
    <NeedsSlotsProvider>
      {bar}
      <div className="stream" id="bold-room-stream" ref={streamRef}>
        <RoomMessageStream
          roomId={chat.room.id}
          jobs={chat.chats}
          agents={[]}
          showDeleted={false}
          seek={seek}
          onSeeked={clearSeek}
          focusTopic={chat.chats.some((item) => item.id === chatId) ? chatId : null}
          readOnly
        />
      </div>
      <p className="bold-stream-note bold-dm-status" role="status">
        {chat.name} isn’t on your team any more. You can read this chat, but not write in it.
      </p>
    </NeedsSlotsProvider>
  )
}
