import fc from 'fast-check'
import { expect, test } from 'vitest'
import { nowWords } from './now-words.ts'

test.each([
  // Nobody gave this command a name, however it is spelt.
  ['Bash: Rscript count.R', 'Runs Rscript count.R'],
  ['Bash: Build', 'Runs Build'],
  ['Bash: pnpm test', 'Runs pnpm test'],
  ["Bash: /bin/bash -lc 'pnpm test -- menu'", 'Runs pnpm test -- menu'],
  ['Bash: bash scripts/x.sh', 'Runs bash scripts/x.sh'],
  // Of a whole path only the file: the line would cut its end away.
  ['Write: /home/me/shop/src/import.ts', 'Writes import.ts'],
  ['Edit: ~/shop/a b.ts', 'Changes a b.ts'],
  ['Read: src/menu/Menu.tsx', 'Reads src/menu/Menu.tsx'],
  ['Read: /', 'Reads /'],
  ['Read: //', 'Reads //'],
  ['Read: /work/src/', 'Reads src'],
  ['Read: /work/ ', 'Reads work'],
  ['WebFetch: https://example.com/a/b', 'Reads https://example.com/a/b'],
  ['Grep: closeMenu', 'Looks for closeMenu'],
  // What is looked for is no path, though it may look like one.
  ['Grep: /api/home', 'Looks for /api/home'],
  ['Glob: /src/**/', 'Looks for /src/**/'],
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
  ['Skill: house-style', 'Uses Skill'],
  ['mcp__linear__search: private customer Jane Doe', 'Uses search'],
  ['mcp__linear__search: private: {"a":1', 'Uses search'],
  ['mcp__claude-docs__get-page: /home/me/private.md', 'Uses get-page'],
  ['linear.search: Jane Doe: her orders', 'Uses search'],
  ['mcp__score__score_ask: birch', 'Asks another agent'],
  // In words already, or unknown: as it was told.
  ['Thinking', 'Thinking'],
  ['Waits for what runs in the background', 'Waits for what runs in the background'],
  ['Reading the notes: first the old ones', 'Reading the notes: first the old ones'],
  // A name that every object has is a tool like any other.
  ['constructor: x', 'Uses constructor'],
])('%s', (now, words) => expect(nowWords(now)).toBe(words))

test('the model’s own words for a command stand there as they are, whatever they look like', () => {
  for (const words of [
    'Count the orders of last week',
    'pnpm test in both folders',
    'Überprüft alles',
    '数える',
  ])
    expect(nowWords(`Bash: ${words}`, true)).toBe(words)
})

test('a step of the list says more than the bare name of a tool, and less than what is done', () => {
  expect(nowWords('Skill: {"skill":"x"}', false, 'Write the test')).toBe('Write the test')
  expect(nowWords('Bash: pnpm test', false, 'Write the test')).toBe('Runs pnpm test')
})

test('whatever the server tells there are words, and never what a strange tool was given', () => {
  const known = ['Bash', 'Read', 'Grep']
  const name = fc.oneof(
    fc.stringMatching(/^[A-Za-z][\w.-]{0,20}$/),
    fc.constantFrom(...known, 'mcp__a__b', 'mcp__a-b__c', 'a.b', 'Skill', 'Linear: list_issues'),
  )
  const about = fc.oneof(fc.string(), fc.webUrl(), fc.constantFrom('/', '//', '~/', '/a/ ', 'a: b'))
  fc.assert(
    fc.property(name, about, fc.boolean(), (tool, given, isJson) => {
      expect(nowWords(`${tool}: ${given}`).trim()).not.toBe('')
      expect(nowWords(`${tool}: ${given}`)).not.toMatch(/^(?:Reads|Changes|Writes) $/)
      fc.pre(!/^(?:Bash|Monitor|terminal|Read|Grep|memory|desktop|advisor)$/.test(tool))
      // Of a tool with two names all that is given is JSON, and the server lets nothing else look like it (now.test.ts).
      if (tool.includes(': ')) isJson = true
      const hidden = isJson
        ? `{"a":"${given} hidden thing"}`
        : `${given.replace(/^[\w.-]+: [{[]/, '')} hidden thing`
      expect(nowWords(`${tool}: ${hidden}`)).not.toContain('hidden thing')
    }),
  )
})
