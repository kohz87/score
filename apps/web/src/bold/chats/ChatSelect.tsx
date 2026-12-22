import type { KeyboardEvent } from 'react'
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

const WALKS = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
])

/**
 * Windows and Linux browsers change a closed select on arrows, Home/End, Page keys and typed letters, and every change
 * opens a chat (and marks it read). Those keys open the list instead, so no key on the closed picker opens one. Keys
 * inside the open list are the browser's own.
 */
function openInstead(event: KeyboardEvent<HTMLSelectElement>) {
  const select = event.currentTarget
  // Keys pressed inside an open list are the list's own.
  if (event.target !== select || event.ctrlKey || event.metaKey || event.altKey) return
  if (!WALKS.has(event.key) && !(event.key.length === 1 && event.key !== ' ')) return
  // Without showPicker the key is left alone: a picker that ignores it would be dead to the keyboard.
  if (typeof select.showPicker !== 'function') return
  event.preventDefault()
  try {
    select.showPicker()
  } catch {
    // Refused (not a user gesture): nothing opens and nothing changes.
  }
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
      data-protected="inline-flex"
      aria-label="Chat"
      onKeyDown={openInstead}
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
