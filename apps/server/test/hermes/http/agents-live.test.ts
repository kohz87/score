import { AgentDetailSchema } from '@score/contract'
import { cpSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { buildApp } from '../../../src/app.ts'
import { loadConfig } from '../../../src/config.ts'
import { LivePort } from '../../../src/hermes/live/live-port.ts'
import { setup } from '../live/gateway/helpers.ts'

test('live fixture profiles expose served and unserved agents with run activity through HTTP', async () => {
  const env = setup()
  const fixture = fileURLToPath(new URL('../../fixtures/hermes/profiles/', import.meta.url))
  const upstream = join(env.home, 'upstream')
  cpSync(join(fixture, 'default'), upstream, { recursive: true })
  for (const name of ['lead', 'builder', 'reviewer', 'designer'])
    cpSync(join(fixture, name), join(upstream, 'profiles', name), { recursive: true })
  writeFileSync(
    join(upstream, 'gateway_state.json'),
    JSON.stringify({ served_profiles: ['lead', 'builder'] }),
  )
  const now = new Date().toISOString()
  env.db.sqlite
    .prepare(
      "INSERT INTO runs (id, profile, origin, status, started_at, updated_at) VALUES ('profile-run', 'builder', 'score', 'waiting_for_approval', ?, ?)",
    )
    .run(now, now)
  const live = new LivePort({
    firstStatusWaitMs: 0,
    scoreHome: env.home,
    hermesHome: upstream,
    db: env.db,
    fetch: env.fake.fetch,
    readCliVersion: async () => null,
    runner: async () => ({ exitCode: 0, stdout: '"fixture-model"' }),
  })
  // Keep this externally observed fixture run out of the Score-started run follower.
  env.db.sqlite.prepare("UPDATE runs SET origin = 'gateway' WHERE id = 'profile-run'").run()
  await live.start(env.ingest)
  const app = buildApp({
    config: loadConfig({ SCORE_MODE: 'live', SCORE_HERMES_HOME: upstream }),
    logger: false,
    port: live,
    db: env.db,
    ingest: env.ingest,
  })
  try {
    const list = (await app.inject('/api/agents')).json()
    expect(list.items.map((agent: { id: string }) => agent.id)).toEqual([
      'builder',
      'default',
      'designer',
      'lead',
      'reviewer',
    ])
    const builder = AgentDetailSchema.parse((await app.inject('/api/agents/builder')).json())
    expect(builder).toMatchObject({
      name: 'Builder',
      role: 'Builds features',
      served: true,
      status: 'waiting',
      activity: 'Running a turn',
      skills: [{ name: 'implementation', enabled: true }],
    })
    expect(
      AgentDetailSchema.parse((await app.inject('/api/agents/reviewer')).json()),
    ).toMatchObject({ served: false, status: 'offline' })
    expect(AgentDetailSchema.parse((await app.inject('/api/agents/lead')).json())).toMatchObject({
      served: true,
      status: 'idle',
    })
  } finally {
    await app.close()
    await live.stop()
    await env.ingest.close()
    env.db.close()
    rmSync(env.home, { recursive: true, force: true })
  }
})
