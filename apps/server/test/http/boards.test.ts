import { randomUUID } from 'node:crypto'
import {
  BOARD_CHANGES_PER_STEP,
  BoardChangesResponseSchema,
  BoardChangesSchema,
  BoardListSchema,
  BoardSchema,
  BoardSummarySchema,
  BoardUndoResponseSchema,
  RoomSchema,
  type StreamEvent,
} from '@score/contract'
import Fastify, { type FastifyInstance, type InjectOptions } from 'fastify'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { PairingService } from '../../src/auth/pairing.ts'
import { SESSION_COOKIE } from '../../src/auth/cookies.ts'
import { registerErrorHandlers } from '../../src/errors.ts'
import { registerBoardRoutes } from '../../src/http/boards.ts'
import { asked, BUILDER, card, desk, done, YOU, type Desk } from '../domain/boards/helpers.ts'

let app: FastifyInstance
let server: Desk
let cookie: string
let events: StreamEvent[]
beforeEach(() => {
  server = desk()
  events = []
  server.ingest.onCommitted((told) => void events.push(...(told as StreamEvent[])))
  app = Fastify()
  registerErrorHandlers(app)
  const pairing = new PairingService()
  app.decorate('pairing', pairing)
  cookie = `${SESSION_COOKIE}=${pairing.createSession()}`
  const agents = async () => ['builder', 'designer'].map((id) => ({ id, name: `The ${id}` }))
  registerBoardRoutes(app, { ...server, agents, clock: () => server.clock.now })
})
afterEach(() => app.close())

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE'
const send = (
  method: Method,
  url: string,
  payload?: object,
  headers: InjectOptions['headers'] = {},
) => app.inject({ method, url, headers: { cookie, ...headers }, ...(payload && { payload }) })
const make = async (name = 'Release 2.4 plan') =>
  BoardSummarySchema.parse((await send('POST', '/api/boards', { name })).json())

test('a board is made, renamed, drawn on, read, undone and deleted, and everybody is told', async () => {
  const { id } = await make()
  const at = `/api/boards/${id}`
  expect((await send('PATCH', at, { name: ' Release\n2.5 ' })).json()).toEqual({
    ...{ id, name: 'Release 2.5', seq: 0, items: 0 },
  })
  const item = card()
  const drawn = await send('POST', `${at}/changes`, { changes: [asked({ type: 'add', item })] })
  expect(BoardChangesResponseSchema.parse(drawn.json())).toEqual({
    ...{ seq: 1, results: [{ status: 'applied', seq: 1 }] },
  })
  const by = { kind: 'person', id: 'you', name: 'You' }
  expect(BoardListSchema.parse((await send('GET', '/api/boards')).json())).toEqual({
    boards: [{ id, name: 'Release 2.5', seq: 1, items: 1 }],
  })
  expect(BoardSchema.parse((await send('GET', at)).json())).toEqual({
    ...{ id, name: 'Release 2.5', seq: 1, links: [] },
    items: [{ ...item, textRev: 1, layer: 1, by }],
  })
  const { changes } = BoardChangesSchema.parse((await send('GET', `${at}/changes?since=0`)).json())
  expect(changes).toMatchObject([{ seq: 1, by, runId: null }])
  const undone = await send('POST', `${at}/undo`, { changeId: randomUUID(), seq: 1 })
  expect(BoardUndoResponseSchema.parse(undone.json())).toEqual({ seq: 2, undone: [1], stayed: [] })
  expect((await send('DELETE', at)).statusCode).toBe(204)
  expect((await send('GET', at)).statusCode).toBe(404)
  expect((await send('GET', '/api/boards')).json()).toEqual({ boards: [] })

  await server.ingest.flushListeners()
  expect(events.map(({ type }) => type)).toEqual(
    ['upserted', 'upserted', 'changed', 'changed', 'upserted'].map((verb) => `board.${verb}`),
  )
  expect(events[2]!.data).toEqual({ boardId: id, changes })
  expect(events.at(-1)!.data).toEqual({ id, name: 'Release 2.5', deleted: true })
})

test('a board has one chat with an agent, made at the first question and named after the board', async () => {
  const { id } = await make()
  const chat = (agentId: string, board = id) =>
    send('POST', `/api/boards/${board}/chats`, { agentId })
  const first = await chat('builder')
  expect(first.statusCode).toBe(201)
  const room = RoomSchema.parse(first.json())
  expect(room).toMatchObject({
    ...{ name: 'Board: Release 2.4 plan', kind: 'room', role: 'room', routing: 'exchanges' },
    ...{ leadAgentId: 'builder', members: ['builder'], boardId: id },
  })
  const again = await chat('builder')
  expect([again.statusCode, again.json().id]).toEqual([200, room.id])
  expect((await chat('designer')).json().name).toBe('Board: Release 2.4 plan · The designer')
  expect((await chat('nobody')).statusCode).toBe(404)
  expect((await chat('builder', 'no-board')).statusCode).toBe(404)
  await send('PATCH', `/api/boards/${id}`, { name: 'Release 2.5' })
  expect((await chat('builder')).json()).toMatchObject({ id: room.id, name: 'Board: Release 2.5' })
  expect((await chat('designer')).json().name).toBe('Board: Release 2.5 · The designer')
})

