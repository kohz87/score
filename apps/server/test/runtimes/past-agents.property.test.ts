import { PAST_PROGRAMS, pastAgentsRemoved } from '@score/contract'
import fc from 'fast-check'
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { reconcileAgents } from '../../src/domain/agents.ts'
import type { Ingest } from '../../src/hub/ingest.ts'
import { forgetAgentFolder } from '../../src/runtimes/coding/agent-folder.ts'
import { removePastAgents } from '../../src/runtimes/coding/removal.ts'
import { storeAgent, storeRun } from '../engines/engines-helpers.ts'
import '../helpers/fast-check-seed.ts'
import {
  coding,
  db,
  home,
  ingest,
  makeRoom,
  request,
  roomId,
  runRow,
  setupCodingRuntime,
} from './coding-runtime-helpers.ts'

// RT.CC-10: Score takes the agents of a program that is no longer part of it out of the team, at the start and once.

setupCodingRuntime()

const PAST = 'antigravity'
const folder = (id: string) => join(home, 'coding', id)
const kept = (id: string) => join(folder(id), 'gemini/log')
const news = async (): Promise<string | null> =>
  (await request('GET', '/api/past-agents')).json().news

/** Where the process ends, counted in writes: before one, or right after it, before anything on the disk is done. */
type Stop = { write: number; after: boolean }
/** What a start of Score does with them, up to `stop`: first what was open ends. */
async function start(stop: Stop | null, frozen = false): Promise<unknown[]> {
  await coding.recover()
  let writes = 0
  let dead = false
  const errors: unknown[] = []
  const stopped = () => new Error('Score was stopped')
  const submit: Ingest['submit'] = async (observation) => {
    const at = writes++
    if (dead || (stop && !stop.after && at >= stop.write)) {
      dead = true
      throw stopped()
    }
    const result = await ingest.submit(observation)
    if (stop?.after && at >= stop.write) {
      dead = true
      throw stopped()
    }
    return result
  }
  await removePastAgents({
    ...{ coding, db, ingest: { submit } },
    frozen: () => (frozen ? 'A restore is not finished.' : null),
    onError: (error) => errors.push(error),
  })
  return errors
}

const count = (sql: string, id: string) => Number(db.sqlite.prepare(sql).get(id)!['n'])
/** Every place that tells whether the agent is of the team: all of them agree, whatever was stopped. */
const places = (id: string) => [
  count('SELECT count(*) AS n FROM coding_agents WHERE id = ? AND removed_at IS NULL', id),
  count('SELECT count(*) AS n FROM agents_proj WHERE id = ?', id),
  count('SELECT count(*) AS n FROM rooms WHERE lead_agent_id = ?', id),
]

test('any order of stops, frozen starts and restarts: each agent goes whole, is named once, and nobody else goes', async () => {
  let made = 0
  const other = 'dex'
  storeAgent(db, other, 'codex')
  const stop = fc.record({ write: fc.nat(3), after: fc.boolean() })
  const step = fc.oneof(
    { weight: 4, arbitrary: stop },
    { weight: 1, arbitrary: fc.constant('frozen' as const) },
    { weight: 1, arbitrary: fc.constant('read' as const) },
  )
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 1, max: 3 }),
      fc.array(step, { maxLength: 5 }),
      async (many, steps) => {
        const round = ++made
        db.sqlite.exec("DELETE FROM meta WHERE key = 'past_agents_removed'")
        const past = Array.from({ length: many }, (_, at) => `gem-${round}-${at}`)
        for (const id of past) storeAgent(db, id, PAST)
        await reconcileAgents(ingest, await coding.details())
        for (const id of round === 1 ? [...past, other] : past) {
          await makeRoom()
          db.sqlite
            .prepare('UPDATE rooms SET lead_agent_id = ?1, members = json_array(?1) WHERE id = ?2')
            .run(id, roomId)
          mkdirSync(kept(id), { recursive: true })
        }
        const told: string[] = []
        const look = async () => {
          const said = await news()
          for (const id of past) {
            const all = places(id)
            expect(new Set(all).size, `${id}: ${String(all)}`).toBe(1)
            // Named exactly from the moment it is gone.
            expect(told.includes(id) || (said ?? '').includes(id)).toBe(all[0] === 0)
          }
          expect(places(other)).toEqual([1, 1, 1])
        }
        for (const one of steps) {
          if (one === 'read') {
            const said = (await news()) ?? ''
            told.push(...past.filter((id) => said.includes(id)))
            expect((await request('DELETE', '/api/past-agents')).statusCode).toBe(204)
          } else await start(one === 'frozen' ? null : one, one === 'frozen')
          await look()
        }
        expect(await start(null)).toEqual([])
        await look()
        // One start more removes what a stop left on the disk, says nothing new and finds nothing to do.
        const rest = past.filter((id) => !told.includes(id))
        expect(await start(null)).toEqual([])
        for (const id of past) {
          expect(places(id)).toEqual([0, 0, 0])
          expect(existsSync(folder(id))).toBe(false)
        }
        const said = await news()
        if (rest.length === 0) expect(said).toBeNull()
        else for (const id of rest) expect(said!.split(id)).toHaveLength(2)
        expect(existsSync(kept(other))).toBe(true)
      },
    ),
    { numRuns: 40 },
  )
}, 120_000)

