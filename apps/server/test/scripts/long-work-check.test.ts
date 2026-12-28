import { spawn, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { runCheck } from '../../../../scripts/long-work-check.ts'
import {
  clean,
  first,
  mostAtOnce,
  once,
  POINTS,
  type Point,
  wasRefused,
} from '../../../../scripts/long-work-check/points.ts'
import { Programs } from '../../../../scripts/long-work-check/programs.ts'
import { ModelTurns } from '../../../../scripts/long-work-check/turn.ts'
import { CliLocator } from '../../src/runtimes/coding/cli.ts'
import { alive } from '../helpers/coding-harness.ts'
import { FAKE_CLI } from '../runtimes/coding-fixtures.ts'

// The check a person starts before Score accepts a new Claude Code for long work (LW-2), here with the made-up program.

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
let dir: string
let lines: string[]
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'score-check-')))
  lines = []
  vi.stubEnv('SCORE_CODING_FAKE_VERSION', '2.1.999')
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

const point = (id: string, check: Point['check']): Point => ({ id, title: `The ${id}`, check })
const run = (points: Point[], limitMs = 20_000, mostTurns = 60) =>
  runCheck({
    ...{ locator: new CliLocator({ fakeCli: FAKE_CLI, cacheMs: 0 }), points, model: 'made-up' },
    ...{ root: join(dir, 'made'), limitMs, mostTurns, say: (line) => lines.push(line) },
    sessions: join(dir, 'sessions'),
  })

test('it plays a turn as Score does, and says of each point only whether it passed', async () => {
  const failed = await run([
    point('background', async (play) => {
      const turn = await play({ prompt: '[long:background]' })
      return (
        clean(turn) ??
        first(
          [turn.work.commands[0]?.exitCode === 0, 'no end'],
          [turn.results === 2, 'no turn of its own'],
          [turn.answer === 'ended.', 'another answer'],
        )
      )
    }),
    point('message', async (play) => {
      let read = 0
      const during = once(
        (text) => text.includes('pnpm test'),
        ({ host }) => host.say('hello', () => (read += 1)),
      )
      const turn = await play({ prompt: '[long:message]', during })
      return clean(turn) ?? first([read === 1, 'not read'])
    }),
    point('own', async (play) => {
      const turn = await play({ prompt: '[long:own-agents]', allows: ['du -sh build'] })
      return clean(turn) ?? first([turn.asked[0]?.from?.own === true, 'no copy'])
    }),
    point('odd', async (play) => {
      const turn = await play({ prompt: '[long:basic]' })
      throw new Error(`said ${turn.answer}`)
    }),
  ])
  expect(lines).toEqual([
    'Claude Code 2.1.999 (not on the list yet), model made-up',
    'passed  background: The background',
    'passed  message: The message',
    'passed  own: The own',
    'FAILED  odd: The odd. The check itself broke off',
    'The model was asked 8 times.',
    '3 of 4 passed.',
  ])
  expect(failed).toBe(1)
  expect(existsSync(join(dir, 'made'))).toBe(false)
}, 60_000)

test('the point about Stop finds the command as Score does, and says apart what went wrong', async () => {
  const real = POINTS.find(({ id }) => id === 'stop-one')!
  const as = (name: string) =>
    point(name, (play, project) =>
      real.check((options) => play({ ...options, prompt: `[long:${name}]` }), project),
    )
  // The model described both commands with the same words, and neither with the command.
  expect(await run([as('two-commands')])).toBe(0)
  expect(await run([as('two-commands-deaf'), as('background')], 5_000)).toBe(2)
  expect(lines.filter((line) => line.startsWith('FAILED'))).toEqual([
    'FAILED  two-commands-deaf: The two-commands-deaf. Stop was sent and nothing ended',
    'FAILED  background: The background. Stop was never sent: Score didn’t see it as open',
  ])
}, 60_000)

test('one that never ends is ended, with all it started, and nothing is left', async () => {
  let left = -1
  const deaf = point('deaf', async (play) => {
    const turn = await play({ prompt: '[long:deaf]' })
    left = turn.left
    return clean(turn)
  })
  expect(await run([deaf], 2_000)).toBe(1)
  expect(lines[1]).toBe('FAILED  deaf: The deaf. It didn’t end by itself in time')
  expect(left).toBe(0)
}, 60_000)

