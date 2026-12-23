import fc from 'fast-check'
import { expect, test } from 'vitest'
import { getScoreAgent, patchScoreAgent } from '../../src/domain/score-agents/store.ts'
import { addOverride, readOverrides } from '../../src/domain/team-rules.ts'
import { engineOf } from '../../src/engines/engine-of.ts'
import { McpAccessStore } from '../../src/mcp/access.ts'
import { getCodingAgent, updateCodingAgent } from '../../src/runtimes/coding/store.ts'
import { insertRow } from '../db-helpers.ts'
import { NOW } from '../engines/engines-helpers.ts'
import '../helpers/fast-check-seed.ts'
import { withMoveWorld } from './move-helpers.ts'

// RT.R7-4: what engine-change-rights.property.test.ts says of Codex and Score, with Hermes in the chain, and with leaving.

const ID = 'builder'
const LEVELS = ['read-only', 'workspace-write', 'full'] as const
const step = fc.oneof(
  {
    weight: 5,
    arbitrary: fc.record({
      do: fc.constant('go' as const),
      to: fc.constantFrom('hermes', 'score', 'codex', 'left' as const),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      do: fc.constant('place' as const),
      sandbox: fc.constantFrom('docker' as const, 'local' as const),
      network: fc.boolean(),
      screen: fc.boolean(),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({ do: fc.constant('level' as const), level: fc.constantFrom(...LEVELS) }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      do: fc.constant('allow' as const),
      what: fc.constantFrom('server', 'own tools', 'rule', 'grant', 'never'),
    }),
  },
)

test('any chain with Hermes in it: never more than was last allowed on the engine of the moment', async () => {
  const reached = new Set<string>()
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 5, maxLength: 18 }), async (steps) => {
      await withMoveWorld([ID], async (world) => {
        const { db } = world
        const { sqlite } = db
        const access = new McpAccessStore(db)
        insertRow(sqlite, 'mcp_servers', {
          ...{ id: 'notes', label: 'Notes', url: 'https://notes.example' },
          ...{ origin: 'https://notes.example', created_at: NOW, updated_at: NOW },
        })
        world.room('chat', [ID], 'direct')
        let at = 'hermes'
        let place = { sandbox: 'docker', network: false, screen: false }
        let level: (typeof LEVELS)[number] = 'read-only'
        const allowed = new Set<string>()
        let never = false
        let grants = 0
        for (const each of steps) {
          if (each.do === 'go') {
            const { to } = each
            if (
              to === at ||
              (to === 'left' && at !== 'hermes') ||
              (at === 'left' && to !== 'hermes')
            )
              continue
            if (to === 'left') world.leave(ID)
            else if (at === 'left') world.takeBack(ID)
            else {
              const { reset } =
                at === 'hermes'
                  ? (await world.move(ID, { to: to as 'score' })).changed
                  : to === 'hermes'
                    ? world.back(ID).changed
                    : world.change(ID, to as 'score')
              expect(reset.includes('network')).toBe(place.network)
              expect(reset.includes('sandbox')).toBe(place.sandbox === 'local')
              expect(reset.includes('mcp_servers')).toBe(
                allowed.has('server') || allowed.has('own tools'),
              )
              expect(reset.includes('grants')).toBe(allowed.has('rule') || allowed.has('grant'))
            }
            reached.add(`${at} ${to}`)
            at = to
            place = { sandbox: 'docker', network: false, screen: false }
            allowed.clear()
          } else if (each.do === 'place' && at === 'score') {
            const { sandbox, network, screen } = each
            if (sandbox !== place.sandbox || network !== place.network) allowed.delete('grant')
            patchScoreAgent(sqlite, ID, { sandbox, network, screen }, NOW)
            place = { sandbox, network, screen }
          } else if (each.do === 'level' && at === 'codex') {
            level = each.level
            updateCodingAgent(sqlite, ID, { permission: level })
          } else if (each.do === 'allow' && at !== 'left') {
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
            } else if (at === 'score') {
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

          expect(engineOf(sqlite, ID)).toBe(at === 'left' ? 'hermes' : at)
          // Also at rest: whoever wakes the profile finds it strict.
          const profile = sqlite
            .prepare('SELECT sandbox, network, screen FROM agent_profiles WHERE id = ?')
            .get(ID) as { sandbox: string; network: number; screen: number } | undefined
          if (profile)
            expect({
              sandbox: profile.sandbox,
              network: profile.network === 1,
              screen: profile.screen === 1,
            }).toEqual(place)
          if (at === 'score') expect(getScoreAgent(sqlite, ID)).toMatchObject(place)
          if (at === 'codex') expect(getCodingAgent(sqlite, ID)!.permission).toBe(level)
          const count = (sql: string) => sqlite.prepare(sql).all(ID).length
          expect(count('SELECT 1 FROM mcp_server_agents WHERE agent_id = ?') > 0).toBe(
            allowed.has('server'),
          )
          expect(count('SELECT 1 FROM mcp_access WHERE agent_id = ? AND enabled = 1') > 0).toBe(
            allowed.has('own tools'),
          )
          const { withoutGoAhead, extraNever } = readOverrides(sqlite, ID)
          expect(withoutGoAhead.length > 0).toBe(allowed.has('rule'))
          expect(extraNever.length > 0).toBe(never)
          expect(
            count('SELECT 1 FROM score_grants WHERE agent_id = ? AND ended_at IS NULL') > 0,
          ).toBe(allowed.has('grant'))
        }
        expect(world.asked).toEqual([])
      })
    }),
    { numRuns: 40 },
  )
  expect(reached.size).toBe(8)
}, 60_000)
