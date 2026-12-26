import { BLOCK, FINISH } from '../../domain/score-tasks/opening.ts'
import { resultsOf, type FakeToolReply } from './fake-tools.ts'
import { modelName } from './tools/names.ts'
import type { ModelRequest } from './types.ts'

// A made-up model on a task of Score (RT.R5-7, RT.U5-6): `[fake:task finish]` says that the task is done, `partly` and `couldnt`
// that it isn't, `question` asks the person with two answers to pick from, and `block` says that it can't go on, by the task's
// own tools. For a card in a task there is `[fake:dangerous]`, for work that takes a while `[fake:slow]`.

const CALLS = {
  finish: { name: FINISH, args: { outcome: 'done', result: 'The work is done.' } },
  partly: { name: FINISH, args: { outcome: 'partly', result: 'The second page is missing.' } },
  couldnt: { name: FINISH, args: { outcome: 'couldnt', result: 'The file is not there.' } },
  question: {
    name: BLOCK,
    args: {
      reason: 'I have to know the color first.',
      question: 'Which color?',
      choices: ['Blue', 'Green'],
    },
  },
  block: { name: BLOCK, args: { reason: 'I need the plan.' } },
} as const

/** Null unless this is the last `[fake:…]` word: the input also quotes earlier messages. */
export function taskReply(input: string, request: ModelRequest): FakeToolReply | null {
  const last = [...input.matchAll(/\[fake:(?:task ([a-z]+)|[a-z-]+)\]/g)].at(-1)?.[1]
  if (last === undefined || !(last in CALLS)) return null
  const result = resultsOf(request).at(-1)
  if (result) return { say: result.ok ? 'I said how it ended.' : 'I could not say how it ended.' }
  const call = CALLS[last as keyof typeof CALLS]
  const name = modelName(call.name)
  if (!request.tools.some((tool) => tool.name === name))
    return { say: 'I am not working on a task here.' }
  return { call: [{ name, args: call.args }] }
}
