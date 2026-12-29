import type { GoalPauseReason } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { isCodingId } from '../../../engines/engine-of.ts'
import type { DomainEventDraft } from '../../../hub/ingest.ts'
import { TOO_FAST } from '../../../runtimes/coding/launch-pace.ts'
import { LOST_ANSWER } from '../../../runtimes/coding/outcome-info.ts'
import { endPart, givePart, pauseGoal, pauseInCircle, setPart, tickLine } from '../door.ts'
import { lineViews } from '../lines.ts'
import { agentsOf, type KnownAgents } from '../orders.ts'
import { goalEvent, goalRow, isOpenPart, newestOrders, ordersInForce, partsOfRound, type GoalRow, type PartRow } from '../store.ts' // prettier-ignore
import { quote } from '../../exchanges/agent-quote.ts'
import { nameOf } from '../../plain-names.ts'
import { brakeOf, weigh } from './brake.ts'
import { isFar, usedUp } from './limit.ts'
import {
  fitsLastRound,
  gives,
  isLast,
  openNames,
  openWork,
  roundIsFull,
  textOf,
  workSoFar,
  type Giving,
} from './open-work.ts'
import { replacePart, takesOver } from './round-end.ts'
import { addStep, lastStepOf, giveWordsBack, noteChange, noteLimit, noteOpen, noteTrouble, runOfStep, stepBefore, stepRead, takeWords, wordsLeft, workOfGoal, type StepRow } from './store.ts' // prettier-ignore
import { askedInput, backInput, goOnInput, LOOK_NOW, LOST_NOW, partInput, readSaid, REFUSED, refusedInput, resultOf, short, toldInput, troubleInput, type Said } from './words.ts' // prettier-ignore

// What follows from a turn that has ended (decision 241), in one write: which files changed, which lines were seen, who gets the next
// turn. Parts are worked on like a stack: the agent that gave one goes on when it has come back. No open step afterwards means
// that the round is over.

export const TIMED_OUT = /^Stopped after \d+ minutes$/

const wordsOf = (action: Giving) => short(textOf(action), 160)
const nameIn = (known: KnownAgents, id: string) =>
  known.find(({ agentId }) => agentId === id)?.name ?? id

const ResultSchema = z.object({ id: z.string(), agent_id: z.string(), state: z.string(), result: z.string().nullable() }) // prettier-ignore

export interface Ended {
  step: StepRow
  /** The files after it. */
  tree: string
  /** The newest commit after it. */
  head: string | null
  /** Why nothing can be committed as its copy is now. */
  trouble: string | null
  /** The person hears of it at once. */
  isGrave: boolean
  /** Why it didn't complete, in the program's or Score's words. */
  why: string | null
}

/** Whatever it was and whatever comes next: nothing is given again for ever. */
export function readStep(
  sqlite: DatabaseSync,
  goalId: string,
  ended: Ended,
  now: string,
): DomainEventDraft[] {
  weigh(sqlite, ended, now)
  const events = readEnd(sqlite, goalId, ended, now)
  const goal = goalRow(sqlite, goalId)
  if (goal.state !== 'running') return events
  const { agent_id: id } = ended.step
  const note = brakeOf(sqlite, goal, { id, name: nameOf(sqlite, id) })
  return note === null
    ? events
    : [...events, ...pauseGoal(sqlite, goalId, { reason: 'brake', note }, now)]
}

