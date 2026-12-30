// The shell of a Claude Code whose commands run in Score's box (decision 266): `bash` in the folder of a turn starts this with the
// turn's plan and what the program gave its shell. Whatever goes wrong here, the command doesn't run. Usage:
//   node box-run.ts <plan.json> [arguments of bash …]      one command
//   node box-run.ts --tidy <plan.json>                      when a turn is over, however it ended
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { constants } from 'node:os'
import type { Writable } from 'node:stream'
import { z } from 'zod'
import { AGENT_BOX, createDeskUnits } from '../../../desks/box/desk-units.ts'
import { isInside } from '../../../workspace/policy.ts'
import { confinedCommand, confinementProblem } from '../../confine/args.ts'
import { noKeysFilter } from '../../confine/no-keys.ts'
import { closeBound, openBound } from '../../confine/open-bound.ts'
import { PDEATHSIG_SCRIPT } from '../pdeathsig-exec.ts'
import { tidy, tidyAll } from './after.ts'
import { holdFolder } from './holds.ts'
import { linksIn, withoutLinks } from './in-folder.ts'
import { takePass } from './passes.ts'
import { boundInside, survey, type Survey } from './survey.ts'
import { confinementOf, PlanSchema, type BoxPlan } from './plan.ts'

/** Not a number that a command gives for itself. */
const NOT_STARTED = 125
const LOOK_EVERY_MS = 1_000
const LOOK_ALL_EVERY_MS = 10_000
const GATE = 3
const FOLDERS = 4

const say = (text: string) => void process.stderr.write(`Score: ${text}\n`)
const refuse = (why: string): never => {
  say(`this command didn’t run, because its closed box couldn’t start. ${why}`)
  process.exit(NOT_STARTED)
}

const start = (
  file: string,
  args: string[],
  stdio: ('inherit' | 'pipe' | number)[],
  env: NodeJS.ProcessEnv,
) => spawn(file, args, { cwd: '/', env, stdio, detached: true })

/** A yes of the person, or a rule of theirs: the shell that would have run it anyway, as it would have. */
function outside(args: string[]): void {
  const child = spawn('/bin/bash', args, { stdio: 'inherit' })
  child.on('error', () => process.exit(NOT_STARTED))
  child.on('exit', (code, signal) =>
    process.exit(code ?? 128 + (signal ? constants.signals[signal] : 0)),
  )
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const)
    process.on(signal, () => void child.kill(signal))
}

/** Which file each kept name stood for. Replaced outside while a box runs, it isn't the one that is bound any more. */
const identities = (paths: readonly string[]) =>
  paths.map((path) => {
    try {
      const { dev, ino } = lstatSync(path)
      return `${dev}:${ino}`
    } catch {
      return ''
    }
  })

