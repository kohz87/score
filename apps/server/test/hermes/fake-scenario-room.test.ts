import { expect, test } from 'vitest'
import { loadConfig } from '../../src/config.ts'
import { createHermesPort } from '../../src/hermes/index.ts'
import { stepToObservation } from '../../src/hermes/fake/fake-port.ts'
import { createScenario, scenarioDuration } from '../../src/hermes/fake/scenario.ts'
import {
  DetailSchema,
  ListSchema,
  PageSchema,
  createRoomsTestHelpers,
  setupRoomsTest,
  type RoomsTestState,
} from '../http/rooms-helpers.ts'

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

const { get, events } = createRoomsTestHelpers(testState)
setupRoomsTest(testState, ({ db, scheduler }) => {
  const config = loadConfig({ SCORE_MODE: 'fake', SCORE_FAKE_LOOP: 'false' })
  // It starts nothing itself, so there is no engine to watch.
  const engine = { startRun: () => undefined }
  return { port: createHermesPort(config, { db, scheduler }) as never, engine: engine as never }
})

test('fake scenario persists full conversation, deltas, completion and unread via the API', async () => {
  await port.start(ingest)
  await scheduler.advance(scenarioDuration)
  const list = ListSchema.parse((await get('/api/rooms')).json())
  const room = list.rooms.find((room) => room.id === 'room-activity-feed')!
  expect(room).toMatchObject({
    name: '#activity-feed',
    unread: 4,
    activeAgents: ['designer'],
  })
  const page = PageSchema.parse((await get(`/api/rooms/${room.id}/messages`)).json())
  expect(page.items.map((message) => message.id)).toEqual([
    'message-review-0',
    'message-build-files-0',
    'approval:approval-score-run-0',
    'message-plan-0',
    'message-brief-0',
  ])
  expect(page.items.every((message) => !message.streaming)).toBe(true)
  expect(page.items[0]!.parts).toEqual([
    {
      kind: 'text',
      text: 'The cursor and loading states look good. Keyboard focus stays in place after loading. Ready to merge after the final checks.',
    },
  ])
  expect(page.items[2]!.parts).toEqual([{ kind: 'approval', approvalId: 'approval-score-run-0' }])
  expect(page.items[3]!.parts[0]).toMatchObject({
    kind: 'text',
    text: expect.stringContaining('Keep keyboard focus on the load button.'),
  })
  expect(DetailSchema.parse((await get(`/api/rooms/${room.id}`)).json()).filesInPlay).toEqual([
    'src/activity-feed.ts',
    'src/feed-card.css',
  ])
  expect(DetailSchema.parse((await get(`/api/rooms/${room.id}`)).json()).room.unread).toBe(0)
  const count = events().length
  const replay = createScenario(scheduler.now()).filter((step) => step.kind.startsWith('message.'))
  for (const [index, step] of replay.entries())
    await ingest.submit(stepToObservation(step, `replay-${index}`))
  expect(events()).toHaveLength(count)
  expect(PageSchema.parse((await get(`/api/rooms/${room.id}/messages`)).json()).items).toEqual(
    page.items,
  )
})
