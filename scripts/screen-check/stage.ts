import { randomBytes } from 'node:crypto'
import { createSocket } from 'node:dgram'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { loadConfig } from '../../apps/server/src/config.ts'
import { migrate, openDatabase } from '../../apps/server/src/db/index.ts'
import { APP as APP_UNIT, createDeskUnits } from '../../apps/server/src/desks/box/desk-units.ts'
import { createScreenTurn } from '../../apps/server/src/runtimes/coding/screen/screen-turn.ts'
import { realRunTool } from '../../apps/server/src/runtimes/coding/unit-systemd-types.ts'
import { buildDesks } from '../../apps/server/src/start-server-desks.ts'
import { liveApps } from '../../apps/server/src/start-server-work-screens.ts'
import { programsBeside } from '../../apps/server/src/work-apps/deleted-files.ts'
import { fakeWorkApps } from '../../apps/server/src/work-apps/fake-apps.ts'
import type { RunningApp } from '../../apps/server/src/work-apps/types.ts'
import { APP, LIVE, OUTSIDE } from './made-up-app.ts'
import type { Stage } from './points.ts'

// An agent's screen as Score's server puts it together, with an installation, a database and folders of its own: nothing here is, or
// looks at, what an installed Score has.

const READY_MS = 60_000
const GONE_MS = 10_000
const SITE = 'http://localhost:4123'
const clock = {
  now: Date.now,
  sleep: (ms: number, signal: AbortSignal) => sleep(ms, undefined, { signal }),
}

/** One page and one UDP socket on 127.0.0.1, at ports that nobody has: nothing may ever come there. */
async function outside() {
  let hits = 0
  const page = createServer((_request, response) => {
    hits += 1
    response.end(`<title>${OUTSIDE}</title>${OUTSIDE}`)
  })
  page.on('upgrade', (_request, line) => (hits++, line.destroy()))
  const udp = createSocket('udp4', () => (hits += 1))
  await new Promise<void>((resolve) => page.listen(0, '127.0.0.1', resolve))
  await new Promise<void>((resolve) => udp.bind(0, '127.0.0.1', resolve))
  return {
    hits: () => hits,
    ports: [(page.address() as AddressInfo).port, udp.address().port] as const,
    close() {
      page.close()
      page.closeAllConnections()
      udp.close()
    },
  }
}

/** `mode` is "fake" only in tests: then no program starts. */
export async function openStage(
  root: string,
  signal: AbortSignal,
  mode: 'live' | 'fake' = 'live',
): Promise<Stage> {
  const [copy, person] = [join(root, 'app'), join(root, 'person')]
  for (const folder of [copy, person, join(root, 'home'), join(root, 'work')])
    mkdirSync(folder, { recursive: true })
  const change = (words: string) => writeFileSync(join(copy, LIVE), words)
  change('')
  writeFileSync(join(copy, 'app.mjs'), APP)
  const config = loadConfig({
    ...{ SCORE_MODE: mode, SCORE_HOME: join(root, 'home') },
    ...{ SCORE_WORKSPACES: join(root, 'work'), HERMES_HOME: join(root, 'hermes') },
  })
  const agentId = `check-${randomBytes(4).toString('hex')}`
  const installationId = randomBytes(8).toString('hex')
  const out = await outside()
  const db = openDatabase(join(root, 'home', 'score.db'))
  migrate(db, fileURLToPath(new URL('../../apps/server/migrations/', import.meta.url)))
  db.sqlite
    .prepare(
      `INSERT INTO coding_agents (id, name, runtime, workspace, permission, color, shape, browser, created_at)
       VALUES (?, 'Check', 'claude-code', ?, 'workspace-write', '#6B8CFF', 'circle-dot', 1, ?)`,
    )
    .run(agentId, person, new Date().toISOString())
  let faults = 0
  const onError = () => void (faults += 1)
  const desks = buildDesks({
    ...{ config, db, installationId, madeUp: false, onError, onNote: () => undefined },
  })
  const apps =
    mode === 'fake'
      ? fakeWorkApps()
      : liveApps({
          ...{ config, db, clock, installationId, onError },
          seals: { seal: () => '', open: () => ({}) },
        })
  const part = desks.make({ mayLeave: () => Promise.resolve(false), allowPort: () => false })

  let app: RunningApp | null = null
  const setting = {
    ...{ folder: person, command: `node app.mjs ${out.ports.join(' ')}`, address: SITE },
    ...{ values: [], database: null, prepare: [] },
  }
  const turn = createScreenTurn({
    ...{ part: desks.apps.part, clock, take: () => null, step: () => Promise.resolve() },
    user: { agentId, runId: 'check', sessionId: 'check' },
    desk: { lend: (way) => desks.apps.lend(agentId, way), end: () => desks.apps.end(agentId) },
    app: {
      async start(_how, signal) {
        app ??= await apps.start({ setting, copy, goalId: 'check' }, signal)
        return app.way
      },
      gone: () => app?.gone() ?? null,
      end: async () => app?.end(),
    },
    toolText: (bytes) => bytes.toString('utf8'),
    findings: { add: () => Promise.resolve(''), again: () => Promise.resolve('') },
  })
  const units = [undefined, APP_UNIT].map((kind) =>
    createDeskUnits(realRunTool, installationId, process.env['XDG_RUNTIME_DIR'], kind),
  )
  async function allGone(): Promise<boolean> {
    if (mode === 'fake') return true
    for (const until = Date.now() + GONE_MS; Date.now() < until; await sleep(200)) {
      const left = await Promise.all(units.map((one) => one.list()))
      if (left.every((names) => names?.length === 0)) return true
    }
    return false
  }
  let ending: Promise<boolean> | null = null
  const end = () =>
    (ending ??= (async () => {
      // Each is tried, whatever becomes of the others.
      const all = [() => turn.end(), () => apps.close(), () => desks.close()]
      for (const one of all) await one().catch(onError)
      const gone = await allGone()
      out.close()
      db.close()
      return gone && faults === 0
    })())

  try {
    await Promise.all([part.cleanUp?.(), apps.cleanUp()])
    const until = Date.now() + READY_MS
    const whyNot = () => desks.apps.part.unready() ?? apps.unready()
    for (; whyNot() !== null; await sleep(100)) {
      signal.throwIfAborted()
      if (Date.now() > until) throw new Error(whyNot()!)
      await part.look?.()
    }
  } catch (error) {
    await end()
    throw error
  }
  return {
    use(name, input = {}) {
      const tool = turn.tools.find((one) => one.name === name)!
      return turn.call(name, tool.input.parse(input), new AbortController().signal)
    },
    outside: out.hits,
    change,
    async kept(name) {
      const rows = db.sqlite.prepare('SELECT pid FROM score_desks WHERE gone_at IS NULL').all()
      const inside = await Promise.all(rows.map(({ pid }) => programsBeside(Number(pid))))
      // Its home and /tmp are in memory: only through one of its programs they can be seen.
      const homes = inside
        .flat()
        .flatMap((pid) => ['home', 'tmp'].map((one) => `/proc/${pid}/root/${one}`))
      return [join(root, 'work'), ...homes].some((folder) => holds(folder, name))
    },
    end,
  }
}

/** Also half of it, under the name that Chrome gives it meanwhile. */
function holds(folder: string, name: string): boolean {
  let entries
  try {
    entries = readdirSync(folder, { withFileTypes: true })
  } catch {
    return false
  }
  return entries.some((entry) =>
    entry.isDirectory()
      ? holds(join(folder, entry.name), name)
      : entry.name.startsWith(name) || entry.name.endsWith('.crdownload'),
  )
}
