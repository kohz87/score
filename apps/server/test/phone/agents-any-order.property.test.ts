import { AppAgentsSettingsSchema } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { leftOf } from '../../src/phone/api/agents.ts'
import { noteAct, ACTS_KEPT, ACTS_SHOWN, actsOf } from '../../src/phone/acts.ts'
import { rowsOf } from '../score/join-helpers.ts'
import { taskWorld } from '../score/tasks-at-work-helpers.ts'
import { linkPhone, withDoor } from './door-helpers.ts'

// Decision 235: whatever the page and the phone press, in any order, the phone changes only what is as it saw it, and only what it
// did stands in the log.

const Step = fc.record({
  who: fc.constantFrom('page', 'phone', 'late phone'),
  what: fc.constantFrom('pause', 'resume'),
  whom: fc.constantFrom(null, 'lead', 'builder'),
})

test('any order of pauses and resumes from the page and the phone ends as the last one that counted', async () => {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  const met = { done: 0, changed: 0, impossible: 0 }
  const settings = async () => {
    const json = await phone.good('GET', '/settings/agents')
    const all = AppAgentsSettingsSchema.parse(json)
    // Nothing beside the shape.
    expect(json).toEqual(all)
    return all
  }
  await fc.assert(
    fc.asyncProperty(fc.array(Step, { minLength: 3, maxLength: 9 }), async (steps) => {
      const acts = () => rowsOf(score, 'SELECT count(*) AS n FROM phone_acts')[0]!['n']
      const pausedNow = (all: Awaited<ReturnType<typeof settings>>, whom: string | null) =>
        whom === null ? all.everyonePausedAt : all.items.find(({ id }) => id === whom)!.pausedAt
      // What a phone that wasn't read anew still shows.
      const old = await settings()
      for (const { who, what, whom } of steps) {
        const before = await settings()
        const noted = Number(acts())
        const web = whom === null ? `/api/team/${what}` : `/api/agents/${whom}/${what}`
        if (who === 'page') await score.api('POST', web)
        else {
          const seen = pausedNow(who === 'phone' ? before : old, whom)
          const now = pausedNow(before, whom)
          const path = whom === null ? `/settings/${what}-all` : `/settings/agents/${whom}/${what}`
          if (what === 'resume' && seen === null) {
            // It has no such button then, and Score doesn't read such a request.
            met.impossible += 1
            expect((await phone.ask('POST', path, { seen, signature: 'A'.repeat(96) })).status).toBe(400) // prettier-ignore
          } else {
            const yes = whom === null ? { act: 'resume_all' as const, seen: seen! } : { act: 'resume' as const, agentId: whom, seen: seen! } // prettier-ignore
            const { status, json } = await phone.ask('POST', path, what === 'pause' ? { seen } : { seen, signature: phone.yes(yes) }) // prettier-ignore
            if (seen !== now) {
              met.changed += 1
              expect([status, json.error.code]).toEqual([409, 'changed'])
              expect(await settings()).toEqual(before)
              expect(acts()).toBe(noted)
              continue
            }
            met.done += 1
            expect(status).toBe(200)
            expect(acts()).toBe(noted + 1)
            expect(json.agents).toEqual(await settings())
          }
          if (what === 'resume' && seen === null) continue
        }
        const after = await settings()
        expect(pausedNow(after, whom) !== null).toBe(what === 'pause')
        // Nobody else moved with it.
        for (const other of [null, 'lead', 'builder'])
          if (other !== whom) expect(pausedNow(after, other)).toBe(pausedNow(before, other))
      }
    }),
    { numRuns: 12 },
  )
  expect(Math.min(...Object.values(met)), JSON.stringify(met)).toBeGreaterThan(0)
}, 120_000)

test('what didn’t follow is said by whose tasks they are, each once', () => {
  const w = taskWorld()
  const [one, two] = [w.create({ assignee: 'builder' }).id, w.create({ assignee: 'builder' }).id]
  const { sqlite } = w.db
  expect(leftOf(sqlite, { briefs: [], tasks: [one, two, one, 'gone'] })).toEqual([
    { agentId: 'builder', name: expect.any(String), tasks: 2 },
    { agentId: null, name: 'Nobody’s', tasks: 1 },
  ])
  expect(leftOf(sqlite, { briefs: ['no-such'], tasks: [] })).toEqual([{ agentId: null, name: '“A run”', tasks: 0 }]) // prettier-ignore
})

test('the log keeps the newest, and shows a few of them', () => {
  const { sqlite } = taskWorld().db
  const phone = { id: '5b1f3b46-55de-4a53-8d0a-2f0f7c0f9a77', name: 'My phone' }
  for (let n = 0; n < ACTS_KEPT + 30; n++)
    noteAct(sqlite, phone, { act: 'pause', agent: { id: 'builder', name: `B${n}` } }, '2026-12-27T08:00:00.000Z') // prettier-ignore
  expect(sqlite.prepare('SELECT count(*) AS n FROM phone_acts').get()!['n']).toBe(ACTS_KEPT)
  expect(actsOf(sqlite).map(({ agent }) => agent)).toEqual(Array.from({ length: ACTS_SHOWN }, (_, n) => `B${ACTS_KEPT + 29 - n}`)) // prettier-ignore
})
