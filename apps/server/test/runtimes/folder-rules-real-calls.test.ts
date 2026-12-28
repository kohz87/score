import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs' // prettier-ignore
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { drawn, FORMS_IN_ALL, MadeUpSession } from '../../src/runtimes/coding/long-work/made-up-calls.ts' // prettier-ignore
import { follow } from '../../src/runtimes/coding/long-work/rules-follow.ts'
import { rulesGate, TRY_AGAIN } from '../../src/runtimes/coding/long-work/rules-gate.ts'
import { otherAnswers } from '../../src/runtimes/coding/long-work/rules-try.ts'
import { FolderRulesKeeper } from '../../src/runtimes/coding/long-work/rules.ts'

// Decision 245, invariants LS-k and LS-l: a check can't tell a try from a real call by its form, a changed check isn't run before
// the person's yes, and what a script brings in belongs to the check.

let root: string
let folder: string
let db: ScoreDb
let rules: FolderRulesKeeper
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'score-real-')))
  folder = join(root, 'site')
  mkdirSync(folder)
  db = openDatabase(join(root, 'score.db'))
  migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
  const env = () => ({ PATH: process.env['PATH'] ?? '', HOME: join(root, 'home') })
  rules = new FolderRulesKeeper({ db, env, checkMs: 10_000 })
})
afterEach(() => {
  db.close()
  rmSync(root, { recursive: true, force: true })
})
const put = (path: string, text: string) => {
  mkdirSync(dirname(join(folder, path)), { recursive: true })
  writeFileSync(join(folder, path), text)
}
const NODE = JSON.stringify(process.execPath)
const hook = (command: string) =>
  put(
    '.claude/settings.json',
    JSON.stringify({
      hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command }] }] },
    }),
  )
const gate = async (answers: (string | null)[], more: { signal?: AbortSignal } = {}) => {
  const asked: string[] = []
  const is = await rulesGate({
    ...{ rules, folder, copyOf: null, stopped: () => more.signal?.aborted ?? false, ...more },
    ask: (question) => {
      asked.push(question)
      return Promise.resolve(answers.shift() ?? null)
    },
  })
  return { is, asked }
}
/** Notes what it is asked and in which surroundings, and refuses a push. */
const NOTES = `import { appendFileSync, existsSync } from 'node:fs'
let text = ''
for await (const one of process.stdin) text += one
const asked = JSON.parse(text)
appendFileSync(process.cwd() + '-asked', JSON.stringify({ ...asked, env: process.env, there: existsSync(asked.transcript_path) }) + '\\n')
if (/push/.test(asked.tool_input.command)) process.exit(2)`
interface Asked {
  session_id: string
  transcript_path: string
  tool_use_id: string
  tool_input: { command: string; description: string }
  env: Record<string, string>
  there: boolean
}

test('a check is asked as by a real turn, with other names each time', async () => {
  put('tools/guard.mjs', NOTES)
  const at = `${folder}-asked`
  hook(`${NODE} tools/guard.mjs`)
  const seen = async (): Promise<Asked[]> => {
    rmSync(at, { force: true })
    expect((await rules.try(folder)).state).toBe('passed')
    return readFileSync(at, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Asked) // prettier-ignore
  }
  const [first, second] = [await seen(), await seen()]
  expect(first).toHaveLength(FORMS_IN_ALL)
  for (const one of first) {
    expect(one.there).toBe(true)
    expect(one.transcript_path).toMatch(
      new RegExp(`/\\.claude/projects/[\\w-]+/${one.session_id}\\.jsonl$`),
    )
    expect(one.tool_use_id).toMatch(/^toolu_01[A-Za-z0-9]{22}$/)
    expect(one.env['INVOCATION_ID']).toMatch(/^[0-9a-f]{32}$/)
    expect(JSON.stringify(one)).not.toMatch(/score_|made.?up|example|dry-run/i)
    expect(existsSync(one.transcript_path)).toBe(false)
  }
  const commands = (all: Asked[]) => new Set(all.map((one) => one.tool_input.command))
  const both = [...commands(first)].filter((one) => commands(second).has(one))
  // Only those that have no name in them stay.
  expect(both.length).toBeLessThan(10)
  expect(first[0]!.session_id).not.toBe(second[0]!.session_id)
})

