import { expect, test, vi } from 'vitest'
import { readApprovalRow, readDelivery } from '../../src/domain/approval-store.ts'
import {
  advance,
  cookie,
  decide,
  deliver,
  env,
  installApprovalHarness,
  intent,
  now,
  outbox,
  request,
  signalChoice,
  view,
} from './approvals-helpers.ts'

installApprovalHarness()

test('cursor paging uses descending stable ties, visible rows, phase filter, and event watermark', async () => {
  for (let i = 0; i < 55; i++) await request(`id-${String(i).padStart(2, '0')}`)
  await signalChoice('id-54', 'deny')
  const first = (await env.app.inject('/api/approvals?status=all&agent=builder')).json()
  expect(first.items).toHaveLength(50)
  expect(first.items[0].id).toBe('id-54')
  const second = (
    await env.app.inject(`/api/approvals?status=all&cursor=${first.nextCursor}`)
  ).json()
  expect(second.items).toHaveLength(5)
  expect(
    new Set([...first.items, ...second.items].map((item: { id: string }) => item.id)).size,
  ).toBe(55)
  expect(second.nextCursor).toBeNull()
  expect(first.asOfSeq).toBe(env.db.sqlite.prepare('SELECT max(seq) AS seq FROM events').get()?.seq)
  expect((await env.app.inject('/api/approvals?cursor=bad')).statusCode).toBe(400)
  expect((await env.app.inject('/api/approvals?status=invalid')).statusCode).toBe(400)
})

test('conflicting signal after applied refines the same way as signal before applied', async () => {
  const id = await request()
  await intent(id)
  await outbox.runOnce()
  await signalChoice(id, 'deny')
  expect(view(id)).toMatchObject({
    delivery: 'unknown',
    decision: { choice: 'deny', by: 'elsewhere' },
    status: 'denied',
  })
  expect(readDelivery(env.db.sqlite, id)?.maybe_applied).toBe(1)
})

test('intent, delivering, and applied events each commit with their delivery projection', async () => {
  const id = await request()
  const posted = await decide(id)
  expect(posted.statusCode).toBe(202)
  deliver.mockImplementationOnce(async () => {
    expect(readDelivery(env.db.sqlite, id)?.state).toBe('delivering')
    const data = JSON.parse(
      String(
        env.db.sqlite
          .prepare(
            `SELECT data FROM events WHERE type = 'approval.updated' ORDER BY seq DESC LIMIT 1`,
          )
          .get()!.data,
      ),
    )
    expect(data.delivery).toBe('delivering')
    expect(data.decision).toBeNull()
    return 'applied'
  })
  await outbox.runOnce()
  const updates = env.db.sqlite
    .prepare(`SELECT data FROM events WHERE type = 'approval.updated' ORDER BY seq`)
    .all()
    .map((row) => JSON.parse(String(row.data)))
  expect(updates.map((row) => row.delivery)).toEqual(['intent', 'delivering', 'applied'])
  expect(updates.at(-1).decision.by).toBe('you')
})

test('gate #12 keyed approval retry returns the original 202 and body, different body conflicts', async () => {
  const id = await request('receipt-approval')
  const headers = { cookie, 'x-score-client': 'web', 'idempotency-key': 'decision-retry' }
  const [first, concurrent] = await Promise.all([
    decide(id, 'once', headers),
    decide(id, 'once', headers),
  ])
  expect(first.statusCode).toBe(202)
  expect(concurrent.statusCode).toBe(202)
  expect(concurrent.json()).toEqual(first.json())
  expect((await decide(id, 'once', headers)).json()).toEqual(first.json())
  const conflict = await decide(id, 'deny', headers)
  expect(conflict.statusCode).toBe(409)
  expect(conflict.json().error.code).toBe('idempotency_conflict')
  expect(
    env.db.sqlite
      .prepare("SELECT count(*) AS n FROM ingest_keys WHERE source = 'approval-decision'")
      .get()?.n,
  ).toBe(1)
  expect(env.db.sqlite.prepare('SELECT count(*) AS n FROM approval_deliveries').get()?.n).toBe(1)
})

test('gate #13 idle delivery sweeps and startup do not allocate observation keys', async () => {
  const before = env.db.sqlite.prepare('SELECT count(*) AS n FROM ingest_keys').get()?.n
  await outbox.start()
  for (let i = 0; i < 20; i++) await outbox.sweep()
  await outbox.runOnce()
  expect(env.db.sqlite.prepare('SELECT count(*) AS n FROM ingest_keys').get()?.n).toBe(before)
  const id = await request('future-delivery')
  await intent(id)
  const withIntent = env.db.sqlite.prepare('SELECT count(*) AS n FROM ingest_keys').get()?.n
  await outbox.sweep()
  expect(env.db.sqlite.prepare('SELECT count(*) AS n FROM ingest_keys').get()?.n).toBe(withIntent)
})

test('gate #13 expiry sweep reads first and records only due changes', async () => {
  const { sweepExpiredApprovals } = await import('../../src/domain/approval-expiry.ts')
  const submit = vi.spyOn(env.ingest, 'submit')
  await sweepExpiredApprovals(env.db, env.ingest, () => now)
  expect(submit).not.toHaveBeenCalled()
  const id = await request('expires-later', { expiresAt: new Date(now + 1000).toISOString() })
  submit.mockClear()
  await sweepExpiredApprovals(env.db, env.ingest, () => now)
  expect(submit).not.toHaveBeenCalled()
  advance(1000)
  await sweepExpiredApprovals(env.db, env.ingest, () => now)
  expect(submit).toHaveBeenCalledOnce()
  expect(readApprovalRow(env.db.sqlite, id)?.closed_reason).toBe('expired')
  await sweepExpiredApprovals(env.db, env.ingest, () => now)
  expect(submit).toHaveBeenCalledOnce()
  submit.mockRestore()
})
