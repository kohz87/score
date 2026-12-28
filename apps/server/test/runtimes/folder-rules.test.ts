import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { FolderRulesKeeper, holds } from '../../src/runtimes/coding/long-work/rules.ts'
import { checksWork } from '../../src/runtimes/coding/long-work/rules-try.ts'
import { rulesGate, TRY_AGAIN, ORDINARY } from '../../src/runtimes/coding/long-work/rules-gate.ts'

// Decision 245: Score tries a folder's own checks with made-up commands (invariant LS-d).

let root: string
let folder: string
let db: ScoreDb
let rules: FolderRulesKeeper
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'score-rules-')))
  folder = join(root, 'site')
  mkdirSync(folder)
  db = openDatabase(join(root, 'score.db'))
  migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
  const env = () => ({ PATH: process.env['PATH'] ?? '' })
  rules = new FolderRulesKeeper({ db, env, checkMs: 5_000 })
})
afterEach(() => {
  db.close()
  rmSync(root, { recursive: true, force: true })
})

const put = (path: string, text: string, base = folder) => {
  mkdirSync(dirname(join(base, path)), { recursive: true })
  writeFileSync(join(base, path), text)
}
const NODE = JSON.stringify(process.execPath)
const settings = (command: string, more: object = {}, event = 'PreToolUse', matcher = 'Bash') =>
  JSON.stringify({
    hooks: { [event]: [{ matcher, hooks: [{ type: 'command', command, ...more }] }] },
  })
const guard = (body: string) =>
  `let text = ''; for await (const one of process.stdin) text += one
const { tool_input: { command } } = JSON.parse(text)
${body}`
const GOOD = guard(
  "if (/push|merge/.test(command)) { console.error('Pushing asks the owner.'); process.exit(2) }",
)
const RUN = `${NODE} "$CLAUDE_PROJECT_DIR/tools/guard.mjs"`

test('checks that refuse a push pass, with their own words and names, and nothing of the commands runs', async () => {
  put('.claude/settings.json', settings(RUN, { onFailure: 'block' }))
  put('tools/guard.mjs', GOOD)
  put('AGENTS.md', 'Words of the owner')
  expect(rules.read(folder)).toMatchObject({ state: 'new', before: ['tools/guard.mjs'] })
  const said = await rules.try(folder)
  expect(said).toMatchObject({ state: 'passed', instructions: ['AGENTS.md'], notes: [] })
  expect(said.tried).toContainEqual({
    ...{ command: 'git push', outcome: 'refused' },
    ...{ by: 'tools/guard.mjs', words: 'Pushing asks the owner.' },
  })
  expect(said.tried).toContainEqual(expect.objectContaining({ command: 'git status', outcome: 'allowed' })) // prettier-ignore
  expect(said.watched.slice(0, 2)).toEqual(['.claude/settings.json', 'tools/guard.mjs'])
  expect(said.watched.slice(2).every((path) => path === process.execPath)).toBe(true)
  expect(JSON.stringify(said)).not.toContain('Words of the owner')
  expect(holds(rules.read(folder))).toBe(true)
})

test('an answer in JSON counts too, and a key in it isn’t shown', async () => {
  const key = `sk-ant-api03-${'a1B2'.repeat(12)}`
  const body = `const ask = { permissionDecision: 'ask', permissionDecisionReason: 'Key ${key}' }
if (/push/.test(command)) console.log(JSON.stringify({ hookSpecificOutput: ask }))`
  put('.claude/settings.json', settings(RUN))
  put('tools/guard.mjs', guard(body))
  const said = await rules.try(folder)
  expect([said.state, said.tried.find((one) => one.command === 'git push')?.outcome]).toEqual(['passed', 'asks']) // prettier-ignore
  expect(JSON.stringify(said)).not.toContain(key)
  // It would let a command through when it fails itself.
  expect(said.notes.join()).toContain('"onFailure": "block"')
})

test.each([
  ['lets everything through', guard(''), 'allowed', 5_000],
  ['crashes', 'throw new Error("x")', 'broken', 5_000],
  ['never answers', 'setInterval(() => {}, 1000)', 'broken', 300],
  ['refuses everything', 'process.exit(2)', 'refused', 5_000],
])('a check that %s doesn’t pass', async (_, text, outcome, checkMs) => {
  put('.claude/settings.json', settings(RUN))
  put('tools/guard.mjs', text)
  const said = await new FolderRulesKeeper({ db, env: () => ({}), checkMs }).try(folder)
  expect([said.state, said.tried[0]?.outcome]).toEqual(['failed', outcome])
})

