import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { z } from 'zod'
import { checkCommand, DANGEROUS_ROWS } from '../../src/domain/engine/command-check/check.ts'
import { BLOCKED_ROWS } from '../../src/domain/engine/command-check/patterns-blocked.ts'
import {
  SCORE_KEYS,
  TOO_COMPLEX,
  WINDOWS_KEYS,
} from '../../src/domain/engine/command-check/score-patterns.ts'
import type { CommandCheck } from '../../src/domain/engine/command-check/types.ts'
import { ALWAYS_BLOCKED_KEYS, KNOWN_PATTERN_KEYS } from '../../src/domain/engine/pattern-keys.ts'

// The list of commands against Hermes' own answers (made by scripts/hermes-answers.py), and the names against the rules.

const read = (name: string): unknown =>
  JSON.parse(
    readFileSync(new URL(`../fixtures/command-check/${name}.json`, import.meta.url), 'utf8'),
  )
const texts = z.array(z.string())
const list = z
  .object({
    keys: z.array(z.object({ key: z.string(), matches: texts.min(1), nearMisses: texts.min(1) })),
    programs: texts,
    disguised: texts,
    everyday: texts,
  })
  .parse(read('commands'))
const { answers } = z
  .object({
    answers: z.array(
      z.object({
        command: z.string(),
        blocked: z.string().nullable(),
        dangerous: z.string().nullable(),
      }),
    ),
  })
  .parse(read('hermes-answers'))
const differences = z
  .array(z.object({ command: z.string(), reason: z.string().min(1) }))
  .parse(read('hermes-differences'))

const keysOf = (check: CommandCheck): readonly string[] =>
  check.kind === 'clear' ? [] : check.kind === 'match' ? check.keys : [check.key]

test('every command of the list has an answer of Hermes', () => {
  const commands = [
    ...list.keys.flatMap(({ matches, nearMisses }) => [...matches, ...nearMisses]),
    ...list.programs,
    ...list.disguised,
    ...list.everyday,
  ]
  expect(answers.map(({ command }) => command).sort()).toEqual([...new Set(commands)].sort())
})

test('Score gives the answer of Hermes, or more categories; every other difference is written down', () => {
  const different = answers.filter(({ command, blocked, dangerous }) => {
    const check = checkCommand(command)
    if (blocked) return check.kind !== 'blocked' || check.key !== blocked
    if (dangerous) return check.kind !== 'match' || !check.keys.includes(dangerous)
    return check.kind !== 'clear'
  })
  expect(different.map(({ command }) => command).sort()).toEqual(
    differences.map(({ command }) => command).sort(),
  )
  expect(differences).toHaveLength(30)
})

test('nothing Hermes calls dangerous or blocks is clear', () => {
  const missed = answers.filter(
    ({ command, blocked, dangerous }) =>
      (blocked || dangerous) && checkCommand(command).kind === 'clear',
  )
  expect(missed).toEqual([])
})

test.each(list.keys)('$key: its examples', ({ key, matches, nearMisses }) => {
  const checks = matches.map(checkCommand)
  // `mkfs` and `sudo -s` are in both lists of Hermes: such a command is blocked before the category counts.
  for (const check of checks)
    expect(check.kind === 'blocked' || keysOf(check).includes(key)).toBe(true)
  if (key !== 'format filesystem')
    expect(checks.some((check) => keysOf(check).includes(key))).toBe(true)
  for (const command of nearMisses) expect(keysOf(checkCommand(command))).not.toContain(key)
})

test('"format filesystem" has a pattern, though such a command is always blocked first', () => {
  expect(DANGEROUS_ROWS.map(({ key }) => key)).toContain('format filesystem')
  expect(checkCommand('mkfs -t ext4 disk.img')).toEqual({
    kind: 'blocked',
    key: 'format filesystem (mkfs)',
  })
})

test('every category a rule can hold has a pattern with examples, or is a Windows one', () => {
  const patterns = new Set(DANGEROUS_ROWS.map(({ key }) => key))
  const examples = new Set(list.keys.map(({ key }) => key))
  const windows = new Set(WINDOWS_KEYS.keys)
  for (const key of KNOWN_PATTERN_KEYS) {
    expect({ key, known: patterns.has(key) !== windows.has(key) }).toEqual({ key, known: true })
    if (!windows.has(key)) expect([...examples]).toContain(key)
  }
  expect(WINDOWS_KEYS.reason).not.toBe('')
  for (const key of ALWAYS_BLOCKED_KEYS) expect(BLOCKED_ROWS.map((row) => row.key)).toContain(key)
})

test('no pattern gives a category outside the lists', () => {
  const allowed = [...KNOWN_PATTERN_KEYS, ...SCORE_KEYS]
  for (const { key } of DANGEROUS_ROWS) expect(allowed).toContain(key)
  for (const key of SCORE_KEYS) expect(KNOWN_PATTERN_KEYS).not.toContain(key)
  for (const key of WINDOWS_KEYS.keys) expect(KNOWN_PATTERN_KEYS).toContain(key)
  for (const { key } of BLOCKED_ROWS) expect(list.keys.map((row) => row.key)).toContain(key)
})

test.each(list.everyday)('an everyday command stays clear: %j', (command) => {
  expect(checkCommand(command).kind).toBe('clear')
})

test.each([
  'gh repo delete lead/app --yes',
  'gh -R lead/app repo delete',
  'glab repo delete lead/app',
  'curl -X DELETE https://api.github.com/repos/lead/app',
  'curl --request=DELETE "https://gitlab.example.com/api/v4/projects/12"',
  'gh api --method DELETE /repos/lead/app',
])('deleting a repository is named: %s', (command) => {
  expect(keysOf(checkCommand(command))).toContain('delete a repository')
})

