import type { WorkAgentState, WorkStep } from '@score/contract'
import type { Step } from './step-list.ts'

// What a list looks like once it is known how its turn stands (decision 260). What the agent said is never changed for it.

export interface Ended {
  status: string
  /** The person pressed Stop. */
  stopped: boolean
  /** Its piece of work goes on: other turns of it wait or work, or the round of its goal does. */
  goesOn: boolean
  /** Some step isn't done. */
  open: boolean
}

export function stateOf({ status, stopped, goesOn, open }: Ended): WorkAgentState {
  if (stopped || status === 'cancelled') return 'stopped'
  if (status === 'interrupted') return 'restarted'
  if (status === 'failed') return 'failed'
  return goesOn && open ? 'waits' : 'done'
}

/** Done is only what the agent said is done. */
export function shownStep(step: Step, state: WorkAgentState): WorkStep {
  if (step.state === 'done') return step
  if (state === 'works' || state === 'asks') return step
  // Between two turns nothing is being done.
  return { ...step, state: state === 'waits' ? 'to_do' : 'left' }
}

/** Of a long list: what is being done, what comes next, and what was done last. */
const OPEN = 20
const DONE = 20
export function shortList(steps: readonly WorkStep[]): WorkStep[] {
  const isOpen = ({ state }: WorkStep) => state === 'to_do' || state === 'left'
  const next = steps.filter(isOpen)
  // One that was begun before the others, as it stands first under "Left open".
  const begun = next.filter(({ startedAt }) => startedAt !== null)
  const done = steps
    .filter(({ state }) => state === 'done')
    .sort((a, b) => (a.doneAt! < b.doneAt! ? -1 : a.doneAt! > b.doneAt! ? 1 : 0))
  const kept = new Set([
    ...steps.filter(({ state }) => state === 'doing').slice(0, OPEN),
    ...[...begun, ...next.filter((step) => !begun.includes(step))].slice(0, OPEN),
    ...done.slice(-DONE),
  ])
  return steps.filter((step) => kept.has(step))
}
