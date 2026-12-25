import { stageAction, turnById } from '../../src/domain/exchanges/actions.ts'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import { HttpError } from '../../src/errors.ts'
import type { ExchangeAction } from '@score/contract'
import { awaitTurns } from '../helpers/await-turns.ts'
import type { Played } from '../helpers/scripted-lead.ts'
import { startRoutingTest, stopRoutingTest, type RoutingTestState } from './routing-helpers.ts'

// A room whose agents work until the test lets them end: the real routes and dispatcher, the made-up clock (RT.U3-17).

export type Ending = { text?: string; fail?: boolean }
export interface Working {
  agentId: string
  turnId: string
  runId: string
  end(played: Played): void
}
export interface Started {
  roomId: string
  agentId: string
  turnId: string
  input: string
}

export async function openTalk() {
  const working = new Map<string, Working>()
  let state: RoutingTestState = await startRoutingTest({
    play: (turn) => new Promise((end) => working.set(turn.turnId, { ...turn, end })),
  })
  /** Every turn an engine was asked to start, in order; one that it refused included. */
  const started: Started[] = []
  /** Turns whose engine couldn't be reached at first: what they tell it is fixed since. */
  const missed = new Set<string>()
  /** What the next starts run into: refused for good, or an engine that can't be reached now. */
  const trouble: ('refused' | 'away')[] = []
  const startRun = state.engine.startRun.bind(state.engine)
  state.engine.startRun = (request) => {
    const next = trouble.shift()
    if (next === 'away') {
      missed.add(request.turnId!)
      return Promise.reject(new HttpError(503, 'hermes_unavailable', 'The engine is away.'))
    }
    const { room_id } = state.db.sqlite
      .prepare('SELECT room_id FROM message_runs WHERE turn_id = ?')
      .get(request.turnId!) as { room_id: string }
    const { agentId, input } = request
    started.push({ roomId: room_id, agentId, turnId: request.turnId!, input })
    return next === 'refused'
      ? Promise.reject(new HttpError(422, 'invalid_model', 'Refused.', { notice: 'Refused.' }))
      : startRun(request)
  }

  const talk = {
    working,
    started,
    missed,
    trouble,
    get db() {
      return state.db
    },
    get port() {
      return state.port
    },
    get ingest() {
      return state.ingest
    },
    /** As somebody who isn't paired. */
    stranger: (method: 'POST', url: string, payload: object) =>
      state.app.inject({ method, url, payload, headers: { 'x-score-client': 'web' } }),
    async advance(ms: number) {
      await state.scheduler.advance(ms)
      await state.ingest.flushListeners()
      await state.app.turnsIdle?.()
      await state.ingest.flushListeners()
      await state.ingest.drain()
    },
    async request(method: 'POST' | 'DELETE' | 'GET', url: string, payload?: object) {
      const { app, headers } = state
      const answer = await app.inject({ method, url, headers, ...(payload ? { payload } : {}) })
      await talk.advance(0)
      await talk.advance(300)
      return answer
    },
    async room(routing: 'exchanges' | 'mentions' = 'exchanges'): Promise<string> {
      const name = `talk-${started.length}-${Math.random().toString(36).slice(2, 8)}`
      const made = await talk.request('POST', '/api/rooms', {
        ...{ name, leadAgentId: 'lead', members: ['lead', 'builder', 'reviewer', 'designer'] },
      })
      const { id } = made.json<{ id: string }>()
      state.db.sqlite.prepare('UPDATE rooms SET routing = ? WHERE id = ?').run(routing, id)
      return id
    },
    async say(roomId: string, text: string, more: object = {}): Promise<string> {
      const sent = await talk.request('POST', `/api/rooms/${roomId}/messages`, { text, ...more })
      if (sent.statusCode !== 200) throw new Error(sent.body)
      return sent.json<{ message: { id: string } }>().message.id
    },
    at: (agentId: string) => [...working.values()].find((one) => one.agentId === agentId),
    /** The agent ends its turn, after the actions it chose. */
    async end(agentId: string, how: Ending = {}, ...actions: ExchangeAction[]) {
      const one = talk.at(agentId)
      if (!one) throw new Error(`${agentId} isn't working`)
      const receipts = actions.map((action, i) =>
        stageAction(
          state.db.sqlite,
          {
            ...{ turn: turnById(state.db.sqlite, one.turnId)!, commandId: `c${i}`, action },
            channel: 'bridge',
          },
          new Date(state.scheduler.now()).toISOString(),
        ),
      )
      working.delete(one.turnId)
      const text = how.text ?? 'Done.'
      one.end(how.fail ? { fail: true, text } : { text })
      // What it says takes its time.
      await talk.advance(1000 + text.length * 10)
      // Its end starts the next turn, and that one begins a moment later.
      await talk.advance(0)
      await talk.advance(300)
      return receipts
    },
    /** Score starts again; the engine went on meanwhile. */
    async restart() {
      const { db, ingest, port, scheduler } = state
      await state.app.close()
      const app = buildApp({
        ...{ config: loadConfig({ SCORE_MODE: 'fake' }), logger: false, db, ingest, port },
        clock: () => scheduler.now(),
      })
      // Not the ingest again: each time would double what one flush waits for.
      awaitTurns(app)
      const paired = await app.inject({
        ...{ method: 'POST', url: '/api/session/pair', headers: { 'x-score-client': 'web' } },
        payload: { token: app.pairing.createToken() },
      })
      const cookie = paired.headers['set-cookie']!.toString().split(';')[0]!
      state = { ...state, app, headers: { 'x-score-client': 'web', cookie } }
      app.dispatchTurns?.()
      await talk.advance(0)
      await talk.advance(300)
    },
    close: () => stopRoutingTest(state),
  }
  return talk
}
export type Talk = Awaited<ReturnType<typeof openTalk>>
