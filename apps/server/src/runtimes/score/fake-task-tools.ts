import { BLOCK, FINISH } from '../../domain/score-tasks/opening.ts'
import { resultsOf, type FakeToolReply } from './fake-tools.ts'
import { modelName } from './tools/names.ts'
import type { ModelRequest } from './types.ts'

// A made-up model on a task of Score (RT.R5-7): `[fake:task finish]` says that the task is done, `[fake:task block]` that it
// can't go on, by the task's own tools. For a card in a task there is `[fake:dangerous]`, for work that takes a while `[fake:slow]`.

/** Null unless this is the last `[fake:…]` word: the input also quotes earlier messages. */
export function taskReply(input: string, request: ModelRequest): FakeToolReply | null {
  const last = [...input.matchAll(/\[fake:(?:task (finish|block)|[a-z-]+)\]/g)].at(-1)?.[1]
  if (last === undefined) return null
  const result = resultsOf(request).at(-1)
  if (result) return { say: result.ok ? 'I said how it ended.' : 'I could not say how it ended.' }
  const name = modelName(last === 'finish' ? FINISH : BLOCK)
  if (!request.tools.some((tool) => tool.name === name))
    return { say: 'I am not working on a task here.' }
  const args = last === 'finish' ? { result: 'The work is done.' } : { reason: 'I need the plan.' }
  return { call: [{ name, args }] }
}