/** What was there before the first command of the turn, for the last look when it is over. */
const knownFile = (planFile: string) => `${planFile}.known`
const remember = (planFile: string, { empty, links, gits, known }: Survey) => {
  const text = JSON.stringify({ empty, gits, links: [...links], known: [...known] })
  try {
    writeFileSync(knownFile(planFile), text, { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
}
const Remembered = z.object({
  empty: z.array(z.string()),
  gits: z.array(z.string()),
  links: z.array(z.tuple([z.string(), z.string()])),
  known: z.array(z.string()),
})

function look(plan: BoxPlan, alone: boolean): Survey {
  const found = survey(plan.folder)
  for (const git of found.gits) {
    // Beside another command it can be that one's, which is swept away in a moment. Else nobody knows whose it is.
    if (!alone) withoutLinks(git, (path) => found.links.has(path))
    else if (linksIn(git).some((path) => !found.links.has(path)))
      throw new Error(
        `${linksIn(git).find((path) => !found.links.has(path))} is a link, and Git makes none there. Look at it, and remove it if it isn’t yours.`,
      )
  }
  return found
}

function inside(plan: BoxPlan, planFile: string, args: string[]): void {
  const cwd = realpathSync(process.cwd())
  const filter = noKeysFilter()
  if (!filter) return refuse('Score has no filter for this processor.')
  if (!isInside(plan.folder, cwd)) refuse(`It would begin in ${cwd}, which isn’t in the box.`)
  const hold = holdFolder(plan.holds, plan.folder, (alone) => look(plan, alone))
  const { seen } = hold
  remember(planFile, seen)
  const all = new Map(seen.kept)
  for (const { path, text } of seen.placeholders)
    all.set(path, { path, how: 'read-only', folder: text === null })
  const kept = boundInside(plan.folder, all.values())
  const confinement = confinementOf(plan, kept, { args, cwd })
  let open: number[]
  try {
    open = openBound(confinement)
  } catch (error) {
    hold.release()
    return refuse((error as Error).message)
  }
  const paths = kept.map(({ path }) => path)
  const before = identities(paths)
  const problem = confinementProblem(confinement, plan.forbidden)
  if (problem !== null) {
    closeBound(open)
    hold.release()
    return refuse(problem)
  }
  let command: { file: string; args: readonly string[]; env: Record<string, string> } =
    confinedCommand(plan.bwrap, confinement, { folders: FOLDERS })
  if (plan.unit) {
    const none = () => Promise.reject(new Error('Nothing is asked here'))
    const units = createDeskUnits(none, plan.unit.installationId, plan.unit.runtimeDir, AGENT_BOX)
    command = units.wrap(randomUUID(), command)
  }
  const helper = [
    '-I',
    PDEATHSIG_SCRIPT,
    String(process.pid),
    String(GATE),
    '--fds',
    // The folders, and the filter behind them.
    String(FOLDERS + open.length + 1),
    '--',
  ]
  const child = start(
    plan.python,
    [...helper, command.file, ...command.args],
    ['inherit', 'inherit', 'inherit', 'pipe', ...open, 'pipe'],
    command.env,
  )
  closeBound(open)
  const end = () => {
    if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {
      // Ended by itself.
    }
  }
  const told: string[] = []
  const watch = setInterval(() => {
    try {
      told.push(...tidy(seen))
      const now = identities(paths)
      if (now.some((one, at) => one !== before[at])) {
        say(
          `${paths[now.findIndex((one, at) => one !== before[at])]} was changed outside the box, so this command was ended. Start it again.`,
        )
        end()
      }
    } catch (error) {
      say((error as Error).message)
      end()
    }
  }, LOOK_EVERY_MS)
  const watchAll = setInterval(() => {
    const since = performance.now()
    told.push(...tidyAll(plan.folder, seen))
    // A project that takes long is looked through again when the command is over.
    if (performance.now() - since > LOOK_EVERY_MS) clearInterval(watchAll)
  }, LOOK_ALL_EVERY_MS)
  const over = (code: number) => {
    clearInterval(watch)
    clearInterval(watchAll)
    try {
      told.push(...tidyAll(plan.folder, seen))
    } finally {
      hold.release()
    }
    if (told.length > 0)
      say(
        `these were made in the box and could run something outside it, so they were taken away or renamed: ${[...new Set(told)].slice(0, 10).join(', ')}`,
      )
    if (code !== 0 && code !== NOT_STARTED)
      process.stderr.write(
        '(Ran in Score’s closed box: no network, no other folders. To run it outside, set dangerouslyDisableSandbox; the person is asked.)\n',
      )
    process.exit(code)
  }
  child.on('error', () => over(NOT_STARTED))
  child.on('exit', (code, signal) => over(code ?? 128 + (signal ? constants.signals[signal] : 0)))
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, end)
  // bwrap reads it to its end, and starts nothing when it can't read or load it.
  const filterEnd = child.stdio[FOLDERS + open.length] as Writable | null
  filterEnd?.on('error', () => undefined)
  filterEnd?.end(filter)
  const gate = child.stdio[GATE] as Writable | null
  gate?.on('error', () => undefined)
  gate?.end('g')
}

const [first, ...rest] = process.argv.slice(2)
const isTidy = first === '--tidy'
let plan: BoxPlan
try {
  plan = PlanSchema.parse(JSON.parse(readFileSync(isTidy ? rest[0]! : first!, 'utf8')))
} catch {
  refuse('Score’s plan for it can’t be read; the turn may be over.')
}
if (isTidy) {
  const { folder, holds } = plan!
  const file = knownFile(rest[0]!)
  if (existsSync(file)) {
    const { empty, gits, links, known } = Remembered.parse(JSON.parse(readFileSync(file, 'utf8')))
    tidyAll(folder, { empty, gits, links: new Map(links), known: new Set(known) })
    // Takes Score’s empty ones away that a killed command left.
    holdFolder(holds, folder, () => ({ placeholders: [] })).release()
    rmSync(file, { force: true })
  }
} else if (takePass(plan!.passes, rest)) outside(rest)
else
  try {
    inside(plan!, first!, rest)
  } catch (error) {
    refuse((error as Error).message)
  }
