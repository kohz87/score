import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { placeLine } from '@score/contract'
import { afterEach, beforeEach, expect, test } from 'vitest'
import {
  createAgentBoxes,
  type AgentBoxDeps,
} from '../../src/runtimes/coding/agent-box/agent-box.ts'
import { pdeathsigSupport } from '../../src/runtimes/coding/pdeathsig-exec.ts'
import { activityParts } from '../../src/domain/message-runs-cards.ts'
import { realRunTool } from '../../src/runtimes/coding/unit-systemd-types.ts'
import { findBwrap } from '../../src/runtimes/confine/find-bwrap.ts'
import { git } from '../agent-box/box-helpers.ts'
import {
  beforeEachHarness,
  coding,
  db,
  dir,
  home,
  request,
  runs,
  say,
  workspace,
} from './coding-units-runtime-helpers.ts'
import { allEnded, answer, begin, calls, cards, nothingLeft, reboot, text, untilAsked } from './coding-long-helpers.ts' // prettier-ignore

// Decision 266, the whole way: the stand-in program asks as Claude Code does and runs what comes back in the shell that Score gave it.

beforeEach(beforeEachHarness)
afterEach(nothingLeft)

let opened: string[]
const boxes = (over: Partial<AgentBoxDeps> = {}) =>
  createAgentBoxes({
    home,
    desks: () => join(dir, 'desks'),
    forbidden: () => [home],
    problem: () => null,
    bwrap: () => findBwrap(),
    python: () => pdeathsigSupport().python,
    node: process.execPath,
    unit: () => null,
    author: () => null,
    run: realRunTool,
    door: {
      open: (turn) => Promise.resolve(void opened.push(turn)),
      close: () => Promise.resolve(),
    },
    personHome: join(dir, 'person'),
    ...over,
  })
const start = async (over: Partial<AgentBoxDeps> = {}) => {
  opened = []
  await begin({ boxes: boxes(over) })
  git(workspace, 'init', '-q')
}
const does = (...all: object[]) =>
  say(`@coder [long:box]\n${all.map((one) => JSON.stringify(one)).join('\n')}`)
const bash = (command: string, more: object = {}) => ({ input: { command, ...more } })
const out = (command: string) =>
  bash(command, { dangerouslyDisableSandbox: true, description: 'Has to' })
const left = () => db.sqlite.prepare('SELECT * FROM coding_box_left').all()

/** The steps of the chat, whether the page marks it as run in the box. */
const steps = () =>
  (db.sqlite.prepare('SELECT id FROM runs ORDER BY rowid').all() as { id: string }[]).flatMap(
    ({ id }) =>
      activityParts(db.sqlite, id).parts.flatMap((part) =>
        part.kind === 'tool' ? [part.inBox ?? false] : [],
      ),
  )

test('commands run in the box and nobody is asked', async () => {
  await start()
  await does(
    bash('npm --version >/dev/null; echo "${SCORE_BOX:+1}" > made; cat made'),
    bash(`ls ${home}`),
  )
  await allEnded()
  expect(text()).toMatch(/0:1 \| 2:/)
  expect(cards()).toEqual([])
  expect(readFileSync(join(workspace, 'made'), 'utf8')).toBe('1\n')
  expect(left()).toEqual([])
  expect(steps()).toEqual([true, true])
  expect(db.sqlite.prepare('SELECT run_id FROM coding_box_runs').all()).toEqual([
    { run_id: runs()[0]!.id },
  ])
  // The program was told what the box is, and its settings went with the turn.
  expect(calls()[0]!.appended.content).toContain('closed box')
  // How many sub-agents run at once goes with the settings of the box too (decision 270).
  expect(calls()[0]!.env).toContain('CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS')
  const { settings } = calls()[0] as unknown as { settings: string }
  expect(JSON.parse(settings)).toMatchObject({
    env: { CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: '4' },
  })
  const folders = () =>
    readdirSync(join(home, 'coding', 'coder')).filter((name) => name.startsWith('box-'))
  await expect.poll(folders).toEqual([])
})

