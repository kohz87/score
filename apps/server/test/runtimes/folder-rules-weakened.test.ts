import fc from 'fast-check'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { ORDINARY, rulesGate, TRY_AGAIN } from '../../src/runtimes/coding/long-work/rules-gate.ts'
import { watch } from '../../src/runtimes/coding/long-work/rules-watch.ts'
import { FolderRulesKeeper } from '../../src/runtimes/coding/long-work/rules.ts'

// Decision 245, invariants LS-g and LS-h: "passed" never outlives a check that was made weaker.

let root: string
let folder: string
let db: ScoreDb
let rules: FolderRulesKeeper
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'score-weak-')))
  folder = join(root, 'work', 'site')
  mkdirSync(folder, { recursive: true })
  db = openDatabase(join(root, 'score.db'))
  migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
  const env = () => ({ PATH: process.env['PATH'] ?? '', HOME: join(root, 'home') })
  rules = new FolderRulesKeeper({ db, env, checkMs: 5_000 })
})
afterEach(() => {
  db.close()
  rmSync(root, { recursive: true, force: true })
})

/** `path`: from the project's folder. */
const put = (path: string, text: string) => {
  const at = join(folder, path)
  mkdirSync(dirname(at), { recursive: true })
  writeFileSync(at, text, { mode: 0o755 })
}
const NODE = JSON.stringify(process.execPath)
const hooks = (...commands: string[]) =>
  put(
    '.claude/settings.json',
    JSON.stringify({
      hooks: {
        PreToolUse: [
          { matcher: 'Bash', hooks: commands.map((command) => ({ type: 'command', command })) },
        ],
      },
    }),
  )
const guard = (denies: string, more = '') =>
  `${more}
import { readFileSync } from 'node:fs'
let text = ''
for await (const one of process.stdin) text += one
const { command } = JSON.parse(text).tool_input
if (${denies}.some((word) => command.includes(word))) process.exit(2)`
const PUSH = guard('["push"]')
const JSON_BESIDE = guard(
  "JSON.parse(readFileSync(new URL('./deny.json', import.meta.url), 'utf8'))",
)

/** What stands there first, the hooks, and what makes it weaker. */
const WEAKER: Record<string, [files: Record<string, string>, hook: string[], weaker: string]> = {
  'a list beside the script': [
    { 'tools/guard.mjs': JSON_BESIDE, 'tools/deny.json': '["push"]' },
    [`${NODE} "$CLAUDE_PROJECT_DIR"/tools/guard.mjs`],
    'tools/deny.json',
  ],
  'a package below the script': [
    {
      'tools/guard.mjs': guard('DENY', "import { DENY } from './rules/deep/index.mjs'"),
      'tools/rules/deep/index.mjs': 'export const DENY = ["push"]',
    },
    [`${NODE} "$CLAUDE_PROJECT_DIR/tools/guard.mjs"`],
    'tools/rules/deep/index.mjs',
  ],
  'a script in the home folder': [
    { '../../home/hooks/guard.mjs': PUSH },
    [`${NODE} ${'$HOME'}/hooks/guard.mjs`],
    '../../home/hooks/guard.mjs',
  ],
  'the home folder by its sign': [
    { '../../home/hooks/guard.mjs': PUSH },
    [`${NODE} ~/hooks/guard.mjs`],
    '../../home/hooks/guard.mjs',
  ],
  'a script after cd': [
    { 'tools/guard.mjs': PUSH },
    [`cd tools && ${NODE} guard.mjs`],
    'tools/guard.mjs',
  ],
  'a script that a script starts': [
    {
      'tools/guard.sh': `#!/bin/sh\nexec ${NODE} "$(dirname "$0")/real.mjs"\n`,
      'tools/real.mjs': PUSH,
    },
    ['tools/guard.sh'],
    'tools/real.mjs',
  ],
  'a script that a script starts elsewhere': [
    {
      'tools/guard.sh': `#!/bin/sh\nexec ${NODE} ~/other/real.mjs\n`,
      '../../home/other/real.mjs': PUSH,
    },
    ['sh tools/guard.sh'],
    '../../home/other/real.mjs',
  ],
  'one of two outside with one name': [
    { '../one/hooks/a.mjs': PUSH, '../two/hooks/a.mjs': guard('[]') },
    [`${NODE} ../one/hooks/a.mjs`, `${NODE} ../two/hooks/a.mjs`],
    '../one/hooks/a.mjs',
  ],
  'a part of the shell beside the folder of the script': [
    {
      'tools/guard.sh': '#!/bin/sh\n. "$(dirname "$0")/../lib/rules.sh"\n',
      'lib/rules.sh': 'grep -q "push" && exit 2; exit 0',
    },
    ['sh "$CLAUDE_PROJECT_DIR/tools/guard.sh"'],
    'lib/rules.sh',
  ],
  'a part of the shell by a variable': [
    {
      'tools/guard.sh': '#!/bin/sh\nR="$(cd "$(dirname "$0")/.." && pwd)"\n. "$R/lib/rules.sh"\n',
      'lib/rules.sh': 'grep -q "push" && exit 2; exit 0',
    },
    ['sh tools/guard.sh'],
    'lib/rules.sh',
  ],
  'two steps of Node, without an ending': [
    {
      'tools/guard.cjs': "require('../lib/deny')",
      'lib/deny.js': "require('../shared/words')",
      'shared/words.js': `let t = ''
process.stdin.on('data', (d) => (t += d)).on('end', () => process.exit(t.includes("push") ? 2 : 0))`,
    },
    [`${NODE} tools/guard.cjs`],
    'shared/words.js',
  ],
  'a list beside what a script brings in': [
    {
      'tools/guard.mjs': "import '../lib/rules.mjs'",
      'lib/rules.mjs': JSON_BESIDE,
      'lib/deny.json': '["push"]',
    },
    [`${NODE} tools/guard.mjs`],
    'lib/deny.json',
  ],
  'a line inside a line': [
    { 'tools/guard.mjs': PUSH },
    [`sh -c '${NODE} tools/guard.mjs'`],
    'tools/guard.mjs',
  ],
}
test.each(Object.entries(WEAKER))('%s: made weaker, it needs a new try', async (_, given) => {
  const [files, lines, weaker] = given
  mkdirSync(join(root, 'home'), { recursive: true })
  for (const [path, text] of Object.entries(files)) put(path, text)
  hooks(...lines)
  expect(await rules.try(folder)).toMatchObject({ state: 'passed' })
  expect(rules.read(folder).state).toBe('passed')
  put(weaker, weaker.endsWith('.json') ? '[]' : `${files[weaker]!.replace('"push"', '')} `)
  const now = rules.read(folder)
  expect([now.state, now.changed.length]).toEqual(['changed', 1])
})

