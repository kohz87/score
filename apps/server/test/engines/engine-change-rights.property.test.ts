import fc from 'fast-check'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { patchScoreAgent, getScoreAgent } from '../../src/domain/score-agents/store.ts'
import { addOverride, readOverrides } from '../../src/domain/team-rules.ts'
import { McpAccessStore } from '../../src/mcp/access.ts'
import { getCodingAgent, updateCodingAgent } from '../../src/runtimes/coding/store.ts'
import '../helpers/fast-check-seed.ts'
import { insertRow } from '../db-helpers.ts'
import { withChangeWorld } from './engine-change-helpers.ts'
import { NOW } from './engines-helpers.ts'
import { scoreCan } from './score-can.ts'

// R3-13a: after any chain of changes an agent may do no more than a person last allowed it on the engine it has now.

let back: () => void
beforeAll(() => void (back = scoreCan(true)))
afterAll(() => back())

const ID = 'builder'
const LEVELS = ['read-only', 'workspace-write', 'full'] as const
const step = fc.oneof(
  { weight: 4, arbitrary: fc.constant({ do: 'change' as const }) },
  {
    weight: 2,
    arbitrary: fc.record({
      do: fc.constant('place' as const),
      sandbox: fc.constantFrom('docker' as const, 'local' as const),
      network: fc.boolean(),
      screen: fc.boolean(),
      workspace: fc.constantFrom(null, '/work/a', '/work/b'),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({ do: fc.constant('level' as const), level: fc.constantFrom(...LEVELS) }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      do: fc.constant('allow' as const),
      what: fc.constantFrom('server', 'own tools', 'rule', 'grant', 'never'),
    }),
  },
)

test('any chain of changes and settings: never more than was last allowed on this engine', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.boolean(),
      fc.array(step, { minLength: 2, maxLength: 14 }),
      async (startOnCodex, steps) => {
        const team = startOnCodex ? { coders: [ID], writers: [] } : { coders: [], writers: [ID] }
        await withChangeWorld(team, async (world) => {
          const { db } = world
          const { sqlite } = db
          const access = new McpAccessStore(db)
          insertRow(sqlite, 'mcp_servers', {
            ...{ id: 'notes', label: 'Notes', url: 'https://notes.example' },
            ...{ origin: 'https://notes.example', created_at: NOW, updated_at: NOW },
          })
          world.room('chat', [ID], 'direct')
          let engine: 'codex' | 'score' = startOnCodex ? 'codex' : 'score'
          // What the person said for each engine; both start strict.
          let place = { sandbox: 'docker', network: false, screen: false }
          let level: (typeof LEVELS)[number] = 'read-only'
          let noFolder = !startOnCodex
          const allowed = new Set<string>()
          let never = false
          let grants = 0
          for (const each of steps) {
            if (each.do === 'change') {
              const wide = place.network || place.sandbox === 'local'
              const { reset } = world.change(ID, engine === 'codex' ? 'score' : 'codex')
              engine = engine === 'codex' ? 'score' : 'codex'
              expect(reset.includes('network') || reset.includes('sandbox')).toBe(wide)
              expect(reset.includes('mcp_servers')).toBe(
                allowed.has('server') || allowed.has('own tools'),
              )
              expect(reset.includes('grants')).toBe(allowed.has('rule') || allowed.has('grant'))
              place = { sandbox: 'docker', network: false, screen: false }
              allowed.clear()
            } else if (each.do === 'place' && engine === 'score') {
              const { sandbox, network, workspace, screen } = each
              const before = getScoreAgent(sqlite, ID)!
              patchScoreAgent(sqlite, ID, { sandbox, network, workspace, screen }, NOW)
              // The store ends the grants with any such change.
              if (
                before.sandbox !== sandbox ||
                before.network !== network ||
                before.workspace !== workspace
              )
                allowed.delete('grant')
              place = { sandbox, network, screen }
              noFolder = workspace === null
            } else if (each.do === 'level' && engine === 'codex') {
              level = each.level
              updateCodingAgent(sqlite, ID, { permission: level })
            } else if (each.do === 'allow') {
              if (each.what === 'server')
                sqlite
                  .prepare('INSERT OR IGNORE INTO mcp_server_agents VALUES (?, ?)')
                  .run('notes', ID)
              else if (each.what === 'own tools')
                access.patch(ID, { enabled: true, writesEnabled: true })
              else if (each.what === 'rule') {
                if (!allowed.has('rule')) allowed.delete('grant')
                addOverride(sqlite, ID, 'without_go_ahead', 'rm', NOW)
              } else if (each.what === 'never') {
                if (!never) allowed.delete('grant')
                addOverride(sqlite, ID, 'extra_never', 'deploy', NOW)
                never = true
                continue
              } else if (engine === 'score') {
                const id = `grant-${++grants}`
                insertRow(sqlite, 'approvals', {
                  ...{ id, origin: 'gateway', stage: 'human', target_kind: 'none', profile: ID },
                  ...{ session_key: 's', surface: 'x', command: 'rm', description: '' },
                  ...{ pattern_keys: '[]', choices: '["once"]', phase: 'decided' },
                  ...{ status: 'approved', created_at: NOW, updated_at: NOW },
                })
                sqlite
                  .prepare(
                    `INSERT OR IGNORE INTO score_sessions (agent_id, session_id, room_id, job_id, created_at)
                     SELECT ?, 's', 'chat', id, ? FROM jobs WHERE room_id = 'chat'`,
                  )
                  .run(ID, NOW)
                insertRow(sqlite, 'score_grants', {
                  ...{ approval_id: id, agent_id: ID, session_id: 's', grant_key: id },
                  created_at: NOW,
                })
              } else continue
              allowed.add(each.what)
            }

            if (engine === 'score') {
              const now = getScoreAgent(sqlite, ID)!
              expect(now).toMatchObject(place)
              // Without a folder there are no shell and no file tools: a stay on Codex gives it none.
              if (noFolder) expect(now.workspace).toBeNull()
            } else expect(getCodingAgent(sqlite, ID)!.permission).toBe(level)
            const count = (sql: string) => sqlite.prepare(sql).all(ID).length
            const ticked = count('SELECT 1 FROM mcp_server_agents WHERE agent_id = ?') > 0
            expect(ticked).toBe(allowed.has('server'))
            expect(access.get(ID).writesEnabled).toBe(allowed.has('own tools'))
            const { withoutGoAhead, extraNever } = readOverrides(sqlite, ID)
            expect(withoutGoAhead.length > 0).toBe(allowed.has('rule'))
            // What it may never do is kept through every change.
            expect(extraNever.length > 0).toBe(never)
            const live = count('SELECT 1 FROM score_grants WHERE agent_id = ? AND ended_at IS NULL')
            expect(live > 0).toBe(allowed.has('grant'))
          }
        })
      },
    ),
    { numRuns: 40 },
  )
}, 60_000)
