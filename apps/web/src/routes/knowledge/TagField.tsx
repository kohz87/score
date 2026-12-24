import { knowledgeTag } from '@score/contract'
import { useId, useRef, useState } from 'react'
import { knowledgeFailure, useKnowledgeActions, useKnowledgeTree } from './knowledge-queries.ts'

/** The tags of a note: press one to find the others with it, × takes it away, Enter or a comma adds what was typed. */
export function TagField({
  path,
  tags,
  id,
  onTag,
}: {
  path: string
  tags: readonly string[]
  /** Of the input, for the label beside it. */
  id: string
  onTag?: ((tag: string) => void) | undefined
}) {
  const listId = useId()
  const errorId = useId()
  const input = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const { changeTags } = useKnowledgeActions()
  const tree = useKnowledgeTree()
  const known = [...new Set((tree.data?.notes ?? []).flatMap((note) => note.tags))]
    .filter((tag) => !tags.includes(tag))
    .sort((a, b) => a.localeCompare(b))

  function change(request: { add?: string[]; remove?: string[] }, typed = '') {
    setProblem(null)
    changeTags.mutate(
      { path, ...request },
      {
        onError: (error) => {
          setProblem(knowledgeFailure(error, 'change the tags'))
          // What was typed isn't lost with it.
          setText((now) => now || typed)
        },
      },
    )
  }
  function add(typed: string) {
    const parts = typed.split(',').filter((part) => part.trim() !== '')
    if (parts.length === 0) return setText('')
    const made = parts.map(knowledgeTag)
    if (made.includes(null))
      return setProblem('A tag needs a letter or a number, and at most 64 characters.')
    const fresh = made.filter((tag) => tag !== null && !tags.includes(tag)) as string[]
    setText('')
    setProblem(null)
    if (fresh.length > 0) change({ add: fresh }, typed)
  }

  return (
    <div className="kn-tags">
      {tags.map((tag) => (
        <span key={tag} className="kn-tag">
          <button
            type="button"
            aria-label={`Show the notes with #${tag}`}
            onClick={() => onTag?.(tag)}
          >
            #{tag}
          </button>
          <button
            type="button"
            className="kn-tag-off"
            aria-label={`Remove tag ${tag}`}
            onClick={() => {
              change({ remove: [tag] })
              // Its button goes; the field stays.
              input.current?.focus({ preventScroll: true })
            }}
          >
            ×
          </button>
        </span>
      ))}
      <input
        ref={input}
        id={id}
        list={listId}
        value={text}
        maxLength={200}
        placeholder="+ Add tag"
        autoComplete="off"
        enterKeyHint="done"
        aria-invalid={problem !== null}
        aria-describedby={problem ? errorId : undefined}
        onChange={(event) => {
          const next = event.target.value
          // A phone's keyboard sends no key for the comma.
          if (next.includes(',')) add(next)
          else setText(next)
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
          event.preventDefault()
          add(text)
        }}
      />
      <datalist id={listId}>
        {known.map((tag) => (
          <option key={tag} value={tag} />
        ))}
      </datalist>
      {problem && (
        <p id={errorId} role="alert">
          {problem}
        </p>
      )}
    </div>
  )
}
