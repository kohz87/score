import { APP_DATA_MAX_BYTES, APP_HTML_MAX_BYTES } from '@score/contract'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { appPage } from '../../src/apps/page.ts'
import { addVersion, createApp, patchApp } from '../../src/apps/store.ts'
import { PERSON } from '../../src/domain/boards/apply.ts'
import { createRepeating, removeRepeating } from '../../src/domain/repeating/store.ts'
import { pieceOf } from '../../src/mcp/handlers/apps.ts'
import { AT, engineSuite } from '../score/engine-helpers.ts'
import { GUIDE, ownWorld, RUN, type OwnWorld } from '../score/own-tools-helpers.ts'

// Agents read apps, renew their data and bring versions (RT.U3-5), by both ways in.

engineSuite()
let world: OwnWorld
beforeEach(async () => {
  world = await ownWorld()
})
afterEach(() => world.close())

type Way = 'own' | 'mcp'
const WAYS: Way[] = ['own', 'mcp']
const PAGE = '<p id="total"></p><script>scoreApp.listen(show)</script>'
let count = 0
function make(maker: string, html = PAGE): string {
  const file = { kind: 'workspace', agentId: maker, path: 'costs.html' } as const
  const first = { html, by: PERSON, runId: null, note: '' }
  return world.db.tx((sqlite) =>
    createApp(sqlite, `costs ${++count}`, { roomId: 'plans', file, maker }, first, AT),
  )
}
/** The person saves a new page: it runs at once. */
const save = (id: string, html: string) =>
  world.db.tx((sqlite) => addVersion(sqlite, id, { html, by: PERSON, runId: null, note: '' }, AT))
/** What the model gets, without whose words they are. */
function given<T>({ state, text }: { state: string; text: string }): T {
  expect(state, text).toBe('ok')
  const answer = JSON.parse(text) as { content?: unknown }
  return (answer.content ?? answer) as T
}
interface Read {
  version: number
  waiting: number | null
  page?: string
  page_next?: number | null
  data?: string | null
  data_next?: number | null
  dataAt: string | null
  guide?: string
}
const read = async (way: Way, app: string, more: object = {}) =>
  given<Read>(await world[way]('apps.read', { app, ...more }))
const set = (way: Way, app: string, data: unknown, version = 1) =>
  world[way]('apps.set_data', { app, version, data })
const bring = (way: Way, app: string, html: string, version = 1, note = 'Bigger') =>
  world[way]('apps.new_version', { app, version, html, note })
const now = (id: string) => ({ ...world.apps.read(id), ...world.apps.data(id) })

test('an agent reads its app, gives it new data, which goes in at once, and a new version, which waits', async () => {
  for (const way of WAYS) {
    const app = make('builder')
    const list = given<{ apps: object[] }>(await world[way]('apps.list'))
    expect(list.apps).toContainEqual({ id: app, name: `costs ${count}`, version: 1 })
    expect(await read(way, app)).toMatchObject({
      ...{ id: app, version: 1, waiting: null, page: PAGE, page_next: null },
      ...{ data: null, data_next: null, dataAt: null, guide: GUIDE },
    })
    const events: { type: string; data: unknown }[] = []
    const stop = world.ingest.onCommitted((told) => void events.push(...told))
    expect(given(await set(way, app, { total: 7 }))).toMatchObject({ notes: [] })
    const next = '<p>New</p>'
    expect(given(await bring(way, app, next))).toMatchObject({
      result: 'Stored. It waits until a person accepts it.',
    })
    await world.ingest.flushListeners()
    stop()
    const { at } = world.apps.data(app)
    expect(events.map(({ type, data }) => [type, data])).toEqual([
      ['app.data.changed', { id: app, at }],
      ['app.upserted', expect.objectContaining({ id: app, version: 1, waiting: 2 })],
    ])
    expect(now(app)).toMatchObject({ version: 1, waiting: 2, data: { total: 7 }, dataAt: at })
    expect(now(app).versions[0]).toMatchObject({ n: 2, by: { id: 'builder' }, note: 'Bigger' })
    expect(await read(way, app)).toMatchObject({ page: PAGE, data: '{"total":7}', waiting: 2 })
    // The same page again makes none.
    expect(given(await bring(way, app, next))).toMatchObject({
      result: 'Nothing was stored: this page runs or waits already.',
    })
    const run = world.db.sqlite
      .prepare('SELECT run_id FROM app_versions WHERE app_id = ? AND n = 2')
      .get(app)
    expect(run!['run_id']).toBe(way === 'own' ? RUN : null)
  }
})