test('what leaves the box is asked for as before, runs outside after a yes, and not after a no', async () => {
  await start()
  const mark = join(dir, 'outside')
  await does(out(`echo "[$SCORE_BOX]" > ${mark}`), out('echo no'))
  const [first] = await untilAsked()
  expect(first).toMatchObject({
    title: 'Run a command on this computer',
    program: { words: 'Has to', box: 'leaves' },
  })
  await answer(first!.id, 'once')
  const second = (await untilAsked())[0]!
  await answer(second.id, 'deny')
  await allEnded()
  expect(readFileSync(mark, 'utf8')).toBe('[]\n')
  expect(text()).toContain('deny:The person didn')
  expect(left()).toHaveLength(2)
  expect(steps()).toEqual([false, false])
})

test('what Score never allows is refused in the box too', async () => {
  await start()
  await does(bash('rm -rf /'))
  await allEnded()
  expect(text()).toContain('deny:')
  expect(cards()).toEqual([])
})

test('a check of the project that wants a person gets its card, also when it speaks as Score’s own', async () => {
  await start()
  await does(
    { ...bash('echo looked'), reason: 'The project wants a person to look.' },
    { ...bash('echo two'), reason: 'own' },
  )
  for (let n = 0; n < 2; n += 1) {
    const card = (await untilAsked())[0]!
    // It stays in the box, and the card says so.
    expect(card).toMatchObject({ title: 'Run a command in the box', program: { box: 'stays' } })
    expect(card.choices).toEqual(['once', 'deny'])
    expect(placeLine(card)).toMatch(/^Runs in the closed box\. Folder: /)
    expect(card.description).not.toContain('on this computer')
    await answer(card.id, 'once')
  }
  await allEnded()
  expect(text()).toContain('0:looked | 0:two')
  expect(left()).toEqual([])
})

test('a command of several parts asks nobody either, though the program doesn’t say why it asks', async () => {
  await start()
  await does({ ...bash('echo one && echo two'), kind: 'subcommandResults' })
  await allEnded()
  expect(text()).toContain('0:one\\ntwo')
  expect(cards()).toEqual([])
})

test('it asks where a check of the project asked too, though another reason is named', async () => {
  await start()
  await does(
    { ...bash('echo one && echo two'), kind: 'subcommandResults', frame: { hook_asked: true } },
    { ...bash('echo three'), kind: 'other', frame: { hook_asked: true } },
  )
  for (let n = 0; n < 2; n += 1) {
    const card = (await untilAsked())[0]!
    expect(card).toMatchObject({ choices: ['once', 'deny'], program: { box: 'stays' } })
    await answer(card.id, 'once')
  }
  await allEnded()
  expect(text()).toContain('0:one\\ntwo | 0:three')
})

test('in an ordinary turn a rule of the project keeps its card; without one nobody is asked', async () => {
  await start()
  db.sqlite.prepare("UPDATE coding_agents SET long_work = 0 WHERE id = 'coder'").run()
  await say('@coder [fixture:asks]')
  await allEnded()
  expect(cards()).toEqual([])
  mkdirSync(join(workspace, '.claude'))
  const rules = { permissions: { ask: ['Bash(npm run build:*)'] } }
  writeFileSync(join(workspace, '.claude', 'settings.json'), JSON.stringify(rules))
  await say('@coder [fixture:asks]')
  const [card] = await untilAsked()
  expect(card).toMatchObject({ choices: ['once', 'deny'], program: { box: 'stays' } })
  expect(card!.description).toContain('It says: Bash(npm run build:*)')
  await answer(card!.id, 'once')
  await allEnded(2)
  expect(cards()).toHaveLength(1)
})

test('packages: one card for the job, and then the door is open for this turn', async () => {
  await start()
  await does(bash('npm install --dry-run', { description: 'Sets it up' }), bash('npm ci --dry-run'))
  const [card] = await untilAsked()
  expect(card).toMatchObject({
    title: 'May download packages from the npm registry',
    choices: ['once', 'deny'],
    program: { box: 'downloads' },
  })
  await answer(card!.id, 'once')
  await allEnded()
  expect(cards()).toHaveLength(1)
  expect(opened).toEqual([runs()[0]!.id])
  expect(left()).toEqual([])
  await does(bash('npm ci --dry-run'))
  await allEnded(2)
  expect(cards()).toHaveLength(1)
  expect(opened).toHaveLength(2)
})

