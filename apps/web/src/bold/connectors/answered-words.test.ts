import type { AnsweredPart, McpServer } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { readable, readWords, toolTitle } from './answered-words.ts'

// How a kept question reads (decision 228): the marks and the programs' words go, no word and no open place does.

const google = { signIn: { with: 'google' } } as Pick<McpServer, 'signIn'>

test('marks around words go, also around an open place; words for programs go', () => {
  const what = { open: 'what' }
  expect(
    readWords([
      ['**Gmail** moves **"', what, '"** to `trash`\n# Now'],
      ...[['ALLOW_ONCE'], ['allow_tool_always'], ['Allow once'], ['2 ** 3']],
      [what],
    ]),
  ).toEqual([['Gmail moves "', what, '" to trash\nNow'], ...[['Allow once'], ['2 ** 3']], [what]])
})

test('whatever a server wrote, every open place stays in its order and only marks are taken', () => {
  const words = fc.string({
    unit: fc.constantFrom('a', ' ', '*', '_', '`', '#', '\n', '\ue000', '\ue001', 'é'),
    maxLength: 12,
  })
  const place = fc.constantFrom('what', 'who', 'when').map((open) => ({ open }))
  const line = fc.array(fc.oneof(words, place), { minLength: 2, maxLength: 7 })
  const places = (of: AnsweredPart) => of.filter((piece) => typeof piece !== 'string')
  const letters = (of: AnsweredPart) =>
    of
      .filter((piece) => typeof piece === 'string')
      .join('')
      .replace(/[*_`# ]/g, '')
  fc.assert(
    fc.property(line, (said) => {
      const [read] = readWords([said])
      expect(places(read!)).toEqual(places(said))
      expect(letters(read!)).toBe(letters(said))
    }),
    { numRuns: 500 },
  )
})

test('a tool has a readable name; what it does is said only of Google’s own', () => {
  expect(toolTitle(google, 'trash_thread')).toBe('Move to the trash')
  expect(toolTitle(google, 'moveMessagesToTrash')).toBe('Move to the trash')
  expect(toolTitle({}, 'trash_thread')).toBe('Trash thread')
  for (const [name, title] of [
    ['untrash_thread', 'Untrash thread'],
    ['empty_trash', 'Empty trash'],
    ['trash_all_threads', 'Trash all threads'],
    ['move_to_archive', 'Move to archive'],
  ] as const)
    expect(toolTitle(google, name)).toBe(title)
  expect(readable('ALLOW_ONCE')).toBe('Allow once')
  expect(readable('__')).toBe('__')
})
