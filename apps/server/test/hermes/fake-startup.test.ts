import { StreamHelloSchema, SystemStatusSchema } from '@score/contract'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { expect, test, vi } from 'vitest'
import { loadConfig } from '../../src/config.ts'
import { startServer } from '../../src/start-server.ts'
import { readStream } from '../hub/sse-helpers.ts'

test('fake startup streams the story of the team, and system and hello say the same: no Hermes', async () => {
  const home = mkdtempSync(join(tmpdir(), 'score-fake-startup-'))
  const abort = new AbortController()
  const replayAbort = new AbortController()
  const config = loadConfig({
    SCORE_HOME: home,
    SCORE_MODE: 'fake',
    SCORE_FAKE_SPEED: '100',
    SCORE_FAKE_LOOP: 'false',
  })
  const options = {
    logger: false,
    listen: async (app: FastifyInstance) => void (await app.ready()),
  }
  const server = await startServer(config, options)
  try {
    const stream = await readStream(server.app, '/api/stream', abort.signal)
    const hello = StreamHelloSchema.parse(stream.frames[0]?.data)
    const systemResponse = await server.app.inject('/api/system')
    expect(systemResponse.statusCode).toBe(200)
    const system = SystemStatusSchema.parse(systemResponse.json())
    expect(hello.data.system).toEqual(system)
    expect(system).toMatchObject({
      mode: 'fake',
      hermes: { reachable: false, neverSeen: true, servedProfiles: [] },
      bridge: { producers: 0 },
    })
    const replay = await readStream(
      server.app,
      `/api/stream?since=0&epoch=${hello.data.epoch}`,
      replayAbort.signal,
    )
    type Task = { title: string; column: string; assignee: string | null }
    const tasks = (from: typeof replay) =>
      from.frames.flatMap(({ type, data }) =>
        type === 'task.upserted' ? [(data as { data: Task }).data] : [],
      )
    // The three tasks end as they are told: one waits for the person's look, one for that one, and one asks.
    const last = (title: string) => tasks(replay).findLast((task) => task.title === title)
    await vi.waitFor(
      () => {
        expect(last('Add pagination to the activity feed')?.column).toBe('in_review')
        expect(last('Review the pagination')?.column).toBe('planned')
        expect(last('Publish the pagination notes')?.column).toBe('needs_you')
      },
      { timeout: 10_000 },
    )
    // Every event once and in order, from the first.
    expect(replay.seqs).toEqual(replay.seqs.map((_, index) => index + 1))
    expect(replay.frames.some(({ type }) => type === 'watch.frame')).toBe(true)
    expect(tasks(stream).length).toBeGreaterThan(0)
    expect(replay.failure).toBeUndefined()
    expect(stream.failure).toBeUndefined()
    abort.abort()
    replayAbort.abort()
    await Promise.all([stream.done, replay.done])
    await Promise.all([server.close(), server.close()])
    const restarted = await startServer(config, options)
    await restarted.close()
  } finally {
    abort.abort()
    replayAbort.abort()
    await server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('fake approvals share the real human API, outbox, and confirmed delivery attribution', async () => {
  const home = mkdtempSync(join(tmpdir(), 'score-fake-approvals-'))
  const server = await startServer(
    loadConfig({
      SCORE_HOME: home,
      SCORE_MODE: 'fake',
      SCORE_FAKE_SPEED: '100',
      SCORE_FAKE_LOOP: 'false',
    }),
    {
      logger: false,
      listen: async (app) => {
        await app.ready()
      },
    },
  )
  try {
    const paired = await server.app.inject({
      method: 'POST',
      url: '/api/session/pair',
      headers: { 'x-score-client': 'web' },
      payload: { token: server.pairingToken },
    })
    const cookie = paired.headers['set-cookie']!.toString().split(';')[0]!
    let approvalId: string | undefined
    await vi.waitFor(
      async () => {
        const result = (await server.app.inject('/api/approvals')).json()
        approvalId = result.items.find((item: { actionable: boolean }) => item.actionable)?.id
        expect(approvalId).toBeDefined()
      },
      { timeout: 3000, interval: 10 },
    )
    const response = await server.app.inject({
      method: 'POST',
      url: `/api/approvals/${approvalId}/decision`,
      headers: { cookie, 'x-score-client': 'web' },
      payload: { choice: 'once' },
    })
    expect(response.statusCode).toBe(202)
    expect(response.json().decision).toBeNull()
    await vi.waitFor(async () => {
      const item = (await server.app.inject('/api/approvals?status=all'))
        .json()
        .items.find((item: { id: string }) => item.id === approvalId)
      expect(item).toMatchObject({
        status: 'approved',
        delivery: 'applied',
        decision: { by: 'you', choice: 'once' },
        actionable: false,
      })
    })
    expect(
      (
        await server.app.inject({
          method: 'POST',
          url: `/api/approvals/${approvalId}/decision`,
          headers: { cookie, 'x-score-client': 'web' },
          payload: { choice: 'deny' },
        })
      ).statusCode,
    ).toBe(409)
  } finally {
    await server.close()
    rmSync(home, { recursive: true, force: true })
  }
})