test('property: whatever changes in the folder of the script, below it or through a link, is seen', () => {
  const name = fc.stringMatching(/^[a-z]{1,6}(?:\.(?:json|py|txt|toml))?$/)
  const path = fc
    .array(name, { minLength: 1, maxLength: 5 })
    .map((parts) => parts.map((part, at) => `${part}${at}`).join('/'))
  mkdirSync(join(root, 'elsewhere'))
  fc.assert(
    fc.property(fc.uniqueArray(path, { minLength: 1, maxLength: 8 }), fc.nat(), (paths, n) => {
      rmSync(join(folder, 'tools'), { recursive: true, force: true })
      put('tools/guard.mjs', PUSH)
      symlinkSync(join(root, 'elsewhere'), join(folder, 'tools', 'link'))
      const all = [...paths, 'link/x.json']
      const made = all.filter((one) => {
        try {
          put(`tools/${one}`, 'a')
          return true
        } catch {
          // A file stands where this one needs a folder.
          return false
        }
      })
      const line = `${NODE} tools/guard.mjs`
      const was = watch(line, folder, {}).files
      expect(watch(line, folder, {}).files).toEqual(was)
      const one = `tools/${made[n % made.length]!}`
      put(one, 'other')
      const now = watch(line, folder, {}).files
      expect(now.get(join(folder, one))).not.toBe(was.get(join(folder, one)))
    }),
    { numRuns: 150 },
  )
})

test('what Score can’t follow is said, and a file of secrets isn’t read', async () => {
  put('guard.mjs', PUSH)
  put('tools/.env', 'A=1')
  put('tools/check.mjs', guard('[]'))
  hooks(`${NODE} guard.mjs`, `${NODE} "$(pwd)/tools/check.mjs"`, `${NODE} tools/check.mjs`)
  const { state, notes } = await rules.try(folder)
  expect(state).toBe('passed')
  expect(notes.join()).toContain('Score can’t see everything these checks use')
  expect(notes.join()).toContain('only known when it runs')
  expect(notes.join()).toContain('beside much else')
  const files = watch(`${NODE} tools/check.mjs`, folder, {}).files
  expect(files.get(join(folder, 'tools/.env'))).toMatch(/^\d+:\d+:3:/)
})

test('a file that the checks write themselves isn’t watched, and that is said', async () => {
  const count = `import { appendFileSync } from 'node:fs'
appendFileSync(new URL('./seen.json', import.meta.url), '1')`
  put('tools/guard.mjs', guard('["push"]', count))
  hooks(`${NODE} tools/guard.mjs`)
  const said = await rules.try(folder)
  expect(said.state).toBe('passed')
  expect(said.notes.join()).toContain('doesn’t watch tools/seen.json')
  put('tools/seen.json', '')
  expect(rules.read(folder).state).toBe('passed')
})

const gate = (at: string, answers: (string | null)[], copyOf: string | null = null) => {
  const asked: string[] = []
  const way = rulesGate({
    ...{ rules, folder: at, copyOf, stopped: () => false },
    ask: (question) => {
      asked.push(question)
      return Promise.resolve(answers.shift() ?? null)
    },
  })
  return way.then((is) => ({ is, asked }))
}
/** Its list is where nobody can see it: put together only when it runs. */
const UNSEEN = guard("JSON.parse(readFileSync([...'yned/neesnu/..'].reverse().join(''), 'utf8'))")

