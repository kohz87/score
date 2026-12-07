import { RunSummarySchema } from '@score/contract'
import { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vitest'
import { ScoreDb } from '../../src/db/index.ts'
import { guardedUpsert, type Lifecycle } from '../../src/hub/index.ts'
import { runLifecycle } from '../../src/hermes/live/translate-runs.ts'
import { lifecycle as toolLifecycle } from '../../src/hermes/bridge/translate-schemas.ts'

// Every lifecycle used by a guarded upsert, with its complete state list (finite domain: every pair is checked).
const runStates = RunSummarySchema.shape.status.options
const toolStates = ['running', 'ok', 'error', 'blocked'] as const

const machines: [string, Lifecycle<string>, readonly string[]][] = [
  ['run', runLifecycle as Lifecycle<string>, runStates],
  ['tool', toolLifecycle as Lifecycle<string>, toolStates],
]

for (const [name, machine, states] of machines) {
  test(`${name} lifecycle: reflexive, terminal states are absorbing, transitions are a partial order`, () => {
    const allow = (a: string, b: string) => machine.canTransition(a, b)
    for (const a of states) {
      expect(allow(a, a), `${a} -> ${a}`).toBe(true)
      for (const b of states) {
        if (machine.isTerminal(a) && a !== b) expect(allow(a, b), `${a} -> ${b}`).toBe(false)
        // Two different states allow each other only for a run's approval pause (running <-> waiting_for_approval).
        const pause = name === 'run' && [a, b].sort().join() === 'running,waiting_for_approval'
        if (a !== b) expect(allow(a, b) && allow(b, a), `${a} <-> ${b}`).toBe(pause)
        for (const c of states) {
          // Transitive: a path of allowed steps is allowed as one step.
          if (allow(a, b) && allow(b, c)) expect(allow(a, c), `${a} -> ${b} -> ${c}`).toBe(true)
        }
      }
    }
    // Nothing re-enters the first state of the order once left (queued for runs, running for tools).
    expect(states.filter((s) => s !== states[0] && allow(s, states[0]!))).toEqual([])
    expect(states.some((s) => machine.isTerminal(s))).toBe(true)
    expect(states.some((s) => !machine.isTerminal(s))).toBe(true)
  })

  test(`${name} lifecycle: parseState accepts exactly its states`, () => {
    for (const state of states) expect(machine.parseState(state)).toBe(state)
    for (const other of ['', 'RUNNING', 'unknown', 'done']) {
      if (!states.includes(other)) expect(() => machine.parseState(other)).toThrow()
    }
  })

  test(`${name} guardedUpsert: for every pair of states a stored terminal state never changes and no state goes backwards`, () => {
    for (const from of states) {
      for (const to of states) {
        const db = new ScoreDb(new DatabaseSync(':memory:'))
        db.sqlite.exec(
          'CREATE TABLE t (id TEXT PRIMARY KEY, state TEXT NOT NULL, note TEXT) STRICT',
        )
        const write = (state: string, note: string) =>
          db.tx((sqlite) =>
            guardedUpsert(sqlite, {
              table: 't',
              key: { id: 'a' },
              stateColumn: 'state',
              lifecycle: machine,
              values: { state, note },
            }),
          )
        expect(write(from, 'first')).toBe('applied')
        const result = write(to, 'second')
        const row = db.sqlite.prepare('SELECT state, note FROM t').get() as {
          state: string
          note: string
        }
        if (machine.canTransition(from, to) && !machine.isTerminal(from)) {
          expect(result, `${from} -> ${to}`).toBe('applied')
          expect(row.state).toBe(to)
        } else if (from === to && machine.isTerminal(from)) {
          // A repeated terminal write is refused unless refreshTerminal is set: the stored row stays as it was.
          expect(result).toBe('ignored_terminal')
          expect(row).toEqual({ state: from, note: 'first' })
        } else {
          expect(result, `${from} -> ${to}`).toMatch(/^ignored_(terminal|regression)$/)
          expect(row).toEqual({ state: from, note: 'first' })
        }
        db.close()
      }
    }
  })
}

test('a guarded upsert with refreshTerminal rewrites a terminal row only with the same terminal state', () => {
  for (const [, machine, states] of machines) {
    for (const from of states.filter((s) => machine.isTerminal(s))) {
      for (const to of states) {
        const db = new ScoreDb(new DatabaseSync(':memory:'))
        db.sqlite.exec(
          'CREATE TABLE t (id TEXT PRIMARY KEY, state TEXT NOT NULL, note TEXT) STRICT',
        )
        const write = (state: string, note: string) =>
          db.tx((sqlite) =>
            guardedUpsert(sqlite, {
              table: 't',
              key: { id: 'a' },
              stateColumn: 'state',
              lifecycle: machine,
              values: { state, note },
              refreshTerminal: true,
            }),
          )
        write(from, 'first')
        write(to, 'second')
        const row = db.sqlite.prepare('SELECT state FROM t').get() as { state: string }
        expect(row.state, `${from} -> ${to}`).toBe(from)
        db.close()
      }
    }
  }
})
