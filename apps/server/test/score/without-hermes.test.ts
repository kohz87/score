import type { AgentSummary, SystemStatus } from '@score/contract'
import { needsHermesCheck } from '@score/contract'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { loadConfig } from '../../src/config.ts'
import { teamRoomId } from '../../src/domain/team-room.ts'
import { FakeProvider } from '../../src/runtimes/score/fake-provider.ts'
import { MadeUpClock } from './docker-made-up.ts'
import { copyOf, engineSuite } from './engine-helpers.ts'
import { addAgent, newChat, newHome, say, settled, start, stop, until } from './join-helpers.ts'
import { cards, decide, toolRows, waitingCard } from './tools-join-helpers.ts'
import { goodProbe, madeUpLive } from './tools-live-helpers.ts'

// RT.U1-15: a whole server in live mode where Hermes doesn't exist. The model, Docker and the computer are made up.

engineSuite()
/** The time of the real clock, so that nobody has to move it. */
class RealClock extends MadeUpClock {
  override now = Date.now
  override sleep = (ms: number, signal: AbortSignal) => wait(ms, undefined, { signal })
}
beforeEach(() => {
  const nothing = join(newHome(), 'nothing')
  mkdirSync(nothing, { recursive: true })
  // No program of this computer can be found, and no service manager.
  vi.stubEnv('PATH', nothing)
  vi.stubEnv('HOME', nothing)
  vi.stubEnv('XDG_RUNTIME_DIR', undefined)
  vi.stubEnv('DOCKER_HOST', undefined)
})
afterEach(() => vi.unstubAllEnvs())

const configOf = (home: string) =>
  loadConfig({
    ...{ SCORE_MODE: 'live', SCORE_HOME: home, SCORE_VAULT: join(home, '..', 'vault') },
    ...{ SCORE_JOURNAL_DIR: join(home, '..', 'journal') },
    ...{ SCORE_WORKSPACES: join(home, '..', 'workspaces') },
    ...{ SCORE_HERMES_HOME: join(home, '..', 'hermes'), SCORE_HERMES_URL: 'http://127.0.0.1:9' },
  })
function live(home = newHome()) {
  const { docker, programs } = madeUpLive(copyOf())
  const clock = new RealClock()
  Object.assign(docker, { clock })
  docker.program = (container) => goodProbe(container) ?? { ms: 1, code: 0, output: [] }
  return start(home, {
    config: configOf(home),
    madeUp: { providers: () => new FakeProvider(), programs, clock },
  })
}

test('a Score agent’s card is asked, allowed and run while Hermes doesn’t exist', async () => {
  const joined = await live()
  const { api, server } = joined
  const system = () => api<SystemStatus>('GET', '/api/system')
  expect((await system()).hermes.neverSeen).toBe(true)
  expect(needsHermesCheck(await system())).toBe(false)
  expect(await api('GET', '/api/agents')).toMatchObject({ items: [] })
  expect(server.db.read(teamRoomId)).toBeNull()

  await addAgent(joined, 'builder')
  await api('POST', '/api/agents/builder/profile/workspace', {})
  // The team room comes with the first agent, not with the next start.
  await until(() => server.db.read(teamRoomId))
  const { items } = await api<{ items: AgentSummary[] }>('GET', '/api/agents')
  expect(items.map(({ id }) => id)).toEqual(['builder'])

  const runId = await say(joined, await newChat(joined, 'builder'), 'Clean up [fake:dangerous]')
  const card = await waitingCard(joined, runId)
  const shown = await api<{ actionable: boolean }>('GET', `/api/approvals/${String(card['id'])}`)
  expect(shown.actionable).toBe(true)
  expect((await decide(joined, card, 'once')).statusCode).toBe(202)
  expect((await settled(joined, runId))['status']).toBe('completed')
  expect(cards(joined, runId).map((one) => one['status'])).toEqual(['approved'])
  expect(toolRows(joined, runId)).toMatchObject([{ tool: 'shell', state: 'ok' }])
  expect((await system()).hermes.neverSeen).toBe(true)
})

test('every list a page reads answers without Hermes, and none names it as missing', async () => {
  const joined = await live()
  await addAgent(joined, 'builder')
  for (const url of ['/api/tasks', '/api/routines', '/api/agents/builder/routines']) {
    const body = await joined.api<{ unreadable?: unknown }>('GET', url)
    expect([undefined, false].includes(body.unreadable as never) || body.unreadable, url).toEqual(
      url === '/api/routines' ? [] : true,
    )
  }
  const job = { title: 'Morning', prompt: 'Sum up.', schedule: 'every 2h', timezone: 'UTC' }
  await joined.api('POST', '/api/agents/builder/routines', job)
  await joined.api('POST', '/api/tasks', { title: 'New', assignee: 'builder' })
  expect(await joined.api('GET', '/api/routines')).toMatchObject({
    items: [{ title: 'Morning', agentId: 'builder', by: 'score' }],
    unreadable: [],
  })
})

test('an agent “default” that an earlier version stored without a Hermes is taken out at the start', async () => {
  const home = newHome()
  const first = await live(home)
  await addAgent(first, 'builder')
  await until(() => first.server.db.read(teamRoomId))
  const membersOf = ({ server: { db } }: typeof first) =>
    JSON.parse(
      String(db.sqlite.prepare("SELECT members FROM rooms WHERE role = 'team'").get()!['members']),
    ) as string[]
  // As the version before stored it: a projection without a runtime, and a member of the team room.
  first.server.db.sqlite.exec(`
    INSERT INTO agents_proj (id, detail)
      SELECT 'default', json_remove(json_set(detail, '$.id', 'default', '$.name', 'default'), '$.runtime', '$.engine')
      FROM agents_proj WHERE id = 'builder';
    UPDATE rooms SET members = '["builder","default"]' WHERE role = 'team'`)
  expect(membersOf(first)).toEqual(['builder', 'default'])
  await stop(first)
  const again = await live(home)
  await until(() => !membersOf(again).includes('default'))
  expect(membersOf(again)).toEqual(['builder'])
  const rows = again.server.db.sqlite.prepare('SELECT id FROM agents_proj').all()
  expect(rows.map((row) => row['id'])).toEqual(['builder'])
})
