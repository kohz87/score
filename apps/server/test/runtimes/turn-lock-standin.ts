import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { mountPoints } from '../../src/runtimes/confine/antigravity.ts'
import { CliLocator } from '../../src/runtimes/coding/cli.ts'
import { findBwrap } from '../../src/runtimes/confine/find-bwrap.ts'

// A made-up Antigravity in a made-up home, for tests of the real lock (RT.CC-4). It does what its plan says and writes down
// what became of it in its own `log` folder, the one place it can reach at every level.

export const HAS_BWRAP = findBwrap().ok

export interface Plan {
  write?: string[]
  read?: string[]
  list?: string[]
  /** Stays, with a process of its own that leaves the session. */
  hang?: boolean
  /** A conversation that the program no longer finds. */
  gone?: string
}
export interface Report {
  args: string[]
  cwd: string
  env: Record<string, string>
  /** For each path "done", or the code of the error. */
  write: Record<string, string>
  read: Record<string, string>
  list: Record<string, string[] | string>
  /** What the program and the first process inside have open. */
  open: string[]
}

const PROGRAM = `
import { spawn } from 'node:child_process'
import { appendFileSync, readdirSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs'
const args = process.argv.slice(3)
if (args.includes('--version')) { console.log('1.3.3'); process.exit(0) }
const plan = JSON.parse(readFileSync(new URL('plan.json', import.meta.url), 'utf8'))
const tried = (paths, act) => Object.fromEntries((paths ?? []).map((path) => {
  try { return [path, act(path)] } catch (error) { return [path, error.code] }
}))
const open = ['self', '1'].flatMap((pid) => {
  try {
    return readdirSync('/proc/' + pid + '/fd').flatMap((fd) => {
      try { return [readlinkSync('/proc/' + pid + '/fd/' + fd)] } catch { return [] }
    })
  } catch { return [] }
})
const own = process.env.HOME + '/.gemini/antigravity-cli/'
appendFileSync(own + 'log/reports.jsonl', JSON.stringify({
  args, cwd: process.cwd(), env: process.env, open,
  read: tried(plan.read, (path) => (readFileSync(path), 'done')),
  list: tried(plan.list, (path) => readdirSync(path)),
  write: tried(plan.write, (path) => (writeFileSync(path, 'by the program'), 'done')),
}) + '\\n')
const at = args.indexOf('--conversation')
const resumed = at < 0 ? null : args[at + 1]
const id = resumed ?? 'cccccccc-1111-4111-8111-' + String(Date.now()).slice(-12)
const say = (event, body) => console.log(JSON.stringify({ event, conversation_id: id, [event]: { conversation_id: id, ...body } }))
say('init', { cwd: process.cwd(), tools: [] })
if (resumed && resumed === plan.gone) {
  say('result', { status: 'ERROR', response: 'conversation ' + id + ' not found', num_turns: 1 })
  process.exit(1)
}
if (plan.hang) {
  spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', plan.hang], { detached: true, stdio: 'ignore' })
  say('step_update', { step_index: 1, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'Working on it now.' })
  process.on('SIGINT', () => {})
  process.on('SIGTERM', () => {})
  setInterval(() => {}, 1000)
} else {
  say('step_update', { step_index: 1, state: 'DONE', step_type: 'agent_response', text_delta: 'All tried.' })
  say('result', { status: 'SUCCESS', response: 'All tried.', num_turns: 1, usage: { input_tokens: 1, output_tokens: 1 } })
}
`

export function standIn(dir: string, scoreHome: string) {
  const person = join(dir, 'person')
  const program = join(dir, 'program')
  const script = join(program, 'agy.mjs')
  for (const place of mountPoints(person)) mkdirSync(place, { recursive: true })
  mkdirSync(program)
  writeFileSync(script, PROGRAM)
  writeFileSync(join(person, '.gemini/settings.json'), '{"made":"up"}')
  writeFileSync(join(person, 'letter.txt'), 'private')
  /** In the command line of whatever it leaves running. */
  const mark = `stays-${dir.replaceAll('/', '-')}`
  const plan = ({ hang, ...what }: Plan) =>
    writeFileSync(
      join(program, 'plan.json'),
      JSON.stringify({ ...what, ...(hang ? { hang: mark } : {}) }),
    )
  plan({})
  return {
    person,
    program,
    script,
    plan,
    locator: () => new CliLocator({ fakeCli: script, cacheMs: 0 }),
    kept: (agentId: string) => join(scoreHome, 'coding', agentId, 'gemini'),
    reports(agentId: string): Report[] {
      const file = join(scoreHome, 'coding', agentId, 'gemini/log/reports.jsonl')
      if (!existsSync(file)) return []
      const lines = readFileSync(file, 'utf8').trim().split('\n')
      return lines.map((line) => JSON.parse(line) as Report)
    },
    /** What still runs of it on this computer: the program, what it started, and bwrap around them. */
    running: () =>
      readdirSync('/proc').filter((pid) => {
        if (!/^\d+$/.test(pid) || pid === String(process.pid)) return false
        try {
          const line = readFileSync(`/proc/${pid}/cmdline`, 'utf8')
          return line.includes(script) || line.includes(mark)
        } catch {
          return false
        }
      }),
  }
}
export type StandIn = ReturnType<typeof standIn>
