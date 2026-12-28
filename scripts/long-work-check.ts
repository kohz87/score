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
import { POINTS, type Point } from './long-work-check/points.ts'
import { endPrograms, makeProject, removeProject } from './long-work-check/project.ts'
import { playTurn } from './long-work-check/turn.ts'

const USAGE = `Usage: pnpm long-work-check --real [--only answer,stop] [--model NAME] [--folder NEW-FOLDER] [--minutes N]
Plays ${POINTS.length} points with the real Claude Code and uses your plan. It takes some minutes.
Points: ${POINTS.map(({ id }) => id).join(', ')}`

export interface CheckOptions {
  locator: CliLocator
  points: readonly Point[]
  model: string
  /** Made here, and taken away at the end. */
  root: string
  limitMs: number
  say: (line: string) => void
}

/** How many points didn't pass. */
export async function runCheck(options: CheckOptions): Promise<number> {
  const { locator, points, model, root, limitMs, say } = options
  const { version } = await locator.detect(claudeDriver, { fresh: true })
  if (version === null) {
    say('Claude Code wasn’t found, or its version can’t be read.')
    return points.length
  }
  const known = LONG_WORK_VERSIONS.includes(version)
  say(`Claude Code ${version} (${known ? 'on the list' : 'not on the list yet'}), model ${model}`)
  const project = makeProject(root)
  const place = { locator, model, folder: project.folder, limitMs }
  let failed = 0
  const clear = () => {
    endPrograms(project.root)
    removeProject(project)
  }
  const leave = () => {
    clear()
    process.exit(130)
  }
  process.once('SIGINT', leave)
  try {
    for (const { id, title, check } of points) {
      const wrong = await check((turn) => playTurn(place, turn), project).catch(
        // Its words could come from the program.
        () => 'The check itself broke off',
      )
      if (wrong !== null) failed += 1
      say(
        `${wrong === null ? 'passed' : 'FAILED'}  ${id}: ${title}${wrong === null ? '' : `. ${wrong}`}`,
      )
    }
  } finally {
    process.off('SIGINT', leave)
    clear()
  }
  say(`${points.length - failed} of ${points.length} passed.`)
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
    ...{ limitMs: minutes * 60_000, say: (line) => console.log(line) },
  })
  return failed === 0 ? 0 : 1
}

if (import.meta.main) process.exitCode = await main()
