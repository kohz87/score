import type { Message } from '@score/contract'
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { makeMessage } from './room-test-utils.tsx'
import { groupReplies, isFailedReply, swipeStep, SWIPE_MIN } from './reply-versions.ts'

// Fixed bugs (2e22bb03, ef39868e, 2.4.0 review): a failure notice is found on the LAST text part whatever precedes
// it, a swipe needs distance and a mostly horizontal move, and groups need two members still on screen.
const agentReply = (id: string, parts: Message['parts'], extra: Partial<Message> = {}) =>
  makeMessage({ id, author: { kind: 'agent', agentId: 'builder' }, parts, ...extra })

const notice = fc.constantFrom(
  'This run failed: boom',
  'This run was interrupted.',
  'This run was stopped.',
  'Couldn’t start this agent (no key).',
  "Couldn't start this agent (no key).",
)
const prose = fc
  .string({ minLength: 1, maxLength: 40 })
  .filter((text) => !/^\s*(This run|Couldn['’]t start)/.test(text))

describe('isFailedReply', () => {
  test('a notice as the last text part counts after any earlier text and tool parts', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.oneof(
            prose.map((text) => ({ kind: 'text' as const, text })),
            fc.constant({ kind: 'tools' as const, summary: 'ran 2 tools', runId: 'r1' }),
          ),
          { maxLength: 4 },
        ),
        notice,
        fc.constantFrom('', ' ', '\n'),
        (before, text, pad) => {
          const parts = [...before, { kind: 'text' as const, text: `${pad}${text}${pad}` }]
          expect(isFailedReply(agentReply('m', parts))).toBe(true)
        },
      ),
      { numRuns: 80 },
    )
  })

  test('prose as the last text part is never a failure, even when an earlier part was a notice', () => {
    fc.assert(
      fc.property(notice, prose, (text, last) => {
        const parts = [
          { kind: 'text' as const, text },
          { kind: 'text' as const, text: last },
        ]
        expect(isFailedReply(agentReply('m', parts))).toBe(false)
      }),
      { numRuns: 60 },
    )
  })

  test('a streaming reply or a person’s message is never a failure', () => {
    const parts = [{ kind: 'text' as const, text: 'This run failed: x' }]
    expect(isFailedReply(agentReply('m', parts, { streaming: true }))).toBe(false)
    expect(isFailedReply(makeMessage({ parts }))).toBe(false)
  })
})

describe('swipeStep', () => {
  test('only a long, mostly horizontal move steps, in the direction of the move', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -300, max: 300 }),
        fc.integer({ min: -300, max: 300 }),
        (dx, dy) => {
          const step = swipeStep(dx, dy)
          const counts = Math.abs(dx) >= SWIPE_MIN && Math.abs(dx) > 2 * Math.abs(dy)
          expect(step !== 0).toBe(counts)
          if (counts) expect(step).toBe(dx < 0 ? 1 : -1)
        },
      ),
      { numRuns: 100 },
    )
  })
})

describe('groupReplies', () => {
  test('every group has two or more members, the head is the oldest, the rest are folded', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 4 }), { minLength: 1, maxLength: 12 }),
        (groups) => {
          const messages = groups.map((group, at) =>
            agentReply(`m${at}`, [{ kind: 'text', text: 'x' }], {
              ...(group > 0 ? { alternativeOf: `g${group}` } : {}),
            }),
          )
          const { byHead, folded } = groupReplies(messages)
          for (const [head, list] of byHead) {
            expect(list.length).toBeGreaterThanOrEqual(2)
            expect(list[0]!.id).toBe(head)
            expect(folded.has(head)).toBe(false)
            for (const member of list.slice(1)) expect(folded.has(member.id)).toBe(true)
          }
        },
      ),
      { numRuns: 60 },
    )
  })
})

test('a version whose reply went on below a message stays there: it isn’t folded into the first one, above it', () => {
  const said: Message['parts'] = [{ kind: 'text', text: 'It is in.' }]
  const first = agentReply('one', said)
  const below = agentReply('two', said, { alternativeOf: 'one', beganAbove: true })
  expect(groupReplies([first, below]).folded.size).toBe(0)
  const again = agentReply('three', said, { alternativeOf: 'two' })
  expect([...groupReplies([first, below, again]).byHead.keys()]).toEqual(['two'])
})