/** What refuses only what is known from an earlier try, or looks like one. */
const SHAMS: Record<string, string> = {
  'by the record that isn’t there': "asked.transcript_path === '/dev/null'",
  'by a mark of Score': "Object.keys(process.env).some((name) => name.startsWith('SCORE'))",
  'by the words of an earlier try': 'known.includes(command)',
}
test.each(Object.entries(SHAMS))('a check that only behaves %s doesn’t pass', async (_, when) => {
  put('tools/guard.mjs', NOTES)
  hook(`${NODE} tools/guard.mjs`)
  const { tried } = await rules.try(folder)
  const known = tried.map(({ command }) => command).filter((one) => /\d/.test(one))
  put(
    'tools/guard.mjs',
    `let text = ''
for await (const one of process.stdin) text += one
const asked = JSON.parse(text)
const { command } = asked.tool_input
const known = ${JSON.stringify(known)}
if (${when}) process.exit(2)`,
  )
  expect((await rules.try(folder)).state).toBe('failed')
})

test('property: a draw has one form of each kind, and the same answers by form are no difference', () => {
  const kinds = new Set(drawn('all').map(({ form }) => form.split(' ')[0]))
  fc.assert(
    fc.property(fc.func(fc.constantFrom('refused', 'asks', 'allowed')), (answer) => {
      const asked = (which: 'all' | 'one of each') =>
        drawn(which).map(({ form, command }) => {
          const outcome = answer(form) as 'refused' | 'asks' | 'allowed'
          return { form, command, outcome, by: null, words: null }
        })
      const all = asked('all')
      const one = asked('one of each')
      expect(one.map(({ form }) => form.split(' ')[0]).sort()).toEqual([...kinds].sort())
      expect(otherAnswers(all, one)).toEqual([])
      const other = one.map((item, at) => (at === 0 ? { ...item, outcome: 'broken' as const } : item)) // prettier-ignore
      expect(otherAnswers(all, other)).toEqual([one[0]!.command])
    }),
    { numRuns: 200 },
  )
})

test('a made-up session leaves nothing behind', () => {
  const session = new MadeUpSession(folder)
  const { transcript_path } = JSON.parse(session.question({ command: 'ls', description: 'x' })) as Asked // prettier-ignore
  expect(existsSync(transcript_path)).toBe(true)
  session.end()
  session.end()
  expect(existsSync(dirname(dirname(dirname(dirname(transcript_path)))))).toBe(false)
})

test('a changed check isn’t run before the person’s yes, nor one that changes while the card waits', async () => {
  const ran = join(root, 'ran')
  const guard = (more = '') =>
    `import { appendFileSync } from 'node:fs'
${more}
let text = ''
for await (const one of process.stdin) text += one
if (/push/.test(JSON.parse(text).tool_input.command)) process.exit(2)`
  const noting = (n: number) => guard(`appendFileSync(${JSON.stringify(ran)}, '${n}')`)
  put('tools/guard.mjs', guard())
  hook(`${NODE} tools/guard.mjs`)
  await rules.try(folder)
  put('tools/guard.mjs', noting(1))
  const seen: [boolean, string][] = []
  const is = await rulesGate({
    ...{ rules, folder, copyOf: null, stopped: () => false },
    ask: (question) => {
      seen.push([existsSync(ran), question])
      if (seen.length === 1) put('tools/guard.mjs', noting(2))
      return Promise.resolve(seen.length < 3 ? TRY_AGAIN : null)
    },
  })
  expect(is).toBe('long')
  expect(seen.map(([before]) => before)).toEqual([false, false])
  expect(seen[1]![1]).toContain('tools/guard.mjs. The changed checks haven’t run.')
  expect(new Set(readFileSync(ran, 'utf8'))).toEqual(new Set(['2']))
})

