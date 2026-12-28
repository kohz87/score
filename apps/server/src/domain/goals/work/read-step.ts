import type { ExchangeAction } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { isCodingId } from '../../../engines/engine-of.ts'
import type { DomainEventDraft } from '../../../hub/ingest.ts'
import { endPart, givePart, pauseGoal, setPart, tickLine } from '../door.ts'
import { lineViews } from '../lines.ts'
import { goalAgents, type KnownAgents } from '../orders.ts'
import { goalRow, isOpenPart, ordersInForce, partsOfRound, type GoalRow, type PartRow } from '../store.ts' // prettier-ignore
import { addStep, lastStepOf, noteChange, stepRead, stepsOfRound, takeWords, wordsLeft, workOfGoal, type StepRow } from './store.ts' // prettier-ignore
import { backInput, goOnInput, partInput, readSaid, REFUSED, refusedInput, resultOf, short, toldInput } from './words.ts' // prettier-ignore

// What follows from a turn that has ended (decision 241), in one write: which files changed, which lines were seen, who gets the next
// turn. Parts are worked on like a stack: the agent that gave one goes on when it has come back. No open step afterwards means
// that the round is over.

/** A round of more turns than this gets nowhere, whoever works in it. */
export const MOST_STEPS = 60
export const TIMED_OUT = /^Stopped after \d+ minutes$/

type Giving = Extract<ExchangeAction, { action: 'ask' | 'review' | 'handoff' }>
const gives = (action: ExchangeAction): action is Giving =>
  action.action === 'ask' || action.action === 'review' || action.action === 'handoff'
const wordsOf = (action: Giving) =>
  short(action.action === 'ask' ? action.question : action.note, 160)
const nameIn = (known: KnownAgents, id: string) =>
  known.find(({ agentId }) => agentId === id)?.name ?? id

const ResultSchema = z.object({ id: z.string(), agent_id: z.string(), state: z.string(), result: z.string().nullable() }) // prettier-ignore

export interface Ended {
  step: StepRow
  /** The files after it. */
  tree: string
  /** Why it didn't complete, in the program's or Score's words. */
  why: string | null
}

export function readStep(
  sqlite: DatabaseSync,
  goalId: string,
  { step, tree, why }: Ended,
  now: string,
): DomainEventDraft[] {
  const known = goalAgents(sqlite)
  const goal = goalRow(sqlite, goalId)
  const part = partsOfRound(sqlite, goalId, goal.round).find(({ id }) => id === step.part_id)
  if (!part || !isOpenPart(part)) {
    stepRead(sqlite, step.n)
    return []
  }
  if (step.tree !== tree) noteChange(sqlite, goal, part.id, tree, now)
  const events: DomainEventDraft[] = [...endOwn(sqlite, goal, part, now)]
  const again = (input: string) =>
    addStep(sqlite, { goalId, partId: part.id, agentId: part.agent_id, input }, now)
  const name = nameIn(known, part.agent_id)
  const pause = (reason: 'asks' | 'brake' | 'restart', note: string | null) =>
    events.push(...pauseGoal(sqlite, goalId, { reason, note }, now))

  if (step.status !== 'completed' || step.halted === 1) {
    stepRead(sqlite, step.n)
    const cut = why !== null && TIMED_OUT.test(why)
    again(
      goOnInput(
        takeWords(sqlite, goalId, now),
        cut ? 'Your turn was cut after its time. Look at what is there, then go on with your part.' : undefined, // prettier-ignore
      ),
    )
    if (step.halted === 1 || cut) return events
    // Score itself was being stopped.
    if (step.status === 'interrupted') pause('restart', null)
    else if (step.status === 'cancelled') pause('asks', `You stopped ${name}.`)
    else pause('asks', `${name} didn’t finish${why ? `: ${short(why)}` : '.'}`)
  } else {
    const reply = step.reply ?? ''
    events.push(...tick(sqlite, goalId, part, reply, tree, now))
    const actions = step.actions ?? []
    const wanted = actions.filter(gives)
    const [given, refused]: [string[], string[]] = [[], []]
    let brake = false
    for (const action of wanted) {
      if (brake) break
      const made = givePart(sqlite, goalId, { from: part.id, to: action.to, words: wordsOf(action) }, now) // prettier-ignore
      events.push(...made.events)
      if (made.partId !== null) given.push(made.partId)
      else if (made.refused === 'brake') brake = true
      else refused.push(REFUSED[made.refused as keyof typeof REFUSED])
    }
    stepRead(sqlite, step.n, given)
    if (brake) again(goOnInput([]))
    else if (given.length > 0) events.push(...next(sqlite, goal, part, known, now))
    else if (refused.length > 0) again(refusedInput(refused))
    // Only the agent who starts hears the person at the end; a part that comes back has its giver.
    else if (part.parent_id === null && wordsLeft(sqlite, goalId).length > 0)
      again(toldInput(takeWords(sqlite, goalId, now)))
    else events.push(...partIsOver(sqlite, goal, part, resultOf(reply, actions[0]), known, now))
  }
  if (goalRow(sqlite, goalId).state === 'running' && stepsOfRound(sqlite, goal) > MOST_STEPS)
    pause('brake', `Round ${goal.round} has taken ${MOST_STEPS} turns.`)
  return events
}