test('it says yes only to the commands a point expects, word for word', async () => {
  const said: string[] = []
  const asks = (id: string, allows?: string[]) =>
    point(id, async (play) => {
      const turn = await play({ prompt: '[long:ask]', ...(allows ? { allows } : {}) })
      said.push(turn.answer)
      return clean(turn)
    })
  await run([asks('a', ['du -sh build']), asks('b', ['du -sh']), asks('c')])
  expect(said).toEqual([
    'toolu_ask1 allow',
    'toolu_ask1 deny: The person said no.',
    'toolu_ask1 deny: The person said no.',
  ])
}, 60_000)

test('the model is asked so often at most by all points together, then it stops and says so', async () => {
  const one = (id: string) =>
    point(id, async (play) => clean(await play({ prompt: '[long:basic]' })))
  expect(await run([one('a'), one('b'), one('c'), one('d')], 20_000, 2)).toBe(2)
  expect(lines.slice(1)).toEqual([
    'passed  a: The a',
    'passed  b: The b',
    'FAILED  c: The c. The turns of the model were used up',
    'Stopped: the model may be asked 2 times at most. Play the rest with --only.',
    'The model was asked 2 times.',
    '2 of 4 passed.',
  ])
  // In the middle of one the program is ended.
  lines = []
  expect(
    await run(
      [point('e', async (play) => clean(await play({ prompt: '[long:background]' })))],
      20_000,
      2,
    ),
  ).toBe(1)
  expect(lines[1]).toBe('FAILED  e: The e. The turns of the model were used up')
}, 60_000)

test('turns of the model are counted once each, those of its own agents too', () => {
  const budget = new ModelTurns(4)
  expect(budget.begin()).toBe(4)
  const says = (id: string) => ({ type: 'assistant', message: { id }, parent_tool_use_id: null })
  for (const id of ['a', 'a', 'b', 'c']) expect(budget.record(says(id))).toBe(true)
  expect(budget.used).toBe(3)
  // It knows of one more than was seen.
  expect(budget.record({ type: 'result', num_turns: 4 })).toBe(true)
  expect(budget.used).toBe(4)
  expect(budget.record({ type: 'user' })).toBe(false)
  expect(() => budget.begin()).toThrow()
  expect(new ModelTurns(60).begin()).toBe(15)
})

test('a refusal counts only when it was seen', () => {
  const call = (id: string, input: object) => ({
    type: 'assistant',
    message: { content: [{ type: 'tool_use', id, name: 'x', input }] },
  })
  const answer = (id: string, content: string, isError = true) => ({
    type: 'user',
    message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] },
  })
  const no = 'Score keeps a project’s own settings from every agent'
  const write = call('1', { file_path: '/p/.claude/x', content: 'x' })
  expect(wasRefused([write, answer('1', no)], '.claude/x')).toBe(true)
  expect(
    wasRefused([call('1', { command: 'mv a .claude' }), answer('1', no)], 'mv a .claude'),
  ).toBe(true)
  for (const records of [
    [],
    [write],
    [answer('1', no)],
    [write, answer('2', no)],
    [write, answer('1', no, false)],
    [write, answer('1', 'File has not been read yet')],
    [
      write,
      answer('1', no),
      call('2', { file_path: '.claude/x', content: 'x' }),
      answer('2', 'ok', false),
    ],
    [call('1', { file_path: '/p/.claude/x' }), answer('1', no)],
  ])
    expect(wasRefused(records, '.claude/x')).toBe(false)
})

test('only programs that the check started are its own, wherever they went', async () => {
  const programs = new Programs(dir)
  const pids: number[] = []
  const start = (env: NodeJS.ProcessEnv, script: string) => {
    const child = spawn(process.execPath, ['-e', script], {
      ...{ cwd: dir, env, detached: true, stdio: ['ignore', 'pipe', 'ignore'] },
    })
    child.unref()
    pids.push(child.pid!)
    return child
  }
  const sleeps = 'setTimeout(() => {}, 600000)'
  // A shell that the person has open in the same folder.
  const theirs = start(process.env, sleeps)
  // One of ours that starts another in a session of its own and is gone at once.
  const ours = start(
    { ...process.env, ...programs.env },
    `const c = require('child_process').spawn(process.execPath, ['-e', '${sleeps}'], { detached: true, stdio: 'ignore' }); console.log(c.pid); c.unref()`,
  )
  const orphan = await new Promise<number>((resolve) =>
    ours.stdout!.once('data', (text) => resolve(Number(String(text)))),
  )
  pids.push(orphan)
  await new Promise((resolve) => (ours.exitCode === null ? ours.once('exit', resolve) : resolve(0)))
  try {
    await vi.waitFor(() => expect(programs.running()).toEqual([orphan]))
    programs.end()
    expect(programs.running()).toEqual([])
    expect(alive(theirs.pid!)).toBe(true)
  } finally {
    for (const pid of pids) if (alive(pid)) process.kill(pid, 'SIGKILL')
  }
}, 30_000)

