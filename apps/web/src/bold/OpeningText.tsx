import type {
  AgentSummary,
  OpeningPart,
  TaskDetail,
  TaskOpening,
  TaskSummary,
} from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { agentDisplayName } from './bold-agents.ts'
import { unseen } from './code/code-words.ts'
import { readTask, taskDetailKey } from './room/task-queries.ts'
import './opening-text.css'

// All that an agent is told when the person presses Start (RT.U5-6, decision 230), wherever Start is offered: open the task's own
// text and what others left for it, each with whose it is, and under a quiet fold what Score itself says. The parts come typed from
// the server (`openingWords` joins them), and every one of them stands in one of the two places.

/** `task.updatedAt` is in the key: a changed task is read again, and only the version that was read can be started. */
export const useOpening = (task: TaskSummary, enabled = true) =>
  useQuery({
    queryKey: [...taskDetailKey(task.id), task.updatedAt],
    queryFn: ({ signal }) => readTask(task.id, signal),
    enabled,
    retry: false,
  })

/** In rows, on which everything in the box stands (opening-text.css), so that a fold cuts between two lines. */
const ROW = 21
const FOLDED = 8
/** Nobody presses a button for a line or two. */
const SPARE = 2

/** Only the drawn box knows how many lines its width makes of the text. */
function useLong(words: RefObject<HTMLDivElement | null>): boolean {
  const [long, setLong] = useState(false)
  useLayoutEffect(() => {
    const inside = words.current
    if (!inside) return
    const measure = () => setLong(inside.offsetHeight > (FOLDED + SPARE) * ROW)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const watcher = new ResizeObserver(measure)
    watcher.observe(inside)
    return () => watcher.disconnect()
  }, [words])
  return long
}

type Names = readonly AgentSummary[]
/** Whose words they are; null: the task's own. */
function fromWhom({ kind, by, task }: OpeningPart, agents: Names): string | null {
  const agent = agents.find(({ id }) => id === by)
  const name = agent ? agentDisplayName(agent) : by
  switch (kind) {
    case 'note':
      return ['From ' + task!.key, name, unseen(task!.title)].filter(Boolean).join(' · ')
    case 'comment':
      return by === 'you' ? 'You wrote' : `${name} wrote`
    case 'answer':
      return by === 'you' ? 'Your answer' : `Answer of ${name}`
    case 'earlier':
      return 'From an earlier try'
    case 'question':
      return 'Its question'
    case 'change':
      return 'What you want changed'
    default:
      return null
  }
}

function Words({
  parts,
  title,
  agents,
  box,
}: {
  parts: TaskOpening
  title: string
  agents: Names
  box: string
}) {
  const open = parts.filter(
    ({ kind, text }) => kind !== 'score' && (kind !== 'title' || text !== title),
  )
  const [whole, setWhole] = useState(false)
  const words = useRef<HTMLDivElement>(null)
  const long = useLong(words)
  return (
    <>
      {/* Also when it is only the title, which stands above. */}
      {parts.some(({ outside }) => outside) && (
        <span className="bold-opening-mark" data-protected="block">
          May hold words from outside
        </span>
      )}
      <div id={`${box}-words`} className={long && !whole ? 'is-folded' : undefined}>
        <div ref={words} className="bold-opening-words">
          {open.map((part, index) => {
            const from = fromWhom(part, agents)
            return (
              <div key={index}>
                {from && <span className="bold-opening-from">{from}</span>}
                {unseen(part.text)}
              </div>
            )
          })}
          {open.length === 0 && 'There is no more text than the title.'}
        </div>
      </div>
      {long && (
        <button
          type="button"
          className="btn sm ghost bold-opening-more"
          aria-expanded={whole}
          aria-controls={`${box}-words`}
          onClick={() => setWhole((open) => !open)}
        >
          {whole ? 'Show less' : 'Show all'}
        </button>
      )}
    </>
  )
}

export function OpeningText({
  detail,
  title,
  agents,
  label,
  failed,
  id,
  several = false,
}: {
  detail: ReturnType<typeof useOpening>
  /** The title as it stands above: it isn't said twice. */
  title: string
  agents: Names
  /** Whose text it is. */
  label: string
  /** What to do when it can't be read. */
  failed: string
  id?: string
  /** One of several on a card, which has Score's own words once for all of them (`ScoreWords`). */
  several?: boolean
}) {
  const own = useId()
  const box = id ?? own
  const parts = detail.data && partsOf(detail.data)
  return (
    <>
      <div
        className="bold-opening"
        data-protected="block"
        id={box}
        role="region"
        aria-label={label}
      >
        {parts ? (
          <Words {...{ box, agents, title, parts }} />
        ) : detail.isError ? (
          failed
        ) : (
          'Loading the text…'
        )}
      </div>
      {parts && !several && <ScoreWords openings={[{ key: '', parts }]} />}
    </>
  )
}

/** Hermes keeps no parts: there it is the task's text. */
export const partsOf = ({ body, opening }: Pick<TaskDetail, 'body' | 'opening'>): TaskOpening =>
  opening ??
  (body.trim()
    ? [{ kind: 'text', lead: '', text: body.trim(), quoted: false, outside: false }]
    : [])

/** What Score itself tells the agents, the same for nearly every task: once for a card, and folded. */
export function ScoreWords({ openings }: { openings: { key: string; parts: TaskOpening }[] }) {
  const own = new Set<string>()
  const shared = new Map<string, string[]>()
  for (const { key, parts } of openings)
    for (const { kind, lead, text } of parts) {
      // “This is task T-6.”
      if (kind === 'score' && lead) own.add(lead)
      const words = kind === 'score' ? text : lead
      if (words) shared.set(words, [...new Set([...(shared.get(words) ?? []), key])])
    }
  if (own.size + shared.size === 0) return null
  const marked = openings.some(({ parts }) => parts.some(({ quoted }) => quoted))
  return (
    <details className="bold-opening-score" data-protected="block">
      <summary>Score’s own instructions</summary>
      {own.size > 0 && <p>{[...own].join(' ')}</p>}
      {[...shared].map(([words, keys]) => (
        <p key={words}>
          {keys.length < openings.length && `For ${keys.join(', ')}: `}
          {unseen(words.trim())}
        </p>
      ))}
      {marked && <p>Each line that another agent wrote comes to it with “&gt;” in front.</p>}
    </details>
  )
}
