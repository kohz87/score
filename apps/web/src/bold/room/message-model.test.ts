import type { Message } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { isCardPointer, retryableIds } from './message-model.ts'

// RT.U1-8: a reply that only points at approval cards draws no words. It may do so only when every one of its parts
// has its card drawn, so nothing a reply says is ever hidden.
const id = fc.constantFrom('a1', 'a2', 'a3')
const part = fc.oneof(
  id.map((approvalId) => ({ kind: 'approval' as const, approvalId })),
  fc.string().map((text) => ({ kind: 'text' as const, text })),
)

test('a reply is hidden exactly when it is finished, not empty, and each part has its card', () => {
  fc.assert(
    fc.property(
      fc.array(part, { maxLength: 4 }),
      fc.boolean(),
      fc.option(fc.subarray(['a1', 'a2', 'a3']), { nil: undefined }),
      (parts, streaming, drawn) => {
        const message = { parts, streaming } as unknown as Message
        const expected =
          !streaming &&
          parts.length > 0 &&
          parts.every((item) => item.kind === 'approval' && !!drawn?.includes(item.approvalId))
        expect(isCardPointer(message, drawn && new Set(drawn))).toBe(expected)
      },
    ),
  )
})

test('Score’s own line about a goal is never asked for again', () => {
  const said = (id: string, kind: 'you' | 'agent', parts: object[]) =>
    ({ id, author: kind === 'you' ? { kind } : { kind, agentId: 'atlas' }, parts }) as unknown as Message // prettier-ignore
  const ids = retryableIds([
    said('1', 'you', [{ kind: 'text', text: '/goal Tidy.' }]),
    said('2', 'agent', [{ kind: 'goal_note', goalId: 'g', round: null }]),
    said('3', 'agent', [{ kind: 'text', text: 'Done.' }]),
  ])
  expect([...ids]).toEqual(['3'])
})
