import type { HermesCopyPreview, HermesLeftResponse } from '@score/contract'
import Fastify, { type LightMyRequestResponse } from 'fastify'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { readAgent } from '../../src/domain/agents.ts'
import { previewReturn } from '../../src/domain/hermes-copy/back.ts'
import { keyReaders } from '../../src/domain/key-readers.ts'
import type { EnginePort } from '../../src/engines/registry.ts'
import { HttpError, registerErrorHandlers } from '../../src/errors.ts'
import { registerHermesCopyRoutes } from '../../src/http/hermes-copy.ts'
import { hermesJob } from './copied-work-helpers.ts'
import { scoreHasWork, withMoveWorld, type MoveWorld } from './move-helpers.ts'

// The routes of contract section 26 (RT.R7-7), over a Hermes that is made up. The whole way is in `join.test.ts`.

scoreHasWork()

/** A port that throws for every member, and one below it. `asked`: what was called. */
function throwing() {
  const asked: string[] = []
  const deep = (path: string): unknown =>
    new Proxy(() => undefined, {
      get: (_, name) => deep(`${path}.${String(name)}`),
      apply() {
        asked.push(path)
        return Promise.reject(new Error(`${path} was called`))
      },
    })
  return { asked, port: deep('port') as EnginePort }
}

async function withRoutes(
  team: string[],
  work: (
    at: MoveWorld & {
      calls: string[]
      send(
        method: 'GET' | 'POST' | 'PUT' | 'DELETE',
        url: string,
        body?: object,
        paired?: boolean,
      ): Promise<LightMyRequestResponse>
    },
  ) => Promise<void>,
): Promise<void> {
  await withMoveWorld(team, async (world) => {
    const { asked: calls, port } = throwing()
    const app = Fastify()
    registerErrorHandlers(app)
    app.decorate('pairing', { isPaired: (cookie?: string) => cookie === 'paired' } as never)
    const { source, hasKey, codexModels, policy, workspaceBase } = world.deps
    registerHermesCopyRoutes(app, {
      ...{ db: world.db, ingest: world.ingest, port, source, hasKey, codexModels },
      ...{ policy, workspaceBase, security: () => undefined },
    })
    try {
      await work({
        ...world,
        calls,
        send: (method, url, body, paired = true) =>
          app.inject({
            ...{ method, url },
            headers: { 'idempotency-key': randomUUID(), ...(paired ? { cookie: 'paired' } : {}) },
            ...(body ? { payload: body } : {}),
          }),
      })
    } finally {
      await app.close()
    }
  })
}
const LEFT = '/api/settings/hermes-left'

test('leaving an agent in Hermes and taking it back asks Hermes for nothing', async () => {
  await withRoutes(['lead', 'builder'], async ({ db, send, calls, asked }) => {
    const url = '/api/agents/builder/left-in-hermes'
    const [before, theirs] = [asked.length, () => asked.slice(before)]
    const left = await send('PUT', url)
    expect(left.statusCode, left.body).toBe(200)
    expect(left.json()).toMatchObject({ agentId: 'builder' })
    expect(calls).toEqual([])
    const listed = async () => (await send('GET', LEFT)).json<HermesLeftResponse>()
    const now = await listed()
    expect(now.left.map(({ agentId }) => agentId)).toEqual(['builder'])
    expect(now.onHermes.map(({ agentId }) => agentId)).toEqual(['lead'])
    expect([now.lastMove, now.onTwice, now.unreadable]).toEqual([null, [], []])
    expect((await send('PUT', url)).statusCode).toBe(422)

    // The list that is read again after this one can fail: the agent is back all the same.
    expect((await send('DELETE', url)).statusCode).toBe(204)
    expect(calls).toEqual(['port.engines.listAgentDetails'])
    expect((await listed()).left).toEqual([])
    expect(readAgent(db.sqlite, 'builder')).toMatchObject({ engine: 'hermes' })
    expect((await send('DELETE', url)).statusCode).toBe(404)
    expect(theirs()).toEqual([])
  })
})

test('every write and the preview need the paired browser, and refuse before they read', async () => {
  await withRoutes(['lead'], async ({ send, calls, asked }) => {
    const before = asked.length
    const preview = await send('GET', '/api/agents/lead/hermes-copy?to=score', undefined, false)
    expect(preview.statusCode).toBe(401)
    for (const [method, path] of [
      ['POST', 'hermes-copy'],
      ['PUT', 'left-in-hermes'],
      ['DELETE', 'left-in-hermes'],
    ] as const) {
      const response = await send(method, `/api/agents/lead/${path}`, undefined, false)
      expect(response.statusCode).toBe(401)
    }
    expect(asked).toHaveLength(before)
    expect((await send('GET', LEFT)).json<HermesLeftResponse>().left).toEqual([])
    expect(calls).toEqual([])
  })
})