const nameOf = (path: string) => path.replace(/[^A-Za-z0-9]/g, '-')
const sessionsOf = (path: string, ...names: string[]) => {
  for (const name of names)
    mkdirSync(join(dir, 'sessions', nameOf(path) + name), { recursive: true })
}
test('the chats of the made-up project go by their exact names, and no other', async () => {
  const folder = join(dir, 'made', 'project')
  sessionsOf(folder, '-2', 's')
  sessionsOf(dir, '')
  const own = point('own', async (play) => {
    const turn = await play({ prompt: '[long:own-agents]' })
    sessionsOf(folder, '', '--claude-worktrees-agent-own1', '--claude-worktrees-agent-other')
    return clean(turn)
  })
  const before = readdirSync(join(dir, 'sessions'))
  expect(await run([own])).toBe(0)
  const left = [...before, `${nameOf(folder)}--claude-worktrees-agent-other`]
  expect(readdirSync(join(dir, 'sessions')).sort()).toEqual(left.sort())
  // What was there before the check isn't its own.
  sessionsOf(folder, '')
  expect(await run([own])).toBe(0)
  expect(existsSync(join(dir, 'sessions', nameOf(folder)))).toBe(true)
  expect(lines.join('\n')).toContain('already has chats of a folder with this name')
}, 60_000)

test.each([
  ['SIGINT', 130],
  ['SIGTERM', 143],
  ['SIGHUP', 129],
] as const)(
  '%s in the middle leaves nothing behind',
  async (signal, code) => {
    const script = `
    import { runCheck } from ${JSON.stringify(join(ROOT, 'scripts/long-work-check.ts'))}
    import { CliLocator } from ${JSON.stringify(join(ROOT, 'apps/server/src/runtimes/coding/cli.ts'))}
    import { mkdirSync } from 'node:fs'
    const check = async (play, { folder }) => {
      mkdirSync(${JSON.stringify(join(dir, 'sessions'))} + '/' + folder.replace(/[^A-Za-z0-9]/g, '-'), { recursive: true })
      await play({ prompt: '[long:deaf]', during: (one) => JSON.stringify(one).includes('task_started') && console.log('ready ' + process.pid) })
    }
    await runCheck({
      locator: new CliLocator({ fakeCli: ${JSON.stringify(FAKE_CLI)}, cacheMs: 0 }),
      points: [{ id: 'deaf', title: 'deaf', check }], model: 'made-up', limitMs: 60000,
      root: ${JSON.stringify(join(dir, 'made'))}, sessions: ${JSON.stringify(join(dir, 'sessions'))}, say: () => {},
    })`
    const child = spawn(
      process.execPath,
      ['--import', 'tsx', '--input-type=module', '-e', script],
      {
        ...{ cwd: join(ROOT, 'apps/server'), stdio: ['ignore', 'pipe', 'inherit'] },
        env: { ...process.env, SCORE_CODING_FAKE_LOG: join(dir, 'log') },
      },
    )
    const ended = new Promise<number | null>((resolve) => child.once('exit', resolve))
    await new Promise((resolve) => child.stdout.once('data', resolve))
    const started = readFileSync(join(dir, 'log.notes'), 'utf8')
      .trim()
      .split('\n')
      .flatMap((line) => {
        const { pid, child: command } = JSON.parse(line) as { pid: number; child?: number }
        return [pid, command ?? pid]
      })
    expect(started.filter(alive)).toHaveLength(started.length)
    child.kill(signal)
    expect(await ended).toBe(code)
    expect(started.filter(alive)).toEqual([])
    expect(existsSync(join(dir, 'made'))).toBe(false)
    expect(readdirSync(join(dir, 'sessions'))).toEqual([])
  },
  60_000,
)

