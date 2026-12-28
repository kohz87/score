// `pnpm screen-check`: whether the browser for coding agents and the box of their app work with the real programs of this computer
// (docs/runbooks/LW-screen-real-check.md). No model is asked. It prints what passed, and of a test that failed
// the first line of why.
//
// The real programs start only when a person says `--real`. Never from a test or CI.
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { statfs } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { DESK_PROGRAMS } from '../apps/server/src/desks/box/start.ts'
import { pdeathsigSupport } from '../apps/server/src/runtimes/coding/pdeathsig-exec.ts'
import { SYSTEMCTL, SYSTEMD_RUN } from '../apps/server/src/runtimes/coding/unit-systemd-types.ts'
import { findBwrap } from '../apps/server/src/runtimes/confine/find-bwrap.ts'
import { FREE_TO_START_BYTES } from '../apps/server/src/work-apps/disk-watch.ts'
import { Programs } from './long-work-check/programs.ts'
import { POINTS, type Point, type Stage } from './screen-check/points.ts'
import { openStage } from './screen-check/stage.ts'
import { runSuite, SUITES, type Runner, type Suite, type SuiteRun } from './screen-check/suites.ts'

/** And their number, for the exit code. */
const SIGNALS = { SIGINT: 2, SIGTERM: 15, SIGHUP: 1 } as const
const POINT_MS = 3 * 60_000
const SUITE_MS = 15 * 60_000
const IDS = [...POINTS.map(({ id }) => id), 'desk', 'systemd']
const testsOf = (suites: readonly Suite[]) => suites.reduce((sum, { tests }) => sum + tests, 0)

const USAGE = `Usage: pnpm screen-check --real [--only width,desk] [--folder NEW-FOLDER]
Plays ${POINTS.length} points and ${testsOf(SUITES)} tests with the real programs of this computer. It asks no model.
Points: ${IDS.join(', ')}`

/** Before anything starts. */
export const plan = (
  root: string,
  points: readonly Point[],
  suites: readonly Suite[],
): string[] => {
  const desk = points.length > 0 || suites.some(({ id }) => id === 'desk')
  const reach = suites.some(({ file }) => file.includes('desk-reach'))
  const systemd = suites.some(({ id }) => id === 'systemd')
  return [
    `This starts, for ${points.length} points and ${testsOf(suites)} tests:`,
    ...(desk ? ['- Google Chrome and Xvnc in boxes of bubblewrap, each in a systemd unit of its own'] : []), // prettier-ignore
    ...(points.length > 0 ? ['- a made-up web app in another such box, and a page and a UDP socket on 127.0.0.1 that nothing may reach'] : []), // prettier-ignore
    ...(reach ? ['- for some minutes a page with one made-up word on all addresses of this computer. A desk tries to reach it and Score’s usual ports, and must not'] : []), // prettier-ignore
    ...(systemd ? ['- systemd units named “score-test-…” with made-up programs. One test sets three variables of your systemd for some seconds: don’t restart Score meanwhile'] : []), // prettier-ignore
    `Everything lies in ${root}, with ports that are free, and is taken away at the end.`,
    'It needs no Docker, downloads nothing and doesn’t touch an installed Score or its units.',
  ]
}

/** What isn't there, in words for a person. */
export async function missing(root: string): Promise<string[]> {
  const bwrap = findBwrap()
  const files = { ...DESK_PROGRAMS, run: SYSTEMD_RUN, control: SYSTEMCTL }
  const { bavail, bsize } = await statfs(resolve(root, '..'))
  return [
    ...(bwrap.ok ? [] : [bwrap.reason]),
    ...Object.values(files).filter((path) => !existsSync(path)),
    ...(pdeathsigSupport().python === null ? ['python3'] : []),
    ...(process.env['XDG_RUNTIME_DIR'] ? [] : ['a systemd of your own (XDG_RUNTIME_DIR)']),
    ...(bavail * bsize < FREE_TO_START_BYTES ? [`${FREE_TO_START_BYTES / 1024 ** 3} GB of free space`] : []), // prettier-ignore
  ]
}

export interface CheckOptions {
  points: readonly Point[]
  suites: readonly Suite[]
  /** Made here, and taken away at the end. */
  root: string
  say(line: string): void
  open?: (root: string, signal: AbortSignal) => Promise<Stage>
  runner?: Runner
  pointMs?: number
  suiteMs?: number
}

