import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { runCheck } from '../../../../scripts/long-work-check.ts'
import {
  clean,
  first,
  once,
  POINTS,
  type Point,
} from '../../../../scripts/long-work-check/points.ts'
import { programsIn } from '../../../../scripts/long-work-check/project.ts'
import { CliLocator } from '../../src/runtimes/coding/cli.ts'
import { FAKE_CLI } from '../runtimes/coding-fixtures.ts'

// The check a person starts before Score accepts a new Claude Code for long work (LW-2), here with the made-up program.

let dir: string
let lines: string[]
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'score-check-'))
  lines = []
  vi.stubEnv('SCORE_CODING_FAKE_VERSION', '2.1.999')
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

const point = (id: string, check: Point['check']): Point => ({ id, title: `The ${id}`, check })
const run = (points: Point[], limitMs = 20_000) =>
  runCheck({
    ...{ locator: new CliLocator({ fakeCli: FAKE_CLI, cacheMs: 0 }), points, model: 'made-up' },
    ...{ root: join(dir, 'made'), limitMs, say: (line) => lines.push(line) },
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
      const turn = await play({ prompt: '[long:own-agents]', answer: (one) => !!one.from })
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
    '3 of 4 passed.',
  ])
  expect(failed).toBe(1)
  expect(existsSync(join(dir, 'made'))).toBe(false)
}, 60_000)

test('one that never ends is ended, with all it started, and nothing is left', async () => {
  let left = -1
  const deaf = point('deaf', async (play, { folder }) => {
    const turn = await play({ prompt: '[long:deaf]' })
    left = programsIn(folder).length
    return clean(turn)
  })
  expect(await run([deaf], 2_000)).toBe(1)
  expect(lines[1]).toBe('FAILED  deaf: The deaf. It didn’t end by itself in time')
  expect(left).toBe(0)
}, 60_000)

test('the real program is never started without a person’s word for it, nor from a test', () => {
  const root = fileURLToPath(new URL('../../../../', import.meta.url))
  const start = (args: string[], env: NodeJS.ProcessEnv) =>
    spawnSync(
      process.execPath,
      ['--import', 'tsx', join(root, 'scripts/long-work-check.ts'), ...args],
      { cwd: join(root, 'apps/server'), encoding: 'utf8', env },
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