test('the switches, and who made or renews the app, decide for each tool and by both ways; a refusal changes nothing', async () => {
  const jobOf = (agentId: string) =>
    world.db.tx((sqlite) => {
      const job = { title: 'Refresh', prompt: 'x', schedule: '0 8 * * *', timezone: 'UTC' }
      return createRepeating(sqlite, agentId, job, AT).id
    })
  const renewed = (id: string, job: string) =>
    world.db.tx((sqlite) => patchApp(sqlite, id, { refresh: { job } }, AT))
  const roles = {
    maker: () => make('builder'),
    /** Its job was given to builder. */
    refresher: () => {
      const id = make('designer')
      renewed(id, jobOf('builder'))
      return id
    },
    /** Made by one agent, renewed by another. */
    stranger: () => {
      const id = make('designer')
      renewed(id, jobOf('reviewer'))
      return id
    },
    /** It renewed the app, until the job was deleted. */
    former: () => {
      const id = make('designer')
      const job = jobOf('builder')
      renewed(id, job)
      world.db.tx((sqlite) => removeRepeating(sqlite, job, AT))
      return id
    },
  }
  let allowed = 0
  for (const [role, app] of Object.entries(roles))
    for (const enabled of [true, false])
      for (const writesEnabled of [true, false])
        for (const way of WAYS)
          for (const name of ['apps.list', 'apps.read', 'apps.set_data', 'apps.new_version']) {
            world.access.patch('builder', { enabled, writesEnabled })
            const id = app()
            const before = now(id)
            const answer =
              name === 'apps.set_data'
                ? await set(way, id, [1])
                : name === 'apps.new_version'
                  ? await bring(way, id, '<p>x</p>')
                  : await world[way](name, name === 'apps.read' ? { app: id } : {})
            const writes = ['apps.set_data', 'apps.new_version'].includes(name)
            const may = role === 'maker' || role === 'refresher'
            const what = `${role} ${way} ${name} ${enabled} ${writesEnabled}`
            const expected = !enabled
              ? /^mcp_off: /
              : writes && !writesEnabled
                ? /^mcp_writes_off: /
                : writes && !may
                  ? /^not_your_app: Only the agent that made this app, or one that renews it/
                  : null
            expect(answer.state, what).toBe(expected ? 'error' : 'ok')
            if (expected) expect(answer.text, what).toMatch(expected)
            if (expected || !writes) expect(now(id), what).toEqual(before)
            else {
              expect(now(id), what).not.toEqual(before)
              allowed++
            }
            // The jobs of an agent have a limit of their own.
            world.db.sqlite.exec('UPDATE score_repeating SET enabled = 0, removed_at = updated_at')
          }
  expect(allowed).toBe(8)
})

test.each([
  ['writing', () => world.db.sqlite.exec('UPDATE mcp_access SET writes_enabled = 0')],
  ['the run', () => world.db.sqlite.exec("UPDATE runs SET status = 'cancelled'")],
  ['the app', () => world.db.sqlite.exec(`UPDATE apps SET deleted_at = '${AT}'`)],
])('nothing is written when %s ends while the call waits for its turn', async (_, end) => {
  const app = make('builder')
  const { renew, propose } = world.apps
  vi.spyOn(world.apps, 'renew').mockImplementation((id, news, may) =>
    renew(id, news, (sqlite) => (end(), may(sqlite))),
  )
  vi.spyOn(world.apps, 'propose').mockImplementation((id, news, may) =>
    propose(id, news, (sqlite) => (end(), may!(sqlite))),
  )
  expect((await set('own', app, 1)).state).toBe('error')
  expect((await bring('own', app, '<p>x</p>')).state).toBe('error')
  const row = world.db.sqlite.prepare('SELECT data, (SELECT count(*) FROM app_versions) AS n FROM apps').get() // prettier-ignore
  expect(row).toMatchObject({ data: null, n: 1 })
  expect(world.errors).toEqual([])
})