/** How much didn't pass. */
export async function runCheck(options: CheckOptions): Promise<number> {
  const { points, suites, root, say, open = openStage, runner } = options
  const { pointMs = POINT_MS, suiteMs = SUITE_MS } = options
  mkdirSync(root)
  const programs = new Programs(root)
  const stages = new Set<Promise<Stage>>()
  let suite: SuiteRun | null = null
  let isClean = true
  let [passed, failed] = [0, 0]
  const tell = (isGood: boolean, words: string) => {
    if (isGood) passed += 1
    else failed += 1
    say(`${isGood ? 'passed' : 'FAILED'}  ${words}`)
  }
  async function endStage(stage: Promise<Stage>): Promise<void> {
    const gone = await stage.then(
      (one) => one.end(),
      // It ended by itself what it had begun.
      () => true,
    )
    stages.delete(stage)
    isClean &&= gone
  }
  let clearing: Promise<void> | null = null
  const over = new AbortController()
  const clear = () =>
    (clearing ??= (async () => {
      over.abort()
      if (suite && !(await suite.end())) isClean = false
      await Promise.all([...stages].map(endStage))
      programs.end()
      rmSync(root, { recursive: true, force: true })
    })())

  let isLeaving = false
  const leaving = Object.entries(SIGNALS).map(([signal, number]) => {
    const leave = () => {
      if (isLeaving) return
      isLeaving = true
      void clear()
        .catch(() => rmSync(root, { recursive: true, force: true }))
        .finally(() => process.exit(128 + number))
    }
    process.on(signal, leave)
    return () => process.off(signal, leave)
  })
  // An error that nobody caught ends its point, not the check. Its words could come from a page.
  let breakOff: (error: unknown) => void = () => undefined
  const uncaught = (error: unknown) => breakOff(error)
  process.on('uncaughtException', uncaught)
  process.on('unhandledRejection', uncaught)
  /** Nothing goes on once a signal has come: the end belongs to it. */
  const unlessLeaving = () => (isLeaving ? new Promise<never>(() => undefined) : Promise.resolve())

  try {
    let stage: Promise<Stage> | null = null
    for (const [at, { id, title, check }] of points.entries()) {
      await unlessLeaving()
      if (!stage) {
        const folder = join(root, String(at))
        mkdirSync(folder)
        stages.add((stage = open(folder, over.signal)))
      }
      let late: NodeJS.Timeout | undefined
      const broken = new Promise<never>((_, reject) => {
        breakOff = reject
        late = setTimeout(reject, pointMs, new Error('late'))
      })
      const wrong = await Promise.race([stage.then(check), broken]).catch(
        () => 'The check itself broke off',
      )
      clearTimeout(late)
      await unlessLeaving()
      tell(wrong === null, `${id}: ${title}${wrong === null ? '' : `. ${wrong}`}`)
      // What a point left half done must not reach into the next one.
      if (wrong === null) continue
      await endStage(stage)
      stage = null
    }
    if (stage) await endStage(stage)
    for (const one of suites) {
      await unlessLeaving()
      suite = runSuite(one, { root, programs, limitMs: suiteMs, ...(runner && { runner }) })
      const results = await suite.done
      await unlessLeaving()
      if (!(await suite.end())) isClean = false
      suite = null
      for (const { title, passed, why } of results)
        tell(passed, `${one.id}: ${title}${why ? `. ${why}` : ''}`)
      for (let n = results.length; n < one.tests; n += 1)
        tell(false, `${one.id}: a test of ${one.file} didn’t run`)
    }
    await clear()
  } finally {
    await clear()
    process.off('uncaughtException', uncaught)
    process.off('unhandledRejection', uncaught)
    for (const stay of leaving) stay()
  }
  tell(isClean, 'end: Nothing of it runs any more')
  say(`${passed} of ${passed + failed} passed.`)
  return failed
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: { real: { type: 'boolean' }, only: { type: 'string' }, folder: { type: 'string' } },
  })
  const only = values.only?.split(',') ?? IDS
  const isTest = process.env.CI !== undefined || process.env.VITEST !== undefined
  // Below the login folder, as Score's own data are; short, for the names of sockets.
  const root = resolve(values.folder ?? join(homedir(), 'score-screen-check'))
  const points = POINTS.filter(({ id }) => only.includes(id))
  const suites = SUITES.filter(({ id }) => only.includes(id))
  if (isTest || only.some((id) => !IDS.includes(id))) {
    console.error(isTest ? 'The real programs are never started from a test or CI.' : USAGE)
    return 2
  }
  for (const line of plan(root, points, suites)) console.log(line)
  if (!values.real) {
    console.error(`\nNothing was started.\n${USAGE}`)
    return 2
  }
  if (existsSync(root)) {
    console.error(
      `${root} is there already. Name a new folder with --folder: the check removes it at the end.`,
    )
    return 2
  }
  const lacks = await missing(root)
  if (lacks.length > 0) {
    console.error(`Nothing was started. This computer lacks: ${lacks.join(', ')}`)
    return 2
  }
  console.log('')
  return (await runCheck({ points, suites, root, say: (line) => console.log(line) })) === 0 ? 0 : 1
}

if (import.meta.main) process.exitCode = await main()
