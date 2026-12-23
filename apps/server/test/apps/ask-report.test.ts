import { expect, test } from 'vitest'
import { appSpendInWindow } from '../../src/apps/ask-report.ts'
import { DAY } from './helpers.ts'
import { askDesk, HANGS, MODEL, says, settled } from './ask-helpers.ts'

test('Usage gets one row for each app, and a cost that isn’t known is counted beside the amount', async () => {
  const server = askDesk(
    (_, n) => [says('1'), says('2', null), says('3'), HANGS, says('5')][n - 1]!,
  )
  const [costs, other] = [await server.asking(), await server.asking()]
  await server.apps.change(costs, { name: 'cost dashboard' })
  for (let i = 0; i < 2; i++) await server.ask(costs)
  await server.apps.change(costs, { model: { ...MODEL, model: 'unpriced' } })
  await server.ask(costs)
  const open = server.ask(costs)
  server.clock.now += DAY
  await server.ask(other)
  await settled()
  const spend = (...days: string[]) =>
    server.db.read((sqlite) => appSpendInWindow(sqlite, { days }))
  const costRow = {
    ...{ appId: costs, name: 'App: cost dashboard', calls: 4, knownTokens: 240 },
    ...{ knownUsd: 0.14, unknownCalls: 2, openCalls: 1 },
  }
  const otherRow = {
    ...{ appId: other, name: 'App: costs 2', calls: 1, knownTokens: 120 },
    ...{ knownUsd: 0.14, unknownCalls: 0, openCalls: 0 },
  }
  expect(spend('2026-12-23')).toEqual([costRow])
  expect(spend('2026-12-23', '2026-12-24')).toEqual([otherRow, costRow])
  expect(spend('2026-12-25')).toEqual([])
  expect(spend()).toEqual([])
  // What an app cost stays known when the app is gone for good.
  await server.apps.remove(other)
  server.db.sqlite.prepare('DELETE FROM apps WHERE id = ?').run(other)
  expect(spend('2026-12-24')).toEqual([{ ...otherRow, name: 'App: deleted' }])
  await server.asker.close()
  await open
})
