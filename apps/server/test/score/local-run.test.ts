import fc from 'fast-check'
import { mkdirSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { keyReaders } from '../../src/domain/key-readers.ts'
import type { RunTool } from '../../src/runtimes/coding/unit-systemd-types.ts'
import { confinedCommand } from '../../src/runtimes/confine/args.ts'
import { keyFiles } from '../../src/runtimes/confine/no-keys.ts'
import { localPrograms } from '../../src/runtimes/confine/open-bound.ts'
import {
  createLocalSandbox,
  readStatus,
  type LocalDeps,
} from '../../src/runtimes/score/sandbox/local-run.ts'
import { createLocalUnits, localOffer } from '../../src/runtimes/score/sandbox/local-unit.ts'
import { agent } from '../model-providers/model-providers-helpers.ts'
import { INSTALLATION, MadeUpClock } from './docker-made-up.ts'
import { folder } from './files-helpers.ts'
import {
  failed,
  LocalRows,
  localServer,
  localShell,
  MadeUpComputer,
  passed,
} from './local-made-up.ts'

let work: string
beforeEach(() => void (work = folder('score-local-')))
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(work, { recursive: true, force: true })
})

function world(change: Partial<LocalDeps> = {}) {
  const clock = new MadeUpClock()
  const plan = { ms: 5, code: 0, begins: 'ok' as const, lingers: 0, deaf: 0 }
  const computer = new MadeUpComputer(clock, plan)
  const rows = new LocalRows(computer)
  const sandbox = createLocalSandbox(localServer(computer, rows, change).deps)
  const run = (...call: Parameters<typeof localShell>) =>
    clock.until(sandbox.run(localShell(...call)))
  return { computer, rows, run }
}

test('the command is one argument of the fixed line, and nothing of the server is in it', async () => {
  vi.stubEnv('EXAMPLE_API_KEY', 'made-up-key')
  vi.stubEnv('SCORE_HOME', '/made-up-home/score')
  const text = fc.oneof(
    fc.constantFrom('--', '--bind / /', '$(id) "x"', '-c'),
    fc.string({ minLength: 1 }).filter((command) => !command.includes('\0')),
  )
  await fc.assert(
    fc.asyncProperty(text, fc.boolean(), fc.boolean(), async (command, limited, hooks) => {
      rmSync(join(work, '.git'), { recursive: true, force: true })
      if (hooks) mkdirSync(join(work, '.git', 'hooks'), { recursive: true })
      const { computer, run } = world({
        units: { ready: () => limited, wrap: (_id, inner) => inner },
      })
      expect(await run(work, command)).toMatchObject({ kind: 'exited', code: 0 })
      const [{ file, args, env }] = computer.commands as [(typeof computer.commands)[0]]
      const own = [localPrograms().shell, '-c', command]
      const program = limited
        ? own
        : ['/usr/bin/prlimit', '--nproc=512', '--fsize=2147483648', '--', ...own]
      const line = confinedCommand(
        '/usr/bin/bwrap',
        {
          program: program[0]!,
          args: program.slice(1),
          programFolders: [],
          workspace: work,
          workspaceWritable: true,
          emptyInside: hooks ? [join(work, '.git', 'hooks')] : [],
          network: false,
          resolvConf: null,
          home: '/tmp',
          env: { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' },
          noKeys: keyFiles(),
        },
        { folders: 5, status: 4 },
      )
      expect([file, env]).toEqual(['/usr/bin/python3', {}])
      expect(args.slice(0, 1)).toEqual(['-I'])
      // Open for the command: its folders and the filter for the keyring alone. The first number after the last of them is closed, and all above it.
      const named = line.args.flatMap((arg, at) => (/-fd$|^--seccomp$/.test(line.args[at - 1] ?? '') ? [Number(arg)] : [])) // prettier-ignore
      const fds = String(Math.max(...named) + 1)
      expect(args.slice(2, 7)).toEqual([String(process.pid), '3', '--fds', fds, '--'])
      expect(args.slice(7)).toEqual([line.file, ...line.args])
      expect(args.join('\n')).not.toMatch(/made-up-key|made-up-home/)
    }),
    { numRuns: 60 },
  )
})

test('it starts only when the probe of its own network setting passed, asked for every command (R3-14a)', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.tuple(fc.boolean(), fc.boolean(), fc.boolean()), { minLength: 1, maxLength: 4 }),
      async (steps) => {
        let state = { networkOff: failed, networkOn: failed }
        const { computer, run } = world({ confinement: () => state })
        let started = 0
        for (const [off, on, network] of steps) {
          state = { networkOff: off ? passed : failed, networkOn: on ? passed : failed }
          const end = await run(work, 'x', { place: { sandbox: 'local', network, folder: work } })
          const may = network ? on : off
          expect(end.kind).toBe(may ? 'exited' : 'unavailable')
          expect(localOffer(state, network, true).ready).toBe(may)
          // And in nothing weaker instead: the only thing ever started is the helper with bwrap behind it (R3-14c).
          expect(computer.commands).toHaveLength((started += may ? 1 : 0))
          expect(computer.commands.every(({ args }) => args[7] === '/usr/bin/bwrap')).toBe(true)
        }
      },
    ),
    { numRuns: 40 },
  )
})

