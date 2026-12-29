import { WORK_STEPS_MOST } from '@score/contract'
import { z } from 'zod'

// The to-do list of one turn, from what the agent's program says of it (decision 260). Only the agent makes a step done: what a turn that
// ended left open is told by whoever reads the list, never here.

const StepSchema = z.object({
  ...{ id: z.string(), text: z.string(), state: z.enum(['to_do', 'doing', 'done']) },
  ...{ startedAt: z.string().nullable(), doneAt: z.string().nullable() },
})
export type Step = z.infer<typeof StepSchema>
export const KeptListSchema = z.object({
  steps: z.array(StepSchema),
  /** Beyond what is kept. */
  ...{ leftDone: z.int(), leftOpen: z.int() },
  changedAt: z.string().nullable(),
  /** The agent wrote it into its answer, for want of a tool. */
  inAnswer: z.boolean().default(false),
})
export type KeptList = z.infer<typeof KeptListSchema>
export type Said = Pick<Step, 'text' | 'state'>

/** What the same agent's last turn here left. `otherRound`: of a goal, so what was done then isn't this round's. */
export interface Before {
  steps: readonly Step[]
  otherRound: boolean
}

const isDone = ({ state }: Pick<Step, 'state'>) => state === 'done'
const isOver = (steps: readonly Step[]) => steps.every(isDone)

function turned(step: Step, to: Step['state'], at: string): Step {
  if (step.state === to) return step
  if (to === 'done') return { ...step, state: to, doneAt: at }
  return { ...step, state: to, startedAt: to === 'doing' ? at : null, doneAt: null }
}

const wordsOf = (steps: readonly Pick<Step, 'text'>[]) =>
  steps
    .map(({ text }) => text)
    .sort()
    .join('\n')

export class StepList {
  private steps: Step[] = []
  private leftDone = 0
  private leftOpen = 0
  private changedAt: string | null = null
  inAnswer = false
  private before: readonly Step[]
  private readonly otherRound: boolean
  /** Steps that were done in an earlier round: a list that is written whole goes on naming them. */
  private readonly doneThen: Set<string>
  private last = 0

  constructor(before: Before | null = null) {
    this.before = before?.steps ?? []
    this.otherRound = before?.otherRound ?? false
    this.doneThen = new Set(
      this.otherRound ? this.before.filter(isDone).map(({ text }) => text) : [],
    )
    for (const { id } of this.before) this.last = Math.max(this.last, Number(/^s(\d+)$/.exec(id)?.[1] ?? 0)) // prettier-ignore
  }

  value(): KeptList {
    const { steps, leftDone, leftOpen, changedAt, inAnswer } = this
    return { steps: [...steps], leftDone, leftOpen, changedAt, inAnswer }
  }

  /**
   * The list as the program wrote it anew. `marked`: it also says which step is the current one; without that it is the first open one.
   * Each of these says whether something changed.
   */
  whole(said: readonly Said[], marked: boolean, at: string): boolean {
    const list = said.filter(({ text, state }) => {
      if (state === 'done') return !this.doneThen.has(text)
      this.doneThen.delete(text)
      return true
    })
    // Taken away once all of it was done: a finished list stays until the next one.
    if (list.length === 0 && isOver(this.steps)) return false
    const was = this.steps.length > 0 ? this.steps : isOver(this.before) ? [] : this.before
    const known = new Map<string, Step[]>()
    for (const step of was) known.set(step.text, [...(known.get(step.text) ?? []), step])
    let current = !marked
    const steps = list.map(({ text, state }) => {
      const is = state === 'to_do' && current ? 'doing' : state
      if (state !== 'done') current = false
      const step = known.get(text)?.shift()
      return turned(step ?? this.fresh(`s${++this.last}`, text), is, at)
    })
    const isNext = isOver(this.steps) && !steps.some((step) => this.steps.some(({ id }) => id === step.id)) // prettier-ignore
    if (isNext) this.changedAt = null
    else if (this.begun() && wordsOf(steps) !== wordsOf(this.steps)) this.changedAt = at
    const before = JSON.stringify(this.value())
    this.leftDone = this.leftOpen = 0
    this.put(steps)
    return JSON.stringify(this.value()) !== before
  }

  /** The program put one step on its list. */
  made(id: string, text: string, at: string): boolean {
    const known = this.steps.find((step) => step.id === id)
    // Told twice, or by an old number something else: that isn't done because the old one was.
    if (known) return known.text !== text && this.set(this.fresh(id, text))
    // By the same number as before: the program has begun a new list.
    const isNew = isOver(this.before) || this.before.some((step) => step.id === id)
    if (this.steps.length === 0 && !isNew) this.goOn()
    this.before = []
    if (this.begun()) this.changedAt = at
    this.put([...this.steps, this.fresh(id, text)])
    return true
  }

  /** `to` null: only its words are others. A step nobody knows changes nothing. */
  moved(id: string, to: Step['state'] | 'gone' | null, text: string | null, at: string): boolean {
    // The program goes on with the list of its last turn.
    const goesOn = this.steps.length === 0 && this.before.some((step) => step.id === id)
    if (goesOn) this.goOn(id)
    const step = this.steps.find((one) => one.id === id)
    if (!step) return false
    if (to === 'gone') {
      if (this.begun()) this.changedAt = at
      this.steps = this.steps.filter((one) => one !== step)
      return true
    }
    const named = text === null ? step : { ...step, text }
    return this.set(to === null ? named : turned(named, to, at)) || goesOn
  }

  private goOn(also?: string): void {
    this.steps = this.before.filter((step) => !this.otherRound || !isDone(step) || step.id === also)
    this.before = []
  }
  private readonly begun = () => this.steps.some(({ state }) => state !== 'to_do')
  private fresh(id: string, text: string): Step {
    return { id, text, state: 'to_do', startedAt: null, doneAt: null }
  }
  private set(step: Step): boolean {
    const at = this.steps.findIndex(({ id }) => id === step.id)
    const isSame = JSON.stringify(this.steps[at]) === JSON.stringify(step)
    this.steps = this.steps.with(at, step)
    return !isSame
  }
  /** Beyond the most the oldest done go first, and then the last of the open ones; both stay counted. */
  private put(steps: Step[]): void {
    let over = Math.max(0, steps.length - WORK_STEPS_MOST)
    const kept = steps.filter((step) => {
      if (over === 0 || !isDone(step)) return true
      over--
      this.leftDone++
      return false
    })
    this.leftOpen += Math.max(0, kept.length - WORK_STEPS_MOST)
    this.steps = kept.slice(0, WORK_STEPS_MOST)
  }
}