test('a run that was open ends before its agent goes', async () => {
  storeAgent(db, 'gem', PAST)
  storeRun(db, 'open', 'gem', PAST)
  await reconcileAgents(ingest, await coding.details())
  expect(await start(null)).toEqual([])
  expect(runRow('open').status).toBe('interrupted')
  expect(places('gem')).toEqual([0, 0, 0])
  expect(await news()).toBe(pastAgentsRemoved(PAST, ['gem']))
})

test('one with a run whose end isn’t proven stays, starts nothing, and goes at a later start', async () => {
  storeAgent(db, 'gem', PAST)
  await reconcileAgents(ingest, await coding.details())
  const held = coding.hasUnresolvedRuns.bind(coding)
  expect(held('gem')).toBe(false)
  await removePastAgents({
    ...{ db, ingest, frozen: () => null, onError: () => undefined },
    coding: {
      agents: () => coding.agents(),
      forgetFolder: (id) => coding.forgetFolder(id),
      hasUnresolvedRuns: () => true,
    },
  })
  expect(places('gem')[0]).toBe(1)
  expect(await news()).toBeNull()
  const turn = coding.startRun({ agentId: 'gem', input: 'go on', turnId: 'none' })
  await expect(turn).rejects.toThrow(`${PAST_PROGRAMS[PAST]} is no longer part of Score.`)
  await start(null)
  expect(places('gem')[0]).toBe(0)
})

// NEW CC-10a: the agent's row went in one write, and the team, its lists and its rooms in a second one.
test.each([
  ['before', 1],
  ['after', 0],
] as const)(
  'a person’s removal that is stopped %s its write leaves all of the agent or none of it',
  async (when, left) => {
    storeAgent(db, 'dex', 'codex')
    await reconcileAgents(ingest, await coding.details())
    await makeRoom()
    db.sqlite.prepare("UPDATE rooms SET lead_agent_id = 'dex' WHERE id = ?").run(roomId)
    const submit = ingest.submit.bind(ingest)
    ingest.submit = async (observation) => {
      if (!observation.identity.startsWith('removed:')) return submit(observation)
      if (when === 'after') await submit(observation)
      throw new Error('Score was stopped')
    }
    expect((await request('DELETE', '/api/coding-agents/dex')).statusCode).toBe(500)
    ingest.submit = submit
    expect(places('dex')).toEqual([left, left, left])
  },
)

// NEW CC-10b: only an agent that was in the team room was taken out of the others.
test('an agent that isn’t in the team room leads no chat either once it is removed', async () => {
  storeAgent(db, 'dex', 'codex')
  await reconcileAgents(ingest, await coding.details())
  await makeRoom()
  db.sqlite.exec(`UPDATE rooms SET members = '["lead"]' WHERE role = 'team'`)
  db.sqlite.prepare("UPDATE rooms SET lead_agent_id = 'dex' WHERE id = ?").run(roomId)
  expect((await request('DELETE', '/api/coding-agents/dex')).statusCode).toBe(204)
  expect(places('dex')).toEqual([0, 0, 0])
})

test('what is kept for an agent goes with it, and a link in it is not followed', () => {
  mkdirSync(kept('gem'), { recursive: true })
  const mine = join(home, 'mine')
  mkdirSync(mine)
  writeFileSync(join(mine, 'file.txt'), 'mine')
  symlinkSync(mine, join(kept('gem'), 'link'))
  forgetAgentFolder(home, 'gem')
  expect(existsSync(folder('gem'))).toBe(false)
  expect(existsSync(join(mine, 'file.txt'))).toBe(true)
  expect(() => forgetAgentFolder(home, '..')).toThrow()
})

test('nobody makes an agent of it, or changes one to it: the answer says what to do instead', async () => {
  const says = `${PAST_PROGRAMS[PAST]} is no longer part of Score. Make an agent with a Gemini key instead.`
  const made = await request('POST', '/api/coding-agents', {
    ...{ id: 'gem', name: 'Gem', runtime: PAST, workspace: home, acknowledgeReads: true },
    style: { color: '#19C39A', shape: 'hexagon' },
  })
  expect(made.statusCode, made.body).toBe(422)
  expect(made.json().error).toMatchObject({ code: 'program_gone', message: says })
  const listed = (await request('GET', '/api/coding-agents/runtimes')).json().items
  expect(listed.map((item: { runtime: string }) => item.runtime)).not.toContain(PAST)
})