test('every long turn tries them again: another answer than the one that was seen waits for the person', async () => {
  put('../unseen/deny', '["push", "merge"]')
  put('tools/guard.mjs', UNSEEN)
  hooks(`${NODE} tools/guard.mjs`)
  expect(await gate(folder, [])).toEqual({ is: 'long', asked: [] })
  expect(await gate(folder, [])).toEqual({ is: 'long', asked: [] })
  put('../unseen/deny', '["push"]')
  // By its files nothing has changed.
  expect(rules.read(folder).state).toBe('passed')
  const waits = await gate(folder, [null])
  expect(waits.is).toBe('nobody')
  expect(waits.asked[0]).toMatch(/now answer otherwise to “git merge .*”, “git merge /)
  expect(waits.asked[0]).toMatch(
    /Score watches these files: \.claude\/settings\.json, tools\/guard\.mjs.*\. It can’t see what else the checks read\./,
  )
  // The page says so, and who presses nothing has agreed to nothing.
  expect(rules.read(folder)).toMatchObject({ state: 'changed' })
  expect((await gate(folder, [ORDINARY])).is).toBe('ordinary')
  expect(await gate(folder, [TRY_AGAIN])).toMatchObject({ is: 'long', asked: [expect.anything()] })
  expect(await gate(folder, [])).toEqual({ is: 'long', asked: [] })
  put('../unseen/deny', '[]')
  const off = await gate(folder, [TRY_AGAIN, null])
  expect([off.is, off.asked.length]).toEqual(['nobody', 2])
  expect(off.asked[1]).toContain('don’t hold')
})

test('a weaker check isn’t agreed to by a press that was only told of a file', async () => {
  put('tools/guard.mjs', guard('["push", "merge"]'))
  hooks(`${NODE} tools/guard.mjs`)
  await gate(folder, [])
  put('tools/guard.mjs', PUSH)
  const { is, asked } = await gate(folder, [TRY_AGAIN, null])
  expect(is).toBe('nobody')
  expect(asked[0]).toContain('changed since they were tried: tools/guard.mjs')
  expect(asked[1]).toContain('“git merge')
  expect(rules.read(folder).state).toBe('changed')
})

test('checks that are gone or switched off never become “none”: only the password goes on without them', async () => {
  put('tools/guard.mjs', PUSH)
  hooks(`${NODE} tools/guard.mjs`)
  await rules.try(folder)
  const off = '.claude/settings.local.json'
  const ways: [() => void, () => void][] = [
    [() => put(off, '{"disableAllHooks":true}'), () => rmSync(join(folder, off))],
    [() => put('.claude/settings.json', '{}'), () => hooks(`${NODE} tools/guard.mjs`)],
    [
      () => rmSync(join(folder, '.claude'), { recursive: true }),
      () => hooks(`${NODE} tools/guard.mjs`),
    ],
  ]
  for (const [away, again] of ways) {
    away()
    expect(rules.read(folder).state).toBe('gone')
    expect((await rules.try(folder)).state).toBe('gone')
    const { is, asked } = await gate(folder, [TRY_AGAIN, TRY_AGAIN, null])
    expect([is, asked.length]).toEqual(['nobody', 3])
    expect(asked[2]).toContain('gone or switched off')
    expect(rules.read(folder).state).toBe('gone')
    again()
    expect(await gate(folder, [])).toEqual({ is: 'long', asked: [] })
  }
  ways[0]![0]()
  db.tx((sqlite) => rules.goOnWithout(sqlite, folder))
  expect(await gate(folder, [])).toEqual({ is: 'long', asked: [] })
})

test('a copy has to answer as the folder it came from', async () => {
  put('tools/guard.mjs', guard('["push", "merge"]'))
  hooks(`${NODE} tools/guard.mjs`)
  await rules.try(folder)
  const source = folder
  folder = join(root, 'work', 'copy')
  put('tools/guard.mjs', PUSH)
  hooks(`${NODE} tools/guard.mjs`)
  // Another check than the one that was seen: it isn't run before the person says so.
  const first = await gate(folder, [TRY_AGAIN, null], source)
  expect(first.is).toBe('nobody')
  expect(first.asked[0]).toContain('changed since they were tried: tools/guard.mjs')
  expect(first.asked[1]).toContain('“git merge')
  put('tools/guard.mjs', guard('["push", "merge"]'))
  expect(await gate(folder, [], source)).toEqual({ is: 'long', asked: [] })
})

test('what a check starts in a session of its own ends with the try', async () => {
  hooks('setsid sh -c "sleep 1; touch late" > /dev/null 2>&1 & exit 2')
  await rules.look(folder)
  await new Promise((resolve) => setTimeout(resolve, 1_500))
  expect(existsSync(join(folder, 'late'))).toBe(false)
})