function readEnd(
  sqlite: DatabaseSync,
  goalId: string,
  { step, tree, trouble, isGrave, why }: Ended,
  now: string,
): DomainEventDraft[] {
  const known = agentsOf(sqlite, goalId)
  const goal = goalRow(sqlite, goalId)
  const part = partsOfRound(sqlite, goalId, goal.round).find(({ id }) => id === step.part_id)
  if (!part || !isOpenPart(part)) {
    stepRead(sqlite, step.n)
    return []
  }
  if (step.tree !== tree) noteChange(sqlite, goal, part.id, tree, now)
  const events: DomainEventDraft[] = [...endOwn(sqlite, goal, part, now)]
  if (!known.some(({ agentId }) => agentId === part.agent_id))
    return [...events, ...withoutAgent(sqlite, goal, step, part, known, now)]
  const again = (input: string) =>
    addStep(sqlite, { goalId, partId: part.id, agentId: part.agent_id, input }, now)
  const name = nameIn(known, part.agent_id)
  const pause = (reason: Exclude<GoalPauseReason, 'you'>, note: string | null) =>
    events.push(...pauseGoal(sqlite, goalId, { reason, note }, now))

  /** Its turns are used up: what would come next goes into the next round, or onto the end of the goal. */
  const isFull = roundIsFull(sqlite, goal)
  const last = isLast(sqlite, goal, now)
  const later = (...open: Open[]) => events.push(...carry(sqlite, goal, open, now))

  // Whatever comes next may need the app, so all of it waits.
  const noMemory = workOfGoal(sqlite, goalId)?.wait_memory != null
  if (noMemory) {
    noteLimit(sqlite, goalId, now, true)
    events.push(goalEvent(goal))
  }
  if (step.status !== 'completed' || step.halted === 1) {
    stepRead(sqlite, step.n)
    const cut = why !== null && TIMED_OUT.test(why)
    const used = usedUp(sqlite, { turnId: step.turn_id, agentId: step.agent_id, why }, now)
    const lost = step.halted === 1 || used ? null : lostAnswer(sqlite, step, why)
    again(
      goOnInput(
        takeWords(sqlite, goalId, now),
        cut ? 'Your turn was cut after its time. Look at what is there, then go on with your part.' : lost ? LOST_NOW : undefined, // prettier-ignore
        step.input,
      ),
    )
    if (step.halted === 1 || cut || lost === 'again') return events
    // Score itself was being stopped.
    if (step.status === 'interrupted') pause('restart', null)
    else if (step.status === 'cancelled') pause('step', `You stopped ${name}.`)
    else if (why?.startsWith(TOO_FAST)) noteLimit(sqlite, goalId, now, true)
    else if (used) {
      const far = used.until !== null && isFar(used.until, now)
      noteLimit(sqlite, goalId, far ? null : used.until)
      const wants = newestOrders(sqlite, goalId).orders.goOnAfterReset
      // Told as a change, for the strip says how long.
      if (wants && used.until !== null && !far) events.push(goalEvent(goal))
      else
        pause(
          'limit',
          far
            ? `${name}’s program says that it resets only on ${used.until!.slice(0, 10)}. Score doesn’t wait that long. Go on when you want to try again.`
            : wants
              ? `${name}’s program didn’t say when it resets, so Score can’t tell when to go on.`
              : null,
        )
    } else if (lost === 'twice')
      pause('step', `${name} worked to the end twice, but Score couldn’t use the answer: ${short(LOST_ANSWER.exec(why!)![1]!)}`) // prettier-ignore
    else pause('step', `${name} didn’t finish${why ? `: ${short(why)}` : '.'}`)
  } else if (trouble !== null) {
    // Its agent puts it right; when that didn't help, the person is asked, and "Go on" lets the agent try again.
    stepRead(sqlite, step.n)
    const told = workOfGoal(sqlite, goalId)?.trouble_told === 1
    noteTrouble(sqlite, goalId, true)
    // The end of the goal says what the trouble is by itself.
    if (isFull) later({ text: `${trouble} Put that right first.`, name: null })
    else again(troubleInput(takeWords(sqlite, goalId, now), trouble))
    if (isFull && last) return events
    if (isGrave) pause('problem', `${trouble} When you go on, ${name} is told to put that right. You can also end the goal or start clean.`) // prettier-ignore
    else if (told)
      pause('problem', `${trouble} ${name} didn’t put it right. Put it right yourself or write below what to do, then go on. You can also end the goal: a new one begins in a clean copy, and what is here stays on a branch of its own.`) // prettier-ignore
  } else {
    const reply = step.reply ?? ''
    const said = readSaid(reply, workOfGoal(sqlite, goalId)?.word ?? '')
    noteTrouble(sqlite, goalId, false)
    events.push(...tick(sqlite, goalId, part, said.seen, tree, now))
    if (said.ask !== '') {
      stepRead(sqlite, step.n)
      if (isFull)
        later({
          text: `${name} asked the person: “${said.ask}” Their answer stands below. If there is none, do it without what was asked for.`,
          name: `${name}’s question to you “${short(said.ask, 80)}”`,
        })
      else again(askedInput(said.ask))
      // Nobody is left who could read the answer.
      if (isFull && last) return events
      pause('asks', `${name} asks: ${said.ask}`)
      return events
    }
    const actions = step.actions ?? []
    const wanted = actions.filter(gives)
    if (isFull && wanted.length > 0) {
      stepRead(sqlite, step.n)
      later(
        ...wanted.map((one) => ({
          text: `${name} wanted to give this to ${nameIn(known, one.to)}, but the round had no turns left.\n\n${quote(name, textOf(one))}`,
          name: `a part for ${nameIn(known, one.to)} “${short(textOf(one), 80)}”`,
        })),
      )
      return events
    }
    if (wanted.length > 0 && !fitsLastRound(sqlite, goal, part, wanted.length, now)) {
      stepRead(sqlite, step.n)
      again(refusedInput([REFUSED.last_turns]))
      return events
    }
    // All of them, or none: a part that nobody comes back to would keep the round open for ever.
    for (const { to } of wanted) {
      const circle = pauseInCircle(sqlite, goalId, { from: part.id, to }, now)
      if (!circle) continue
      stepRead(sqlite, step.n)
      again(goOnInput([]))
      return [...events, ...circle]
    }
    const refused: string[] = []
    // In the order of what was wanted; empty: refused.
    const given = wanted.map((action) => {
      const made = givePart(sqlite, goalId, { from: part.id, to: action.to, words: wordsOf(action) }, now) // prettier-ignore
      events.push(...made.events)
      if (made.partId === null) refused.push(REFUSED[made.refused as keyof typeof REFUSED])
      return made.partId ?? ''
    })
    stepRead(sqlite, step.n, given)
    if (given.some(Boolean)) events.push(...next(sqlite, goal, part, known, now))
    else if (refused.length > 0) again(refusedInput(refused))
    // Its part isn't over: it couldn't look.
    else if (noMemory) again(goOnInput(takeWords(sqlite, goalId, now), LOOK_NOW, step.input))
    // Only the agent who starts hears the person at the end; a part that comes back has its giver.
    else if (part.parent_id === null && !isFull && wordsLeft(sqlite, goalId).length > 0)
      again(toldInput(takeWords(sqlite, goalId, now)))
    else events.push(...partIsOver(sqlite, goal, part, resultOf(reply, actions[0]), known, now))
  }
  return events
}

