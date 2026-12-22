import fc from 'fast-check'
import { setTimeout as wait } from 'node:timers/promises'
import { expect, test } from 'vitest'
import { RoutingDispatcher } from '../../src/domain/routing-dispatch.ts'
import { enginePort } from '../../src/engines/registry.ts'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import { runTurn } from '../../src/runtimes/score/loop.ts'
import {
  closeAll,
  copyOf,
  ended,
  engineOn,
  engineSuite,
  rows,
  turnFor,
  USAGE,
} from './engine-helpers.ts'

engineSuite()

const say = (text: string): FakeStep => ({ event: { kind: 'text', text } })
const SCRIPTS: Record<string, FakeStep[]> = {
  reply: [
    say('Fine.'),
    { event: { kind: 'finish', reason: 'stop', calls: [], usage: USAGE, state: null } },
  ],
  refused: [{ fail: 'auth' }],
  // Some text was shown: the transcript has this turn, so it isn't told again.
  broken: [say('Half a '), { cut: true }],
  stopped: [{ hang: true }],
}

test('whatever became of the turns before, the model gets every message of the person exactly once', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.constantFrom(...Object.keys(SCRIPTS)), { minLength: 1, maxLength: 5 }),
      async (endings) => {
        const made = copyOf()
        const { db, ingest } = made
        const { engine, provider, errors } = engineOn(made, {
          runTurn,
          scripts: (_, n) => SCRIPTS[endings[n - 1] ?? 'reply']!,
        })
        // The dispatcher makes the input here: that is where a message could get lost.
        const port = enginePort({ port: {}, db, score: engine })
        const dispatcher = new RoutingDispatcher(db, ingest, port, (error) => errors.push(error))
        for (let turn = 0; turn <= endings.length; turn++) {
          const { turnId } = turnFor(db, 'builder', `message <${turn}>`)
          db.sqlite
            .prepare(
              `UPDATE messages SET parts = ?
               WHERE id = (SELECT parent_message_id FROM message_runs WHERE turn_id = ?)`,
            )
            .run(JSON.stringify([{ kind: 'text', text: `message <${turn}>` }]), turnId)
          await dispatcher.dispatch()
          const runId = String(
            rows(db, 'SELECT run_id FROM message_runs WHERE turn_id = ?', turnId)[0]!['run_id'],
          )
          if (endings[turn] === 'stopped') {
            await expect.poll(() => provider.requests.length, { interval: 2 }).toBe(turn + 1)
            await engine.stopRun({ agentId: 'builder', runId })
          }
          await ended(db, runId)
          const asked = JSON.stringify(provider.requests[turn]!.messages)
          for (let said = 0; said <= turn; said++)
            expect([turn, said, asked.split(`message <${said}>`).length - 1]).toEqual([turn, said, 1]) // prettier-ignore
          // The order of the messages is by millisecond.
          await wait(2)
        }
        expect(errors).toEqual([])
        await dispatcher.close()
        await closeAll()
      },
    ),
    { numRuns: 20 },
  )
})
