import { expect, test } from 'vitest'
import { assertGoalReads } from '../../src/http/rooms/to-goal.ts'

// Decision 241: what a goal at work reads goes to agents that work on their own for long.

test('only the person’s own words, written in Score, reach a goal at work', () => {
  const body = { text: 'Make them short.' } as Parameters<typeof assertGoalReads>[0]
  const from = {} as NonNullable<Parameters<typeof assertGoalReads>[1]>
  expect(() => assertGoalReads(body, undefined)).not.toThrow()
  // A phone, Telegram and a trigger all come with where they are from.
  expect(() => assertGoalReads(body, from)).toThrow('Write to it in Score.')
  for (const more of [{ attachments: [{}] }, { refs: [{}] }, { code: {} }])
    expect(() => assertGoalReads({ ...body, ...more } as typeof body, undefined)).toThrow('it takes no files') // prettier-ignore
})
