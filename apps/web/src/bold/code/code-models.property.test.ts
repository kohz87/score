import type { CodeCommand } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { smallestChange } from '../../components/code-editor-lines.ts'
import { commitsSince, written } from './code-words.ts'
import { withEnds, withoutEnds } from './line-ends.ts'
import { endOf, linesGiven, recalled, withRest } from './terminal-model.ts'

const words = fc.string({ unit: fc.constantFrom('a', 'b', '\n', 'é', '😀'), maxLength: 30 })

test('the smallest change makes one text of the other, and is no larger than it must be', () => {
  fc.assert(
    fc.property(words, words, words, words, (start, now, next, end) => {
      const [a, b] = [start + now + end, start + next + end]
      const { from, to, insert } = smallestChange(a, b)
      expect(a.slice(0, from) + insert + a.slice(to)).toBe(b)
      expect(to).toBeGreaterThanOrEqual(from)
      expect(insert.length).toBeLessThanOrEqual(next.length)
    }),
    { numRuns: 300 },
  )
})

test('a file with one kind of line end is written as it was read', () => {
  fc.assert(
    fc.property(words, fc.constantFrom('\n', '\r\n'), (text, end) => {
      const file = text.replaceAll('\n', end)
      const read = withoutEnds(file)
      expect(read.text).not.toContain('\r')
      expect(withEnds(read)).toBe(file)
    }),
    { numRuns: 300 },
  )
})

const command = (over: Partial<CodeCommand> = {}): CodeCommand => ({
  ...{ id: 'c', folder: 'project:score', command: 'ls', state: 'running', code: null, output: '' },
  ...{
    cut: false,
    note: null,
    askId: null,
    at: '2026-12-23T08:00:00.000Z',
    endedAt: null,
    ...over,
  },
})

test('pieces of the output in any order, some twice, never repeat or lose what is there', () => {
  fc.assert(
    fc.property(
      fc.string({ maxLength: 40 }),
      fc.array(fc.tuple(fc.nat(40), fc.nat(40)), { maxLength: 12 }),
      (whole, asked) => {
        let now = command()
        for (const [one, two] of asked) {
          const [from, to] = [Math.min(one, two), Math.max(one, two)]
          const before = now.output.length
          now = withRest(now, { ...now, from, piece: whole.slice(from, to) })
          expect(whole.startsWith(now.output)).toBe(true)
          expect(now.output.length).toBeGreaterThanOrEqual(before)
        }
        const endedAt = '2026-12-23T08:01:00.000Z'
        const { length: from } = now.output
        const ended = withRest(now, { ...now, from, piece: whole.slice(from), state: 'ended', code: 0, endedAt }) // prettier-ignore
        expect(ended.output).toBe(whole)
        expect(withRest(ended, { ...now, from: 0, piece: '' })).toBe(ended)
      },
    ),
    { numRuns: 300 },
  )
})

test('the arrow keys never lose what was being typed', () => {
  fc.assert(
    fc.property(
      fc.array(fc.constantFrom('ls', 'pwd', 'git status'), { maxLength: 6 }),
      fc.string(),
      fc.array(fc.constantFrom<'older' | 'newer'>('older', 'newer'), { maxLength: 15 }),
      (given, own, ways) => {
        const lines = linesGiven(given.map((one) => ({ command: one })))
        let at = { recall: { back: 0, own: '' }, field: own }
        for (const way of ways) at = recalled(lines, at.recall, at.field, way)
        for (let left = at.recall.back; left > 0; left--)
          at = recalled(lines, at.recall, at.field, 'newer')
        expect(at.field).toBe(own)
      },
    ),
    { numRuns: 300 },
  )
})

test('what stands under a command, and how old a comment is', () => {
  const ended = { state: 'ended', endedAt: '2026-12-23T08:01:00.000Z' } as const
  expect(endOf(command({ ...ended, code: 0 }))).toEqual([])
  expect(endOf(command({ ...ended, code: 2, cut: true }))).toEqual([
    'Only a part of the output was kept.',
    'Ended with code 2.',
  ])
  const log = ['10', '09', '07'].map((hour) => ({
    ...{ id: hour.padEnd(40, '0'), subject: 'x', author: 'builder' },
    at: `2026-12-23T${hour}:00:00.000Z`,
  }))
  expect(commitsSince('2026-12-23T08:00:00.000Z', log, 30)).toBe('2 commits ago')
  expect(commitsSince('2026-12-23T11:00:00.000Z', log, 30)).toBe('')
  expect(commitsSince('2026-12-23T06:00:00.000Z', log, 3)).toBe('more than 3 commits ago')
  expect(written('a\u202Eb')).toBe('a\\u{202e}b')
})
