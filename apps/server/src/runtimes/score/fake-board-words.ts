import { resultsOf, type FakeToolReply } from './fake-tools.ts'
import { modelName } from './tools/names.ts'
import type { ModelRequest } from './types.ts'

// What the made-up model of fake mode does with `[fake:draw]` (RT.U2-6): three connected cards on the board that the message names,
// as "Ask an agent to draw" writes it. The cards are the prototype's.

const CARDS = ['Watch errors for a day', 'Write a short retro', 'Plan 2.5']
const DRAW = {
  changes: [
    ...CARDS.map((text, at) => ({ type: 'add', name: `step-${at + 1}`, text, colour: 'pink' })),
    { type: 'connect', from: 'step-1', to: 'step-2' },
    { type: 'connect', from: 'step-2', to: 'step-3' },
  ],
}

/** Null unless this is the last `[fake:…]` word: the input also quotes earlier messages. */
export function boardReply(input: string, request: ModelRequest): FakeToolReply | null {
  if ([...input.matchAll(/\[fake:([a-z-]+)[^\]]*\]/g)].at(-1)?.[1] !== 'draw') return null
  const board = [...input.matchAll(/On the board '.*' \(`([^`]+)`\):/g)].at(-1)?.[1]
  if (!board) return { say: 'Which board? Ask me from the page of boards.' }
  const result = resultsOf(request).at(-1)
  if (result) return { say: result.ok ? 'I drew three cards.' : `I could not draw: ${result.text}` }
  const name = modelName('boards.change')
  if (!request.tools.some((tool) => tool.name === name))
    return { say: 'I have no tool for boards here.' }
  return { call: [{ name, args: { board, ...DRAW } }] }
}
