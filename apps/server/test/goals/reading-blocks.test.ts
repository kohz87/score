import { parseScoreAction } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { quoted } from '../../src/domain/goals/told-in-chat.ts'
import { withoutTaken } from '../../src/domain/goals/work/answer.ts'
import { readSaid } from '../../src/domain/goals/work/words.ts'
import { oldActions, oldNothingLeft } from './old-reading.ts'

const WORD = 'ab12cd34'
const ASK = { action: 'ask' as const, to: 'birch', question: 'Good?' }
const FENCE = '```'
const goal = (word = WORD) => `${FENCE}score-goal\n${JSON.stringify({ word, nothing_left: true })}\n${FENCE}` // prettier-ignore
const ACTION = `${FENCE}score-action\n${JSON.stringify(ASK)}\n${FENCE}`
const actionsOf = (reply: string) => {
  const read = parseScoreAction(reply)
  return read.kind === 'action' ? [read.action] : read.kind === 'asks' ? read.asks : null
}

/** Texts that leave a fence open, to Markdown or to a stricter reading. What stands at the end is meant all the same. */
const BEFORE = {
  'a fence in a list, its end further in': `- Run:\n  ${FENCE}sh\n  make\n      ${FENCE}`,
  'a fence of Markdown with one in it': `${FENCE}md\n# A\n${FENCE}bash\nmake\n${FENCE}\n${FENCE}`,
  'a fence that was never closed': `${FENCE}\nmake`,
  'marks behind other words': `Output: ${FENCE}\nall good\n${FENCE}`,
}
test.each(Object.entries(BEFORE))('behind %s a hand-over and a tick still count', (_, text) => {
  expect(actionsOf(`${text}\n\n${ACTION}`)).toEqual([ASK])
  expect(readSaid(`${text}\n\n${goal()}`, WORD).nothingLeft).toBe(true)
  const both = `${text}\n\n${goal()}\n\n${ACTION}`
  expect([actionsOf(both), readSaid(both, WORD).nothingLeft]).toEqual([[ASK], true])
  // And exactly these are taken out of the answer.
  expect(withoutTaken(both, WORD, [ASK])).toBe(text)
})

test('a goal block with an unfinished hand-over behind it ends nothing', () => {
  expect(readSaid(`Done.\n\n${goal()}\n\n${FENCE}score-action\n{"action"`, WORD).nothingLeft).toBe(false) // prettier-ignore
})

const piece = fc.constantFrom('\n', '\r\n', ' ', 'Words.', '- ', '  ', FENCE, `${FENCE}md\n`, `\n${FENCE}\n`, `\n    ${FENCE}\n`, '````', '~~~', goal(), goal('other'), ACTION, `\n${goal()}`, `\n${ACTION}`, `\n${ACTION}\n`, `${FENCE}score-goal`, `${FENCE}score-action`, '\n{}\n', `${FENCE}score-action\n[${JSON.stringify(ASK)}]\n${FENCE}`) // prettier-ignore
const replies = fc.array(piece, { maxLength: 9 }).map((pieces) => pieces.join(''))

test('blocks are read as they were when goals came', () => {
  fc.assert(
    fc.property(replies, (reply) => {
      expect(actionsOf(reply)).toEqual(oldActions(reply))
      expect(readSaid(reply, WORD).nothingLeft).toBe(oldNothingLeft(reply, WORD))
    }),
    { numRuns: 5000 },
  )
})

test('from an answer goes what was read, and nothing else; when nothing was, it is whole (LW-t-20)', () => {
  const squeezed = (text: string) => text.replace(/\s/g, '')
  fc.assert(
    fc.property(replies, (reply) => {
      const taken = oldActions(reply) as (typeof ASK)[] | null
      const isSaid = oldNothingLeft(reply, WORD)
      const answer = withoutTaken(reply, WORD, taken ?? [])
      if (!taken && !isSaid) {
        expect(answer).toBe(reply.trim())
        return
      }
      const gone = squeezed(reply).length - squeezed(answer).length
      const sizes = [isSaid ? squeezed(goal()).length : 0, taken ? /```score-action[^]*?\n```/.exec(reply)![0].replace(/\s/g, '').length : 0] // prettier-ignore
      // Three marks can be the end of the one and the beginning of the other.
      expect([sizes[0]! + sizes[1]!, sizes[0]! + sizes[1]! - 3]).toContain(gone)
    }),
    { numRuns: 5000 },
  )
  for (const text of [
    `End with ${FENCE}score-goal and then the rest.\n\nMore words.`,
    `So:\n\n\`\`\`\`md\n${goal('other')}\n\`\`\`\`\n\nThat is all.`,
    `So:\n\n\`\`\`\`md\n${goal()}\n\`\`\`\`\n\nThat is all.`,
    `${FENCE}score-actions-list\n{}\n${FENCE}`,
  ]) {
    expect(withoutTaken(text, WORD, [])).toBe(text)
    expect(withoutTaken(`${text}\n\n${goal()}`, WORD, [])).toBe(text)
  }
  // Two hand-overs, so none was read.
  const two = `${ACTION}\n\nor\n\n${ACTION}`
  expect(withoutTaken(two, WORD, [])).toBe(two)
})

test('a reply of a megabyte is read and told at once', () => {
  const million = (text: string) => text.repeat(Math.ceil(1_000_000 / text.length))
  for (const text of [
    'Words.\n',
    `${FENCE}sh\nmake\n${FENCE}\n`,
    `x ${FENCE}score-action y\n`,
    `${FENCE}score-goal\n{\n`,
    `${ACTION}\n`,
    `${goal('other')}\n`,
    '\n',
    ' ',
  ]) {
    // prettier-ignore
    const reply = `${million(text)}\n${goal()}`
    const begun = performance.now()
    expect(readSaid(reply, WORD).nothingLeft).toBe(true)
    actionsOf(reply)
    quoted(withoutTaken(reply, WORD, []), 12_000)
    expect([text, performance.now() - begun < 1000]).toEqual([text, true])
  }
})
