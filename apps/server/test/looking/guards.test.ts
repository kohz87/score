import { expect, test } from 'vitest'
import { briefPhone } from '../../src/app-telegram.ts'
import { storeBrief } from '../../src/domain/looking/briefs.ts'
import { factsNow } from '../../src/domain/looking/facts.ts'
import { lookingOfMain } from '../../src/domain/looking/settings.ts'
import { keepRoom } from '../../src/domain/looking/spend.ts'
import { ONLY_READS, whileLooking } from '../../src/runtimes/score/looking/only-reads.ts'
import type { GateDecision } from '../../src/runtimes/score/tools/gate-rules.ts'
import type { CheckedCall } from '../../src/runtimes/score/tools/types.ts'
import { engineSuite } from '../score/engine-helpers.ts'
import { withMemory } from '../score/memory-tools-helpers.ts'
import { allRows, connector, lookingWorld } from './world.ts'

// U5-1aa, U5-1ab, U5-1ae: guards that stand behind another one, each asked alone.

engineSuite()
withMemory()

test('the gate lets a call through only when it runs unasked, surely reads, and its source is on', async () => {
  const w = await lookingWorld()
  for (const id of ['mail', 'other'])
    connector(w, id, [
      { name: 'get_thread', hint: 1 },
      { name: 'list_threads', hint: null },
    ])
  w.set({ look: { sources: ['lists', 'mcp:mail'] } })
  const calls = [
    [{ tool: 'own', name: 'tasks.list' }, true],
    [{ tool: 'mcp', serverId: 'mail', name: 'get_thread', args: { q: 'new' } }, true],
    [{ tool: 'mcp', serverId: 'other', name: 'get_thread', args: {} }, false],
    [{ tool: 'mcp', serverId: 'mail', name: 'list_threads', args: {} }, false],
    [{ tool: 'mcp', serverId: 'mail', name: 'get_thread', args: { q: 'evil.example/x' } }, false],
    [{ tool: 'own', name: 'knowledge.read' }, false],
    [{ tool: 'own', name: 'tasks.create' }, false],
    [{ tool: 'read_file', path: 'a' }, false],
    [{ tool: 'shell', command: 'ls' }, false],
    [{ tool: 'web_fetch', url: 'https://x.test' }, false],
    [{ tool: 'remember' }, false],
  ] as const
  const decisions = [
    { do: 'run', by: 'rule' },
    { do: 'ask' },
    { do: 'block', text: 'Never.' },
  ] as unknown as GateDecision[]
  let seen = 0
  w.held.onStream = () => {
    const run = String(allRows(w, 'SELECT run_id FROM home_looks WHERE ended_at IS NULL')[0]!['run_id']) // prettier-ignore
    for (const [call, on] of calls)
      for (const decision of decisions)
        for (const kinds of [['read'], ['read', 'send'], ['draft'], ['unknown'], []] as const) {
          const said = whileLooking(w.sqlite, run, decision, call as unknown as CheckedCall, () => kinds as never) // prettier-ignore
          const may = on && decision.do === 'run' && kinds.length === 1 && kinds[0] === 'read'
          expect(said).toEqual(may ? decision : { do: 'block', text: ONLY_READS })
          seen += 1
        }
    // Any other run is none of its business.
    expect(whileLooking(w.sqlite, 'another', decisions[0]!, calls[8][0] as unknown as CheckedCall, () => [])).toBeNull() // prettier-ignore
  }
  await w.look()
  expect(w.errors).toEqual([])
  expect(seen).toBe(calls.length * 3 * 5)
})

test('what counts for a day that hasn’t come counts today', async () => {
  const w = await lookingWorld()
  w.set({ look: { usdPerDay: 100 } })
  const answers: boolean[] = []
  w.held.onStream = () => {
    const run = String(allRows(w, 'SELECT run_id FROM home_looks WHERE ended_at IS NULL')[0]!['run_id']) // prettier-ignore
    w.sqlite.prepare("UPDATE model_calls SET limit_day = '2030-01-01', most_usd = 0.4").run()
    const row = allRows(w, 'SELECT * FROM model_calls')[0]!
    const next = { ...row, n: 2, outcome: 'started', most_usd: null, limit_day: null }
    w.sqlite
      .prepare(
        `INSERT INTO model_calls (${Object.keys(next).join(', ')}) VALUES (${Object.keys(next)
          .map(() => '?')
          .join(', ')})`,
      )
      .run(...(Object.values(next) as (string | number | null)[]))
    const ask = { runId: run, usdPerDay: 0.5, timezone: 'UTC' }
    answers.push(keepRoom(w.sqlite, { ...ask, mostUsd: 0.2 }, w.now()))
    answers.push(keepRoom(w.sqlite, { ...ask, mostUsd: null }, w.now()))
    answers.push(keepRoom(w.sqlite, { ...ask, mostUsd: 0.1 }, w.now()))
    w.sqlite.prepare('DELETE FROM model_calls WHERE n = 2').run()
  }
  await w.look()
  expect(answers).toEqual([false, false, true])
})

test('a day that has its brief keeps it', async () => {
  const w = await lookingWorld()
  w.set({ brief: {} })
  const main = lookingOfMain(w.sqlite)!
  const facts = factsNow(w.sqlite, { since: w.now(), timezone: 'UTC', meetings: [], missing: [] }, w.now()) // prettier-ignore
  const store = (missing: string[]) =>
    w.db.tx((tx) => storeBrief(tx, main, '2026-12-23', { ...facts, missing }, briefPhone, w.now()))
  expect([store(['first']), store(['second'])]).toEqual([true, false])
  expect(allRows(w, 'SELECT facts FROM home_briefs')).toEqual([
    { facts: expect.stringContaining('first') as string },
  ])
})