/** Sub-agents end with the turn of their agent. */
export function endOwn(sqlite: DatabaseSync, goal: GoalRow, part: PartRow, now: string) {
  return partsOfRound(sqlite, goal.id, goal.round)
    .filter((own) => own.own === 1 && own.parent_id === part.id && isOpenPart(own))
    .flatMap((own) => endPart(sqlite, goal.id, own.id, { state: 'done', result: null, commit: null, found: false }, now)) // prettier-ignore
}

/** Only what the agent could look at: the card's own lines, and the files of the goal's copy. */
function tick(
  sqlite: DatabaseSync,
  goalId: string,
  part: PartRow,
  reply: string,
  tree: string,
  now: string,
): DomainEventDraft[] {
  if (workOfGoal(sqlite, goalId)?.root != null && !isCodingId(sqlite, part.agent_id)) return []
  const { orders } = ordersInForce(sqlite, goalRow(sqlite, goalId))
  const lines = new Set(orders.doneWhen.flatMap(({ id, kind }) => (kind === 'see' ? [id] : [])))
  return readSaid(reply)
    .seen.filter(({ line }) => lines.has(line))
    .flatMap(
      ({ line, met, note }) =>
        tickLine(sqlite, goalId, { lineId: line, by: part.id, met, commit: tree, note: note || null }, now).events, // prettier-ignore
    )
}

function partIsOver(
  sqlite: DatabaseSync,
  goal: GoalRow,
  part: PartRow,
  result: string,
  known: KnownAgents,
  now: string,
): DomainEventDraft[] {
  const { changed, tree } = z
    .object({ changed: z.int(), tree: z.string().nullable() })
    .parse(
      sqlite.prepare('SELECT changed, commit_id AS tree FROM goal_parts WHERE id = ?').get(part.id),
    )
  const commit = changed === 1 ? (goalRow(sqlite, goal.id).commit_id ?? tree) : null
  const events = endPart(sqlite, goal.id, part.id, { state: 'done', result: result.slice(0, 8000), commit, found: false }, now) // prettier-ignore
  if (part.parent_id === null) return events
  const parent = partsOfRound(sqlite, goal.id, goal.round).find(({ id }) => id === part.parent_id)!
  return [...events, ...next(sqlite, goal, parent, known, now)]
}

/** The next of the parts that `parent` gave, or its own turn with what came back. */
function next(
  sqlite: DatabaseSync,
  goal: GoalRow,
  parent: PartRow,
  known: KnownAgents,
  now: string,
): DomainEventDraft[] {
  const gave = lastStepOf(sqlite, parent.id)!
  const parts = partsOfRound(sqlite, goal.id, goal.round)
  const given = gave.given.map((id) => parts.find((one) => one.id === id)!)
  const waiting = given.find(isOpenPart)
  const fresh = goalRow(sqlite, goal.id)
  const inForce = ordersInForce(sqlite, fresh)
  if (!waiting) {
    const results = given.map(({ id }) =>
      ResultSchema.parse(sqlite.prepare('SELECT * FROM goal_parts WHERE id = ?').get(id)),
    )
    const input = backInput(
      results.map((one) => ({ ...one, name: nameIn(known, one.agent_id) })),
      takeWords(sqlite, goal.id, now),
    )
    addStep(sqlite, { goalId: goal.id, partId: parent.id, agentId: parent.agent_id, input }, now)
    return setPart(sqlite, goal.id, parent.id, { state: 'working' })
  }
  const action = (gave.actions ?? []).filter(gives).find(({ to }) => to === waiting.agent_id)!
  const input = partInput(
    { from: nameIn(known, parent.agent_id), action },
    {
      ...{ goal: inForce.orders.text, lines: lineViews(sqlite, fresh, inForce, known) },
      ...{
        words: takeWords(sqlite, goal.id, now),
        copy: workOfGoal(sqlite, goal.id)?.root != null,
      },
    },
  )
  addStep(sqlite, { goalId: goal.id, partId: waiting.id, agentId: waiting.agent_id, input }, now)
  return [
    ...setPart(sqlite, goal.id, parent.id, { state: 'waits', waitsFor: waiting.agent_id }),
    ...setPart(sqlite, goal.id, waiting.id, { state: 'working' }),
  ]
}