test.each<[string, Partial<LocalDeps>]>([
  ['no bwrap', { bwrap: () => ({ ok: false, reason: 'bwrap isn’t installed.' }) }],
  ['no helper', { python: () => null }],
  ['what an earlier server left isn’t known', { leftoversListed: () => false }],
  ['the folder is another one now', { checkRoot: () => Promise.resolve('/work/other') }],
  ['the folder is refused', { checkRoot: () => Promise.reject(new Error('refused')) }],
  ['the unit can’t be made', { units: { ready: () => true, wrap: () => { throw new Error('no') } } }], // prettier-ignore
])('nothing starts: %s', async (_name, change) => {
  const { computer, rows, run } = world(change)
  expect(await run(work, 'x')).toEqual({ kind: 'unavailable' })
  expect([computer.commands, rows.rows.size]).toEqual([[], 0])
})

test('nothing starts for a call for Docker, in a forbidden folder or behind a link, or without its row', async () => {
  const docker = { sandbox: 'docker' as const, network: false, folder: work }
  const plain = world()
  expect(await plain.run(work, 'x', { place: docker })).toEqual({ kind: 'unavailable' })
  symlinkSync(work, `${work}-link`)
  expect(await plain.run(`${work}-link`, 'x')).toEqual({ kind: 'unavailable' })
  rmSync(`${work}-link`)
  expect(plain.computer.commands).toEqual([])
  const walled = world({ forbidden: [join(work, 'keys')] })
  expect(await walled.run(work, 'x')).toEqual({ kind: 'unavailable' })
  expect(walled.computer.commands).toEqual([])
  const full = world()
  full.rows.made = () => {
    throw new Error('disk full')
  }
  expect(await full.run(work, 'x')).toEqual({ kind: 'unavailable' })
  expect([full.computer.began, full.computer.processes.size]).toEqual([[], 0])
})

test('a Score agent whose sandbox can’t be tested runs nothing, so it reads no key', async () => {
  const { computer, run } = world({
    confinement: () => ({ networkOff: failed, networkOn: failed }),
  })
  expect(await run(work, 'cat key')).toEqual({ kind: 'unavailable' })
  expect(computer.commands).toEqual([])
  const facts = { codexConfined: true, confinedScoreLocal: false }
  expect(keyReaders([agent('builder', 'score')], facts)).toEqual([])
})

test('bwrap’s own words are read line by line, and nothing else is', () => {
  const first = '{ "child-pid": 12, "net-namespace": 4 }\n'
  expect(readStatus('')).toEqual({ inside: null, code: null })
  expect(readStatus(first.slice(0, -1))).toEqual({ inside: null, code: null })
  expect(readStatus(`${first}{ "exit-code": 7 }\n`)).toEqual({ inside: 12, code: 7 })
  expect(readStatus(`x\n{ "exit-code": "7" }\n`)).toEqual({ inside: null, code: null })
})

const SET = '2147483648\n0\n512\n200000 100000\n'
const ID = '01234567-89ab-cdef-0123-456789abcdef'
const UNIT = 'score-01234567-l-0123456789abcdef0123456789abcdef.scope'

test('a unit counts only when the kernel says that every limit is set', async () => {
  const answer = async (
    code: number | null,
    stdout: string,
    dir: string | undefined = '/run/x',
  ) => {
    const units = createLocalUnits(() => Promise.resolve({ code, stdout, stderr: '' }), INSTALLATION, dir) // prettier-ignore
    expect(units.ready()).toBe(false)
    await units.test()
    return units.ready()
  }
  expect(await answer(0, SET)).toBe(true)
  expect(await answer(1, SET)).toBe(false)
  expect(await answer(0, SET, '')).toBe(false)
  for (const line of SET.trimEnd().split('\n'))
    expect(await answer(0, SET.replace(line, 'max'))).toBe(false)
  const offered = { networkOff: passed, networkOn: failed }
  expect(localOffer(offered, false, false)).toEqual({
    ready: true,
    note: 'Commands run without a memory limit.',
  })
})

test('a unit is named after this installation, hides the command, and only such units are listed or killed', async () => {
  const calls: string[][] = []
  const stdout = `${UNIT} loaded active running x\nscore-ffffffff-l-${'0'.repeat(32)}.scope loaded\nscore-01234567-c-1.service loaded\n`
  const tool: RunTool = (file, args) => {
    calls.push([file, ...args])
    return Promise.resolve({ code: 0, stdout, stderr: '' })
  }
  const units = createLocalUnits(tool, INSTALLATION, '/run/x')
  const { file, args, env } = units.wrap(ID, { file: '/usr/bin/bwrap', args: ['--', 'x $y %h'], env: {} }) // prettier-ignore
  expect([file, env]).toEqual(['/usr/bin/systemd-run', { XDG_RUNTIME_DIR: '/run/x' }])
  expect(args).toContain(`--unit=${UNIT}`)
  expect(args).toContain('--description=A command of a Score agent')
  expect(args.slice(args.indexOf('--'))).toEqual(['--', '/usr/bin/env', '-i', '/usr/bin/bwrap', '--', 'x $y %h']) // prettier-ignore
  expect(() => units.wrap('../x', { file: 'x', args: [], env: {} })).toThrow()
  expect(await units.list()).toEqual([UNIT])
  await units.kill('ssh.service')
  expect(calls).toHaveLength(1)
  await units.kill(UNIT)
  expect(calls[1]?.at(-1)).toBe(UNIT)
})
