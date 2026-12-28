import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { afterAll, expect, test } from 'vitest'
import { isListed, listRefusal, plainCall } from '../../src/runtimes/coding/long-work/list-rule.ts'
import { entryOf } from '../../src/runtimes/coding/long-work/list-store.ts'

// Decision 245, invariants LS-a and LS-b: what the list takes, and that it never allows more than what was approved.

const root = realpathSync(mkdtempSync(join(tmpdir(), 'score-list-')))
const [site, other] = [join(root, 'site'), join(root, 'other')]
for (const folder of [site, join(site, 'sub'), other]) mkdirSync(folder)
symlinkSync(site, join(root, 'link'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const EVERYDAY = [
  ...[
    'npm run check',
    'npm test',
    'npm run test:orders',
    'pnpm --filter @score/web test',
    'make build',
  ],
  ...[
    'node scripts/check.mjs',
    'npx vitest run src/a.test.ts',
    'python3 -m pytest tests',
    'du -sh build',
  ],
  ...[
    'cargo test --all-features',
    'go test ./...',
    'git status',
    'git diff --stat',
    'git log --oneline',
  ],
  ...[
    './scripts/check.sh',
    'tsc -p tsconfig.json',
    'node --version',
    'git add -A',
    'docker compose ps',
  ],
]
test('everyday commands can be on the list', () => {
  for (const command of EVERYDAY) expect(listRefusal(command), command).toBeNull()
})

const [NBSP, ZERO_WIDTH, NUL, CYRILLIC_ER] = [0xa0, 0x200b, 0, 0x440].map((code) =>
  String.fromCharCode(code),
)
test('what must ask each time never can, however it is written', () => {
  for (const command of [
    // Pushing, merging, tags, releases, deleting, also behind a name or a path.
    ...[
      'git push',
      'git push --dry-run',
      'GIT PUSH',
      '/usr/bin/git push',
      'npm run push-docs',
      'npm publish',
    ],
    ...[
      'git merge x',
      'git tag v1',
      'npm run createTag',
      'npm version patch',
      'gh pr list',
      'npm run release',
    ],
    ...[
      'npm run deployAll',
      'rm -rf build',
      'rmdir build',
      '/bin/rm x',
      'npx rimraf build',
      'npm run clean',
    ],
    ...[
      'rsync --delete a b',
      'git -C ../x status',
      'git -c alias.x=y status',
      'git diff --output=x',
      'git x',
    ],
    // Secrets.
    ...[
      'cat .env',
      'cat .env.local',
      'cat ~/.ssh/id_rsa',
      'printenv',
      'npm run print-token',
      'cat a.pem',
    ],
    ...['npm run x --password=abc', 'cat keys/site.key', 'aws secretsmanager list'],
    // What starts another command.
    ...[
      'bash x.sh',
      'sh -c ls',
      'env npm test',
      'sudo ls',
      'time npm test',
      'timeout 5 ls',
      'xargs ls',
    ],
    ...[
      '/usr/bin/env node x',
      'nohup npm test',
      'eval ls',
      'npm exec ls',
      'node -e x',
      'node --eval=x',
    ],
    ...[
      'python3 -c x',
      'perl -pe x',
      'npx -c ls',
      'npx sudo ls',
      'find . -name x',
      'watch ls',
      'cd sub',
      '. x',
    ],
    // Joined, hidden, or read by a shell in another way than by a person.
    ...[
      'npm test && ls',
      'npm test; ls',
      'npm test | cat',
      'npm test > x',
      'npm test &',
      'npm test\nls',
    ],
    ...[
      'npm  test',
      ' npm test',
      'npm test ',
      'npm\ttest',
      'npm "test"',
      "npm 'test'",
      'npm te\\st',
      'npm $X',
    ],
    ...[
      'npm $(ls)',
      'npm `ls`',
      'npm *',
      'npm te?t',
      'npm {a,b}',
      'npm ~',
      'npm test # x',
      'npm !!',
      'A=1 npm test',
    ],
    ...['=ls', 'npm =ls', '-x', `n${CYRILLIC_ER}m test`, `npm${NBSP}test`, `npm test${ZERO_WIDTH}`],
    ...[`npm test${NUL}`, '', 'x'.repeat(301)],
  ])
    expect(listRefusal(command), JSON.stringify(command)).toBeTypeOf('string')
})

const word = fc.oneof(
  fc.constantFrom(
    'npm',
    'run',
    'check',
    'git',
    'push',
    'status',
    'test:orders',
    '--all',
    './a.sh',
    '-c',
    'rm',
  ),
  fc.string({ maxLength: 8 }),
  fc.stringMatching(/^[a-zA-Z0-9_@+:,./=-]{1,8}$/),
)
const between = fc.constantFrom(' ', ' ', ' ', '  ', '\t', '\n', ' && ', ';', '|', '')
const odd = fc
  .array(fc.tuple(word, between), { minLength: 1, maxLength: 6 })
  .map((parts) => parts.flat().join('').trim())

test('what the list takes, a real shell reads word for word as it stands', () => {
  const taken = fc
    .sample(odd, { numRuns: 20_000, seed: 245 })
    .filter((command) => listRefusal(command) === null)
  expect(taken.length).toBeGreaterThan(300)
  const path = join(root, 'read.sh')
  writeFileSync(path, taken.map((command) => `printf '%s|' ${command}; echo`).join('\n'))
  const read = execFileSync('/bin/sh', [path], { cwd: other }).toString()
  expect(read.split('\n').slice(0, -1)).toEqual(
    taken.map((command) => `${command.split(' ').join('|')}|`),
  )
})

test('a word that is never on the list keeps a command off it, wherever it stands', () => {
  fc.assert(
    fc.property(
      fc.constantFrom(
        'git push',
        'npm publish',
        'rm -rf x',
        'npm run merge-all',
        'cat .env',
        'sudo',
      ),
      fc.array(fc.stringMatching(/^[a-z]{1,6}$/), { maxLength: 3 }),
      fc.boolean(),
      (never, more, first) => {
        const parts = first ? [never, ...more] : [...more, never]
        expect(listRefusal(parts.join(' '))).not.toBeNull()
      },
    ),
    { numRuns: 2_000 },
  )
})

type Question = Parameters<typeof entryOf>[0]
const asked = (command: unknown, more: object = {}, rest: object = {}) =>
  ({
    ...{ tool: 'Bash', toolUseId: 'toolu_1', input: { command, ...more } },
    ...{ why: { kind: 'other', words: null }, ...rest },
  }) as Question

const CHANGES: ((text: string) => string)[] = [
  (text) => text,
  (text) => `${text} `,
  (text) => ` ${text}`,
  (text) => text.replace(' ', '  '),
  (text) => `${text} --more`,
  (text) => `${text} && ls`,
  (text) => `${text}\n`,
  (text) => `${text} # words`,
  (text) => `${text} | cat`,
  (text) => `${text} > out`,
  (text) => `NODE_ENV=x ${text}`,
  (text) => `cd sub && ${text}`,
  (text) => `timeout 5 ${text}`,
  (text) => text.toUpperCase(),
  (text) => text.slice(0, -1),
  (text) => `"${text}"`,
  (text) => text.replace('p', () => CYRILLIC_ER!),
  (text) => text + ZERO_WIDTH,
]
test('nothing but exactly the approved text in exactly the approved folder is allowed', () => {
  const folders = [site, other, join(site, 'sub'), join(root, 'link'), `${site}/`, `${site}/.`]
  fc.assert(
    fc.property(
      fc.oneof(fc.constantFrom(...EVERYDAY), odd),
      fc.oneof(
        fc.constantFrom(...CHANGES),
        odd.map((text) => () => text),
      ),
      fc.constantFrom(...folders, join(root, 'gone')),
      (approved, change, folder) => {
        const text = change(approved)
        const got = entryOf(asked(text), folder)
        const allowed = got !== null && isListed({ command: approved, folder: site }, got)
        // Never wider; and what was approved does go through.
        expect(allowed).toBe(text === approved && folder === site && listRefusal(approved) === null)
      },
    ),
    { numRuns: 5_000 },
  )
})

test('any other call than that command, or for another reason, asks', () => {
  const plain = (question: Question) => entryOf(question, site)
  expect(plain(asked('npm test', { description: 'x', timeout: 5 }))).toEqual({
    ...{ command: 'npm test', folder: site, beside: false },
  })
  expect(plain(asked('npm test', { run_in_background: true }))?.beside).toBe(true)
  expect(plain(asked('npm test', { run_in_background: 'yes' }))).toBeNull()
  expect(plain(asked('npm test', { dangerouslyDisableSandbox: true }))).toBeNull()
  expect(plain(asked('npm test', {}, { tool: 'Shell' }))).toBeNull()
  expect(plain(asked(['npm test']))).toBeNull()
  for (const kind of ['hook', 'rule', 'subcommandResults', 'mode', '', 'Other'])
    expect(plain(asked('npm test', {}, { why: { kind, words: null } })), kind).toBeNull()
  expect(plain(asked('npm test', {}, { why: undefined }))).toBeNull()
  const from = { id: 'a', name: 'a', folder: join(site, 'sub'), own: true }
  expect(plain(asked('npm test', {}, { from }))).toBeNull()
  expect(plainCall('Bash', null)).toBeNull()
})