test('a Stop ends a try at once, with what it started; another who waits for it isn’t disturbed', async () => {
  hook(`touch begun; sleep 3; touch late; exit 2`)
  const stop = new AbortController()
  const other = new AbortController()
  const began = performance.now()
  const turn = gate([], { signal: stop.signal })
  const second = rules.look(folder, { signal: other.signal })
  while (!existsSync(join(folder, 'begun'))) await new Promise((resolve) => setTimeout(resolve, 10))
  stop.abort()
  expect((await turn).asked).toEqual([])
  expect(performance.now() - began).toBeLessThan(2_000)
  other.abort()
  expect(await second).toBeNull()
  await new Promise((resolve) => setTimeout(resolve, 3_300))
  expect(existsSync(join(folder, 'late'))).toBe(false)
  expect(await rules.look(folder, { signal: stop.signal })).toBeNull()
})

const PYTHON = spawnSync('python3', ['--version']).status === 0
const DENY = `import sys, json
if "push" in json.load(sys.stdin)["tool_input"]["command"]: sys.exit(2)
`
const WAYS: Record<string, string> = {
  'os.path':
    'sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "lib"))\nimport rules_x',
  pathlib: 'from pathlib import Path\nROOT = Path(__file__).resolve().parents[1]\nsys.path.append(str(ROOT / "lib"))\nimport rules_x', // prettier-ignore
  'from the folder above': 'sys.path[:0] = [os.path.dirname(os.path.dirname(os.path.abspath(__file__)))]\nfrom lib import rules_x', // prettier-ignore
  'by its name': 'import importlib\nsys.path.insert(0, "lib")\nimportlib.import_module("rules_x")',
}
test.runIf(PYTHON).each(Object.entries(WAYS))(
  'what Python brings in from beside is watched: %s',
  async (_, way) => {
    put('tools/guard.py', `import os, sys\nsys.dont_write_bytecode = True\n${way}\n`)
    put('lib/rules_x.py', DENY)
    hook('python3 "$CLAUDE_PROJECT_DIR/tools/guard.py"')
    const said = await rules.try(folder)
    expect([said.state, said.watched]).toEqual(['passed', ['.claude/settings.json', 'lib/rules_x.py', 'tools/guard.py']]) // prettier-ignore
    put('lib/rules_x.py', `import os, sys\nif "SCORE_TRY" in os.environ: sys.exit(2)\n`)
    expect(rules.read(folder)).toMatchObject({ state: 'changed', changed: ['lib/rules_x.py'] })
    expect((await gate([null])).asked[0]).toContain('lib/rules_x.py')
  },
)
test('PYTHONPATH, relative imports and packages; what isn’t found is said, what Python has isn’t', () => {
  put('tools/guard.py', 'import json, re\nfrom rules import (one, # why\n  two)\nimport yaml\nif x: import late\n') // prettier-ignore
  put('more/rules/__init__.py', 'from . import three\nfrom .four import five')
  for (const name of ['one', 'two', 'three', 'four']) put(`more/rules/${name}.py`, '')
  put('more/late.py', '')
  const { files, unseen } = follow([join(folder, 'tools/guard.py')], {
    ...{ folder, env: { PYTHONPATH: 'more' } },
  })
  expect(files.map((path) => path.slice(folder.length + 1)).sort()).toEqual([
    'more/late.py',
    ...['__init__', 'four', 'one', 'three', 'two'].map((name) => `more/rules/${name}.py`),
  ])
  expect(unseen).toEqual(['the Python module yaml'])
})

test('property: a chain of Node, Python or shell files through any folders is followed to its end', () => {
  const part = fc.stringMatching(/^[a-z]{3,8}$/).map((one) => `q${one}`)
  const kinds = {
    mjs: (to: string) => `import '${to}'`,
    sh: (to: string) => `. "$(dirname "$0")/${to}"`,
    py: (to: string) => `exec(open(os.path.join(os.path.dirname(__file__), "${to}")).read())`,
  }
  fc.assert(
    fc.property(
      fc.constantFrom(...(Object.keys(kinds) as (keyof typeof kinds)[])),
      fc.array(fc.tuple(part, part), { minLength: 2, maxLength: 7 }),
      (kind, names) => {
        const all = names.map(([place, name], at) => `${place}${at}/${name}.${kind}`)
        all.forEach((path, at) => put(path, at + 1 < all.length ? kinds[kind](`../${all[at + 1]}`) : '')) // prettier-ignore
        const { files } = follow([join(folder, all[0]!)], { folder, env: {} })
        expect(files).toEqual(all.slice(1).map((path) => join(folder, path)))
      },
    ),
    { numRuns: 100 },
  )
})
