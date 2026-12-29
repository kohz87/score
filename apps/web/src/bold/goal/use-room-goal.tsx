import { goalCommand, type AgentSummary, type Message, type Room } from '@score/contract'
import { createPortal } from 'react-dom'
import { useState, type ReactNode } from 'react'
import type { TopicCommands } from '../../routes/chat/composer-types.ts'
import { goalCommands } from '../direct/use-direct-topic-commands.ts'
import { ReadsLine } from '../room/ReadsNext.tsx'
import { useStartedGoals } from './goal-queries.ts'
import { useGoalWork } from './goal-work-queries.ts'
import { useGoalPlace } from './use-goal-place.tsx'
import { RoomStrip } from '../work-status/RoomStrip.tsx'

/** The chat of the room whose goal is shown: the one that is written in, else another one that has a goal, so it can always be stopped. */
export function useGoalChat(roomId: string | null, jobId: string | null) {
  const goals = (useStartedGoals().data ?? []).filter((goal) => goal.roomId === roomId)
  const found = goals.find((goal) => goal.jobId === jobId) ?? goals[0]
  return { jobId: found?.jobId ?? jobId, has: found !== undefined }
}

/** The goal of a room's chat (decision 257): what stands above the message box, at the end of the chat, and in the box itself. */
export function useRoomGoal({
  room,
  agents,
  jobId,
  commands,
  onShow,
}: {
  room: Room
  agents: AgentSummary[]
  /** The chat that a message goes to. */
  jobId: string | null
  commands: TopicCommands
  onShow: (messageId: string) => void
}): {
  strip: ReactNode
  atEnd: ReactNode
  commands: TopicCommands
  /** In place of the box's own words, while the goal reads what is written. */
  box: { toLabel: string; placeholder: string } | null
  /** The first row of the box then: no agent is chosen, so there is nothing to set for one. */
  footer: (head: HTMLElement | null | undefined) => ReactNode
  extras: (message: Message) => { below: ReactNode } | undefined
} {
  const [asked, setAsked] = useState(false)
  const chat = useGoalChat(room.id, jobId)
  const offered = agents
    .filter(({ id }) => room.members.includes(id))
    .flatMap(goalCommands)
    .slice(0, 1)
  const place = useGoalPlace({
    ...{ roomId: room.id, jobId: chat.jobId, agents },
    on: chat.has,
    second: asked
      ? {
          onClose: () => setAsked(false),
          onShow: () => {
            setAsked(false)
            if (place.goal) onShow(place.goal.messageId)
          },
        }
      : null,
  })
  const work = useGoalWork(place.strip ? (place.goal?.id ?? null) : null)
  const reads = Boolean(place.strip) && chat.jobId === jobId
  const starter = place.goal?.agents.find(({ starts }) => starts)?.name
  if (asked && !reads) setAsked(false)
  return {
    // Without a goal: who is at work, where Results can't be seen.
    strip: place.strip || <RoomStrip roomId={room.id} jobId={jobId} agents={agents} />,
    atEnd: place.atEnd,
    commands: {
      ...commands,
      ...{ asMessage: offered, messagesFirst: true },
      holdBack: (text) => {
        if (!reads || goalCommand(text) === null) return false
        setAsked(true)
        return true
      },
    },
    box: reads
      ? {
          toLabel: 'To: the goal',
          placeholder: 'Write to the goal. It is read when the step ends.',
        }
      : null,
    footer: (head) => {
      if (!reads) return null
      const to = (
        <span className="bold-context-to">
          To <strong>the goal</strong>
        </span>
      )
      return (
        <div className="bold-context-bar" aria-label="About this message">
          {head
            ? createPortal(
                <div className="bold-compose-who" role="group" aria-label="Where this message goes">
                  {to}
                </div>,
                head,
              )
            : to}
        </div>
      )
    },
    extras: (message) =>
      starter && work?.unreadIds?.includes(message.id)
        ? { below: <ReadsLine names={[starter]} /> }
        : undefined,
  }
}
