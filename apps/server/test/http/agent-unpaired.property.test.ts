import { AgentDetailSchema } from '@score/contract'
import fc from 'fast-check'
import { rmSync } from 'node:fs'
import { expect, test, vi } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import { scoreTeam } from '../helpers/score-team.ts'
import { setup } from '../helpers/test-db.ts'

// U14-b: the detail gave the notes to a browser that isn't paired. Every text in it is marked, wherever it is.
test('property: without pairing the detail has the name, model and state, and no text, note or folder', async () => {
  const { db, ingest, home } = setup()
  const { port, engine } = scoreTeam({ db, ingest })
  const app = buildApp({
    config: loadConfig({ SCORE_MODE: 'fake' }),
    logger: false,
    port,
    db,
    ingest,
  })
  const web = { 'x-score-client': 'web' }
  const paired = await app.inject({
    ...{ method: 'POST', url: '/api/session/pair', headers: web },
    payload: { token: app.pairing.createToken() },
  })
  const cookie = paired.headers['set-cookie']!.toString().split(';')[0]!
  const read = (headers: Record<string, string> = { ...web, cookie }) =>
    app.inject({ method: 'GET', url: '/api/agents/builder', headers })
  const seen = AgentDetailSchema.parse((await read()).json())
  expect(seen.needsPairing).toBeUndefined()
  const secret = fc.stringMatching(/^[a-z]{1,20}$/).map((text) => `SECRET ${text}`)
  const at = '2026-12-23T00:00:00.000Z'
  const job = { id: 'builder:j', title: 'Daily', schedule: '1h', lastRunAt: null, enabled: true }
  const details = vi.spyOn(engine, 'agents')
  await fc.assert(
    fc.asyncProperty(secret, fc.array(secret, { maxLength: 4 }), async (text, texts) => {
      details.mockResolvedValue([
        {
          ...seen,
          personality: { excerpt: text, source: 'SOUL.md' },
          worksIn: text,
          memory: texts.map((note, n) => ({ id: `m${n}`, text: note, source: 'x', at })),
          routines: texts.map((description) => ({ ...job, description })),
        },
      ])
      const open = await read({})
      expect([open.statusCode, open.body.includes('SECRET')]).toEqual([200, false])
      // The mark says that something is left out, so an empty list isn't taken for all there is.
      const { name, model, status, needsPairing } = AgentDetailSchema.parse(open.json())
      expect({ name, model, status, needsPairing }).toEqual({
        ...{ name: seen.name, model: seen.model, status: seen.status, needsPairing: true },
      })
      const all = AgentDetailSchema.parse((await read()).json())
      expect([all.worksIn, all.memory.map((note) => note.text)]).toEqual([text, texts])
    }),
    { numRuns: 20 },
  )
  await app.close()
  await ingest.close()
  db.close()
  rmSync(home, { recursive: true, force: true })
})
