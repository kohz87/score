import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach } from 'vitest'
import { loadConfig } from '../../src/config.ts'
import type { ScoreDb } from '../../src/db/index.ts'
import type { Ingest } from '../../src/hub/ingest.ts'
import type { ProbeResult } from '../../src/runtimes/confine/probe.ts'
import type { SandboxPrograms } from '../../src/start-server-score-sandboxes.ts'
import { SANDBOX_IMAGE } from '../../src/runtimes/score/sandbox/image.ts'
import {
  INSTALLATION,
  MadeUpClock,
  MadeUpDocker,
  type Container,
  type Program,
} from './docker-made-up.ts'
import { failed, MadeUpComputer } from './local-made-up.ts'

// The parts of live mode on a made-up Docker and a made-up computer: nothing is started here.

const folders: string[] = []
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

/** What the container of Docker's probe does when every wall stands; undefined for one of a command. */
export function goodProbe({ args }: Container): Program | undefined {
  const [word, hidden] = args.slice(-2) as [string, string]
  if (!hidden.includes('docker-canary-')) return undefined
  const folder = /src=([^,]+)/.exec(args.find((arg) => arg.startsWith('type=bind'))!)![1]!
  writeFileSync(join(folder, 'out'), word)
  const said = [
    ...[word, 'workspace yes', 'tmp yes', 'usr no', 'root ro'],
    `user ${process.getuid!()}:${process.getgid!()}`,
    ...['bounding 0000000000000000', 'privileges 1', 'socket nono', 'hidden no', 'nets lo ', word],
    '',
  ].join('\n')
  return { ms: 1, code: 0, output: [['out', Buffer.from(said)]] }
}

export function madeUpLive(made: { db: ScoreDb; ingest: Ingest }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'score-tools-')))
  folders.push(root)
  const [home, workspace] = [join(root, 'home'), join(root, 'work')]
  mkdirSync(home)
  mkdirSync(workspace)
  const clock = new MadeUpClock()
  clock.time = Date.parse('2026-12-23T00:00:00.000Z')
  const docker = new MadeUpDocker(clock)
  docker.answer = (args) => {
    if (args[0] === 'version') return { code: 0, out: 'linux\n' }
    if (args[0] === 'image') return { code: 0, out: `["node@${SANDBOX_IMAGE.digest}"]\n` }
    return undefined
  }
  // The probe's own container can't be answered here, so the walls are taken as seen by a test of its own.
  const computer = new MadeUpComputer(clock, {
    ...{ ms: 5, code: 0, begins: 'ok', lingers: 0, deaf: 0 },
  })
  const confined: { off: ProbeResult; on: ProbeResult } = { off: failed, on: failed }
  const tools: string[] = []
  const programs: SandboxPrograms = {
    startDocker: docker.start,
    findDocker: () => '/usr/bin/docker',
    startHeld: computer.start,
    processes: computer,
    runTool: (file) => {
      tools.push(file)
      return Promise.resolve({ code: 1, stdout: '', stderr: '' })
    },
    confine: {
      test: () => Promise.resolve(),
      state: () => ({ networkOff: confined.off, networkOn: confined.on }),
    },
  }
  const errors: unknown[] = []
  const notes: string[] = []
  return {
    ...{ home, workspace, clock, docker, computer, confined, programs, errors, notes },
    parts: {
      ...made,
      config: loadConfig({ SCORE_MODE: 'live', SCORE_HOME: home }),
      installationId: INSTALLATION as string | null,
      ...{ programs, clock },
      frozen: () => null,
      onError: (error: unknown) => void errors.push(error),
      onNote: (text: string) => void notes.push(text),
    },
  }
}
