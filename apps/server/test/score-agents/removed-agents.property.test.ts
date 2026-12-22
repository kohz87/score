import { ENGINE_CAPABILITIES, type AgentDetail } from '@score/contract'
import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import { readAgent, readAgentNames, reconcileAgents } from '../../src/domain/agents.ts'
import '../helpers/fast-check-seed.ts'
import {
  create,
  createCoder,
  eventsOf,
  makeTeamRoom,
  scoreAgentsSuite,
  style,
  team,
  teamMembers,
  world,
} from './score-agents-helpers.ts'

// R2-8c: a list of agents is read, then written later. A removal in between has to stay a removal.

scoreAgentsSuite()

const AGENTS = ['score', 'codex'] as const
type Kind = (typeof AGENTS)[number]
const path = (kind: Kind) => (kind === 'score' ? 'score-agents' : 'coding-agents')
const step = fc.oneof(
  { weight: 3, arbitrary: fc.constant({ do: 'read' as const }) },
  // Any list read so far, the oldest too, and more than once.
  { weight: 4, arbitrary: fc.record({ do: fc.constant('write' as const), list: fc.nat(9) }) },
  {
    weight: 2,
    arbitrary: fc.record({
      do: fc.constantFrom('remove' as const, 'rename' as const, 'restyle' as const),
      kind: fc.constantFrom(...AGENTS),
    }),
  },
)

test('in any order of reading, removing and writing, a removed agent stays out and a live one stays in', async () => {
  await makeTeamRoom()
  let round = 0
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 9 }), async (steps) => {
      round++
      const { sqlite } = world.env.db
      const id = (kind: Kind) => `${kind}-${round}`
      expect((await create(id('score'))).statusCode).toBe(201)
      expect((await createCoder(id('codex'))).statusCode).toBe(201)
      const removed = new Map<Kind, number>()
      const lists: AgentDetail[][] = [await world.port.engines.listAgentDetails()]
      for (const each of steps) {
        if (each.do === 'read') lists.push(await world.port.engines.listAgentDetails())
        else if (each.do === 'write')
          await reconcileAgents(world.env.ingest, lists[each.list % lists.length]!)
        else {
          const url = `/api/agents/${id(each.kind)}`
          const gone = removed.has(each.kind)
          if (each.do === 'remove') {
            const answer = await world.request('DELETE', `/api/${path(each.kind)}/${id(each.kind)}`)
            expect(answer.statusCode).toBe(gone ? 404 : 204)
            if (!gone) removed.set(each.kind, eventsOf(id(each.kind)).length)
          } else {
            // The older rename route writes a `ready` lifecycle row for either engine.
            const answer =
              each.do === 'rename'
                ? await world.request('PATCH', url, { name: 'Renamed' })
                : await world.request('PATCH', `${url}/style`, { ...style, shape: 'gem' })
            expect(answer.statusCode).toBe(gone ? 404 : 200)
          }
        }
        const names = readAgentNames(sqlite).map((agent) => agent.id)
        for (const kind of AGENTS) {
          const live = !removed.has(kind)
          expect(readAgent(sqlite, id(kind)) !== null, `${kind} stored`).toBe(live)
          expect(names.includes(id(kind)), `${kind} named`).toBe(live)
          // A Score agent has a place in the team room once its engine has rooms (RT.R3-11).
          expect(teamMembers().includes(id(kind)), `${kind} in the team room`).toBe(
            live && (kind === 'codex' || ENGINE_CAPABILITIES.score.rooms),
          )
          // Open browsers heard of the removal last.
          if (!live) expect(eventsOf(id(kind))).toHaveLength(removed.get(kind)!)
        }
      }
      const listed = (await team()).map((agent) => agent.id)
      for (const kind of AGENTS) expect(listed.includes(id(kind))).toBe(!removed.has(kind))
    }),
    {
      numRuns: 25,
      examples: [
        ...AGENTS.flatMap((kind) => [
          [
            [
              { do: 'remove' as const, kind },
              { do: 'write' as const, list: 0 },
            ],
          ] as [never],
          [
            [
              { do: 'rename' as const, kind },
              { do: 'read' as const },
              { do: 'remove' as const, kind },
              { do: 'write' as const, list: 1 },
            ],
          ] as [never],
        ]),
      ],
    },
  )
}, 60_000)

test.each(AGENTS)(
  'saving the team rules does not bring back a %s agent removed meanwhile',
  async (kind) => {
    expect((await (kind === 'score' ? create('late') : createCoder('late'))).statusCode).toBe(201)
    const { engines } = world.port
    const list = engines.listAgentDetails.bind(engines)
    let removals = 0
    vi.spyOn(engines, 'listAgentDetails').mockImplementation(async () => {
      const before = await list()
      if (removals++ === 0)
        expect((await world.request('DELETE', `/api/${path(kind)}/late`)).statusCode).toBe(204)
      return before
    })
    const rules = { mode: 'smart', goAhead: [], never: [] }
    const saved = await world.request('PUT', '/api/settings/rules', rules)
    vi.restoreAllMocks()
    expect(saved.statusCode, saved.body).toBe(200)
    expect(removals).toBeGreaterThan(0)
    expect(readAgent(world.env.db.sqlite, 'late')).toBeNull()
  },
)
