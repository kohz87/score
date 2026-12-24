import { ChatRowEffort } from '../efforts/ChatRowEffort.tsx'
import { useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { agentMood } from '../bold-agents.ts'
import { NewTeamDialog } from '../room/TeamDialogs.tsx'
import { chatAddress, filterEntries, type ChatEntry, type ChatLists } from './chat-model.ts'
import { FilterIcon, PlusIcon } from '../BoldIcons.tsx'
import { ChatTools } from '../shell/ChatTools.tsx'
import './chats.css'

function Mark({ entry }: { entry: ChatEntry }) {
  if (entry.kind === 'direct' && entry.agent)
    return (
      <span className="bold-chat-avatar" aria-hidden="true">
        <AgentGlyph agent={entry.agent} size="sm" bare decorative mood={agentMood(entry.agent)} />
      </span>
    )
  const state = entry.needsYou ? ' needs' : entry.room?.activeAgents.length ? ' working' : ''
  return <span className={`bold-chat-dot${state}`} aria-hidden="true" />
}

export function ChatRow({ entry, selected }: { entry: ChatEntry; selected: boolean }) {
  return (
    <Link
      className={`bold-chat-row${selected ? ' on' : ''}${entry.kind === 'direct' ? ' direct' : ''}${entry.unread > 0 ? ' has-unread' : ''}`}
      to={chatAddress(entry)}
      aria-current={selected ? 'page' : undefined}
      data-chat-kind={entry.kind}
    >
      <Mark entry={entry} />
      <span className="bold-chat-top">
        <b title={entry.name}>{entry.name}</b>
        {entry.kind === 'direct' && entry.room && entry.agent && (
          <ChatRowEffort roomId={entry.room.id} agentId={entry.agent.id} />
        )}
      </span>
      {entry.unread > 0 && (
        <span className="bold-unread" aria-label={`${entry.unread} unread`}>
          {entry.unread > 99 ? '99+' : entry.unread}
        </span>
      )}
      {entry.needsYou && (
        <span className="bold-chat-needs" data-protected="inline-flex">
          <span aria-hidden="true">you</span>
          <span className="bold-sr-only">needs you</span>
        </span>
      )}
    </Link>
  )
}

/** The left column (v2 prototype): Rooms and Direct, newest activity first, with "Find a chat" and "New room". */
export function ChatList({
  lists,
  ready,
  selected,
  hidden = false,
  covered = false,
}: {
  lists: ChatLists
  ready: boolean
  /** `group:<room id>` or `direct:<agent id>`. */
  selected: string | null
  /** Full screen keeps the list mounted but out of sight. */
  hidden?: boolean
  /** The panel lies over it, so nothing in it takes focus. */
  covered?: boolean
}) {
  const [search, setSearch] = useState('')
  // The search box is one press away (beside New room), so it does not push the list down.
  const [searching, setSearching] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const closeSearch = () => {
    setSearch('')
    setSearching(false)
    toggle.current?.focus()
  }
  const [making, setMaking] = useState(false)
  const navigate = useNavigate()
  const rooms = filterEntries(lists.groups, search)
  const directs = filterEntries(lists.directs, search)
  const isOn = (entry: ChatEntry) => selected === `${entry.kind}:${entry.id}`

  return (
    <aside className="bold-chat-list" aria-label="Chats" hidden={hidden} inert={covered}>
      <ChatTools />
      {searching && (
        <input
          type="search"
          autoFocus
          className="bold-chat-search"
          aria-label="Search chats"
          placeholder="Search chats"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') closeSearch()
          }}
        />
      )}
      <div className="bold-chat-scroll">
        {!ready && <p className="bold-chat-note">Loading your chats…</p>}
        {ready && rooms.length === 0 && directs.length === 0 && (
          <p className="bold-chat-note" role="status">
            No chat matches “{search.trim()}”.
          </p>
        )}
        <section aria-labelledby="chat-rooms">
          <div className="bold-chat-sectionhead">
            <h2 id="chat-rooms" className="bold-chat-kicker">
              Rooms
            </h2>
            <button
              ref={toggle}
              type="button"
              className="bold-chat-new"
              aria-label="Find a chat"
              title="Find a chat"
              aria-expanded={searching}
              onClick={() => (searching ? closeSearch() : setSearching(true))}
            >
              <FilterIcon size={16} />
            </button>
            <button
              type="button"
              className="bold-chat-new"
              aria-label="New room"
              title="New room"
              onClick={() => setMaking(true)}
            >
              <PlusIcon size={16} />
            </button>
          </div>
          {rooms.map((entry) => (
            <ChatRow key={entry.id} entry={entry} selected={isOn(entry)} />
          ))}
        </section>
        {directs.length > 0 && (
          <section aria-labelledby="chat-directs">
            <h2 id="chat-directs" className="bold-chat-kicker">
              Direct
            </h2>
            {directs.map((entry) => (
              <ChatRow key={entry.id} entry={entry} selected={isOn(entry)} />
            ))}
          </section>
        )}
        <p className="bold-chat-note">
          A room is the whole team on one job. A direct chat is you and one agent.
        </p>
      </div>
      {making && (
        <NewTeamDialog
          onClose={() => setMaking(false)}
          onCreated={(room) => {
            setMaking(false)
            void navigate(`/b?room=${encodeURIComponent(room.id)}`)
          }}
        />
      )}
    </aside>
  )
}
