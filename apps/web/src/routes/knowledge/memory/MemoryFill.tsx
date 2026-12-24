import type { AgentMemory, AgentSummary, MemoryNote } from '@score/contract'
import { AgentGlyph } from '../../../components/AgentGlyph.tsx'
import { MemoryGone } from './MemoryGone.tsx'

/** Over this the bar turns to the colour of what needs you. */
const NEARLY_FULL = 0.85

/** `unlisted` isn't among them: such a note is only counted, and found by searching. */
const WHY: Record<Exclude<NonNullable<MemoryNote['problem']>, 'unlisted'>, string> = {
  key: 'looks like it holds a key or password',
  large: 'is too long',
  unreadable: 'can’t be read',
  no_room: 'has no room left',
}

/** How much of what an agent remembers is in its every chat, counted as its prompt counts it, and what is left out. */
export function MemoryFill({
  agent,
  name,
  memory,
  onOpenPath,
}: {
  agent: AgentSummary | undefined
  name: string
  memory: AgentMemory
  onOpenPath?: ((path: string) => void) | undefined
}) {
  const share = Math.min(1, memory.used / memory.room)
  const out = memory.notes.flatMap(({ path, name: called, problem }) =>
    problem === null || problem === 'unlisted' ? [] : [{ path, called, why: WHY[problem] }],
  )
  const unlisted = memory.notes.filter(({ problem }) => problem === 'unlisted').length
  return (
    <>
      <h3 className="kn-mem-head">
        {agent && <AgentGlyph agent={agent} size="xs" decorative />}
        What {name} remembers
      </h3>
      {memory.state === 'away' ? (
        <p role="status">
          Memory can’t be read now. {name} works on without it, and nothing new is noted.
        </p>
      ) : memory.kept === 'outside' ? (
        <p className="kn-muted">
          {name} runs on Hermes, which keeps its memory itself. Here are only the summaries of its
          chats.
        </p>
      ) : (
        <>
          <div
            className="kn-mem-bar"
            role="meter"
            aria-label="Room in every chat"
            aria-valuemin={0}
            aria-valuemax={memory.room}
            aria-valuenow={memory.used}
            data-full={share > NEARLY_FULL || undefined}
          >
            <span
              style={{
                width: `${Math.max(2, Math.round(share * 100))}%`,
                ...(agent ? { '--kn-mem-agent': agent.style.color } : {}),
              }}
            />
          </div>
          <p className="kn-muted">
            {memory.used.toLocaleString('en-US')} of {memory.room.toLocaleString('en-US')}{' '}
            characters read in every chat
          </p>
        </>
      )}
      {out.length > 0 && (
        <ul className="kn-mem-out" aria-label={`Notes ${name} doesn’t get`}>
          {out.map((note) => (
            <li key={note.path}>
              {onOpenPath ? (
                <button
                  type="button"
                  className="kn-link-button"
                  onClick={() => onOpenPath(note.path)}
                >
                  {note.called}
                </button>
              ) : (
                <b>{note.called}</b>
              )}{' '}
              {note.why}, so {name} doesn’t get it.
            </li>
          ))}
        </ul>
      )}
      {unlisted > 0 && (
        <p className="kn-muted">
          {name} doesn’t see the names of{' '}
          {unlisted === 1 ? 'one more note' : `${unlisted} more notes`}, because the list is full.
          It hears how many there are and can search them.
        </p>
      )}
      <MemoryGone name={name} gone={memory.gone} />
      {memory.waiting > 0 && (
        <p className="kn-muted" role="status">
          {memory.waiting === 1 ? 'One fact' : `${memory.waiting} facts`} from before still wait to
          be written into notes here.
        </p>
      )}
    </>
  )
}
