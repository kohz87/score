import { useState } from 'react'
import { useNavigate } from 'react-router'
import { boldRoomLink } from '../bold-links.ts'
import { ChatRow } from '../chats/ChatList.tsx'
import type { ChatEntry } from '../chats/chat-model.ts'
import { NewTeamDialog } from '../room/TeamDialogs.tsx'

/** The rooms and the other agents, one press away. */
export function HomeSide({ rooms, agents }: { rooms: ChatEntry[]; agents: ChatEntry[] }) {
  const [making, setMaking] = useState(false)
  const navigate = useNavigate()
  return (
    <aside className="bold-home-side" aria-label="Rooms and agents">
      <section aria-labelledby="home-rooms">
        <h2 id="home-rooms" className="bold-chat-kicker">
          Rooms
        </h2>
        {rooms.map((entry) => (
          <ChatRow key={entry.id} entry={entry} selected={false} />
        ))}
        <button type="button" className="bold-home-new" onClick={() => setMaking(true)}>
          + New room
        </button>
      </section>
      {agents.length > 0 && (
        <section aria-labelledby="home-agents">
          <h2 id="home-agents" className="bold-chat-kicker">
            Agents
          </h2>
          {agents.map((entry) => (
            <ChatRow key={entry.id} entry={entry} selected={false} />
          ))}
        </section>
      )}
      {making && (
        <NewTeamDialog
          onClose={() => setMaking(false)}
          onCreated={(room) => {
            setMaking(false)
            void navigate(boldRoomLink(room.id))
          }}
        />
      )}
    </aside>
  )
}
