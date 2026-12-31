import type { AgentMemory, MemorySuggestion } from '@score/contract'
import { knowledgeFailure, UnsavedDraftError } from '../knowledge-queries.ts'
import { GitLine } from './MemoryDialogs.tsx'
import { useKept, useMemoryFolderActions } from './memory-queries.ts'

const WORDS: Record<MemorySuggestion['kind'], { asks: string; yes: string; no: string }> = {
  add: { asks: 'wants to remember', yes: 'Remember it', no: 'Drop it' },
  forget: { asks: 'wants to forget', yes: 'Forget it', no: 'Keep it' },
  summary: { asks: 'wrote a summary', yes: 'Keep it', no: 'Drop it' },
}

/**
 * What an agent wants to change in its memory where the person decides: words from outside may have reached it, or the line is the
 * person's. It is in no prompt until the person takes it.
 */
export function MemorySuggestions({
  name,
  memory,
  before,
  onChanged,
}: {
  name: string
  memory: AgentMemory
  /** Saves the open note first; false when that failed. */
  before?: (() => Promise<boolean>) | undefined
  onChanged?: (() => void) | undefined
}) {
  const { answer } = useMemoryFolderActions()
  if (memory.suggestions.length === 0) return null
  async function decide(id: string, accept: boolean) {
    if (accept && before && !(await before())) throw new UnsavedDraftError()
    await answer.mutateAsync({ agentId: memory.agentId, id, accept })
    if (accept) onChanged?.()
  }
  return (
    <section className="kn-mem-asks" data-protected="block" aria-label={`${name} suggests`}>
      <p>
        <b>{name} asks you first.</b> Words from outside may have reached it, from the web, mail,
        events or a command that Score can’t follow, or it wants to take out a line of yours. Check
        that this is what you want kept.
      </p>
      <ul>
        {memory.suggestions.map((item) => (
          <Ask
            key={item.id}
            name={name}
            item={item}
            path={memory.notes.find((note) => note.name === item.note)?.path ?? null}
            busy={answer.isPending}
            error={answer.isError && answer.variables.id === item.id ? answer.error : null}
            onAnswer={(accept) => void decide(item.id, accept).catch(() => undefined)}
          />
        ))}
      </ul>
    </section>
  )
}

function Ask({
  name,
  item,
  path,
  busy,
  error,
  onAnswer,
}: {
  name: string
  item: MemorySuggestion
  /** The note it is about, if there is one. */
  path: string | null
  busy: boolean
  error: unknown
  onAnswer: (accept: boolean) => void
}) {
  const words = WORDS[item.kind]
  // Forgetting is for good, so it is asked with what Git has, like the person's own.
  const forgets = item.kind === 'forget' ? path : null
  const kept = useKept(forgets)
  const about = `${item.text.slice(0, 40)}${item.text.length > 40 ? '…' : ''}`
  return (
    <li>
      <p>
        {name} {words.asks}
        {item.kind !== 'summary' && <> in “{item.note}”</>}
        {item.chat && <>, from the chat “{item.chat.name}”</>}
      </p>
      <blockquote tabIndex={0}>{item.text}</blockquote>
      {forgets !== null && <GitLine kept={kept} />}
      {error !== null && <p role="alert">{knowledgeFailure(error, 'save that')}</p>}
      <div className="kn-actions">
        <button
          type="button"
          className="kn-primary"
          disabled={busy || (forgets !== null && kept.isPending)}
          aria-label={`${words.yes}: ${about}`}
          onClick={() => onAnswer(true)}
        >
          {words.yes}
        </button>
        <button
          type="button"
          disabled={busy}
          aria-label={`${words.no}: ${about}`}
          onClick={() => onAnswer(false)}
        >
          {words.no}
        </button>
      </div>
    </li>
  )
}
