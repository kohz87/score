import { thingsOf } from './actions/next-ones.ts'
import type { GateAnswer } from './gate.ts'
import { isObject } from '../../net/mcp-json.ts'
import { runAllowed, type ToolDeps, type Yes } from './tool-run.ts'
import type { Allowed } from './tools/allowed.ts'
import type { ServerQuestion, ServerSaid } from './tools/server-question.ts'
import type { AskServer, AskedCall } from './tools/types.ts'

// Calls of one connector's tool that follow each other in a step, each about something else (RT.R3-31): sent one after another
// in their order. A call whose server asks the person something steps aside, so that the next one can go: when all are done or
// ask, one card holds what they ask. Nothing that may count on the first one goes before it is done.

interface Member {
  /** It is the one that may send now. */
  sends: boolean
  over: boolean
}
interface Waiter {
  member: Member
  allowed: Allowed
  question: ServerQuestion
  first: boolean
  over: AbortSignal
  resolve(said: ServerSaid): void
  reject(error: unknown): void
}

/** One at a time, in the order they came. */
function oneAtATime() {
  const queue: (() => void)[] = []
  let taken = false
  return {
    async take(member: Member): Promise<void> {
      if (taken) await new Promise<void>((resolve) => queue.push(resolve))
      taken = true
      member.sends = true
    },
    leave(member: Member): void {
      if (!member.sends) return
      member.sends = false
      const next = queue.shift()
      // Handed on without a gap that a newcomer could slip into.
      if (next) next()
      else taken = false
    },
  }
}

/** From `index` on: the calls of the same tool without another between them, and no two about the same thing. */
export function batchAt(calls: readonly AskedCall[], index: number): readonly AskedCall[] {
  const seen = new Set<string>()
  let end = index
  for (; end < calls.length && calls[end]!.name === calls[index]!.name; end += 1) {
    const { args } = calls[end]!
    const things = isObject(args) ? thingsOf(args) : null
    if (!things || things.ids.some((id) => seen.has(id))) break
    for (const id of things.ids) seen.add(id)
  }
  // Nobody knows what the first one is about: it goes alone.
  return calls.slice(index, Math.max(end, index + 1))
}

/** `starts`: what the gate said to each, for the moment it begins. */
export async function runBatch(
  calls: readonly AskedCall[],
  starts: readonly (() => GateAnswer)[],
  deps: ToolDeps,
  signal: AbortSignal,
): Promise<'done' | 'stopped'> {
  const { gate, results } = deps
  const turn = oneAtATime()
  const members = calls.map((): Member => ({ sends: false, over: false }))
  /** Neither done nor waiting for the person. */
  const going = new Set(members)
  let waiters: Waiter[] = []
  let stopped = false
  const errors: unknown[] = []

  const askTogether = async (all: readonly Waiter[]): Promise<void> => {
    const back = () => {
      for (const { member } of all) if (!member.over) going.add(member)
    }
    try {
      const said = await gate.server.ask(all, signal)
      back()
      all.forEach((waiter, at) => waiter.resolve(said[at]!))
    } catch (error) {
      back()
      for (const waiter of all) waiter.reject(error)
    }
  }
  const look = () => {
    if (going.size > 0 || waiters.length === 0) return
    const all = waiters
    waiters = []
    void askTogether(all)
  }

  const askFor =
    (member: Member, { allowed }: Yes): AskServer =>
    async ({ question, first, alone, over }) => {
      const asked = { allowed, question, first, over }
      const pressed = await gate.server.pressed(asked)
      if (pressed) return { answer: { action: 'accept', content: pressed }, why: null }
      // A program on this computer can't be asked anything else while it waits.
      if (alone) return (await gate.server.ask([asked], signal))[0]!
      try {
        return await new Promise<ServerSaid>((resolve, reject) => {
          waiters.push({ ...asked, member, resolve, reject })
          going.delete(member)
          turn.leave(member)
          look()
        })
      } finally {
        // Its call may have been cut off meanwhile.
        if (!member.over) await turn.take(member)
        if (member.over) turn.leave(member)
      }
    }

  await Promise.all(
    calls.map(async (call, at) => {
      const member = members[at]!
      await turn.take(member)
      try {
        if (stopped || errors.length > 0) return
        const answer = starts[at]!()
        if (answer.do === 'stopped') stopped = true
        else if (answer.do === 'run')
          await runAllowed(call, answer, deps, signal, askFor(member, answer))
        else {
          await gate.noted(call.requestId, 'error', { by: 'score', words: answer.text })
          await results.done(call, { state: 'error', text: answer.text })
        }
      } catch (error) {
        errors.push(error)
      } finally {
        member.over = true
        going.delete(member)
        turn.leave(member)
        look()
      }
    }),
  )
  if (errors.length > 0) throw errors[0]
  return stopped || signal.aborted ? 'stopped' : 'done'
}
