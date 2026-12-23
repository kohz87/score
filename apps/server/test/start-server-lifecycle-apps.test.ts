import type { FastifyInstance } from 'fastify'
import { expect, test } from 'vitest'
import type { ServerApps } from '../src/start-server-apps.ts'
import type { ServerCode } from '../src/start-server-code.ts'
import { ServerLifecycle } from '../src/start-server-lifecycle.ts'

// What an app asks a model is paid for: how much it used is stored while the server stops, so the database waits for it.
test.each([false, true])(
  'the database closes after the questions of apps, also when the agents fail to stop: %s',
  async (fails) => {
    const order: string[] = []
    const server = new ServerLifecycle()
    const apps: Pick<ServerApps, 'close'> = {
      async close() {
        order.push('asked to end')
        for (let turn = 0; turn < 20; turn++) await Promise.resolve()
        order.push('stored')
      },
    }
    server.apps = apps as ServerApps
    server.orchestrator = {
      close: () => (fails ? Promise.reject(new Error('no')) : Promise.resolve()),
    } as unknown as NonNullable<ServerLifecycle['orchestrator']>
    server.db = { close: () => order.push('closed') } as unknown as NonNullable<
      ServerLifecycle['db']
    >
    await server.close().catch(() => undefined)
    expect(order).toEqual(['asked to end', 'stored', 'closed'])
  },
)

// Commands and Git of Code end in the sandboxes, which the engine closes; and what they did is stored (RT.U4-9).
test.each([false, true])(
  'Code ends before the sandboxes and the database, also when the agents fail to stop: %s',
  async (fails) => {
    const order: string[] = []
    const server = new ServerLifecycle()
    const code: Pick<ServerCode, 'close'> = {
      async close() {
        order.push('asked to end')
        for (let turn = 0; turn < 20; turn++) await Promise.resolve()
        order.push('stored')
      },
    }
    server.app = { code, close: async () => undefined } as unknown as FastifyInstance
    server.orchestrator = {
      close: () => (fails ? Promise.reject(new Error('no')) : Promise.resolve()),
    } as unknown as NonNullable<ServerLifecycle['orchestrator']>
    server.score = { close: async () => void order.push('sandboxes') } as unknown as NonNullable<
      ServerLifecycle['score']
    >
    server.db = { close: () => order.push('closed') } as unknown as NonNullable<
      ServerLifecycle['db']
    >
    await server.close().catch(() => undefined)
    expect(order).toEqual(['asked to end', 'stored', ...(fails ? [] : ['sandboxes']), 'closed'])
  },
)