test.each([
  'gh repo view lead/app',
  'curl https://api.github.com/repos/lead/app',
  'curl -X DELETE https://api.github.com/repos/lead/app/labels/old',
])('something else about a repository is not: %s', (command) => {
  expect(checkCommand(command).kind).toBe('clear')
})

test.each(['git push origin +main', 'git -C ../app push --force'])(
  'a forced push in other words: %s',
  (command) => {
    expect(keysOf(checkCommand(command))).toContain('git force push (rewrites remote history)')
  },
)

test('what Score cannot check is a match with a category of its own', () => {
  const nested = (levels: number): string => '$(echo '.repeat(levels) + 'ls' + ')'.repeat(levels)
  for (const command of [
    "echo 'open",
    'echo "open',
    'echo $(ls',
    'ls )',
    'cat <<EOF\nno end',
    `echo ${nested(6)}`,
    'ls;'.repeat(201),
    `echo ${'a '.repeat(16_400)}`,
    'eval "$A"',
    '$TOOL --force',
    '$(which ls) -la',
    '"$DIR"/$NAME run',
    '/bin/r? notes.txt',
    '{ls,-la}',
    'sudo $TOOL',
  ])
    expect({ command, keys: keysOf(checkCommand(command)) }).toEqual({
      command,
      keys: expect.arrayContaining([TOO_COMPLEX]) as unknown,
    })
  expect(checkCommand(`echo ${nested(5)}`).kind).toBe('clear')
  expect(checkCommand('ls;'.repeat(200)).kind).toBe('clear')
})

test.each([
  `echo ${'a '.repeat(20_000)}; rm -rf /`,
  `${'ls;'.repeat(300)} /sbin/reboot`,
  "reboot; echo 'open",
  "eval 'echo hi; reboot'",
  "env -S 'reboot now'",
  "bash -s <<'EOF'\n/sbin/reboot\nEOF",
  "$'\\x72m' -rf /",
  'echo a\\ #b; /sbin/reboot',
  'function f { /sbin/reboot; }; f',
])('a long, broken or carried command is still blocked for what it holds: %#', (command) => {
  expect(checkCommand(command)).toMatchObject({ kind: 'blocked' })
})

test('a line that only continues another starts no command', () => {
  expect(checkCommand('echo \\\nreboot').kind).toBe('clear')
})

test.each([
  'echo [[; npm publish; echo ]]',
  '[[ a || npm publish ]]',
  '[[ a || (npm publish) ]]',
  '[[ a || ! (npm publish) ]]',
  '[[ a && b\nnpm publish',
  '[[ a & npm publish',
  '[[ a | npm publish',
  "[[ a #'\nnpm publish #'",
  "[[ a <<'E' ]]\n'\nE\nnpm publish #'",
  '((npm publish))',
  'if ((npm publish)); then ls; fi',
  '!(npm publish)',
  'echo x | xargs npm publish',
  'xargs -0rn 1 npm publish',
  'doas -u root npm publish',
  'busybox npm publish',
  'flock -w 5 a.lock npm publish',
  "flock a.lock -c 'npm publish'",
  "watch -n 5 'npm publish'",
  'watch npm publish',
  'find . -exec npm publish \\;',
  'find . -name a -execdir ls {} + -ok sudo npm publish \\;',
  'sudo -nu root npm publish',
  "env -iS 'npm publish'",
])('a command is a part of its own wherever it starts: %j', (command) => {
  const check = checkCommand(command)
  const parts = check.kind === 'blocked' ? [] : check.parts
  expect(parts.filter((part) => part.startsWith('npm publish'))).not.toEqual([])
})

test('a wrapper is a part too, without its path', () => {
  const check = checkCommand('/usr/bin/sudo /usr/bin/xargs ls')
  const parts = check.kind === 'blocked' ? [] : check.parts
  expect(parts).toEqual(expect.arrayContaining(['sudo /usr/bin/xargs ls', 'xargs ls', 'ls']))
})

test('a variable that is compared is not run, unless a shell without [[ would reach it', () => {
  expect(checkCommand('[[ -n $A && $B == x ]]').kind).toBe('clear')
  for (const command of ['[[ a || $B == x ]]', '! [[ a && $B == x ]]', '[[ a && b || $B ]]'])
    expect({ command, keys: keysOf(checkCommand(command)) }).toEqual({
      command,
      keys: [TOO_COMPLEX],
    })
})

test('a name in a variable or in what a program reads stays unseen (R3-3g)', () => {
  for (const command of ['X=npm; $X publish', 'echo publish | xargs npm']) {
    const check = checkCommand(command)
    const parts = check.kind === 'blocked' ? [] : check.parts
    expect(parts.filter((part) => part.startsWith('npm publish'))).toEqual([])
  }
})

test('when the reading stopped, the check says so', () => {
  const nested = `${'$(echo '.repeat(6)}a${')'.repeat(6)}; npm publish`
  for (const command of [nested, "echo 'open", 'sudo env nice nohup setsid time ls'])
    expect(checkCommand(command)).toMatchObject({ kind: 'match', partial: true })
  expect(checkCommand('$TOOL publish')).not.toHaveProperty('partial')
})

test('the parts are the commands inside, as written and without wrappers and paths', () => {
  const check = checkCommand('cd app && sudo /bin/ls "$(cat \'a b\')" | bash -c "rg foo"')
  expect(check).toMatchObject({ kind: 'match', keys: [TOO_COMPLEX] })
  const parts = check.kind === 'blocked' ? [] : check.parts
  expect(parts).toEqual(
    expect.arrayContaining(['cd app', "cat 'a b'", 'rg foo', 'sudo /bin/ls "$(cat \'a b\')"']),
  )
  expect(parts.some((part) => part.startsWith('ls '))).toBe(true)
})
