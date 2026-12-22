import fc from 'fast-check'
import type { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vitest'
import {
  closeJob,
  closeJobNow,
  deleteJob,
  renameJob,
  reopenJob,
  restoreJob,
} from '../../src/domain/exchanges/job-life.ts'
import { mcpServerRow, patchMcpServer, setMcpAgents } from '../../src/domain/mcp-servers/store.ts'
import { setMcpToolLevel } from '../../src/domain/mcp-servers/tools.ts'
import { removeAgent } from '../../src/domain/score-agents/lifecycle.ts'
import {
  getScoreAgent,
  patchScoreAgent,
  type ScoreAgentPatch,
} from '../../src/domain/score-agents/store.ts'
import { addOverride, removeOverride, writeBaseline } from '../../src/domain/team-rules.ts'
import { insertRow } from '../db-helpers.ts'
import { AT, closeAll, engineSuite, rows } from './engine-helpers.ts'
import { DANGEROUS, FOLDER, gateOn, MCP, openRun, tick, type OpenRun } from './gate-helpers.ts'

// "For this session" ends with its job, and with every change of the agent or of its rules, also one that is taken back.

engineSuite()

const NOW = '2026-12-22T01:00:00.000Z'
const KEY = 'SQL DROP'
interface At {
  sqlite: DatabaseSync
  jobId: string
}
const patch = (sqlite: DatabaseSync, change: ScoreAgentPatch) =>
  patchScoreAgent(sqlite, 'builder', change, NOW)
const team = (sqlite: DatabaseSync, goAhead: string[]) =>
  writeBaseline(sqlite, { mode: 'manual', goAhead, never: [] }, NOW)
const { serverId, address, name: toolName, toolDigest: digest } = MCP
const { origin } = new URL(address)
const level = (sqlite: DatabaseSync, to: 'ask' | 'off') =>
  setMcpToolLevel(sqlite, { serverId, name: toolName, digest }, to, NOW)
const server = (sqlite: DatabaseSync, over: { url?: string; label?: string }) =>
  patchMcpServer(sqlite, { ...mcpServerRow(sqlite, serverId)!, ...over }, NOW)

/** Nearly each is taken back at once: nothing is left to see but the ended grant. */
const ENDS: Record<string, (at: At) => void> = {
  sandbox({ sqlite }) {
    patch(sqlite, { sandbox: 'local' })
    patch(sqlite, { sandbox: 'docker' })
  },
  network({ sqlite }) {
    patch(sqlite, { network: !getScoreAgent(sqlite, 'builder')!.network })
  },
  folder({ sqlite }) {
    const { workspace } = getScoreAgent(sqlite, 'builder')!
    patch(sqlite, { workspace: '/work/other' })
    patch(sqlite, { workspace })
  },
  'a Never of its own'({ sqlite }) {
    addOverride(sqlite, 'builder', 'extra_never', 'npm*', NOW)
    removeOverride(sqlite, 'builder', 'extra_never', 'npm*', NOW)
  },
  'a “go ahead” taken back'({ sqlite }) {
    addOverride(sqlite, 'builder', 'without_go_ahead', KEY, NOW)
    removeOverride(sqlite, 'builder', 'without_go_ahead', KEY, NOW)
  },
  'the level of a tool'({ sqlite }) {
    level(sqlite, 'off')
    level(sqlite, 'ask')
  },
  'the path of a server'({ sqlite }) {
    server(sqlite, { url: `${origin}/other` })
    server(sqlite, { url: address })
  },
  'a server lost'({ sqlite }) {
    setMcpAgents(sqlite, serverId, [], NOW)
    setMcpAgents(sqlite, serverId, ['builder'], NOW)
  },
  'job closed and reopened'({ sqlite, jobId }) {
    closeJob(sqlite, jobId, NOW)
    reopenJob(sqlite, jobId, NOW)
  },
  'job stopped and reopened'({ sqlite, jobId }) {
    closeJobNow(sqlite, jobId, NOW)
    reopenJob(sqlite, jobId, NOW)
  },
  'job deleted and restored'({ sqlite, jobId }) {
    deleteJob(sqlite, jobId, NOW)
    restoreJob(sqlite, jobId, NOW)
  },
  /** The other agent's grants too. */
  'the rules of the team'({ sqlite }) {
    team(sqlite, [KEY])
    team(sqlite, [])
  },
}
const KEEPS: Record<string, (at: At) => void> = {
  'the same settings': ({ sqlite }) => patch(sqlite, { ...getScoreAgent(sqlite, 'builder')! }),
  'the same rules': ({ sqlite }) => team(sqlite, []),
  'another title': ({ sqlite, jobId }) => void renameJob(sqlite, jobId, 'Another title', NOW),
  'the same level': ({ sqlite }) => void level(sqlite, 'ask'),
  'another label': ({ sqlite }) => server(sqlite, { label: 'Files' }),
}

function start() {
  const world = gateOn()
  const { db } = world
  const times = { created_at: AT, updated_at: AT }
  // The default thread is never closed; a job of its own is.
  db.sqlite.exec('UPDATE jobs SET is_default = 0')
  insertRow(db.sqlite, 'mcp_servers', { id: serverId, label: 'x', url: address, origin, ...times })
  insertRow(db.sqlite, 'mcp_server_tools', {
    ...{ server_id: serverId, name: toolName, input_schema: '{}', digest, level: 'ask' },
    seen_at: AT,
  })
  insertRow(db.sqlite, 'mcp_server_agents', { server_id: serverId, agent_id: 'builder' })
  db.tx((sqlite) => team(sqlite, []))
  let step = 0
  /** Where the agent works now, as the engine will say it. */
  const use = (run: OpenRun, tool = 'shell') => {
    const { sandbox, network, workspace } = getScoreAgent(db.sqlite, run.agentId)!
    const place = { sandbox, network, folder: workspace ?? FOLDER }
    const args = tool === 'shell' ? { command: DANGEROUS } : {}
    return world.ask(run, tool, args, { step: (step += 1), place })
  }
  const live = (agentId: string) =>
    rows(db, 'SELECT 1 FROM score_grants WHERE ended_at IS NULL AND agent_id = ?', agentId).length
  return { ...world, use, live }
}

test('a grant never outlives its job, nor a change of the agent or of its rules, also when that is taken back (R3-7f)', async () => {
  const seen = { ended: 0, kept: 0 }
  const names = [...Object.keys(ENDS), ...Object.keys(KEEPS)]
  await fc.assert(
    fc.asyncProperty(
      fc.array(
        fc.oneof(
          { weight: 2, arbitrary: fc.constantFrom(...names) },
          { weight: 1, arbitrary: fc.constant('grant') },
        ),
        { minLength: 1, maxLength: 8 },
      ),
      fc.constantFrom('shell', 'mcp_files_list'),
      async (acts, tool) => {
        const world = start()
        const mine = openRun(world.db, 'r')
        const other = openRun(world.db, 'q', 'lead')
        const grant = async (run: OpenRun, name: string) => {
          const asked = world.use(run, name)
          await world.answer('session')
          expect(await asked).toMatchObject({ do: 'run' })
        }
        await grant(other, 'shell')
        await grant(mine, tool)
        let has = true
        let otherHas = true
        for (const act of acts) {
          const change = ENDS[act] ?? KEEPS[act]
          if (change) world.db.tx((sqlite) => change({ sqlite, jobId: mine.jobId }))
          else if (!has) await grant(mine, tool)
          if (act === 'grant') has = true
          else if (act in ENDS) {
            seen.ended += Number(has)
            has = false
          }
          if (act === 'the rules of the team') otherHas = false
          const now = [act, world.live('builder'), world.live('lead')]
          expect(now).toEqual([act, Number(has), Number(otherHas)])
        }
        // What counts: the same call runs without a card, or asks.
        const answer = await Promise.race([world.use(mine, tool), tick().then(() => null)])
        expect(answer?.do ?? 'asks').toBe(has ? 'run' : 'asks')
        seen.kept += Number(has)
        await closeAll()
      },
    ),
    { numRuns: 60, examples: names.map((name) => [[name], 'mcp_files_list']) },
  )
  expect(Math.min(...Object.values(seen))).toBeGreaterThan(5)
}, 60_000)

test('an agent that is removed keeps no grant', async () => {
  const world = start()
  const asked = world.use(openRun(world.db, 'r'))
  await world.answer('session')
  await asked
  world.db.sqlite.exec("UPDATE runs SET status = 'completed'")
  expect(world.live('builder')).toBe(1)
  await removeAgent(world.ingest, 'builder')
  expect(world.live('builder')).toBe(0)
})

test('a “for this session” that was asked for under other rules covers that one call only', async () => {
  const world = start()
  const asked = world.use(openRun(world.db, 'r'))
  await tick()
  world.db.tx((sqlite) => addOverride(sqlite, 'builder', 'extra_never', 'npm*', NOW))
  await world.answer('session')
  expect(await asked).toMatchObject({ do: 'run' })
  expect(world.live('builder')).toBe(0)
})
