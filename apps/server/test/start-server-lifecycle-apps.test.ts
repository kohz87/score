import { expect, test } from 'vitest'
import type { ServerApps } from '../src/start-server-apps.ts'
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
