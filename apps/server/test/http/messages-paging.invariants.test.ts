import fc from 'fast-check'
import { expect, test } from 'vitest'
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
