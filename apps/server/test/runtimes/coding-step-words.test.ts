import fc from 'fast-check'
import { expect, test } from 'vitest'
import { plainLine } from '../../src/plain-line.ts'
import { boundEvent } from '../../src/runtimes/coding/note.ts'
import { createClaudeParser } from '../../src/runtimes/coding/claude-parser.ts'
import { eventObservation } from '../../src/runtimes/coding/translate-events.ts'
import { newTranslation } from '../../src/runtimes/coding/translate-types.ts'
import type { Observation } from '../../src/hub/ingest.ts'
import { NOW, storeRun } from '../engines/engines-helpers.ts'
import { copyOf, engineSuite } from '../score/engine-helpers.ts'

// Decision 278: the program's own name for a step, from its record to the row, and what plainLine leaves of a text.

engineSuite()

const KEY = `sk-ant-api03-${'a1B2'.repeat(20)}`
const cp = (code: number) => String.fromCodePoint(code)
const [ZERO, JOINER, TURN, SOFT] = [0x200b, 0x200d, 0x202e, 0xad].map(cp) as [string, string, string, string] // prettier-ignore

/** What stands in the row after the program said this of its command. */
function kept(description: string): string {
  const { db } = copyOf()
  storeRun(db, 'run', 'builder', 'claude-code')
  const parser = createClaudeParser('/work')
  const input = { command: 'node x.mjs', description }
  const line = { type: 'assistant', parent_tool_use_id: null, message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input }] } } // prettier-ignore
  const translation = newTranslation('run', 'builder', null)
  let n = 0
  for (const event of parser.parse(JSON.stringify(line))) {
    const seen = eventObservation(translation, boundEvent(event), n++)
    db.tx((sqlite) => seen.apply({ sqlite, now: NOW } as Parameters<Observation['apply']>[0]))
  }
  return String(db.sqlite.prepare('SELECT says FROM tool_calls').get()!['says'])
}

test('the name of a step is kept as one line, without a key, a line’s end or a sign that turns the text', () => {
  expect(kept(`Count\nthe ${TURN}orders\r\nwith ${KEY} now`)).toBe(
    'Count the orders with [redacted] now',
  )
})

test('a key is found though signs that nobody sees stand in the middle of it', () => {
  for (const sign of [ZERO, JOINER, SOFT, TURN]) {
    const split = `${KEY.slice(0, 9)}${sign}${KEY.slice(9, 30)}${sign}${KEY.slice(30)}`
    expect(kept(`Count with ${split}`)).toBe('Count with [redacted]')
    expect(plainLine(`Count with ${split}`, 480)).toBe('Count with [redacted]')
  }
  const unseen = fc.constantFrom(ZERO, JOINER, SOFT, TURN, cp(0x200c), cp(0x2060), cp(0xfeff), cp(0xfe0f), cp(0xe0061), '\x1b[31m') // prettier-ignore
  fc.assert(
    fc.property(fc.array(fc.tuple(fc.nat(KEY.length), unseen), { maxLength: 6 }), (signs) => {
      let split = KEY
      // From the end, so that no sign is cut in two.
      for (const [at, sign] of [...signs].sort(([a], [b]) => b - a))
        split = split.slice(0, at) + sign + split.slice(at)
      expect(plainLine(`Count ${split} now`, 480)).toBe('Count [redacted] now')
    }),
  )
})

test('emoji, Persian, Hindi and Hebrew stay as they were written', () => {
  const family = [0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467].map(cp).join('')
  const heart = [0x2764, 0xfe0f].map(cp).join('')
  const persian = [0x645, 0x6cc, 0x200c, 0x62e, 0x648, 0x627, 0x647, 0x645].map(cp).join('')
  const hindi = [0x915, 0x94d, 0x200d, 0x937].map(cp).join('')
  const hebrew = [0x5e9, 0x5dc, 0x5d5, 0x5dd].map(cp).join('')
  const text = [family, heart, persian, hindi, hebrew, 'Größe'].join(' ')
  expect(plainLine(text, 480)).toBe(text)
  // Signs over an Arabic number and at the end of a verse: Unicode counts them with the hidden ones.
  const signs = `${String.fromCodePoint(0x601)}12 ${String.fromCodePoint(0x6dd)}3`
  expect(plainLine(signs, 480)).toBe(signs)
})
