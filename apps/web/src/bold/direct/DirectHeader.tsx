import type { AgentSummary } from '@score/contract'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { agentDisplayName, agentNameColor } from '../bold-agents.ts'
import { RailIcon } from '../shell/RailIcon.tsx'
import { boldAgentScreenLink } from '../bold-links.ts'
import { AgentChips } from '../chats/AgentChips.tsx'
import { RoomHead } from '../chats/RoomHead.tsx'
import type { HeadSlots } from '../chats/room-head-slots.ts'
import { ChatMenu } from '../room/ChatMenu.tsx'
import { PrivacyNote } from './direct-parts.tsx'

/** A Hermes agent's Bot Desktop; coding agents have no screen to show. */
export function hasScreen(agent: AgentSummary): boolean {
  return Boolean(agent.served && (!agent.runtime || agent.runtime === 'hermes'))
}

/** "Look at its screen" (3.12.1): a shortcut to the agent's Bot Desktop, as on its page. */
export function ScreenShortcut({ agent }: { agent: AgentSummary }) {
  if (!hasScreen(agent)) return null
  return (
    <Link
      className="icon-btn sm bold-dm-screen"
      to={boldAgentScreenLink(agent.id)}
      aria-label={`Look at ${agentDisplayName(agent)}'s screen`}
      title={`Look at ${agentDisplayName(agent)}'s screen`}
    >
      <RailIcon view="screens" />
    </Link>
  )
}

/** The head of a one-to-one: the privacy promise above the agent's name, its chip, the menus and Chat info. */
export function DirectBar({
  agent,
  menu,
  head,
}: {
  agent: AgentSummary
  menu?: ReactNode
  head: HeadSlots
}) {
  return (
    <RoomHead
      kicker={
        <>
          Direct chat · <PrivacyNote agent={agent} />
        </>
      }
      title={agentDisplayName(agent)}
      titleColor={agentNameColor(agent)}
      select={head.picker}
      chips={<AgentChips agents={[agent]} memberIds={[agent.id]} />}
      menu={
        <>
          <ScreenShortcut agent={agent} />
          {/* A chat with no menu of its own yet still offers a new room where the list is hidden. */}
          {menu ?? (head.newRoomInMenu && <ChatMenu offerNewRoom />)}
        </>
      }
      panel={head.panel}
    />
  )
}
