import { expect, test, vi } from 'vitest'

import { createRoutingHelpers, routingTestSuite, type RoutingTestState } from './routing-helpers.ts'

let dir: RoutingTestState['dir']
let db: RoutingTestState['db']
let ingest: RoutingTestState['ingest']
let port: RoutingTestState['port']
let scheduler: RoutingTestState['scheduler']
let app: RoutingTestState['app']
let headers: RoutingTestState['headers']
let roomId: RoutingTestState['roomId']
let replies: RoutingTestState['replies']
const current = (): RoutingTestState => ({
  dir,
  db,
  ingest,
  port,
  scheduler,
  app,
  headers,
  roomId,
  replies,
})
routingTestSuite((next) => {
  dir = next.dir
  db = next.db
  ingest = next.ingest
  port = next.port
  scheduler = next.scheduler
  app = next.app
  headers = next.headers
  roomId = next.roomId
  replies = next.replies
}, current)

const { send, advance } = createRoutingHelpers(current)

test('/model <alias> runs on the model the alias of that agent stands for', async () => {
  await port.updateModelSettings('builder', {
    aliases: [{ name: 'quick', model: 'local-gpt-mini', provider: 'local' }],
  })
  const run = vi.spyOn(port, 'startRun')
  const sent = await send({ text: '/model Quick @builder Check this' }, 'alias')
  expect(sent.statusCode).toBe(200)
  expect(run.mock.calls[0]![0]).toMatchObject({
    agentId: 'builder',
    model: 'local-gpt-mini',
    provider: 'local',
  })
})

test('/model <alias> with a custom endpoint is refused before anything is queued (audit5-e)', async () => {
  const real = port.readModelSettings.bind(port)
  vi.spyOn(port, 'readModelSettings').mockImplementation(async (agentId) => ({
    ...(await real(agentId)),
    aliases: [{ name: 'private', model: 'gpt-x', provider: 'openrouter', editable: false }],
  }))
  const run = vi.spyOn(port, 'startRun')
  const sent = await send({ text: '/model private @builder Check this' }, 'custom-alias')
  expect(sent.statusCode).toBe(409)
  expect(sent.json()).toMatchObject({
    error: { message: expect.stringContaining('custom endpoint') },
  })
  await advance(100)
  expect(run).not.toHaveBeenCalled()
})
