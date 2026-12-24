import type { AgentMemory, MemorySuggestion } from '@score/contract'
import { knowledgeFailure, UnsavedDraftError } from '../knowledge-queries.ts'
import { useMemoryFolderActions } from './memory-queries.ts'

const WORDS: Record<MemorySuggestion['kind'], { asks: string; yes: string; no: string }> = {
  add: { asks: 'wants to remember', yes: 'Remember it', no: 'Drop it' },
  forget: { asks: 'wants to forget', yes: 'Forget it', no: 'Keep it' },
  summary: { asks: 'wrote a summary', yes: 'Keep it', no: 'Drop it' },
}

/**
 * What an agent wants to change in its memory after it read the web. The words may be those of a page, so they are in no prompt
 * until the person takes them.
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
        <b>{name} read the web before this.</b> Check that these are not the words of a page.
      </p>
      <ul>
        {memory.suggestions.map((item) => (
          <Ask
            key={item.id}
            name={name}
            item={item}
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
  busy,
  error,
  onAnswer,
}: {
  name: string
  item: MemorySuggestion
  busy: boolean
  error: unknown
  onAnswer: (accept: boolean) => void
}) {
  const words = WORDS[item.kind]
  const about = `${item.text.slice(0, 40)}${item.text.length > 40 ? '…' : ''}`
  return (
    <li>
      <p>
        {name} {words.asks}
        {item.kind !== 'summary' && <> in “{item.note}”</>}
        {item.chat && <>, from the chat “{item.chat.name}”</>}
      </p>
      <blockquote tabIndex={0}>{item.text}</blockquote>
      {error !== null && <p role="alert">{knowledgeFailure(error, 'save that')}</p>}
      <div className="kn-actions">
        <button
          type="button"
          className="kn-primary"
          disabled={busy}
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
