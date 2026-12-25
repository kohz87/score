import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { RoutingDispatcher } from '../../../src/domain/routing-dispatch.ts'
import type { WorkKind, WorkKindName } from '../../../src/domain/work/kinds.ts'
import { startWork } from '../../../src/domain/work/start-work.ts'
import {
  startRoutingTest,
  stopRoutingTest,
  type RoutingTestState,
} from '../../http/routing-helpers.ts'
import { TRIGGER, storeTrigger } from './work-helpers.ts'

// RT.R5-2: Score stops after the start of the work was stored and before its turn was sent; the next start sends it once.

let state: RoutingTestState
beforeEach(async () => void (state = await startRoutingTest()))
afterEach(() => stopRoutingTest(state))

const AT = '2026-10-24T09:00:00.000Z'
const plain: WorkKind = {
  wanted: () => ({ agentId: 'builder', spendCapUsd: null }),
  started: () => [],
  dropped: () => [],
}

function begin(kind: WorkKindName) {
  const { db, roomId } = state
  storeTrigger(db, TRIGGER, AT)
  db.sqlite
    .prepare("UPDATE rooms SET lead_agent_id = 'lead', routing = 'exchanges' WHERE id = ?")
    .run(roomId)
  return db.tx((sqlite) =>
    startWork(
      sqlite,
      {
        ...{ kind, startedBy: TRIGGER, callId: '1', roomId, title: 'Work', opening: 'Do it.' },
        ...{ agentId: kind === 'trigger' ? null : 'lead', spendCapUsd: null },
        source: {
          ...{ app: 'Portal', ref: '1', title: null, link: null, triggerId: TRIGGER },
          missing: [],
        },
      },
      AT,
      kind === 'trigger' ? {} : { kinds: { [kind]: plain } },
    ),
  )
}
const turn = (messageId: string) =>
  state.db.sqlite
    .prepare('SELECT state, run_id FROM message_runs WHERE chain_id = ?')
    .all(messageId) as { state: string; run_id: string | null }[]

/** What the next start does: a dispatcher that knows nothing but the database. */
async function restarted(work: (dispatcher: RoutingDispatcher) => Promise<void>) {
  const errors: unknown[] = []
  const dispatcher = new RoutingDispatcher(state.db, state.ingest, state.port, (error) =>
    errors.push(error),
  )
  await work(dispatcher)
  await dispatcher.close()
  expect(errors).toEqual([])
}

test.each(['trigger', 'schedule', 'task'] as const)(
  '%s: the turn is sent by the next start, once',
  async (kind) => {
    const run = vi.spyOn(state.engine, 'startRun')
    const { messageId } = begin(kind)
    expect(turn(messageId)).toEqual([{ state: 'pending', run_id: null }])
    await restarted((dispatcher) => dispatcher.dispatch())
    await restarted((dispatcher) => dispatcher.dispatch())
    expect(turn(messageId)).toEqual([{ state: 'active', run_id: expect.any(String) }])
    expect(run).toHaveBeenCalledTimes(1)
  },
)

test('a held installation sends nothing, whatever was stored before', async () => {
  const run = vi.spyOn(state.engine, 'startRun')
  Object.assign(state.port, { executionHold: () => 'This is a copy of another home.' })
  const { messageId } = begin('schedule')
  await restarted((dispatcher) => dispatcher.dispatch())
  expect(turn(messageId)).toEqual([{ state: 'pending', run_id: null }])
  expect(run).not.toHaveBeenCalled()
})
