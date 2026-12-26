import fc from 'fast-check'
import { expect, test } from 'vitest'
import { z } from 'zod'
import {
  PageSchema,
  createRoomsTestHelpers,
  setupRoomsTest,
  type RoomsTestState,
} from './rooms-helpers.ts'

let dir: RoomsTestState['dir']
let db: RoomsTestState['db']
let ingest: RoomsTestState['ingest']
let port: RoomsTestState['port']
let engine: RoomsTestState['engine']
let scheduler: RoomsTestState['scheduler']
let app: RoomsTestState['app']
let headers: RoomsTestState['headers']
const testState: RoomsTestState = {
  get dir() {
    return dir
  },
  set dir(value) {
    dir = value
  },
  get db() {
    return db
  },
  set db(value) {
    db = value
  },
  get ingest() {
    return ingest
  },
  set ingest(value) {
    ingest = value
  },
  get port() {
    return port
  },
  set port(value) {
    port = value
  },
  get engine() {
    return engine
  },
  set engine(value) {
    engine = value
  },
  get scheduler() {
    return scheduler
  },
  set scheduler(value) {
    scheduler = value
  },
  get app() {
    return app
  },
  set app(value) {
    app = value
  },
  get headers() {
    return headers
  },
  set headers(value) {
    headers = value
  },
  counter: 0,
}

const { get, create, agentMessage } = createRoomsTestHelpers(testState)
setupRoomsTest(testState)

let runs = 0
let rooms = 0
// PROPERTY-TESTED: any number of messages and any page size, with equal timestamps (id breaks the ties).
test('message pages partition the room: no gaps, no overlaps, each page within its limit, the last page ends the chain', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 0, max: 9 }),
      fc.integer({ min: 1, max: 4 }),
      async (count, limit) => {
        const room = await create(`team-${rooms++}`)
        const ids = Array.from(
          { length: count },
          (_, index) => `m${runs++}-${String(index).padStart(2, '0')}`,
        )
        for (const id of ids) await agentMessage(room.id, id)
        const seen: string[] = []
        let before: string | null = null
        for (let guard = 0; guard < 20; guard++) {
          const query = `limit=${limit}${before ? `&before=${before}` : ''}`
          const page = PageSchema.parse(
            (await get(`/api/rooms/${room.id}/messages?${query}`)).json(),
          )
          expect(page.items.length).toBeLessThanOrEqual(limit)
          seen.push(...page.items.map((message) => message.id))
          if (page.nextCursor === null) break
          expect(page.items).toHaveLength(limit)
          before = page.nextCursor
        }
        expect(seen).toEqual([...ids].sort().reverse())
      },
    ),
    { numRuns: 15 },
  )
})

// RT.U1-33. What a browser holds, and what came after it, in one read: gapless, and it says when more is left out.
test('a read from a message gives it and all that came after, up to a place, and where to read on before it', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 1, max: 9 }),
      fc.nat(),
      fc.option(fc.nat()),
      fc.boolean(),
      async (count, start, end, gone) => {
        const room = await create(`team-${rooms++}`)
        const run = runs++
        const ids = Array.from({ length: count }, (_, index) => `f${run}-${index}`)
        for (const id of ids) await agentMessage(room.id, id)
        const from = start % count
        const to = end === null ? count : end % count
        // The place stays when its message is deleted.
        if (gone)
          db.tx((sqlite) =>
            sqlite.prepare("UPDATE messages SET deleted_at = 'x' WHERE id = ?").run(ids[from]!),
          )
        const before = end === null ? '' : `&before=id:${ids[to]}`
        const response = await get(`/api/rooms/${room.id}/messages?from=${ids[from]}${before}`)
        const page = PageSchema.extend({ later: z.boolean().optional() }).parse(response.json())
        const expected = ids.slice(from + (gone ? 1 : 0), to).reverse()
        expect(page.items.map((message) => message.id)).toEqual(expected)
        expect(page.later).toBeUndefined()
        expect(page.nextCursor === null).toBe(from === 0)
        if (!page.nextCursor) return
        const rest = await get(`/api/rooms/${room.id}/messages?before=${page.nextCursor}`)
        const older = PageSchema.parse(rest.json()).items.map((message) => message.id)
        expect(older).toEqual(ids.slice(0, from).reverse())
      },
    ),
    { numRuns: 25 },
  )
})

test('a read from a message stops at 500 and says so; one the chat never had is refused', async () => {
  const room = await create(`team-${rooms++}`)
  const ids = Array.from({ length: 503 }, (_, index) => `l-${String(index).padStart(3, '0')}`)
  for (const id of ids) await agentMessage(room.id, id)
  const read = async (from: string) =>
    (await get(`/api/rooms/${room.id}/messages?from=${from}&all=1`)).json<{
      items: { id: string }[]
      later?: boolean
    }>()
  const page = await read('l-001')
  expect(page.items.map(({ id }) => id)).toEqual(ids.slice(1, 501).reverse())
  expect(page.later).toBe(true)
  expect((await read('l-003')).later).toBeUndefined()
  expect((await get(`/api/rooms/${room.id}/messages?from=nobody`)).statusCode).toBe(400)
})