test('made for another version: data goes in and the answer says so, a page is refused; a number that never was is wrong', async () => {
  for (const way of WAYS) {
    const app = make('builder')
    save(app, '<p>Two</p>')
    expect(given(await set(way, app, [1], 1))).toMatchObject({
      notes: [
        'Version 2 of the app runs, not 1. Read it to see whether this data is what it expects.',
      ],
    })
    expect(now(app).data).toEqual([1])
    expect(await bring(way, app, '<p>Three</p>', 1)).toEqual({
      state: 'error',
      text: 'conflict: Version 2 of this app runs by now. Read the app again.',
    })
    const never = { state: 'error', text: 'not_found: This app has no version 3. Read the app again.' } // prettier-ignore
    expect(await set(way, app, [2], 3)).toEqual(never)
    expect(await bring(way, app, '<p>Three</p>', 3)).toEqual(never)
    expect(now(app)).toMatchObject({ data: [1], version: 2, waiting: null })
  }
})

test('a deleted app says so, and one that never was isn’t found', async () => {
  for (const way of WAYS) {
    const app = make('builder')
    await world.apps.remove(app)
    const deleted = { state: 'error', text: 'not_found: This app was deleted.' }
    expect(await set(way, app, [1])).toEqual(deleted)
    expect(await bring(way, app, '<p>x</p>')).toEqual(deleted)
    expect(await world[way]('apps.read', { app })).toEqual(deleted)
    const missing = { state: 'error', text: 'not_found: Couldn’t find that app.' }
    expect(await set(way, 'nobody', [1])).toEqual(missing)
    expect(await world[way]('apps.read', { app: 'nobody' })).toEqual(missing)
  }
})

test('data that isn’t JSON or is too large is refused, and a page that is no page; what was there stays', async () => {
  const app = make('builder')
  await set('own', app, ['old'])
  const nested = JSON.parse('['.repeat(101) + ']'.repeat(101)) as unknown
  for (const way of WAYS) {
    expect((await set(way, app, undefined)).state).toBe('error')
    expect((await set(way, app, nested)).text).toContain('nested too deeply')
    expect((await set(way, app, 'x'.repeat(APP_DATA_MAX_BYTES))).text).toContain('1024 KB of JSON')
    for (const html of [
      '',
      '  ',
      '<svg></svg>',
      'x'.repeat(APP_HTML_MAX_BYTES + 1),
      'ä'.repeat(APP_HTML_MAX_BYTES / 2 + 1),
    ])
      // prettier-ignore
      expect((await bring(way, app, html)).state, html.slice(0, 20)).toBe('error')
  }
  expect(now(app)).toMatchObject({ data: ['old'], waiting: null })
  expect(world.errors).toEqual([])
})

const json = fc.jsonValue({ maxDepth: 4 })
const nasty = fc.constantFrom(
  ...['</script><script>alert(1)</script>', '<!--', ']]>', '{"a":', '\'"\\', '\u2028', '__proto__'],
)
const jsonWithNasty = fc.oneof(
  json,
  fc.array(fc.oneof(nasty, json), { maxLength: 4 }),
  fc.dictionary(nasty, fc.oneof(nasty, json), { maxKeys: 3 }),
)

