import { randomUUID } from 'node:crypto'
import { APP_VERSIONS_MAX, AppVersionSavedSchema, type AppDetail } from '@score/contract'
import fc from 'fast-check'
import { beforeEach, expect, test } from 'vitest'
import { desk, detailOf, type Desk } from './helpers.ts'

// RT.U3-3: the versions of an app under random work of a person in two windows and of two agents, over the routes, with
// answers that are lost and asked for again. What must hold is worked out here from the answers alone, not with versions.ts.

let server: Desk
beforeEach(() => {
  server = desk()
})

const PAGES = ['one', 'two', 'three', 'four'].map((word) => `<p>${word}</p>`)
const page = fc.constantFrom(...PAGES)
/** 0 is the one that waits, if one does. */
const n = fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 3 }))
const move = fc.oneof(
  fc.record({ do: fc.constant('save' as const), page }),
  fc.record({ do: fc.constant('propose' as const), page, by: fc.constantFrom('builder', 'designer') }),
  fc.record({ do: fc.constantFrom('accept' as const, 'decline' as const, 'restore' as const, 'forget' as const), n }),
) // prettier-ignore
type Move = typeof move extends fc.Arbitrary<infer T> ? T : never

const textOf = async (id: string, version: number) => server.apps.page(id, version)
const stateOf = async (id: string) => {
  const app = server.apps.read(id)
  const texts = new Map<number, string>()
  for (const one of app.versions) texts.set(one.n, await textOf(id, one.n))
  return { app, texts }
}

/** One move over its route; when its answer is lost, the same request goes out again and gets the same answer. */
async function play(id: string, one: Move, lost: boolean): Promise<number> {
  if (one.do === 'propose') {
    const { page: html, by: agentId } = one
    await server.apps.propose(id, { html, agentId, runId: 'run', note: '' })
    return 200
  }
  const at = `/api/apps/${id}/versions`
  const key = { 'idempotency-key': randomUUID() }
  const go = () => {
    if (one.do === 'save') {
      const path = `${PAGES.indexOf(one.page)}.html`
      return server.send('POST', at, server.put(path, one.page), key)
    }
    return one.do === 'forget'
      ? server.send('DELETE', `${at}/${one.n}`, undefined, key)
      : server.send('POST', `${at}/${one.n}/${one.do}`, undefined, key)
  }
  const answer = await go()
  if (lost) {
    const again = await go()
    expect([again.statusCode, again.json()]).toEqual([answer.statusCode, answer.json()])
  }
  expect([200, 404, 409]).toContain(answer.statusCode)
  return answer.statusCode
}

test('U3-3a, U3-3b: what runs was accepted by a person, no accepted text is lost, and numbers count up by one', async () => {
  const seen = { waited: 0, accepted: 0, back: 0, refused: 0 }
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.record({ moves: fc.array(move, { minLength: 1, maxLength: 2 }), lost: fc.boolean() }), { maxLength: 16 }), // prettier-ignore
      async (turns) => {
        const { id } = await server.apps.create(server.put('first.html', PAGES[0]!))
        /** Every version there ever was: its text, and whether a person has said yes. */
        const known = new Map([[1, { text: PAGES[0]!, yes: true }]])
        let before = await stateOf(id)
        for (const { moves: drawn, lost } of turns) {
          const moves = drawn.map((one) =>
            'n' in one && one.n === 0 ? { ...one, n: before.app.waiting ?? 1 } : one,
          )
          // Two at once: both are on their way before either is answered.
          const codes = await Promise.all(moves.map((one) => play(id, one, lost)))
          const after = await stateOf(id)
          const done = moves.filter((_, index) => codes[index] === 200)
          seen.refused += codes.filter((code) => code !== 200).length

          const numbers = [...after.texts.keys()].sort((a, b) => a - b)
          const highest = Math.max(...known.keys())
          const fresh = numbers.filter((one) => one > highest)
          // By one, and none is given twice, also after a deletion.
          expect(fresh).toEqual(fresh.map((_, index) => highest + 1 + index))
          expect(fresh.length).toBeLessThanOrEqual(moves.length)
          for (const one of after.app.versions) {
            const text = after.texts.get(one.n)!
            const old = known.get(one.n)
            if (old) expect(text).toBe(old.text)
            const asked = done.some((act) => act.do === 'accept' && act.n === one.n)
            const yes = old?.yes || one.by.kind === 'person' || asked
            known.set(one.n, { text, yes })
            // Nothing is accepted but by a person's own act.
            if (one.state === 'accepted') expect(yes, `version ${one.n}`).toBe(true)
            else expect(one.by.kind).toBe('agent')
            if (one.by.kind === 'agent' && one.state !== 'declined')
              seen[one.state === 'waiting' ? 'waited' : 'accepted']++
            if (/^Back to version \d+$/.test(one.note)) {
              expect(text).toBe(known.get(Number(one.note.slice(16)))!.text)
              seen.back++
            }
          }
          // What is gone, a person deleted, and it neither ran nor was the newest.
          for (const gone of before.app.versions.filter((one) => !after.texts.has(one.n)))
            expect(done).toContainEqual({ do: 'forget', n: gone.n })
          expect(after.texts.has(after.app.version)).toBe(true)
          expect(known.get(after.app.version)!.yes).toBe(true)
          const running = after.app.versions.find((one) => one.n === after.app.version)!
          expect(running.state).toBe('accepted')
          const waiting = after.app.versions.filter((one) => one.state === 'waiting')
          expect(waiting.map((one) => one.n)).toEqual(
            after.app.waiting === null ? [] : [after.app.waiting],
          )
          before = after
        }
        await server.apps.remove(id)
      },
    ),
    { numRuns: 100 },
  )
  // Otherwise the property said little.
  for (const [what, count] of Object.entries(seen)) expect(count, what).toBeGreaterThan(20)
}, 60_000)

