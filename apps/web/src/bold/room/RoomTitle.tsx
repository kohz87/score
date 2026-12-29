import type { AgentSummary, OutsideSession, Room } from '@score/contract'
import { useRef, useState } from 'react'
import { AgentChips } from '../chats/AgentChips.tsx'
import { RoomHead } from '../chats/RoomHead.tsx'
import { NO_HEAD, type HeadSlots } from '../chats/room-head-slots.ts'
import { ArchivedBadge } from './ArchivedBadge.tsx'
import { RoomMenu } from './RoomMenu.tsx'
import { RoomSwitcher } from './RoomSwitcher.tsx'
import { isOlderRoom } from './room-menu-model.ts'

export function RoomTitle({
  current,
  title,
  teamRoom,
  teamJobCount,
  rooms,
  agents,
  head = NO_HEAD,
  onSelectRoom,
  onOpenElsewhere,
  onShare,
  onDelete,
}: {
  current: Room | null
  /** Instead of its name. */
  title?: string | undefined
  teamRoom: Room | null
  teamJobCount: number | null
  rooms: Room[]
  agents: AgentSummary[]
  head?: HeadSlots
  onSelectRoom: (room: Room) => void
  onOpenElsewhere: (session: OutsideSession) => void
  onShare: (room: Room) => void
  onDelete: (room: Room) => void
}) {
  const [otherRooms, setOtherRooms] = useState(false)
  const roomMenuButton = useRef<HTMLButtonElement>(null)
  const count = current?.members.length ?? 0
  return (
    <RoomHead
      kicker={current ? `Room · ${count} ${count === 1 ? 'agent' : 'agents'}` : 'Room'}
      title={title ?? current?.name ?? 'Team room'}
      badge={
        <>
          {current && isOlderRoom(current) && <span className="bold-room-kind">Older room</span>}
          <ArchivedBadge room={current} />
        </>
      }
      select={head.picker}
      chips={<AgentChips agents={agents} memberIds={current?.members ?? []} />}
      menu={
        <span className="bold-room-head-menu">
          {current && (
            <RoomMenu
              room={current}
              onShare={onShare}
              onDelete={onDelete}
              onOtherRooms={() => setOtherRooms(true)}
              triggerRef={roomMenuButton}
              offerNewRoom={head.newRoomInMenu}
            />
          )}
          {/* No title caret: the ⋯ menu's "Older, imported and elsewhere chats…" opens this list. */}
          <RoomSwitcher
            current={current}
            teamRoom={teamRoom}
            teamJobCount={teamJobCount}
            rooms={rooms}
            agents={agents}
            onSelectRoom={onSelectRoom}
            onOpenElsewhere={onOpenElsewhere}
            controlled={{ open: otherRooms, setOpen: setOtherRooms, returnTo: roomMenuButton }}
          />
        </span>
      }
      panel={current ? head.panel : null}
    />
  )
}
