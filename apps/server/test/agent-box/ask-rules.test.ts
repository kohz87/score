import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { questionBox } from '../../src/runtimes/coding/agent-box/turn-box.ts'

// AB-10: Claude Code says of a command with several parts only that one of them asks. Nobody is asked in the box, unless a rule that a
// person or the project wrote may be what asks.

let top: string
beforeEach(() => void (top = realpathSync(mkdtempSync(join(tmpdir(), 'rules-')))))
afterEach(() => rmSync(top, { recursive: true, force: true }))
const put = (path: string, text: string) => {
  mkdirSync(dirname(join(top, path)), { recursive: true })
  writeFileSync(join(top, path), text)
}
const read = (kind: string, words: string | null = null, input: object = {}, from?: object) =>
  questionBox({
    ...{ folder: join(top, 'project'), own: [], token: 'own', passes: join(top, 'passes') },
    ...{ mark: 'made-up', configDir: join(top, 'person') },
    door: { canOpen: false, isOpen: () => false, open: () => Promise.resolve() },
  }).read({
    ...{ tool: 'Bash', toolUseId: 't1', input: { command: 'npm test && echo x', ...input } },
    ...{ why: { kind, words }, ...from },
  } as never).why!.kind

const ASK = '{"permissions":{"ask":["Bash(git tag:*)"]}}'
test('without any rule it is an ordinary question', () => {
  expect(read('subcommandResults')).toBe('other')
  put('project/.claude/settings.json', '{"permissions":{"ask":["WebFetch"],"allow":["Bash"]}}')
  put('person/settings.json', '{"model":"made-up"}')
  expect(read('subcommandResults')).toBe('other')
})
test.each([
  ['project/.claude/settings.json', ASK],
  ['project/.claude/settings.local.json', '{"permissions":{"ask":["Bash"]}}'],
  ['person/settings.json', '{"permissions":{"ask":["*"]}}'],
  ['project/.claude/settings.json', 'not to be read'],
  ['person/settings.json', '{"permissions":{"ask":"Bash"}}'],
])('a rule in %s keeps the card: %s', (path, text) => {
  put(path, text)
  expect(read('subcommandResults')).toBe('subcommandResults')
})
test('a rule in the copy that a sub-agent works in keeps it too', () => {
  put('copy/.claude/settings.json', ASK)
  const from = { id: 'a', name: 'tester', folder: join(top, 'copy'), own: true }
  expect(read('subcommandResults', null, {}, { from })).toBe('subcommandResults')
})
test('every other reason stays, and so does this one with words or for a command that leaves', () => {
  for (const kind of ['rule', 'hook', 'mode', 'unknown', 'safetyCheck', ''])
    expect(read(kind)).toBe(kind)
  expect(read('subcommandResults', 'Look first.')).toBe('subcommandResults')
  expect(read('subcommandResults', null, { dangerouslyDisableSandbox: true })).toBe(
    'subcommandResults',
  )
})