test('going back makes a new version with the old text, and keeps data and state', async () => {
  const { id } = await server.apps.create(server.put('timer.html', PAGES[0]!))
  await server.apps.saveVersion(id, server.put('timer.html', PAGES[1]!))
  server.apps.saveState(id, { left: 3 })
  server.db.sqlite.prepare(`UPDATE apps SET data = '[1]', data_at = updated_at, data_by = 'designer' WHERE id = ?`).run(id) // prettier-ignore
  const data = server.apps.data(id)
  const app = detailOf(await server.send('POST', `/api/apps/${id}/versions/1/restore`))
  expect(app).toMatchObject({ version: 3, waiting: null })
  expect(app.versions[0]).toMatchObject({ n: 3, note: 'Back to version 1', by: { kind: 'person' } })
  expect(await textOf(id, 3)).toBe(PAGES[0])
  expect(server.apps.data(id)).toEqual(data)
  expect(data).toMatchObject({ data: [1], state: { left: 3 } })
  // It runs already, so asking twice makes one.
  expect(detailOf(await server.send('POST', `/api/apps/${id}/versions/1/restore`)).version).toBe(3)
})

test('a second version of an agent’s takes the place of the first, and the same text makes none', async () => {
  const { id } = await server.apps.create(server.put('timer.html', PAGES[0]!))
  const propose = (html: string, note = '') =>
    server.apps.propose(id, { html, agentId: 'designer', runId: 'run', note })
  const states = (app: Pick<AppDetail, 'versions'>) => app.versions.map(({ state }) => state)
  expect(await propose(PAGES[0]!)).toEqual({ changed: false })
  expect(await propose(PAGES[1]!, ' Bigger\nbuttons ')).toEqual({ changed: true })
  expect(await propose(PAGES[1]!)).toEqual({ changed: false })
  await propose(PAGES[2]!)
  const app = server.apps.read(id)
  expect(states(app)).toEqual(['waiting', 'declined', 'accepted'])
  expect(app).toMatchObject({ version: 1, waiting: 3 })
  expect(app.versions[1]).toMatchObject({ note: 'Bigger buttons', by: { id: 'designer' } })
  const again = await server.send('POST', `/api/apps/${id}/versions/2/accept`)
  expect(again.statusCode).toBe(409)
  expect(again.json()).toMatchObject({ error: { message: 'This version isn’t waiting any more.' } })
  const same = await server.send('POST', `/api/apps/${id}/versions`, server.put('timer.html', PAGES[0]!)) // prettier-ignore
  expect(AppVersionSavedSchema.parse(same.json())).toMatchObject({ changed: false, app: { version: 1 } }) // prettier-ignore
})

test('at 50 versions a sentence asks to delete one; the running and the newest stay', async () => {
  const { id } = await server.apps.create(server.put('timer.html', '1'))
  for (let count = 2; count <= APP_VERSIONS_MAX; count++)
    await server.apps.saveVersion(id, server.put('timer.html', String(count)))
  const at = `/api/apps/${id}/versions`
  const save = () => server.send('POST', at, server.put('timer.html', 'more'))
  const full = await save()
  expect(full.statusCode).toBe(409)
  expect(full.json()).toMatchObject({
    error: { message: 'This app has 50 versions. Delete an old one first.' },
  })
  await expect(
    server.apps.propose(id, { html: 'mine', agentId: 'designer', runId: null, note: '' }),
  ).rejects.toMatchObject({ status: 409 })
  expect((await server.send('DELETE', `${at}/50`)).statusCode).toBe(409)
  expect(detailOf(await server.send('DELETE', `${at}/7`)).versions).toHaveLength(49)
  expect((await save()).json()).toMatchObject({ changed: true, app: { version: 51 } })
})
