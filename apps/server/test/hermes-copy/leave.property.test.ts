import type { AgentDetail } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { agentAdmits } from '../../src/domain/agent-lifecycle.ts'
import { readAgent, readAgentNames, reconcileAgents } from '../../src/domain/agents.ts'
import { noteRemoved } from '../../src/domain/hermes-copy/leave.ts'
import { removeProfile } from '../../src/domain/engine-change/profile-rows.ts'
import { assertChatOpen, removedChats, teamIds } from '../../src/domain/removed-chats.ts'
import { removeAgent } from '../../src/domain/score-agents/lifecycle.ts'
import { ensureTeamRoom, syncTeamRoomMembers, teamRoomId } from '../../src/domain/team-room.ts'
import { engineOf } from '../../src/engines/engine-of.ts'
import { removeCodingAgent } from '../../src/runtimes/coding/store.ts'
import { insertRow } from '../db-helpers.ts'
import '../helpers/fast-check-seed.ts'
import { NOW } from '../engines/engines-helpers.ts'
import { hermesDetail } from '../engines/engine-change-helpers.ts'
import { everything, scoreHasWork, withMoveWorld, type MoveWorld } from './move-helpers.ts'

// RT.R7-4, R7-4e: an agent that left the team stays out of it, and its profile in Hermes stays.

scoreHasWork()

const AGENTS = ['builder', 'default', 'reviewer'] as const
const agent = fc.constantFrom(...AGENTS)
const step = fc.oneof(
  {
    weight: 8,
    arbitrary: fc.record({
      do: fc.constantFrom(
        'score',
        'score',
        'codex',
        'back',
        'leave',
        'take back',
        'remove',
        'remove',
      ),
      agent,
    }),
  },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('read'), agent }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant('write'), agent, list: fc.nat(9) }) },
)

/** As `DELETE /api/coding-agents/:id` does it. */
const removeCoder = ({ ingest }: MoveWorld, id: string) =>
  ingest.submit({
    source: 'test',
    identity: `remove:${id}`,
    apply({ sqlite, now }) {
      noteRemoved(sqlite, id, now)
      removeCodingAgent(sqlite, id, now)
      removeProfile(sqlite, id, now)
      sqlite.prepare('DELETE FROM agents_proj WHERE id = ?').run(id)
      return syncTeamRoomMembers(sqlite, now, [id])
    },
  })

test('in any order of moves, returns, leavings, removals and polls: who is out stays out, and no profile is deleted', async () => {
  const seen = { left: 0, removed: 0 }
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 10, maxLength: 24 }), async (steps) => {
      await withMoveWorld([...AGENTS], async (world) => {
        const { db, ingest, port } = world
        const { sqlite } = db
        db.tx((tx) => ensureTeamRoom(tx, AGENTS, NOW))
        // `default` was made through Score once: a sign that Hermes holds the id.
        insertRow(sqlite, 'agent_lifecycle', {
          ...{ agent_id: 'default', state: 'ready', display_name: null },
          incarnation_id: '00000000-0000-4000-8000-000000000001',
          operation_id: '00000000-0000-4000-8000-000000000002',
        })
        const is: Record<string, string> = Object.fromEntries(AGENTS.map((id) => [id, 'hermes']))
        const lists: AgentDetail[][] = [await port.engines.listAgentDetails()]
        for (const each of steps) {
          const { agent: id } = each
          const now = is[id]!
          if (each.do === 'read') lists.push(await port.engines.listAgentDetails())
          else if (each.do === 'write' && 'list' in each) {
            // Any list read so far, also one from before a move, a return or a removal.
            await reconcileAgents(ingest, lists[each.list % lists.length]!)
          } else if (each.do === 'score' || each.do === 'codex') {
            if (now === 'hermes') {
              await world.move(id, { to: each.do })
              is[id] = each.do
            } else if (now === 'left')
              await expect(world.move(id)).rejects.toThrow('left in Hermes')
          } else if (each.do === 'back') {
            if (now !== 'score' && now !== 'codex') expect(() => world.back(id)).toThrow()
            else {
              world.back(id)
              is[id] = 'hermes'
            }
          } else if (each.do === 'leave') {
            if (now !== 'hermes') expect(() => world.leave(id)).toThrow()
            else {
              world.leave(id)
              is[id] = 'left'
              seen.left++
            }
          } else if (each.do === 'take back') {
            if (now !== 'left') expect(() => world.takeBack(id)).toThrow()
            else {
              world.takeBack(id)
              is[id] = 'hermes'
            }
          } else if (each.do === 'remove' && (now === 'score' || now === 'codex')) {
            await (now === 'score' ? removeAgent(ingest, id) : removeCoder(world, id))
            is[id] = 'removed'
            seen.removed++
          }

          const team = AGENTS.filter((one) => !['left', 'removed'].includes(is[one]!))
          expect(readAgentNames(sqlite).map((one) => one.id)).toEqual(team)
          expect(
            (await port.engines.listAgents())
              .filter((one) => one.engine === 'hermes')
              .map((one) => one.id),
          ).toEqual(AGENTS.filter((one) => is[one] === 'hermes'))
          const { members } = sqlite
            .prepare('SELECT members FROM rooms WHERE id = ?')
            .get(teamRoomId(sqlite)!) as { members: string }
          expect(JSON.parse(members)).toEqual(team)
          for (const one of AGENTS) {
            const state = is[one]!
            if (state === 'removed') {
              expect(engineOf(sqlite, one)).not.toBe('hermes')
              expect(readAgent(sqlite, one)).toBeNull()
            } else expect(engineOf(sqlite, one)).toBe(state === 'left' ? 'hermes' : state)
            if (state === 'left') {
              expect(agentAdmits(sqlite, one)).toBe(false)
              expect(() => port.engines.engineFor(one)).toThrow('This agent was left in Hermes.')
            }
            // What "Remove agent" of a Hermes agent would do reaches Hermes only for one that is there and in the team.
            if (state === 'hermes') continue
            const step = async () =>
              port.profileStep('delete_profile', { targetName: one } as never)
            await expect(step()).rejects.not.toThrow('Hermes was asked')
          }
          expect(world.asked).toEqual([])
        }
      })
    }),
    { numRuns: 30 },
  )
  expect(Math.min(seen.left, seen.removed)).toBeGreaterThan(5)
}, 90_000)

