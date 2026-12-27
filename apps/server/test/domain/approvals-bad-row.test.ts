import { expect, test, vi } from 'vitest'
import { Troubles } from '../../src/db/row-by-row.ts'
import { sweepExpiredApprovals } from '../../src/domain/approval-expiry.ts'
import { ApprovalOutbox } from '../../src/domain/approval-outbox.ts'
import { fakePort } from '../../src/fake/port.ts'
import { advance, env, installApprovalHarness, intent, now, request } from './approvals-helpers.ts'

// One approval, or one answer, that can't be read keeps none of the others waiting.

installApprovalHarness()

const damage = (table: string, id: string, change: string) =>
  env.db.sqlite.prepare(`UPDATE ${table} SET ${change} WHERE ${id}`).run()
const states = () =>
  env.db.sqlite
    .prepare('SELECT state FROM approval_deliveries ORDER BY rowid')
    .all()
    .map((row) => row['state'])

test.each([
  ['the answer', 'approval_deliveries', 'approval_id', "created_at = 'x'"],
  ['its approval', 'approvals', 'id', "choices = '{'"],
])(
  '%s can’t be read: the others are delivered, and it is told once',
  async (_, table, key, change) => {
    const ids = [await request('one'), await request('two'), await request('three')]
    for (const id of ids) await intent(id)
    damage(table, `${key} = '${ids[0]}'`, change)
    const port = fakePort(env.db, () => null)
    const deliver = vi.spyOn(port, 'deliverDecision').mockResolvedValue('applied')
    const said: unknown[] = []
    const outbox = new ApprovalOutbox({
      ...{ db: env.db, ingest: env.ingest, port, clock: () => now },
      onError: (error) => said.push(error),
    })
    for (let n = 0; n < 3; n++) {
      await outbox.runOnce()
      await outbox.sweep()
    }
    expect(states()).toEqual(['intent', 'applied', 'applied'])
    expect([deliver.mock.calls.length, said.length]).toEqual([2, 1])
    await outbox.stop()
  },
)

test('an approval that can’t be read expires no other later, and writes nothing at each sweep', async () => {
  const expiresAt = new Date(now + 1000).toISOString()
  const ids = [await request('one', { expiresAt }), await request('two', { expiresAt })]
  damage('approvals', `id = '${ids[0]}'`, "choices = '{'")
  advance(1000)
  const said: unknown[] = []
  const troubles = new Troubles((error) => said.push(error))
  const submit = vi.spyOn(env.ingest, 'submit')
  for (let n = 0; n < 3; n++) await sweepExpiredApprovals(env.db, env.ingest, () => now, troubles)
  const closed = env.db.sqlite.prepare('SELECT closed_reason FROM approvals ORDER BY rowid').all()
  expect(closed.map((row) => row['closed_reason'])).toEqual([null, 'expired'])
  expect([submit.mock.calls.length, said.length]).toEqual([1, 1])
})
