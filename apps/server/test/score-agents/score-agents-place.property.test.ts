import fc from 'fast-check'
import { mkdirSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { expect, test } from 'vitest'
import { placeOf } from '../../src/start-server-score-tools.ts'
import '../helpers/fast-check-seed.ts'
import { AT } from '../score/engine-helpers.ts'
import { DANGEROUS, gateOn, openRun } from '../score/gate-helpers.ts'
import { FakeClock } from '../score/loop-helpers.ts'
import { made, PASSWORD, scoreAgentsSuite, world } from './score-agents-helpers.ts'

// R3-15f through the routes a person uses: the real gate waits for a card while the agent's settings change, and the answer
// comes after that.

scoreAgentsSuite()
const ID = 'writer'

test('a change of the place ends every grant and every waiting card, and an answer after it runs nothing (R3-15f)', async () => {
  await made(ID)
  const { db, ingest } = world.env
  const { sqlite } = db
  sqlite
    .prepare(
      `INSERT INTO rooms (id, name, kind, lead_agent_id, members, created_at, updated_at, routing)
       VALUES (?, 'Writer', 'direct', ?, ?, ?, ?, 'exchanges')`,
    )
    .run(`direct-${ID}`, ID, JSON.stringify([ID]), AT, AT)
  const folders = ['one', 'two'].map((name) => join(realpathSync(world.workspace), name))
  for (const path of folders) mkdirSync(path)
  const change = async (body: object) => {
    const url = `/api/agents/${ID}/profile`
    const answer = await world.request('PATCH', url, { ...body, password: PASSWORD })
    expect(answer.statusCode, answer.body).toBe(200)
  }
  const clock = new FakeClock()
  clock.time = Date.now()
  const { gate, outbox, ask, errors, started } = gateOn({ db, ingest }, { clock, placeOf })
  const place = () => placeOf(sqlite, ID)!
  const live = () =>
    sqlite.prepare('SELECT 1 FROM score_grants WHERE agent_id = ? AND ended_at IS NULL').all(ID)
      .length
  const until = async <T>(look: () => T | undefined): Promise<T> => {
    for (let n = 0; n < 1000; n += 1) {
      const found = look()
      if (found !== undefined) return found
      await wait(2)
    }
    throw new Error(`Waited in vain: ${errors.map(String).join('; ')}`)
  }
  const cardOf = (runId: string) =>
    until(
      () =>
        sqlite.prepare('SELECT id FROM approvals WHERE run_id = ?').get(runId)?.['id'] as
          string | undefined,
    )
  const decide = async (card: string, choice: string) => {
    const answer = await world.request('POST', `/api/approvals/${card}/decision`, { choice })
    await outbox.runOnce()
    return answer
  }
  const seen = { moved: 0, stayed: 0, ended: 0 }
  let runs = 0

  const role = fc.constantFrom('Edits', 'Writes')
  const anyPlace = fc.record(
    {
      sandbox: fc.constantFrom('docker', 'local'),
      network: fc.boolean(),
      workspace: fc.constantFrom(...folders),
      role,
    },
    { requiredKeys: ['role'] },
  )
  const patch = fc.oneof(fc.record({ role }), anyPlace)
  await fc.assert(
    fc.asyncProperty(
      fc.array(patch, { minLength: 1, maxLength: 3 }),
      fc.boolean(),
      fc.constantFrom('once', 'session', 'deny'),
      async (patches, granted, choice) => {
        await change({ sandbox: 'docker', network: false, workspace: folders[0] })
        const run = openRun(db, `run-${(runs += 1)}`, ID, `s-${runs}`)
        if (granted) {
          const asked = ask(run, 'shell', { command: DANGEROUS }, { step: 1, place: place() })
          expect((await decide(await cardOf(run.runId), 'session')).statusCode).toBe(202)
          expect(await asked).toMatchObject({ do: 'run' })
          expect(live()).toBe(1)
        }
        const other = openRun(db, `other-${runs}`, ID, `o-${runs}`)
        const began = started.length
        const asked = ask(other, 'shell', { command: DANGEROUS }, { step: 1, place: place() })
        const card = await cardOf(other.runId)

        let moved = false
        for (const body of patches) {
          const before = place()
          await change(body)
          moved ||= JSON.stringify(before) !== JSON.stringify(place())
          // In the same step, so there is nothing to wait for.
          expect(live()).toBe(granted && !moved ? 1 : 0)
          const row = sqlite.prepare('SELECT closed_reason AS why FROM approvals WHERE id = ?')
          expect(row.get(card)).toEqual({ why: moved ? 'settings_changed' : null })
        }
        const late = await decide(card, choice)
        expect(late.statusCode).toBe(moved ? 409 : 202)
        const runsNow = !moved && choice !== 'deny'
        expect((await asked).do).toBe(runsNow ? 'run' : 'refused')
        expect(started.length - began).toBe(Number(runsNow))
        expect(live()).toBe(moved ? 0 : Number(granted) + Number(choice === 'session'))
        seen[moved ? 'moved' : 'stayed'] += 1
        seen.ended += Number(moved && granted)
        for (const { runId } of [run, other]) {
          gate.close(runId)
          sqlite.prepare("UPDATE runs SET status = 'completed' WHERE id = ?").run(runId)
        }
        sqlite.prepare('UPDATE score_grants SET ended_at = created_at WHERE ended_at IS NULL').run()
      },
    ),
    {
      numRuns: 40,
      examples: [
        [[{ role: 'Edits' }], true, 'session'],
        // Taken back: ended all the same.
        [
          [
            { role: 'Edits', network: true },
            { role: 'Edits', network: false },
          ],
          true,
          'once',
        ],
      ],
    },
  )
  expect(errors).toEqual([])
  expect(Math.min(...Object.values(seen))).toBeGreaterThan(4)
}, 30_000)
