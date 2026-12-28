import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stripVTControlCharacters } from 'node:util'
import { listInstallationUnits } from '../../apps/server/src/runtimes/coding/unit-systemctl.ts'
import {
  realRunTool,
  SYSTEMCTL,
  type RunTool,
} from '../../apps/server/src/runtimes/coding/unit-systemd-types.ts'
import type { Programs } from '../long-work-check/programs.ts'

// The opt-in tests that need this computer's real desk and systemd, each file by itself. Told is what passed, and the first line of why
// one failed.

const SERVER = fileURLToPath(new URL('../../apps/server/', import.meta.url))

export interface Suite {
  id: 'desk' | 'systemd'
  file: string
  /** How many tests it has: one that didn't run hasn't passed. */
  tests: number
}
export const SUITES: readonly Suite[] = [
  { id: 'desk', file: 'test/desks/desk-real.test.ts', tests: 1 },
  { id: 'desk', file: 'test/desks/desk-reach-real.test.ts', tests: 2 },
  { id: 'desk', file: 'test/desks/desk-line-real.test.ts', tests: 1 },
  { id: 'desk', file: 'test/desks/take-over-real.test.ts', tests: 1 },
  { id: 'systemd', file: 'test/runtimes/coding-systemd.test.ts', tests: 7 },
  { id: 'systemd', file: 'test/runtimes/coding-units-systemd.test.ts', tests: 6 },
]
const ASKS = { desk: 'SCORE_TEST_DESK', systemd: 'SCORE_TEST_SYSTEMD' } as const

/** The arguments of Node for one test file; the report goes to `report`. */
export type Runner = (file: string, report: string) => string[]
const vitest: Runner = (file, report) => [
  join(dirname(createRequire(import.meta.url).resolve('vitest/package.json')), 'vitest.mjs'),
  ...['run', file, '--reporter=json', `--outputFile=${report}`],
]

export interface TestResult {
  title: string
  passed: boolean
  /** The first line of why it failed. */
  why?: string
}
export interface SuiteRun {
  done: Promise<TestResult[]>
  /** Ends it and what it left behind, by its own mark. False: something is still there. Any number of times. */
  end(): Promise<boolean>
}

export function runSuite(
  { id, file }: Suite,
  given: { root: string; programs: Programs; limitMs: number; runner?: Runner; run?: RunTool },
): SuiteRun {
  const { root, programs, limitMs, runner = vitest, run = realRunTool } = given
  const mark = randomBytes(4).toString('hex')
  const folder = join(root, mark)
  mkdirSync(folder)
  const report = join(folder, 'report.json')
  const env: NodeJS.ProcessEnv = { ...process.env, ...programs.env, TMPDIR: folder }
  // They say that a person asked for nothing.
  for (const name of ['CI', 'VITEST']) delete env[name]
  const child = spawn(process.execPath, runner(file, report), {
    ...{ cwd: SERVER, stdio: 'ignore', detached: true },
    env: {
      ...env,
      ...{ [ASKS[id]]: '1', SCORE_TEST_DESK_TOP: folder, SCORE_TEST_MARK: mark },
    },
  })
  if (child.pid !== undefined) programs.started(child.pid)
  const ended = new Promise<void>((resolve) => {
    child.once('exit', () => resolve())
    child.once('error', () => resolve())
  })
  const late = setTimeout(() => programs.end(), limitMs)
  let ending: Promise<boolean> | null = null
  return {
    done: ended.then(() => {
      clearTimeout(late)
      return resultsOf(report)
    }),
    end: () =>
      (ending ??= (async () => {
        clearTimeout(late)
        programs.end()
        const gone = id === 'desk' || (await clearUnits(run, mark))
        rmSync(folder, { recursive: true, force: true })
        return gone
      })()),
  }
}

const LINE_MAX = 200
/** One line without colours or signs that steer the terminal: a page may have a part in it. */
export function firstLine(text: string): string {
  const [line = ''] = stripVTControlCharacters(text)
    .trimStart()
    .split(/[\r\n]/)
  const plain = [...line.replace(/\p{C}/gu, '')]
  return plain.length > LINE_MAX ? `${plain.slice(0, LINE_MAX).join('')}…` : plain.join('')
}

/** The titles are those in our own files. */
function resultsOf(report: string): TestResult[] {
  try {
    const { testResults } = JSON.parse(readFileSync(report, 'utf8')) as {
      testResults: {
        assertionResults: { title: string; status: string; failureMessages?: string[] }[]
      }[]
    }
    return testResults.flatMap(({ assertionResults }) =>
      assertionResults.map(({ title, status, failureMessages }) => {
        const why = firstLine(failureMessages?.[0] ?? '')
        return { title, passed: status === 'passed', ...(why && { why }) }
      }),
    )
  } catch {
    // It was ended before it wrote one.
    return []
  }
}

/** What the tests of systemd leave when they are cut off: units, folders for sockets, and variables of the user's systemd. */
export async function clearUnits(run: RunTool, mark: string): Promise<boolean> {
  const prefix = `score-test-${mark}-`
  const ask = (...args: string[]) => run(SYSTEMCTL, ['--user', ...args])
  const listed = await listInstallationUnits(run, prefix)
  for (const name of listed.kind === 'ok' ? listed.names : []) {
    await ask('stop', '--', name)
    await ask('reset-failed', '--', name)
  }
  // One of the tests sets three for some seconds. Those with its mark are its own, and the third came with them.
  const set = (await ask('show-environment')).stdout.split('\n')
  const ours = set.filter((line) => line.includes(mark)).map((line) => line.split('=')[0]!)
  if (ours.length > 0 && set.includes('GLIBC_TUNABLES=glibc.malloc.perturb=0'))
    ours.push('GLIBC_TUNABLES')
  for (const name of ours) await ask('unset-environment', name)
  const sockets = process.env['XDG_RUNTIME_DIR']
  for (const name of sockets ? readdirSync(sockets) : [])
    if (name.startsWith(prefix)) rmSync(join(sockets!, name), { recursive: true, force: true })
  const left = await listInstallationUnits(run, prefix)
  return left.kind === 'ok' && left.names.length === 0
}
