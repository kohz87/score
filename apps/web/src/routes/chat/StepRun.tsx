import type { AgentSummary, Message } from '@score/contract'
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { agentCan } from '../../bold/agent-page/engine-sections.ts'
import { BoxCount } from './BoxMark.tsx'
import { codeFolds, lineOfHit } from './code-fold.ts'
import { holdPlace } from './hold-place.ts'
import type { NameOf } from './hand-off-words.ts'
import type { ToolPart } from './message-item-types.ts'
import { isLists } from './own-lists.ts'
import { stepFolds } from './step-folds.ts'
import { currentStep, mayRun, runTrouble, startsOpen, stepEnd, type StepRun } from './step-model.ts'

/** From this many thoughts and steps on, the run can also be closed from under its last one. */
const FOOT_FROM = 3

/** The words of a search result are in a thought or a step: that one opens, with the run around it. */
function useHitInRun(message: Message, run: StepRun, keys: string[], nested: Nested) {
  const hit = useSyncExternalStore(codeFolds.subscribe, codeFolds.hit)
  useEffect(() => {
    if (hit?.messageId !== message.id) return
    const has = (text: string | null) => text !== null && lineOfHit(text, hit.snippet) !== null
    const inStep = (part: ToolPart) => has(part.args) || has(part.result)
    // The agent's own words come first: those stand in the open.
    if (message.parts.some((part) => part.kind === 'text' && has(part.text))) return
    for (const [at, index] of run.members.entries()) {
      const part = message.parts[index]!
      const key = keys[at]!
      const inner = part.kind === 'tool' ? nested(part).findIndex(inStep) : -1
      const own = part.kind === 'tool' ? inStep(part) : part.kind === 'thinking' && has(part.text)
      if (!own && inner < 0) continue
      stepFolds.setRun(keys, true)
      stepFolds.setStep(key, true, key)
      const place = own ? key : nestedKey(key, inner)
      if (!own) stepFolds.setStep(place, true, key)
      codeFolds.arrive(place, 0, false)
      return
    }
  }, [hit, keys, message, nested, run])
}

type Nested = (part: ToolPart) => ToolPart[]

/** The place of a sub-agent's call inside the step that started it. */
export const nestedKey = (key: string, index: number) => `${key}/${index}`

/**
 * An agent's consecutive work in a reply (RT.U1-37): one line that opens and closes its thoughts and steps. Closed, they
 * stay in the page, so that the browser's own search finds them and opens the run.
 */
export function StepRunView({
  message,
  run,
  keys,
  nested,
  name,
  color,
  agent,
  nameOf,
  children,
}: {
  message: Message
  run: StepRun
  /** `<message>/<part>` of each member. */
  keys: string[]
  nested: Nested
  name: string
  color: string
  agent: AgentSummary | undefined
  nameOf: NameOf
  children: ReactNode
}) {
  const kept = useSyncExternalStore(stepFolds.subscribe, () => stepFolds.run(keys))
  const members = run.members.map((index) => message.parts[index]!)
  // A thought alone is one line that opens already.
  const bare = members.length === 1 && run.steps === 0
  const open = bare || (kept ?? startsOpen(run))
  const body = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLButtonElement>(null)
  const id = useId()
  useHitInRun(message, run, keys, nested)

  useLayoutEffect(() => {
    // React writes `hidden` without its value, and without it the browser's search doesn't look inside.
    if (open) body.current?.removeAttribute('hidden')
    else body.current?.setAttribute('hidden', 'until-found')
  }, [open])
  useEffect(() => {
    const element = body.current
    const found = () => stepFolds.setRun(keys, true)
    element?.addEventListener('beforematch', found)
    return () => element?.removeEventListener('beforematch', found)
  }, [keys])

  const own = agent !== undefined && agentCan(agent, 'ownProviders')
  const steps = members.filter((part) => part.kind === 'tool')
  const trouble = runTrouble(steps.map((part) => stepEnd(part, mayRun(message), own)))
  const thoughts = members.filter((part) => part.kind === 'thinking' && !isLists(part))
  const [count, noun] = run.steps > 0 ? [run.steps, 'step'] : [thoughts.length, 'thought']
  const now = !open && run.working ? currentStep(message.parts, run, nameOf) : null

  const inner = members.flatMap((part, at) =>
    part.kind === 'tool'
      ? [keys[at]!, ...nested(part).map((_, index) => nestedKey(keys[at]!, index))]
      : [],
  )
  const allOpen = useSyncExternalStore(stepFolds.subscribe, () => inner.every(stepFolds.step))

  return (
    // Not announced: it sits in the reply's live region and changes with every step. The line under the reply says
    // that the agent works.
    <section className={`chat-run${bare ? ' chat-run--bare' : ''}`} aria-live="off">
      {!bare && (
        <button
          ref={head}
          type="button"
          className="chat-step-head"
          aria-expanded={open}
          aria-controls={id}
          onClick={(event) => holdPlace(event.currentTarget, () => stepFolds.setRun(keys, !open))}
        >
          <span className="chat-run-says">
            <b style={{ color }}>{name}</b>{' '}
            {run.working ? (
              <>
                <span className="chat-step-spin" aria-hidden /> working
              </>
            ) : (
              'done'
            )}
            {` · ${count}${run.cut ? '+' : ''} ${noun}${count === 1 && !run.cut ? '' : 's'}`}
            {trouble && <span className="chat-run-trouble">{` · ${trouble}`}</span>}
          </span>
          {now && <span className="chat-run-now"> {now}</span>}
          {!open && <BoxCount steps={steps} />}
          <span className="chat-step-chevron" aria-hidden />
        </button>
      )}
      <div
        ref={body}
        id={id}
        className="chat-run-body"
        onFocus={() => stepFolds.hold(keys)}
        onClick={() => stepFolds.hold(keys)}
      >
        {children}
        {members.length >= FOOT_FROM && (
          <div className="chat-run-foot">
            <button
              type="button"
              onClick={(event) => {
                holdPlace(event.currentTarget, () => stepFolds.setRun(keys, false), head.current!)
                head.current?.focus({ preventScroll: true })
              }}
            >
              Hide {noun}s
            </button>
            {run.steps >= FOOT_FROM && (
              <button
                type="button"
                onClick={(event) =>
                  holdPlace(event.currentTarget, () => stepFolds.setSteps(inner, !allOpen))
                }
              >
                {allOpen ? 'Collapse all' : 'Expand all'}
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