test('a left agent keeps its chat to be read, takes no turn, and has everything again once it is back', async () => {
  await withMoveWorld(['builder', 'reviewer'], async (world) => {
    const { db, ingest, port } = world
    const { sqlite } = db
    db.tx((tx) => ensureTeamRoom(tx, ['builder', 'reviewer'], NOW))
    world.room('direct', ['builder'], 'direct')
    await world.ask('direct', 'builder')
    expect(() => world.leave('builder')).toThrow('is working')
    await world.dispatcher.dispatch()
    await world.finish(world.started[0]!.runId)
    world.room('notes', ['builder', 'reviewer'])
    // It is in a room of the person's own: they take it out themselves.
    expect(() => world.leave('builder')).toThrow('still has work in Score')
    sqlite.exec(`UPDATE rooms SET members = '["reviewer"]' WHERE id = 'notes'`)
    const chat = () =>
      sqlite.prepare("SELECT members, lead_agent_id FROM rooms WHERE id = 'direct'").get()
    const before = chat()

    const { left, drafts } = world.leave('builder')
    expect(left).toMatchObject({ agentId: 'builder', name: 'builder' })
    expect(drafts.at(-1)).toMatchObject({
      ...{ type: 'agent.updated', data: { id: 'builder', lifecycle: { state: 'removed' } } },
    })
    await reconcileAgents(ingest, [hermesDetail('builder'), hermesDetail('reviewer', 1)])
    db.tx((tx) => syncTeamRoomMembers(tx, NOW))
    expect(chat()).toEqual(before)
    await expect(world.ask('direct', 'builder')).rejects.toThrow('This agent was left in Hermes.')
    const team = teamIds(await port.engines.listAgents())
    expect(removedChats(sqlite, team, NOW)).toMatchObject([{ agentId: 'builder', name: 'builder' }])
    expect(() => assertChatOpen(sqlite, 'direct', team)).toThrow('can only be read')
    expect(sqlite.prepare("SELECT status FROM runs WHERE profile = 'builder'").all()).toEqual([
      { status: 'completed' },
    ])

    world.takeBack('builder')
    expect(readAgent(sqlite, 'builder')!.lifecycle).toBeUndefined()
    await reconcileAgents(ingest, await port.engines.listAgentDetails())
    await world.ask('direct', 'builder')
    await world.dispatcher.dispatch()
    expect(world.started.at(-1)).toMatchObject({ engine: 'hermes', agentId: 'builder' })
    expect(everything(sqlite)['hermes_left']).toEqual([])
    expect(world.asked).toEqual([])
  })
})