test('U3-5a: whatever data an agent brings, the app gets exactly that, and no text of any version changes', async () => {
  const app = make('builder')
  const page = world.apps.page(app, 1)
  const sent = appPage(page)
  let markup = 0
  await fc.assert(
    fc.asyncProperty(jsonWithNasty, fc.boolean(), async (data, asText) => {
      const text = JSON.stringify(data)
      // Many models write a list or an object as a text: it is the same data.
      const wrapped = asText && typeof data === 'object' && data !== null
      const answer = await set('own', app, wrapped ? text : data)
      expect(answer.state, answer.text).toBe('ok')
      // A text that holds a whole list is read as one, so it isn't what this is about.
      expect(JSON.stringify(world.apps.data(app).data)).toBe(text)
      markup += Number(text.includes('</script>'))
      expect(world.apps.page(app, 1)).toBe(page)
      expect(appPage(world.apps.page(app, 1))).toEqual(sent)
      expect(world.apps.read(app).versions).toHaveLength(1)
    }),
    { numRuns: 150 },
  )
  expect(markup).toBeGreaterThan(5)
})

test('no key gets into the data or a page, and none that is there is shown', async () => {
  const key = `ghp_${'a1B2'.repeat(9)}`
  for (const way of WAYS) {
    const app = make('builder', `<p>${key}</p>`)
    expect((await read(way, app)).page).toBe('<p>[redacted]</p>')
    const answer = given<{ notes: string[] }>(await set(way, app, { [key]: [`use ${key}`] }))
    expect(answer.notes).toEqual(['A key was taken out of the data.'])
    expect(now(app).data).toEqual({ '[redacted]': ['use [redacted]'] })
    expect((await bring(way, app, `<b>${key}</b>`)).text).toContain('There is a key in this page.')
    expect(now(app).waiting).toBe(null)
    world.db.sqlite.prepare('UPDATE apps SET data = ? WHERE id = ?').run(JSON.stringify(key), app)
    expect((await read(way, app)).data).toBe('"[redacted]"')
  }
})

test('a long app is read in pieces that make up the whole, each under 60 KB', async () => {
  const page = `<p>${'é"\\😀\n'.repeat(12_000)}</p>`
  const data = Array.from({ length: 4000 }, (_, n) => `row "${n}" 😀`)
  for (const way of WAYS) {
    const app = make('builder', page)
    await set(way, app, data)
    const ask = async (more: object) => {
      const answer = await world[way]('apps.read', { app, ...more })
      expect(Buffer.byteLength(answer.text)).toBeLessThan(60 * 1024 + 200)
      expect(answer.text).not.toContain('bytes left out')
      return given<Read>(answer)
    }
    const first = await ask({})
    expect(first.data!.length).toBeGreaterThan(5000)
    expect(first.page!.length).toBeGreaterThan(5000)
    let [whole, rows] = [first.page!, first.data!]
    let pieces = 1
    for (let from = first.page_next; typeof from === 'number'; pieces++) {
      const next = await ask({ page_from: from })
      expect(next).not.toHaveProperty('data')
      expect(next).not.toHaveProperty('guide')
      whole += next.page
      from = next.page_next
    }
    for (let from = first.data_next; typeof from === 'number'; pieces++) {
      const next = await ask({ data_from: from })
      rows += next.data
      from = next.data_next
    }
    expect(whole).toBe(page)
    expect(JSON.parse(rows)).toEqual(data)
    expect(pieces).toBeGreaterThan(4)
  }
})

test('the pieces of any text join to the text, fit, and never stop before its end', () => {
  const unit = fc.constantFrom('a', '"', '\\', '\n', 'é', '😀', '\uD83D', '\u2028')
  fc.assert(
    fc.property(fc.array(unit, { maxLength: 200 }), fc.integer({ min: 14, max: 90 }), (units, room) => {
      const text = units.join('')
      let joined = ''
      for (let from: number | null = 0; from !== null;) {
        const piece = pieceOf(text, from, room)
        expect(Buffer.byteLength(JSON.stringify(piece.text))).toBeLessThanOrEqual(room)
        if (piece.next !== null) expect(piece.next).toBeGreaterThan(from)
        joined += piece.text
        from = piece.next
      }
      expect(joined).toBe(text)
    }),
    { numRuns: 300 },
  ) // prettier-ignore
})
