import { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vitest'
import { computeTrend } from '../../src/domain/reports-trend.ts'
import type { RunSpend } from '../../src/domain/run-spend.ts'

const now = Date.parse('2026-03-10T12:00:00Z')

test('30 local days with runs counted on the viewer day and unknown spend as null', () => {
  const trend = computeTrend({
    now,
    tz: 'America/New_York',
    runs: [
      { agentId: 'a', startedAt: '2026-03-10T03:00:00Z', endedAt: null }, // 23:00 on the 9th, local
      { agentId: 'a', startedAt: '2026-03-10T10:00:00Z', endedAt: null },
      { agentId: 'b', startedAt: '2026-03-10T11:00:00Z', endedAt: null },
    ],
  })
  expect(trend).toHaveLength(30)
  expect(trend.at(-1)).toEqual({ date: '2026-03-10', runs: 2, spendUsd: null })
  expect(trend.at(-2)).toEqual({ date: '2026-03-09', runs: 1, spendUsd: null })
  expect(trend[0]!.date).toBe('2026-02-09')
})

test('daily spend is each day share of the cost snapshots, summed over agents', () => {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(`CREATE TABLE session_cost_snapshots (profile TEXT, session_id TEXT, hour INTEGER, observed_at INTEGER,
    cost_usd REAL, estimated INTEGER, PRIMARY KEY (profile, session_id, hour))`)
  const insert = sqlite.prepare('INSERT INTO session_cost_snapshots VALUES (?, ?, ?, ?, ?, 0)')
  const at = (iso: string) => Date.parse(iso)
  insert.run('a', 's1', 1, at('2026-03-09T12:00:00Z'), 1)
  insert.run('a', 's1', 2, at('2026-03-10T08:00:00Z'), 3.5)
  const trend = computeTrend({
    now,
    tz: 'UTC',
    runs: [],
    sqlite,
    costs: {
      a: [
        { sessionId: 's1', startedAt: at('2026-03-09T10:00:00Z'), costUsd: 3.5, estimated: false },
      ],
    },
  })
  expect(trend.at(-1)!.spendUsd).toBe(2.5)
  expect(trend.at(-2)!.spendUsd).toBe(1)
  // Before the session existed: no spend.
  expect(trend.at(-3)!.spendUsd).toBe(0)
  sqlite.close()
})

test('an agent whose costs could not be read makes every day unknown, never a partial sum', () => {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(`CREATE TABLE session_cost_snapshots (profile TEXT, session_id TEXT, hour INTEGER, observed_at INTEGER,
    cost_usd REAL, estimated INTEGER, PRIMARY KEY (profile, session_id, hour))`)
  const common = { now, tz: 'UTC', runs: [], sqlite }
  // Nothing readable at all: unknown, not $0.
  expect(computeTrend({ ...common, costs: {}, agentIds: ['a', 'b'] }).at(-1)!.spendUsd).toBeNull()
  // Only a is readable: b is missing, so the total is unknown, not a's share.
  const partial = computeTrend({ ...common, costs: { a: [] }, agentIds: ['a', 'b'] })
  expect(partial.every((day) => day.spendUsd === null)).toBe(true)
  // Everyone readable with no sessions is a real zero.
  expect(
    computeTrend({ ...common, costs: { a: [], b: [] }, agentIds: ['a', 'b'] }).at(-1)!.spendUsd,
  ).toBe(0)
  sqlite.close()
})

test('what apps asked counts in its day, by the rule of a run', () => {
  const asked = (knownUsd: number, unknownRuns: number): RunSpend[] => [
    { agentId: 'app', knownUsd, unknownRuns, openRuns: 0, basis: 'reported' },
  ]
  const trend = computeTrend({
    ...{ now, tz: 'UTC', runs: [] },
    ownSpend: () => [],
    appSpend: (day) =>
      day === '2026-03-10' ? asked(0.5, 0) : day === '2026-03-09' ? asked(0.25, 2) : [],
  })
  const without = computeTrend({ now, tz: 'UTC', runs: [], ownSpend: () => [] })
  // Hermes gave no costs here, which is one of the unknown ones.
  expect(trend.at(-1)).toEqual({ ...without.at(-1), spendUsd: 0.5, spendUnknownRuns: 1 })
  expect(trend.at(-2)).toEqual({ ...without.at(-2), spendUsd: 0.25, spendUnknownRuns: 3 })
  expect(trend.slice(0, -2)).toEqual(without.slice(0, -2))
})