test('a move whose folder can’t be read changes nothing; for Score it needs a model', async () => {
  await withRoutes(['lead'], async ({ send, look, calls, db }) => {
    const url = '/api/agents/lead/hermes-copy'
    const preview = (await send('GET', `${url}?to=score`)).json<HermesCopyPreview>()
    const request = await look('lead')
    // The route and the test's own way read the same.
    expect(preview.digest).toBe(request.digest)
    const bare = await send('POST', url, { ...request, model: null })
    expect([bare.statusCode, bare.json<{ error: { code: string } }>().error.code]).toEqual([
      ...[422, 'model_missing'],
    ])
    expect((await send('POST', url, request)).statusCode).toBeGreaterThanOrEqual(500)
    expect(calls).toEqual(['port.engines.workspaceOf'])
    expect(readAgent(db.sqlite, 'lead')).toMatchObject({ engine: 'hermes' })
    expect((await send('GET', `${url}?to=hermes`)).statusCode).toBe(400)
  })
})

test('what is on twice, what couldn’t be read, and the last move', async () => {
  await withRoutes(['lead', 'builder'], async ({ db, deps, hermes, move, back, send }) => {
    hermes.set('lead', { jobs: [hermesJob()] })
    await move('lead')
    await move('builder')
    db.sqlite.exec(
      "UPDATE score_repeating SET enabled = 1, next_run_at = '2027-01-01T09:00:00.000Z'",
    )
    hermes.set('lead', { jobs: [hermesJob({ enabled: true })] })
    const listed = async () => (await send('GET', LEFT)).json<HermesLeftResponse>()
    expect(await listed()).toMatchObject({
      ...{ onHermes: [], left: [], unreadable: [], lastMove: { agentId: 'builder' } },
      onTwice: [{ agentId: 'lead', title: 'Morning digest' }],
    })
    const read = deps.source.jobs
    try {
      deps.source.jobs = () => Promise.reject(new Error('No'))
      expect(await listed()).toMatchObject({ onTwice: [], unreadable: ['builder', 'lead'] })
      // Its profile is gone there, and its jobs with it.
      deps.source.jobs = () => Promise.reject(new HttpError(404, 'not_found', 'Gone'))
      expect(await listed()).toMatchObject({ onTwice: [], unreadable: [] })
    } finally {
      deps.source.jobs = read
    }
    back('builder')
    expect((await listed()).lastMove).toMatchObject({ agentId: 'lead' })
  })
})

test('what the way back means is the same before it and in its answer, from both engines', async () => {
  for (const to of ['score', 'codex'] as const)
    await withMoveWorld(
      ['lead'],
      async ({ db, hermes, move, back, ask, room, finish, started, dispatcher }) => {
        hermes.set('lead', { jobs: [hermesJob()] })
        const reads = () =>
          keyReaders([readAgent(db.sqlite, 'lead')!], {
            ...{ codexConfined: true, confinedScoreLocal: true },
          }).length
        expect(reads()).toBe(1)
        await move('lead', to === 'codex' ? { to, model: null } : {})
        // It leaves the list of those who could read a key by its engine alone.
        expect(reads()).toBe(0)
        room('chat', ['lead'], 'direct')
        await ask('chat', 'lead')
        await dispatcher.dispatch()
        await finish(started.at(-1)!.runId)
        const before = previewReturn(db.sqlite, 'lead')
        expect(before).toMatchObject({ from: to, to: 'hermes', back: { turns: 1 } })
        expect(before.back!.commands.length).toBeGreaterThan(0)
        expect(back('lead').changed.back).toEqual(before.back)
        expect(reads()).toBe(1)
      },
    )
})

test('the copy knows of Hermes only what its source says, and the server has one source (static)', () => {
  const src = fileURLToPath(new URL('../../src/', import.meta.url))
  const text = (path: string) => fs.readFileSync(join(src, path), 'utf8')
  const all = fs.readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((path) => path.endsWith('.ts')) // prettier-ignore
  const naming = (word: string) => all.filter((path) => text(path).includes(word)).sort()
  expect(naming('createHermesCopySource(')).toEqual(['start-server.ts'])
  expect(naming('createFakeCopySource(')).toEqual(['hermes/fake/copy-source.ts', 'hermes/index.ts'])

  const copy = all.filter((path) => path.startsWith('domain/hermes-copy/'))
  expect(copy.length).toBeGreaterThan(10)
  for (const path of [...copy, 'http/hermes-copy.ts']) {
    for (const [line] of text(path).matchAll(/^(?:import|export)\b[^;]*? from '[^']+'$/gm))
      if (/from '(?:\.\.\/)+hermes\//.test(line)) expect(line, path).toMatch(/^import type /)
    expect(text(path), path).not.toMatch(/\bimport\('[^']*\/hermes\//)
  }
})