/**
 * Its program worked to its own end and only its answer couldn't be used: such a step is given once more by itself, so that a night doesn't
 * stand still (decision 255). Never while something of it may still run, and never twice in a row.
 */
function lostAnswer(sqlite: DatabaseSync, step: StepRow, why: string | null) {
  if (why === null || step.turn_id === null || !LOST_ANSWER.test(why)) return null
  if (runOfStep(sqlite, step.turn_id)?.isGone !== true) return null
  const before = stepBefore(sqlite, step)
  const wasLost =
    before?.status === 'failed' &&
    before.turn_id !== null &&
    LOST_ANSWER.test(runOfStep(sqlite, before.turn_id)?.why ?? '')
  return wasLost ? 'twice' : 'again'
}

/** What is open: for the agent who goes on with it, and for the person when nobody does (null: the end says it anyway). */
interface Open {
  text: string
  name: string | null
}
/** The round ends here though something of it is open: that is told at the beginning of the next one, or at the end of the goal. */
function carry(sqlite: DatabaseSync, goal: GoalRow, more: Open[], now: string) {
  // Another agent begins the next one: then it hears all of this one, and what the person wrote in it.
  const isNew = takesOver(sqlite, goal)
  if (isNew && !isLast(sqlite, goal, now)) giveWordsBack(sqlite, goal)
  const open = isNew ? workSoFar(sqlite, goal) : openWork(sqlite, goal)
  noteOpen(sqlite, goal.id, {
    round: goal.round + 1,
    text: [...open, ...more.map(({ text }) => text)],
    names: [...openNames(sqlite, goal), ...more.flatMap(({ name }) => name ?? [])],
  })
  const { commit_id: commit } = goalRow(sqlite, goal.id)
  return partsOfRound(sqlite, goal.id, goal.round)
    .filter(isOpenPart)
    .reverse()
    .flatMap(({ id, changed }) =>
      endPart(
        sqlite,
        goal.id,
        id,
        {
          state: lastStepOf(sqlite, id) ? 'done' : 'stopped',
          ...{ result: null, commit: changed === 1 ? commit : null, found: false },
        },
        now,
      ),
    )
}