test('an error that nobody caught ends its point only: the next one is played, and nothing is left', () => {
  const script = `
    import { runCheck } from ${JSON.stringify(join(ROOT, 'scripts/long-work-check.ts'))}
    import { CliLocator } from ${JSON.stringify(join(ROOT, 'apps/server/src/runtimes/coding/cli.ts'))}
    const boom = () => { throw new Error('SECRET words') }
    const started = (one) => JSON.stringify(one).includes('task_started')
    const point = (id, check) => ({ id, title: id, check })
    await runCheck({
      locator: new CliLocator({ fakeCli: ${JSON.stringify(FAKE_CLI)}, cacheMs: 0 }), model: 'made-up', limitMs: 30000,
      points: [
        point('timer', async (play) => { await play({ prompt: '[long:deaf]', during: (one) => started(one) && setTimeout(boom) }) }),
        point('handler', async (play) => { await play({ prompt: '[long:deaf]', during: (one) => started(one) && boom() }) }),
        point('promise', async (play) => { await play({ prompt: '[long:deaf]', during: (one) => started(one) && void Promise.reject(new Error('SECRET')) }) }),
        point('sync', boom),
        point('next', async (play) => (await play({ prompt: '[long:basic]' })).answer === 'done.' ? null : 'no'),
      ],
      root: ${JSON.stringify(join(dir, 'made'))}, sessions: ${JSON.stringify(join(dir, 'sessions'))}, say: console.log,
    })`
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    ['--import', 'tsx', '--input-type=module', '-e', script],
    {
      ...{ cwd: join(ROOT, 'apps/server'), encoding: 'utf8' },
      env: { ...process.env, SCORE_CODING_FAKE_LOG: join(dir, 'log') },
    },
  )
  const broke = (id: string) => `FAILED  ${id}: ${id}. The check itself broke off`
  expect(stdout.trim().split('\n').slice(1, 6)).toEqual([
    ...['timer', 'handler', 'promise', 'sync'].map(broke),
    'passed  next: next',
  ])
  expect(stdout + stderr).not.toContain('SECRET')
  expect(status).toBe(0)
  const pids = readFileSync(join(dir, 'log.notes'), 'utf8').match(/\d+/g)!.map(Number)
  expect(pids.filter(alive)).toEqual([])
  expect(existsSync(join(dir, 'made'))).toBe(false)
}, 60_000)

test('the check of places is broken while a command runs: the records after it are borne', async () => {
  const gone = point('gone', async (play) =>
    clean(await play({ prompt: '[long:background]', breakPlaces: true })),
  )
  expect(await run([gone])).toBe(0)
}, 60_000)

test('a fourth beside three is told from a fourth after them', () => {
  const start = (id: string) => ({
    type: 'assistant',
    message: {
      content: [{ type: 'tool_use', id, input: { command: 'x', run_in_background: true } }],
    },
  })
  const runs = (id: string) => ({
    ...{ type: 'system', subtype: 'task_started', is_backgrounded: true, tool_use_id: id },
  })
  const over = (id: string) => ({ type: 'system', subtype: 'task_notification', tool_use_id: id })
  const refused = (id: string) => ({
    type: 'user',
    message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: true }] },
  })
  const three = ['a', 'b', 'c'].flatMap((id) => [start(id), runs(id)])
  expect(mostAtOnce([...three, over('a'), start('d'), runs('d')])).toEqual({ tried: 3, ran: 3 })
  expect(mostAtOnce([...three, start('d'), refused('d')])).toEqual({ tried: 4, ran: 3 })
  expect(mostAtOnce([...three, start('d'), runs('d')])).toEqual({ tried: 4, ran: 4 })
  expect(mostAtOnce([])).toEqual({ tried: 0, ran: 0 })
})

test('the real program is never started without a person’s word for it, nor from a test', () => {
  const start = (args: string[], env: NodeJS.ProcessEnv) =>
    spawnSync(
      process.execPath,
      ['--import', 'tsx', join(ROOT, 'scripts/long-work-check.ts'), ...args],
      { cwd: join(ROOT, 'apps/server'), encoding: 'utf8', env },
    )
  const person = { ...process.env }
  delete person['VITEST']
  delete person['CI']
  const usage = start([], person)
  expect(usage).toMatchObject({ status: 2, stdout: '' })
  expect(usage.stderr).toContain('--real')
  for (const env of [
    { ...person, CI: '1' },
    { ...person, VITEST: 'true' },
  ])
    expect(start(['--real'], env)).toMatchObject({
      ...{ status: 2, stdout: '' },
      stderr: 'The real program is never started from a test or CI.\n',
    })
})

test('each point has a name of its own', () => {
  expect(new Set(POINTS.map(({ id }) => id)).size).toBe(POINTS.length)
})
