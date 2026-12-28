// `pnpm long-work-check`: whether Score's long work goes with the Claude Code on this computer (LW-2,
// docs/runbooks/LW-1-real-check.md). It plays the points of `long-work-check/points.ts` in a made-up Git project and prints which
// passed, and nothing that the program wrote: that could name the person's account.
//
// The real program runs, and uses the person's plan, only when a person says `--real`. Never from a test or CI.
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { claudeDriver } from '../apps/server/src/runtimes/coding/claude.ts'
import { CliLocator } from '../apps/server/src/runtimes/coding/cli.ts'
import { LONG_WORK_VERSIONS } from '../apps/server/src/runtimes/coding/long-work/versions.ts'
import { POINTS, type Play, type Point } from './long-work-check/points.ts'
import { Programs } from './long-work-check/programs.ts'
import { makeProject, removeProject, SessionRecords } from './long-work-check/project.ts'
import { ModelTurns, NoTurnsLeft, playTurn } from './long-work-check/turn.ts'

/** However it goes, the model is asked no more often than this. */
const MOST_MODEL_TURNS = 60
/** And their number, for the exit code. */
const SIGNALS = { SIGINT: 2, SIGTERM: 15, SIGHUP: 1 } as const

const USAGE = `Usage: pnpm long-work-check --real [--only answer,stop] [--model NAME] [--folder NEW-FOLDER] [--minutes N]
Plays ${POINTS.length} points with the real Claude Code and uses your plan: some minutes, at most ${MOST_MODEL_TURNS} turns of the model.
Points: ${POINTS.map(({ id }) => id).join(', ')}`

export interface CheckOptions {
  locator: CliLocator
  points: readonly Point[]
  model: string
  /** Made here, and taken away at the end. */
  root: string
  limitMs: number
  /** Where Claude Code keeps its chats by folder. */
  sessions: string
  /** Turns of the model for all points together. */
  mostTurns?: number
  say: (line: string) => void
}

/** How many points didn't pass. */
export async function runCheck(options: CheckOptions): Promise<number> {
  const { locator, points, model, root, limitMs, sessions, say } = options
  const { version } = await locator.detect(claudeDriver, { fresh: true })
  if (version === null) {
    say('Claude Code wasn’t found, or its version can’t be read.')
    return points.length
  }
  const known = LONG_WORK_VERSIONS.includes(version)
  say(`Claude Code ${version} (${known ? 'on the list' : 'not on the list yet'}), model ${model}`)
  const project = makeProject(root)
  const programs = new Programs(project.root)
  const records = new SessionRecords(sessions, project.folder)
  if (records.foreign)
    say(
      'Claude Code already has chats of a folder with this name, so its records of this check stay.',
    )
  const budget = new ModelTurns(options.mostTurns ?? MOST_MODEL_TURNS)
  const place = { locator, model, limitMs, programs, records, budget }
  let passed = 0
  const clear = () => {
    programs.end()
    removeProject(project)
    records.remove()
  }
  const leaving = Object.entries(SIGNALS).map(([signal, number]) => {
    const leave = () => {
      clear()
      process.exit(128 + number)
    }
    process.once(signal, leave)
    return () => process.off(signal, leave)
  })
  // An error that nobody caught, as in a timer or a handler: it ends its point, not the check.
  let breakOff: (error: unknown) => void = () => undefined
  const uncaught = (error: unknown) => breakOff(error)
  process.on('uncaughtException', uncaught)
  process.on('unhandledRejection', uncaught)
  try {
    for (const { id, title, check } of points) {
      let full = false
      let over = false
      const play: Play = (turn) => {
        if (over) throw new Error('This point is over')
        return playTurn({ ...place, ...project }, turn)
      }
      const broken = new Promise<never>((_, reject) => (breakOff = reject))
      const played = (async () => check(play, project))()
      const wrong = await Promise.race([played, broken]).catch((error: unknown) => {
        full = error instanceof NoTurnsLeft
        // Its words could come from the program.
        return full ? 'The turns of the model were used up' : 'The check itself broke off'
      })
      over = true
      programs.end()
      // What is left of it must not reach into the next one.
      let waits: NodeJS.Timeout | undefined
      await Promise.race([
        played.catch(() => undefined),
        new Promise((resolve) => (waits = setTimeout(resolve, 5_000))),
      ])
      clearTimeout(waits)
      if (wrong === null) passed += 1
      say(
        `${wrong === null ? 'passed' : 'FAILED'}  ${id}: ${title}${wrong === null ? '' : `. ${wrong}`}`,
      )
      if (full) {
        say(
          `Stopped: the model may be asked ${budget.most} times at most. Play the rest with --only.`,
        )
        break
      }
    }
  } finally {
    clear()
    process.off('uncaughtException', uncaught)
    process.off('unhandledRejection', uncaught)
    for (const stay of leaving) stay()
  }
  const failed = points.length - passed
  say(`The model was asked ${budget.used} times.`)
  say(`${passed} of ${points.length} passed.`)
  if (failed === 0 && !known && points.length === POINTS.length)
    say(
      `Now add '${version}' in apps/server/src/runtimes/coding/long-work/versions.ts. What only hours show is in docs/runbooks/LW-1-real-check.md.`,
    )
  return failed
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      ...{ real: { type: 'boolean' }, only: { type: 'string' }, model: { type: 'string' } },
      ...{ folder: { type: 'string' }, minutes: { type: 'string' } },
    },
  })
  const only = values.only?.split(',')
  const points = POINTS.filter(({ id }) => !only || only.includes(id))
  const minutes = Number(values.minutes ?? 5)
  const isTest = process.env.CI !== undefined || process.env.VITEST !== undefined
  if (!values.real || isTest || points.length !== (only ?? POINTS).length || !(minutes > 0)) {
    console.error(isTest ? 'The real program is never started from a test or CI.' : USAGE)
    return 2
  }
  // Not a temporary folder: Claude Code reads no instruction files there.
  const root = resolve(values.folder ?? join(homedir(), 'score-long-work-check'))
  if (existsSync(root)) {
    console.error(
      `${root} is there already. Name a new folder with --folder: the check removes it at the end.`,
    )
    return 2
  }
  const failed = await runCheck({
    ...{ locator: new CliLocator(), points, model: values.model ?? 'claude-haiku-5-5', root },
    sessions: join(process.env['CLAUDE_CONFIG_DIR'] ?? join(homedir(), '.claude'), 'projects'),
    ...{ limitMs: minutes * 60_000, say: (line) => console.log(line) },
  })
  return failed === 0 ? 0 : 1
}

if (import.meta.main) process.exitCode = await main()