/** It has left the team, or its goal's room, while it had a part: who gave the part goes on without it. */
export function withoutAgent(
  sqlite: DatabaseSync,
  goal: GoalRow,
  step: StepRow,
  part: PartRow,
  known: KnownAgents,
  now: string,
): DomainEventDraft[] {
  stepRead(sqlite, step.n)
  if (part.parent_id === null && takesOver(sqlite, goal))
    return roundIsFull(sqlite, goal) ? carry(sqlite, goal, [], now) : replacePart(sqlite, goal, now)
  const isOut = goal.gone.some(({ agentId, from }) => agentId === part.agent_id && from === 'room')
  const result = isOut ? 'It left the room.' : 'It was removed from the team.'
  const events = endPart(sqlite, goal.id, part.id, { state: 'failed', result, commit: null, found: false }, now) // prettier-ignore
  const parent = partsOfRound(sqlite, goal.id, goal.round).find(({ id }) => id === part.parent_id)
  return parent ? [...events, ...next(sqlite, goal, parent, known, now)] : events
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
  seen: Said['seen'],
  tree: string,
  now: string,
): DomainEventDraft[] {
  if (workOfGoal(sqlite, goalId)?.root != null && !isCodingId(sqlite, part.agent_id)) return []
  const { orders } = ordersInForce(sqlite, goalRow(sqlite, goalId))
  const lines = new Set(orders.doneWhen.flatMap(({ id, kind }) => (kind === 'see' ? [id] : [])))
  // Twice in one reply: a doubt, and a doubt meets no line. So nobody makes something new out of nothing either.
  const once = new Map<string, Said['seen'][number]>()
  for (const one of seen) if (once.get(one.line)?.met !== false) once.set(one.line, one)
  return [...once.values()]
    .filter(({ line }) => lines.has(line))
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
  const wanted = (gave.actions ?? []).filter(gives)
  const given = gave.given.flatMap((id, n) => {
    const one = parts.find((part) => part.id === id)
    return one ? [{ ...one, action: wanted[n]! }] : []
  })
  if (roundIsFull(sqlite, goal)) return carry(sqlite, goal, [], now)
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
  const { orders } = inForce
  const work = workOfGoal(sqlite, goal.id)
  const input = partInput(
    { from: nameIn(known, parent.agent_id), action: waiting.action },
    {
      ...{
        goal: orders.text,
        askFirst: orders.askFirst,
        lines: lineViews(sqlite, fresh, inForce, known),
      },
      ...{
        words: takeWords(sqlite, goal.id, now),
        copy: work?.root != null,
        word: work?.word ?? '',
      },
    },
  )
  addStep(sqlite, { goalId: goal.id, partId: waiting.id, agentId: waiting.agent_id, input }, now)
  return [
    ...setPart(sqlite, goal.id, parent.id, { state: 'waits', waitsFor: waiting.agent_id }),
    ...setPart(sqlite, goal.id, waiting.id, { state: 'working' }),
  ]
}