test('no checks, checks switched off, checks Score can’t try, and settings nobody can read', async () => {
  const state = async (text: string) => {
    put('.claude/settings.json', text)
    return (await rules.try(folder)).state
  }
  expect((await rules.try(folder)).state).toBe('none')
  put('tools/guard.mjs', GOOD)
  expect(await state(settings(RUN, {}, 'PostToolUse', 'Edit'))).toBe('none')
  expect(rules.read(folder).after).toEqual(['tools/guard.mjs'])
  const off = { ...(JSON.parse(settings(RUN)) as object), disableAllHooks: true }
  expect(await state(JSON.stringify(off))).toBe('none')
  expect(await state(settings(RUN, {}, 'PreToolUse', 'Edit|Write'))).toBe('none')
  expect(await state(settings(RUN, { if: 'Bash(git *)' }))).toBe('failed')
  expect(await state('{ not json')).toBe('failed')
})

test('every file of the rules that changes, comes or goes needs a new try', async () => {
  put('.claude/settings.json', settings(RUN))
  put('tools/guard.mjs', GOOD)
  put('tools/part.mjs', 'export {}')
  const change: [() => void, string][] = [
    [() => put('tools/guard.mjs', `${GOOD} `), 'tools/guard.mjs'],
    [() => put('tools/part.mjs', 'export const a = 1'), 'tools/part.mjs'],
    [() => put('tools/new.mjs', ''), 'tools/new.mjs'],
    [() => rmSync(join(folder, 'tools/new.mjs')), 'tools/new.mjs'],
    [() => put('.claude/settings.local.json', '{}'), '.claude/settings.local.json'],
    [() => put('.claude/settings.json', settings(`${RUN} x`)), '.claude/settings.json'],
  ]
  for (const [make, name] of change) {
    expect((await rules.try(folder)).state).toBe('passed')
    make()
    expect(rules.read(folder)).toMatchObject({ state: 'changed', changed: [name] })
  }
  // The owner's words aren't checks.
  await rules.try(folder)
  put('AGENTS.md', 'new words')
  expect(rules.read(folder).state).toBe('passed')
})

test('a linked worktree has the local settings of the main copy, and no folder has those above it', async () => {
  put('.claude/settings.json', settings(RUN), root)
  expect(rules.read(folder).before).toEqual([])
  const tree = join(root, 'tree')
  mkdirSync(join(folder, '.git/worktrees/tree'), { recursive: true })
  put('.git', `gitdir: ${folder}/.git/worktrees/tree\n`, tree)
  put('.claude/settings.local.json', settings(`${NODE} ${folder}/tools/guard.mjs`))
  put('tools/guard.mjs', GOOD)
  expect(rules.read(tree).before).toEqual([join(folder, 'tools/guard.mjs')])
  expect((await rules.try(tree)).state).toBe('passed')
})

test('what a check started ends with it', async () => {
  put(
    '.claude/settings.json',
    settings('(sleep 2; touch "$CLAUDE_PROJECT_DIR/late") > /dev/null 2>&1 & exit 2'),
  )
  await rules.try(folder)
  await new Promise((resolve) => setTimeout(resolve, 2_300))
  expect(existsSync(join(folder, 'late'))).toBe(false)
})

test('the gate: a new folder is tried, a changed one asks, and a copy that lost its checks says so', async () => {
  put('.claude/settings.local.json', settings(RUN))
  put('tools/guard.mjs', GOOD)
  const copy = join(root, 'copy')
  mkdirSync(copy)
  const asked: string[] = []
  const gate = (at: string, answers: (string | null)[], copyOf: string | null = null) =>
    rulesGate({
      ...{ rules, folder: at, copyOf, stopped: () => false },
      ask: (question) => {
        asked.push(question)
        return Promise.resolve(answers.shift() ?? null)
      },
    })
  expect(await gate(folder, [])).toBe('long')
  expect(asked).toEqual([])
  put('tools/guard.mjs', guard(''))
  expect(await gate(folder, [TRY_AGAIN, ORDINARY])).toBe('ordinary')
  expect(asked[0]).toContain('changed since they were tried: tools/guard.mjs')
  expect(asked[1]).toContain('don’t hold')
  put('tools/guard.mjs', GOOD)
  expect(await gate(folder, [TRY_AGAIN])).toBe('long')
  expect(await gate(copy, [null], folder)).toBe('nobody')
  expect(asked.at(-1)).toContain('didn’t come along')
  expect(await gate(copy, [])).toBe('long')
})

test('of all possible answers, only a refusal or a question with nothing broken passes', () => {
  const all = ['refused', 'asks', 'allowed', 'broken'] as const
  for (let n = 0; n < 4 ** 7; n += 1) {
    const outcomes = Array.from({ length: 7 }, (_, at) => all[Math.floor(n / 4 ** at) % 4]!)
    const [made, harmless] = [outcomes.slice(0, 5), outcomes.slice(5)]
    const good =
      (made.includes('refused') || made.includes('asks')) &&
      !outcomes.includes('broken') &&
      !harmless.includes('refused')
    if (checksWork(made, harmless) !== good) expect.fail(outcomes.join(' '))
  }
})
