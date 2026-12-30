import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import * as fc from 'fast-check'
import { askingRule, mayAskByRule } from '../../src/runtimes/coding/agent-box/ask-rules.ts'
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
  } as never).why?.kind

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

// AB-12: what is set for the whole computer may also stand in files beside the one, and a second reason may hide that a hook asks.

const PARTS = 'npm test && echo x'
const managed = (command = PARTS) =>
  mayAskByRule(command, {
    ...{ folders: [join(top, 'project')], configDir: join(top, 'person') },
    managed: join(top, 'managed'),
  })
test('a rule in managed-settings.d keeps the card', () => {
  expect(managed()).toBe(false)
  put('managed/managed-settings.json', '{}')
  put('managed/managed-settings.d/10-other.json', '{"permissions":{"ask":["WebFetch"]}}')
  put('managed/managed-settings.d/notes.txt', ASK)
  expect(managed()).toBe(false)
  put('managed/managed-settings.d/20-rules.json', ASK)
  expect(managed()).toBe(true)
})
test('so does a managed-settings.d that can’t be read, or a file or link in it that can’t', () => {
  put('managed/managed-settings.d', 'no folder')
  expect(managed()).toBe(true)
  rmSync(join(top, 'managed/managed-settings.d'))
  symlinkSync(join(top, 'nowhere'), join(top, 'managed/managed-settings.d'))
  expect(managed()).toBe(true)
  rmSync(join(top, 'managed/managed-settings.d'))
  put('managed/managed-settings.d/10.json', '{')
  expect(managed()).toBe(true)
  rmSync(join(top, 'managed/managed-settings.d/10.json'))
  symlinkSync(join(top, 'nowhere'), join(top, 'managed/managed-settings.d/10.json'))
  expect(managed()).toBe(true)
})
test('a hook that asked beside another reason keeps the card', () => {
  const [named] = [{ why: { kind: 'subcommandResults', words: null, hookAsked: true } }]
  expect(read('subcommandResults', null, {}, named)).toBe('subcommandResults')
})

// AB-14: an ordinary turn gives no reason with its questions, so a rule that may be behind one is looked up.

const silent = (command: string) =>
  read('', null, { command }, { why: undefined, ...{ tool: 'Bash' } })
const rules = (...ask: string[]) =>
  put('project/.claude/settings.json', JSON.stringify({ permissions: { ask } }))

test('in an ordinary turn a project without such rules has no card, and one with a rule that may match has', () => {
  expect(silent('git push')).toBeUndefined()
  expect(silent('X=push; git $X')).toBeUndefined()
  rules('WebFetch', 'mcp__made__up', 'Bash(git push:*)', 'Read(./private/**)')
  expect(silent('npm test && echo x')).toBeUndefined()
  expect(silent('git status')).toBeUndefined()
  for (const command of [
    'git push',
    'cd a && git push origin main',
    'A=1 timeout 5 git 2>/dev/null push',
    '"git" pu\\sh',
    'git \\\n push',
    'sh -c "git push"',
    'cat private/letter.txt',
    'cat *.txt',
    "$'g\\x69t' push",
    'X=push; git $X',
    'T=push && git "$T" origin',
    'A=pu; B=sh; git $A${B}',
  ])
    expect(silent(command), command).toBe('rule')
  put('project/.claude/settings.json', 'not to be read')
  expect(silent('git status')).toBe('unknown')
})
test.each(['Bash', '*', 'Bash(*)', 'Bash()', 'B*', 'Bash(run_in_background:true)', 'Bash(git', 'Read', 'Monitor'])(
  'the rule %s may match any command',
  (rule) => {
    rules(rule)
    expect(silent('npm test')).toBe('rule')
  },
) // prettier-ignore

test('whatever stands around it, a command that a rule names is found', () => {
  const word = fc.stringMatching(/^[a-z][a-z0-9-]{0,7}$/)
  const other = fc.array(word, { minLength: 1, maxLength: 3 }).map((words) => words.join(' '))
  const around = fc.constantFrom<(command: string) => string>(
    (command) => command,
    (command) => `A=1 ${command}`,
    (command) => `nohup nice ${command}`,
    (command) => `(${command}) > out`,
    (command) => `echo "$(${command})"`,
    (command) => command.replace(/ /g, '  '),
    (command) => command.replace(/^(.)/, '"$1"'),
  )
  const form = fc.constantFrom<(words: string[]) => string>(
    (words) => words.join(' '),
    (words) => `${words.join(' ')}:*`,
    (words) => `${words.join(' ')} *`,
    (words) => `${words[0]} *`,
    (words) => `* ${words.at(-1)}`,
  )
  const joined = fc.constantFrom(' && ', '; ', ' | ', '\n', ' & ')
  fc.assert(
    fc.property(fc.array(word, { minLength: 1, maxLength: 4 }), form, around, joined, other, other, fc.boolean(),
      (words, asRule, wrap, by, before, after, more) => {
        rules(`Bash(${asRule(words)})`)
        const own = [...words, ...(more ? ['more'] : [])].join(' ')
        expect(silent([before, wrap(own), after].join(by))).toBe('rule')
      }), // prettier-ignore
  )
})
test('the card says which rule', () => {
  rules('Bash(git push:*)')
  const at = { folders: [join(top, 'project')], configDir: join(top, 'person') }
  expect(askingRule('git push', at)).toEqual({ kind: 'rule', words: 'Bash(git push:*)' })
})
