import { AgentChannelsResponseSchema } from '@score/contract'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { buildApp } from '../../../src/app.ts'
import { loadConfig } from '../../../src/config.ts'
import { FakePort } from '../../../src/hermes/fake/fake-port.ts'
import { LiveAgentTabs } from '../../../src/hermes/live/agent-tabs.ts'
import { setup } from '../live/gateway/helpers.ts'

let env: ReturnType<typeof setup>
let app: ReturnType<typeof buildApp>
beforeEach(() => {
  env = setup()
  app = buildApp({
    config: loadConfig({ SCORE_MODE: 'fake' }),
    logger: false,
    port: new FakePort(1, { db: env.db }, false),
    db: env.db,
    ingest: env.ingest,
  })
})
afterEach(async () => {
  await app.close()
  await env.ingest.close()
  env.db.close()
  rmSync(env.home, { recursive: true, force: true })
})
const get = (url: string) => app.inject({ method: 'GET', url })

test('channels (fake) lists platforms with the agent connect command; unknown agents are 404', async () => {
  const body = AgentChannelsResponseSchema.parse((await get('/api/agents/builder/channels')).json())
  expect(body.items.map((item) => item.platform)).toEqual(['telegram', 'discord', 'slack'])
  expect(
    body.items.every((item) => item.connectCommand === 'hermes -p builder gateway setup'),
  ).toBe(true)
  expect((await get('/api/agents/nobody/channels')).statusCode).toBe(404)
})

test('live channels read the profile own gateway state and never run Hermes', () => {
  const home = mkdtempSync(join(tmpdir(), 'score-channels-'))
  try {
    mkdirSync(join(home, 'profiles', 'builder'), { recursive: true })
    const profileHome = join(home, 'profiles', 'builder')
    writeFileSync(
      join(profileHome, 'gateway_state.json'),
      JSON.stringify({
        platforms: {
          telegram: { state: 'connected' },
          slack: { state: 'failed', error_code: 'auth_failed' },
        },
      }),
    )
    const runner = () => {
      throw new Error('channels must not run Hermes')
    }
    const tabs = new LiveAgentTabs(
      home,
      (profile) => (profile === 'builder' ? profileHome : null),
      () => {},
      runner as never,
    )
    const byPlatform = Object.fromEntries(
      tabs.listChannels('builder').items.map((item) => [item.platform, item]),
    )
    expect(byPlatform.telegram).toMatchObject({ status: 'connected', detail: null })
    expect(byPlatform.slack).toMatchObject({ status: 'disconnected', detail: 'auth_failed' })
    expect(byPlatform.discord).toMatchObject({ status: 'disconnected' })
    expect(byPlatform.slack!.connectCommand).toBe('hermes -p builder gateway setup')
    expect(() => tabs.listChannels('Not A Profile')).toThrow()
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
