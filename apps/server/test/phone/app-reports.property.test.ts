import { AppReportSchema, ReportsSchema, type AppReport, type Reports } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { addDays, startOfDay, todayKey } from '../../src/domain/reports-time.ts'
import { insertRow } from '../db-helpers.ts'
import type { Joined } from '../score/join-helpers.ts'
import { linkPhone, withDoor } from './door-helpers.ts'

// Decision 235: the phone's Reports are the web's, whatever is stored. Nothing is added up a second time in another way, what isn't
// known is said, and no field leaves that isn't in the shape.

const HOUR = 60 * 60_000
const ZONES = ['UTC', 'Asia/Singapore', 'America/New_York', 'Pacific/Kiritimati', 'Asia/Kathmandu']
const Cost = fc.oneof(
  fc.constant(null),
  fc.record({ usd: fc.integer({ min: 0, max: 3_000_000 }).map((n) => n / 1_000_000), kind: fc.constantFrom('reported', 'estimated') }), // prettier-ignore
)
const Tokens = fc.option(fc.tuple(fc.nat(500_000), fc.nat(20_000)))
const Run = fc.record({
  ...{ hoursAgo: fc.oneof(fc.nat(20), fc.nat(29 * 24)), cost: Cost, tokens: Tokens },
  agent: fc.constantFrom('helper', 'lead', 'coder'),
  status: fc.constantFrom('completed', 'completed', 'failed', 'running'),
})
type MadeRun = ReturnType<typeof Run.generate>['value']
type Row = Reports['byAgent'][number]

function put({ server: { db } }: Joined, runs: MadeRun[], now: number) {
  db.tx((sqlite) => {
    sqlite.exec("DELETE FROM model_calls WHERE run_id LIKE 'mu-%'; DELETE FROM runs WHERE id LIKE 'mu-%'") // prettier-ignore
    runs.forEach(({ hoursAgo, cost, tokens, agent, status }, n) => {
      const at = new Date(now - hoursAgo * HOUR).toISOString()
      const coding = agent === 'coder'
      insertRow(sqlite, 'runs', {
        ...{
          id: `mu-${n}`,
          profile: agent,
          origin: 'score',
          status,
          started_at: at,
          updated_at: at,
        },
        ...{ ended_at: status === 'running' ? null : at, runtime: coding ? 'codex' : 'score' },
        ...{ cost_usd: coding ? null : (cost?.usd ?? null), cost_kind: coding || !cost ? 'unknown' : cost.kind }, // prettier-ignore
        ...(coding && tokens ? { input_tokens: tokens[0], output_tokens: tokens[1] } : {}),
      })
      if (!coding)
        insertRow(sqlite, 'model_calls', {
          ...{
            run_id: `mu-${n}`,
            n: 1,
            purpose: 'turn',
            provider_id: 'p',
            model: 'm',
            started_at: at,
          },
          ...{
            outcome: 'ok',
            input_tokens: tokens?.[0] ?? null,
            output_tokens: tokens?.[1] ?? null,
          },
        })
    })
  })
}
const sum = (all: readonly number[]) => all.reduce((total, one) => total + one, 0)

