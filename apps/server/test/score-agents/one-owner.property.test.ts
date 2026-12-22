import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import { AgentPreviewSchema } from '@score/contract'
import { engineOf } from '../../src/engines/engine-of.ts'
import '../helpers/fast-check-seed.ts'
import { waitForFinished } from '../http/profiles-helpers.ts'
import { create, scoreAgentsSuite, style, team, world } from './score-agents-helpers.ts'

// Design 13 #27 for three engines: random creates, removals and creates again of the same few ids, two at once.

scoreAgentsSuite()

type Engine = 'hermes' | 'codex' | 'score'
const IDS = ['one', 'two'] as const
const op = fc.record({
  id: fc.constantFrom(...IDS),
  kind: fc.constantFrom<Engine | 'remove'>('hermes', 'codex', 'score', 'remove'),
})

async function finish(response: { json: () => { id: string } }): Promise<void> {
  await waitForFinished({ app: world.app as never, cookie: world.cookie }, response.json().id)
}

/** Makes the agent through its own route; whether that worked. */
async function make(engine: Engine, id: string): Promise<boolean> {
  if (engine === 'score') return (await create(id)).statusCode === 201
  if (engine === 'codex')
    return (
      (
        await world.request('POST', '/api/coding-agents', {
          id,
          name: id,
          runtime: 'codex',
          style,
          workspace: world.workspace,
          permission: 'read-only',
          acknowledgeReads: true,
        })
      ).statusCode === 201
    )
  const body = { id, name: id, role: 'Builds', model: 'fake-model', style }
  const preview = await world.request('POST', '/api/agents/preview', { kind: 'create', ...body })
  if (preview.statusCode !== 200) return false
  const { hash, blockers } = AgentPreviewSchema.parse(preview.json())
  if (blockers.length) return false
  const begun = await world.request('POST', '/api/agents', {
    ...body,
    previewHash: hash,
    confirmInheritance: true,
    confirmReuse: true,
  })
  if (begun.statusCode !== 202) return false
  await finish(begun)
  return true
}
async function remove(engine: Engine, id: string): Promise<void> {
  if (engine !== 'hermes') {
    const path = engine === 'score' ? 'score-agents' : 'coding-agents'
    expect((await world.request('DELETE', `/api/${path}/${id}`)).statusCode).toBe(204)
    return
  }
  const preview = AgentPreviewSchema.parse(
    (await world.request('POST', '/api/agents/preview', { kind: 'delete', agentId: id })).json(),
  )
  const begun = await world.request('DELETE', `/api/agents/${id}`, {
    typedName: id,
    previewHash: preview.hash,
  })
  expect(begun.statusCode, begun.body).toBe(202)
  await finish(begun)
}

test.each([
  ['score', 'codex'],
  ['codex', 'score'],
] as const)(
  'an id %s took while a new %s agent read the list is refused',
  async (first, second) => {
    const { engines } = world.port
    const list = engines.listAgents.bind(engines)
    let taken: Promise<boolean> | undefined
    vi.spyOn(engines, 'listAgents').mockImplementation(async () => {
      const before = await list()
      if (taken === undefined) {
        taken = make(first, 'one')
        await taken
      }
      return before
    })
    expect(await make(second, 'one')).toBe(false)
    vi.restoreAllMocks()
    expect(await taken).toBe(true)
    expect(engineOf(world.env.db.sqlite, 'one')).toBe(first)
  },
)

test('an id never has two owners, and a used one is never given to a new Score or Codex agent', async () => {
  let round = 0
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.tuple(op, fc.option(op)), { minLength: 1, maxLength: 5 }),
      async (steps) => {
        round++
        const owner = new Map<string, Engine>()
        const used = new Set<string>()
        for (const pair of steps) {
          const asked = pair.filter((each) => each !== null)
          // Removals first and one at a time: their answer is known. Creates run together.
          for (const { id, kind } of asked) {
            const name = `${id}-${round}`
            const engine = owner.get(name)
            if (kind !== 'remove' || !engine) continue
            await remove(engine, name)
            owner.delete(name)
          }
          const before = new Set(used)
          const makes = asked.flatMap(({ id, kind }) =>
            kind === 'remove' ? [] : [{ engine: kind, name: `${id}-${round}` }],
          )
          const held = new Map(owner)
          const results = await Promise.all(
            makes.map(async (each) => ({ ...each, made: await make(each.engine, each.name) })),
          )
          for (const { engine, name, made } of results) {
            if (!made) continue
            expect(held.has(name), `${name} was taken`).toBe(false)
            expect(owner.has(name), `${name} was given twice`).toBe(false)
            if (engine !== 'hermes') expect(before.has(name), `${name} was used`).toBe(false)
            owner.set(name, engine)
            used.add(name)
          }
          // Somebody gets a new id when anyone asks for it.
          for (const { name } of makes) if (!before.has(name)) expect(owner.has(name)).toBe(true)
          const listed = await team()
          for (const id of IDS) {
            const name = `${id}-${round}`
            const entries = listed.filter(
              (agent) => agent.id === name && agent.lifecycle?.state !== 'removed',
            )
            const engine = owner.get(name)
            expect(entries.map((agent) => agent.engine)).toEqual(engine ? [engine] : [])
            if (engine) expect(engineOf(world.env.db.sqlite, name)).toBe(engine)
          }
        }
      },
    ),
    {
      numRuns: 12,
      examples: [
        [
          [
            [
              { id: 'one', kind: 'score' },
              { id: 'one', kind: 'codex' },
            ],
          ],
        ],
        [
          [
            [
              { id: 'one', kind: 'hermes' },
              { id: 'one', kind: 'score' },
            ],
          ],
        ],
        [
          [
            [{ id: 'one', kind: 'score' }, null],
            [
              { id: 'one', kind: 'remove' },
              { id: 'one', kind: 'codex' },
            ],
            [
              { id: 'one', kind: 'hermes' },
              { id: 'one', kind: 'score' },
            ],
          ],
        ],
        [
          [
            [{ id: 'one', kind: 'hermes' }, null],
            [
              { id: 'one', kind: 'remove' },
              { id: 'one', kind: 'score' },
            ],
          ],
        ],
      ],
    },
  )
}, 60_000)