test('the person takes back all that an agent’s run did', async () => {
  const { id } = await make()
  const add = () => done(server, id, BUILDER, { type: 'add', item: card() }, 'run-1')
  await add()
  await add()
  const answer = await send('POST', `/api/boards/${id}/undo`, {
    ...{ changeId: randomUUID(), runId: 'run-1' },
  })
  expect(answer.json()).toEqual({ seq: 4, undone: [2, 1], stayed: [] })
})

test('one step of many changes is taken back in one request, and more than a paste can be is refused', async () => {
  const { id } = await make()
  const add = () => done(server, id, YOU, { type: 'add', item: card() })
  const seqs = [await add(), await add()]
  const undo = (body: object) =>
    send('POST', `/api/boards/${id}/undo`, { changeId: randomUUID(), ...body })
  const many = Array.from({ length: BOARD_CHANGES_PER_STEP + 1 }, (_, n) => n + 1)
  for (const body of [{ seqs: [] }, { seqs: many }, { seqs: [0] }, { seqs, seq: 1 }, { seqs: 1 }])
    expect((await undo(body)).statusCode).toBe(400)
  expect((await undo({ seqs })).json()).toEqual({ seq: 4, undone: [2, 1], stayed: [] })
  expect(server.boards.read(id).items).toEqual([])
})

test('a browser that isn’t paired gets 401 from every route, reading as well as writing', async () => {
  const { id } = await make()
  const at = `/api/boards/${id}`
  const before = server.boards.read(id)
  const change = asked({ type: 'add', item: card() })
  const routes: [Method, string, object?][] = [
    ['GET', '/api/boards'],
    ['POST', '/api/boards', { name: 'Mine' }],
    ['GET', at],
    ['PATCH', at, { name: 'Mine' }],
    ['DELETE', at],
    ['POST', `${at}/chats`, { agentId: 'builder' }],
    ['GET', `${at}/changes?since=0`],
    ['POST', `${at}/changes`, { changes: [change] }],
    ['POST', `${at}/undo`, { changeId: randomUUID(), seq: 1 }],
  ]
  // All there are: a new route has to be added here.
  const known = app.printRoutes({ commonPrefix: false }).match(/\b(GET|POST|PATCH|DELETE)\b/g)!
  expect(known).toHaveLength(routes.length)
  for (const [method, url, body] of routes) {
    const answer = await send(method, url, body, { cookie: 'other=1' })
    expect(answer.statusCode, `${method} ${url}`).toBe(401)
    expect(answer.json()).toMatchObject({ error: { code: 'not_paired' } })
  }
  expect(server.boards.list()).toHaveLength(1)
  expect(server.boards.read(id)).toEqual(before)
})

test('a body that names an author or a run is refused whole, and so is a number that isn’t one', async () => {
  const { id } = await make()
  const at = `/api/boards/${id}`
  const good = asked({ type: 'add', item: card() })
  const by = { kind: 'agent', id: 'builder', name: 'builder' }
  for (const more of [{ by }, { runId: 'run-1' }, { owner: by }, { layer: 9 }])
    for (const body of [
      { changes: [good, { ...good, ...more }] },
      { changes: [good, { ...good, change: { ...good.change, ...more } }] },
      { changes: [good], ...more },
    ])
      expect((await send('POST', `${at}/changes`, body)).statusCode).toBe(400)
  const undo = { changeId: randomUUID(), seq: 1 }
  for (const body of [{ ...undo, by }, { ...undo, runId: 'run-1' }, { seq: 1 }])
    expect((await send('POST', `${at}/undo`, body)).statusCode).toBe(400)
  for (const since of ['', '?since=', '?since=-1', '?since=1.5', '?since=x'])
    expect((await send('GET', `${at}/changes${since}`)).statusCode, since).toBe(400)
  expect(server.boards.read(id).seq).toBe(0)
})

test('making a board twice with one key makes one, and a full list says so', async () => {
  const key = { 'idempotency-key': randomUUID() }
  const first = await send('POST', '/api/boards', { name: 'Plan' }, key)
  expect(first.statusCode).toBe(201)
  const again = await send('POST', '/api/boards', { name: 'Plan' }, key)
  expect(again.json()).toEqual(first.json())
  expect(server.boards.list()).toHaveLength(1)
  for (let at = 1; at < 100; at += 1) await server.boards.make(`Board ${at}`)
  const over = await send('POST', '/api/boards', { name: 'One more' })
  expect(over.statusCode).toBe(409)
  expect(over.json()).toMatchObject({
    error: { code: 'conflict', message: 'There are 100 boards already. Delete one first.' },
  })
})