test('for any runs, range and time zone the phone’s figures are those of the web’s Reports', async () => {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  score.server.db.sqlite.exec(
    `INSERT INTO coding_agents (id, name, runtime, workspace, permission, color, shape, created_at)
     VALUES ('coder', 'Coder', 'codex', '/tmp', 'read-only', '#4F6BED', 'hexagon', '2026-03-01T00:00:00.000Z')`,
  )
  const met = { unknown: 0, open: 0, coding: 0, hours: 0, tokens: 0 }
  await fc.assert(
    fc.asyncProperty(
      fc.array(Run, { maxLength: 14 }),
      fc.constantFrom('today', '7d', '4w'),
      fc.constantFrom(...ZONES),
      async (runs, range, tz) => {
        put(score, runs, Date.now())
        const today = todayKey(Date.now(), tz)
        const from = addDays(today, range === 'today' ? 0 : range === '7d' ? -6 : -27)
        const url = `/api/reports?tz=${encodeURIComponent(tz)}&range=${range === '4w' ? `custom&from=${from}&to=${today}` : range}` // prettier-ignore
        // The example team works at the same time, so the page is asked before and after.
        let web: Reports
        let phoneSays: AppReport
        for (;;) {
          const before = JSON.stringify(await score.api('GET', url))
          const json = await phone.good(
            'GET',
            `/reports?range=${range}&tz=${encodeURIComponent(tz)}`,
          )
          phoneSays = AppReportSchema.parse(json)
          // Nothing beside the shape.
          expect(json).toEqual(phoneSays)
          if (JSON.stringify(await score.api('GET', url)) !== before) continue
          web = ReportsSchema.parse(JSON.parse(before))
          break
        }
        const { totals } = web
        expect(phoneSays.billed).toMatchObject({
          ...{ usd: totals.spendUsd, estimated: totals.spendEstimated ?? false },
          ...{ unknownRuns: totals.spendUnknownRuns ?? 0, openRuns: totals.spendOpenRuns ?? 0 },
        })
        met.unknown += Number(phoneSays.billed.unknownRuns > 0)
        met.open += Number(phoneSays.billed.openRuns > 0)
        // Coding agents: the same gauge, and in no amount that was billed.
        expect(phoneSays.coding?.usd ?? null).toBe(web.codingAgents?.usd ?? null)
        expect(phoneSays.coding === null).toBe(web.codingAgents === undefined)
        met.coding += Number(phoneSays.coding !== null)
        for (const row of web.byAgent) {
          const mine = phoneSays.agents.find(({ id }) => id === row.agentId)
          if (!mine) {
            const nothing: Partial<Row> = { finished: 0, runs: 0 }
            expect(row).toMatchObject(nothing)
            expect([row.spendUsd ?? 0, row.spendUnknownRuns ?? 0]).toEqual([0, 0])
            continue
          }
          expect(mine.finished).toBe(row.finished)
          if (mine.spend) expect([mine.spend.usd, mine.spend.unknownRuns, mine.spend.openRuns]).toEqual([row.spendUsd, row.spendUnknownRuns ?? 0, row.spendOpenRuns ?? 0]) // prettier-ignore
          else expect([row.agentId, row.spendUsd ?? 0, row.spendUnknownRuns ?? 0]).toEqual(['coder', 0, 0]) // prettier-ignore
        }
        // The bars.
        const { bars } = phoneSays
        const known = bars.flatMap(({ usd }) => (usd === null ? [] : [usd]))
        if (range === 'today') {
          met.hours += Number(bars.length > 0)
          if (bars.length) expect(sum(known)).toBeCloseTo(totals.spendUsd!, 5)
        } else {
          const days = web.trend.filter(({ date }) => date >= from)
          expect(bars).toHaveLength(range === '7d' ? 7 : 4)
          expect(sum(known)).toBeCloseTo(sum(days.map(({ spendUsd }) => spendUsd ?? 0)), 6)
          const gaps = days.some((day) => day.spendUnknownRuns || day.spendOpenRuns || (day.spendUsd === null && day.runs > 0)) // prettier-ignore
          expect(bars.some(({ some, usd }) => some || usd === null)).toBe(gaps || days.some(({ spendUsd }, n) => spendUsd === null && (range === '7d' || bars[Math.floor(n / 7)]!.usd === null))) // prettier-ignore
        }
        // Tokens: of these runs exactly; the example team's calls come on top.
        const since = startOfDay(from, tz)
        const billed = [...runs.entries()].filter(([n, { agent }]) => agent !== 'coder' && startedAt(score, n) >= since) // prettier-ignore
        const read = sum(billed.map(([, { tokens }]) => tokens?.[0] ?? 0))
        if (billed.some(([, { tokens }]) => tokens)) {
          met.tokens += 1
          expect(phoneSays.tokens!.read).toBeGreaterThanOrEqual(read)
          if (billed.some(([, { tokens }]) => !tokens)) expect(phoneSays.tokens!.some).toBe(true)
        }
      },
    ),
    { numRuns: 60 },
  )
  expect(Math.min(...Object.values(met)), JSON.stringify(met)).toBeGreaterThan(0)
}, 180_000)

const startedAt = ({ server: { db } }: Joined, n: number) =>
  Date.parse(String(db.sqlite.prepare('SELECT started_at AS at FROM runs WHERE id = ?').get(`mu-${n}`)!['at'])) // prettier-ignore

test('a range or a time zone that isn’t one is refused', async () => {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  for (const query of [
    '',
    '?range=7d',
    '?range=30d&tz=UTC',
    '?range=7d&tz=Nowhere/Land',
    '?range=7d&tz=UTC&from=2026-01-01',
  ])
    expect((await phone.ask('GET', `/reports${query}`)).status, query).toBe(400)
})
