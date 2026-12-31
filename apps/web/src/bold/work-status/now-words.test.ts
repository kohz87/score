import fc from 'fast-check'
import { expect, test } from 'vitest'
import { nowWords } from './now-words.ts'

test.each([
  // Claude Code: the model's own name for a command, else the command.
  ['Bash: Count the orders of last week', 'Count the orders of last week'],
  ['Bash: Build', 'Build'],
  ['Bash: pnpm test', 'Runs pnpm test'],
  ["Bash: /bin/bash -lc 'pnpm test -- menu'", 'Runs pnpm test -- menu'],
  ['Bash: bash scripts/x.sh', 'Runs bash scripts/x.sh'],
  // Of a whole path only the file: the line would cut its end away.
  ['Write: /home/me/shop/src/import.ts', 'Writes import.ts'],
  ['Edit: ~/shop/a b.ts', 'Changes a b.ts'],
  ['Read: src/menu/Menu.tsx', 'Reads src/menu/Menu.tsx'],
  ['Read: /', 'Reads /'],
  ['WebFetch: https://example.com/a/b', 'Reads https://example.com/a/b'],
  ['Grep: closeMenu', 'Looks for closeMenu'],
  ['Agent: Repair the menu', 'Starts Repair the menu'],
  // Score's own agents.
  ['terminal: ls', 'Runs ls'],
  ['edit_file: a.md', 'Changes a.md'],
  ['memory: Remembers: Uses tabs', 'Remembers: Uses tabs'],
  ['browser: read on example.com', 'Uses the browser'],
  // What another tool was given is written for a program.
  ['mcp__score__score_ask: {"to":"birch","question":"Is it done?"}', 'Asks another agent'],
  ['score_handoff: {"to":"birch"}', 'Hands its work on'],
  ['mcp__linear__list_issues: {"team":"x"}', 'Uses list issues'],
  ['linear.list_issues', 'Uses list issues'],
  ['Linear: list_issues: {"team":', 'Uses Linear: list issues'],
  ['Skill: {"skill":"x"}', 'Uses Skill'],
  // In words already, or unknown: as it was told.
  ['Thinking', 'Thinking'],
  ['Waits for what runs in the background', 'Waits for what runs in the background'],
  ['constructor: x', 'constructor: x'],
])('%s', (now, words) => expect(nowWords(now)).toBe(words))

test('a step of the list says more than the bare name of a tool, and less than what is done', () => {
  expect(nowWords('Skill: {"skill":"x"}', 'Write the test')).toBe('Write the test')
  expect(nowWords('Bash: pnpm test', 'Write the test')).toBe('Runs pnpm test')
})

test('whatever the server tells there are words, and never what a tool was given as JSON', () => {
  const tool = fc.oneof(fc.string(), fc.constantFrom('Bash', 'Read', 'mcp__a__b', 'a.b', 'Skill'))
  fc.assert(
    fc.property(tool, fc.string(), (name, about) => {
      fc.pre(name.trim() !== '')
      expect(nowWords(`${name}: ${about}`).trim()).not.toBe('')
      if (!/^(?:Bash|Read)$/.test(name)) expect(nowWords(`${name}: {"a":"hidden thing"}`)).not.toContain('hidden thing') // prettier-ignore
    }),
  )
})
