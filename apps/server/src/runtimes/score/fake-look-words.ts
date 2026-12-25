import { OPENING_SYSTEM } from '../../domain/looking/opening.ts'
import { NOBODY_HERE } from '../../domain/looking/prompt.ts'
import { resultsOf, type FakeToolReply } from './fake-tools.ts'
import { modelName } from './tools/names.ts'
import type { ModelRequest } from './types.ts'

// The made-up main agent while it looks around (RT.U5-1, step C). It reads the list of tasks and then suggests something about
// the first four that it was told of: to give one away, to make another, to write a note and to answer in its chat.

const LOOKED = /^- (\S+) · (.*?) · (?:\S+) · (?:\S+) · changed /gm

/** Null unless nobody watches this turn. */
export function lookReply(input: string, request: ModelRequest): FakeToolReply | null {
  if (request.system === OPENING_SYSTEM) {
    const waits = /^Waiting for the person: (\d+)$/m.exec(input)?.[1]
    return { say: waits === '1' ? '1 thing waits for you.' : `${waits} things wait for you.` }
  }
  if (!request.system.includes(NOBODY_HERE)) return null
  const list = modelName('tasks.list')
  if (resultsOf(request).length === 0 && request.tools.some(({ name }) => name === list))
    return { call: [{ name: list, args: {} }] }
  const agent = /^Agents that take work:\n- (\S+)/m.exec(input)?.[1]
  const room = Number(/There is room for (\d+) more/.exec(input)?.[1] ?? 0)
  const actions = [
    (title: string) => ({ do: 'give', agent, title: `Go on with ${title}`, text: `Look at “${title}” and say what is missing.` }), // prettier-ignore
    (title: string) => ({ do: 'task', title: `Follow up on ${title}`, text: `Ask how “${title}” stands.` }), // prettier-ignore
    (title: string) => ({ do: 'note', title: `About ${title}`, text: `What is known about “${title}”.` }), // prettier-ignore
    (title: string) => ({ do: 'answer', text: `How does “${title}” stand?` }),
  ]
  const suggestions = [...input.matchAll(LOOKED)].slice(0, Math.min(4, room)).map((found, i) => ({
    title: `Have a look at ${found[2]!}`,
    why: 'It hasn’t moved for a while.',
    source: { kind: 'task', id: found[1] },
    action: actions[i]!(found[2]!),
  }))
  return { say: JSON.stringify({ suggestions }) }
}
