import { Choices, Field } from './RepeatingFields.tsx'
import type { Deliver } from './repeating-form.ts'

// Tasks › Repeating (TR.2): Results go to: the agent's direct chat, a chat picked from the list, or for a job of Hermes'
// nowhere (the run stays in the agent's runs). A job of Score's works in its chat, and in a group chat may have a limit.

export function ResultsField({
  agentName,
  rooms,
  deliver,
  roomId,
  own,
  cap,
  onDeliver,
  onRoom,
  onCap,
}: {
  agentName: string
  rooms: readonly { id: string; name: string }[]
  deliver: Deliver
  roomId: string
  own: boolean
  cap: string
  onDeliver: (deliver: Deliver) => void
  onRoom: (roomId: string) => void
  onCap: (cap: string) => void
}) {
  return (
    <Field label="Results go to">
      <Choices
        label="Results go to"
        value={deliver}
        options={[
          { id: 'direct', label: `${agentName} (direct)` },
          { id: 'chat', label: 'A chat…' },
          ...(own ? [] : [{ id: 'none' as const, label: 'Nowhere, just the run' }]),
        ]}
        onPick={onDeliver}
      />
      {own && deliver === 'direct' && (
        <span className="bold-rj-hint">The agent remembers earlier runs in this chat.</span>
      )}
      {deliver === 'chat' && (
        <select
          aria-label="Chat for the results"
          value={roomId}
          onChange={(event) => onRoom(event.target.value)}
        >
          <option value="">Pick a chat…</option>
          {rooms.map((room) => (
            <option key={room.id} value={room.id}>
              {room.name}
            </option>
          ))}
        </select>
      )}
      {own && deliver === 'chat' && (
        <label className="bold-rj-row">
          <span className="bold-rj-hint">Spend at most $</span>
          <input
            className="bold-rj-cap"
            inputMode="decimal"
            aria-label="Spend at most, in dollars, each time"
            placeholder="no limit"
            value={cap}
            onChange={(event) => onCap(event.target.value)}
          />
          <span className="bold-rj-hint">each time</span>
        </label>
      )}
    </Field>
  )
}