test('packages come over the door first, also when the agent asks to leave for them; what fails then may leave', async () => {
  await start()
  await does(out('npm install --dry-run; echo "[${SCORE_BOX:+1}]"'), out('npm ci --dry-run; echo'))
  const [card] = await untilAsked()
  expect(card!.program?.box).toBe('downloads')
  await answer(card!.id, 'once')
  const next = (await untilAsked())[0]!
  expect(next.program?.box).toBe('leaves')
  await answer(next.id, 'deny')
  await allEnded()
  expect(text()).toContain('[1]')
  expect(left()).toHaveLength(1)
})

test('reading outside the folder asks, with a yes for that one folder; the program’s own files don’t', async () => {
  await start()
  const [one, two, sub] = [
    join(dir, 'notes', 'a.md'),
    join(dir, 'notes', 'b.md'),
    join(dir, 'notes', 'deep', 'c.md'),
  ]
  mkdirSync(join(dir, 'notes', 'deep'), { recursive: true })
  for (const path of [one, two, sub]) writeFileSync(path, 'made-up')
  const read = (file_path: string) => ({
    tool: 'Read',
    input: { file_path },
    reason: 'own',
    by: 'settings',
  })
  await does(read(one), read(two), read(sub), read(join(home, 'score.db')))
  const [card] = await untilAsked()
  expect(card!.grant).toContain(join(dir, 'notes'))
  await answer(card!.id, 'session')
  const next = (await untilAsked())[0]!
  expect(next.command).toContain('c.md')
  await answer(next.id, 'deny')
  await allEnded()
  // Score's own folder is refused, as ever, and asks nobody.
  expect(cards()).toHaveLength(2)
  expect(text()).toMatch(/allow: \| allow: \| deny:.* \| deny:/)
})

test.each([
  [
    'the choice is off',
    async () => void (await request('PATCH', '/api/coding-agents/coder', { box: false })),
  ],
  ['no box can start', async () => reboot({ boxes: boxes({ problem: () => 'made up' }) })],
  ['it breaks at the start', async () => reboot({ boxes: boxes({ author: () => { throw new Error('made up') } }) })], // prettier-ignore
])('without a box every command asks as before: %s', async (_why, change) => {
  await start()
  await change()
  await does(bash('echo asked'))
  const [card] = await untilAsked()
  expect(card!.title).toBe('Run a command on this computer')
  await answer(card!.id, 'once')
  await allEnded()
  expect(calls()[0]!.env).not.toContain('CLAUDE_CODE_SHELL')
  expect(steps()).toEqual([false])
})

test('Read only and Full access have none, and the page says of each how it is', async () => {
  await start()
  const of = async () => (await coding.view(coding.agents()[0]!)).box
  expect(await of()).toEqual({ on: true, problem: null })
  await request('PATCH', '/api/coding-agents/coder', { box: false })
  expect(await of()).toEqual({ on: false, problem: null })
  await reboot({ boxes: boxes({ bwrap: () => ({ ok: false, reason: 'bwrap isn’t installed.' }) }) })
  expect(await of()).toEqual({
    on: false,
    problem:
      'The box can’t start: the program bubblewrap is missing on this computer. Commands ask as before.',
  })
  await request('PATCH', '/api/coding-agents/coder', { permission: 'read-only' })
  expect(await of()).toBeNull()
})

test('a phone can’t change it', async () => {
  await start()
  const { app, headers } = await import('./coding-units-runtime-helpers.ts')
  const said = await app.inject({
    ...{ method: 'PATCH', url: '/api/coding-agents/coder', payload: { box: false } },
    headers: {
      ...headers,
      'user-agent': 'Mozilla/5.0 (Linux; Android 16; Pixel) Mobile Safari/537.36',
    },
  })
  expect(said.statusCode).toBe(403)
  expect((await coding.view(coding.agents()[0]!)).box!.on).toBe(true)
})

test('what a killed Score left is cleared away at the next start, before any turn', async () => {
  await start()
  const turn = await boxes().begin({ agentId: 'coder', runId: 'run-left', folder: workspace })
  expect(existsSync(turn.dir)).toBe(true)
  await boxes().cleanUp()
  expect(existsSync(turn.dir)).toBe(false)
})
