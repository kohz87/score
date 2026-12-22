import type { ChatEntry, ChatLists } from './chat-model.ts'

const NONE = 'none'

/** The option's value; the same form `selected` takes. */
function optionValue(entry: ChatEntry): string {
  return `${entry.kind}:${entry.id}`
}

/** "# Name" for a room, "@ Name" for a direct chat, then the state that needs the person's attention. */
export function chatOptionLabel(entry: ChatEntry): string {
  const prefix = entry.kind === 'group' ? '#' : '@'
  const base = `${prefix} ${entry.name}`
  if (entry.needsYou) return `${base} · needs you`
  if (entry.unread > 0) return `${base} · ${entry.unread} unread`
  return base
}

function ChatOptions({ entries }: { entries: ChatEntry[] }) {
  return (
    <>
      {entries.map((entry) => (
        <option key={optionValue(entry)} value={optionValue(entry)}>
          {chatOptionLabel(entry)}
        </option>
      ))}
    </>
  )
}

/** The chat picker that replaces the list where the list is hidden: rooms and direct chats in two groups. */
export function ChatSelect({
  lists,
  selected,
  onPick,
}: {
  lists: ChatLists
  selected: string | null
  onPick: (entry: ChatEntry) => void
}) {
  const all = [...lists.groups, ...lists.directs]
  const chosen = all.find((entry) => optionValue(entry) === selected)
  return (
    <select
      className="bold-chat-select"
      aria-label="Chat"
      value={chosen ? optionValue(chosen) : NONE}
      onChange={(event) => {
        const picked = all.find((entry) => optionValue(entry) === event.target.value)
        if (picked) onPick(picked)
      }}
    >
      {chosen ? null : (
        <option value={NONE} disabled>
          Choose a chat
        </option>
      )}
      {lists.groups.length > 0 && (
        <optgroup label="Rooms">
          <ChatOptions entries={lists.groups} />
        </optgroup>
      )}
      {lists.directs.length > 0 && (
        <optgroup label="Direct">
          <ChatOptions entries={lists.directs} />
        </optgroup>
      )}
    </select>
  )
}
