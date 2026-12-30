import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  createAgentBoxes,
  type AgentBoxDeps,
  type TurnBox,
} from '../../src/runtimes/coding/agent-box/agent-box.ts'
import { pdeathsigSupport } from '../../src/runtimes/coding/pdeathsig-exec.ts'
import { realRunTool } from '../../src/runtimes/coding/unit-systemd-types.ts'
import { findBwrap } from '../../src/runtimes/confine/find-bwrap.ts'

// A made-up person with a project, and the real box around its commands.

export interface Ran {
  code: number | null
  out: string
  err: string
}

/** `PATH` only: nothing of the computer's own settings counts in a test. */
const gitEnv = { PATH: '/usr/bin:/bin', HOME: '/nonexistent', GIT_CONFIG_NOSYSTEM: '1' }
export const git = (folder: string, ...args: string[]): string =>
  execFileSync(
    '/usr/bin/git',
    ['-C', folder, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args],
    { env: gitEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  )

export function person(over: Partial<AgentBoxDeps> = {}) {
  const top = realpathSync(mkdtempSync(join(tmpdir(), 'ab-')))
  const at = (...names: string[]) => join(top, ...names)
  const put = (path: string, text = '', mode = 0o644) => {
    mkdirSync(dirname(at(path)), { recursive: true })
    writeFileSync(at(path), text, { mode })
  }
  for (const name of ['score', 'person/project', 'person/other', 'work'])
    mkdirSync(at(name), { recursive: true })
  put('person/other/letter.txt', 'made-up letter of another project')
  put('person/letter.txt', 'made-up letter at home')
  put('score/data.txt', 'made-up data of Score')
  const project = at('person/project')
  git(project, 'init', '-q', '-b', 'main')
  put('person/project/a.txt', 'one\n')
  git(project, 'add', 'a.txt')
  git(project, 'commit', '-qm', 'first')
  const boxes = createAgentBoxes({
    home: at('score'),
    desks: () => at('work/desks'),
    forbidden: () => [at('score')],
    problem: () => null,
    bwrap: () => findBwrap(),
    python: () => pdeathsigSupport().python,
    node: process.execPath,
    unit: () => null,
    author: () => ({ name: 'Made Up', email: 'made-up@example.com' }),
    run: realRunTool,
    door: { open: () => Promise.resolve(), close: () => Promise.resolve() },
    personHome: at('person'),
    ...over,
  })
  const turns: TurnBox[] = []
  let count = 0
  return {
    ...{ top, at, put, project, boxes },
    async begin(folder = project, agentId = 'coder'): Promise<TurnBox> {
      const turn = await boxes.begin({ agentId, runId: `run-${++count}`, folder })
      turns.push(turn)
      return turn
    },
    async end() {
      for (const turn of turns) await turn.end()
      rmSync(top, { recursive: true, force: true })
    },
  }
}
export type Person = ReturnType<typeof person>

/** As Claude Code starts its shell. */
export function start(
  turn: TurnBox,
  command: string,
  cwd: string,
  env: Record<string, string> = {},
) {
  const child = spawn(turn.env['CLAUDE_CODE_SHELL']!, ['-c', command], {
    cwd,
    env: { PATH: process.env['PATH'] ?? '', HOME: process.env['HOME'] ?? '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let [out, err] = ['', '']
  child.stdout.on('data', (bytes) => (out += String(bytes)))
  child.stderr.on('data', (bytes) => (err += String(bytes)))
  const ended = new Promise<Ran>((resolve) =>
    child.on('close', (code) => resolve({ code, out, err })),
  )
  return { child, ended, said: () => out }
}
export const run = (turn: TurnBox, command: string, cwd: string, env?: Record<string, string>) =>
  start(turn, command, cwd, env).ended
