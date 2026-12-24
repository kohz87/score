import { expect, test } from 'vitest'
import { signWebhook } from '../../src/domain/triggers/signature.ts'
import { rowsOf, start, stop, until, type Joined } from './join-helpers.ts'
import { addWorker, waitingCard } from './tools-join-helpers.ts'

// RT.U3-18, as it was seen on 24 December: an app's first call asked for an approval, Score was restarted, and the app's next
// call stood behind it for good. A whole server in fake mode, stopped and started.

const turnsOf = (joined: Joined, jobId: string) =>
  rowsOf(
    joined,
    `SELECT t.message_id, t.run_id, t.state, r.status, r.started_at, r.ended_at FROM message_runs t
     LEFT JOIN runs r ON r.id = t.run_id WHERE t.job_id = ? ORDER BY t.rowid`,
    jobId,
  )
const jobOf = (joined: Joined, ref: string) =>
  rowsOf(joined, "SELECT * FROM jobs WHERE json_extract(source, '$.ref') = ?", ref)[0]
const ended = (joined: Joined, jobId: string, turn: number) =>
  until(() => {
    const row = turnsOf(joined, jobId)[turn]
    return row && !['pending', 'active'].includes(String(row['state'])) ? row : null
  })

test('after a restart cut off a call that asked, the app’s next call starts; Try again waits its turn', async () => {
  const first = await start()
  const { id: agentId } = await addWorker(first)
  const { trigger, secret } = await first.api<{ trigger: { id: string }; secret: string }>(
    'POST',
    '/api/triggers',
    {
      ...{ name: 'Questions', app: 'Portal', mapping: { ref: 'id' }, template: 'Do {{ask}}' },
      ...{ reportBack: { mode: 'off' }, agentId },
    },
  )
  const call = async (joined: Joined, id: string, ask: string) => {
    const at = Math.floor(Date.now() / 1000)
    const payload = JSON.stringify({ id, ask })
    const answer = await joined.server.app.inject({
      ...{ method: 'POST', url: `/hooks/${trigger.id}`, payload },
      headers: {
        ...{ 'content-type': 'application/json', 'webhook-id': id, 'webhook-timestamp': `${at}` },
        'webhook-signature': signWebhook(secret, id, at, payload),
      },
    })
    return answer.statusCode
  }
  expect(await call(first, 'A', '[fake:dangerous]')).toBe(200)
  const a = String(jobOf(first, 'A')!['id'])
  const runId = await until(() => turnsOf(first, a)[0]?.['run_id'] as string | null)
  const card = await waitingCard(first, runId)
  expect(await call(first, 'B', '[fake:dangerous]')).toBe(202)
  expect(await call(first, 'C', 'Hello')).toBe(202)
  // While it asks it holds its line, and the bell can say on which card the others wait.
  const roomId = String(jobOf(first, 'A')!['room_id'])
  expect(await first.api('GET', `/api/rooms/${roomId}/queue`)).toMatchObject({
    items: [{ source: { app: 'Portal', ref: 'B' } }, { source: { app: 'Portal', ref: 'C' } }],
    heldBy: [card['id']],
  })

  await stop(first)
  const again = await start(first.home)
  expect(await ended(again, a, 0)).toMatchObject({ status: 'interrupted' })
  // The next call is at work, and the first is still open, where it was.
  const b = String((await until(() => jobOf(again, 'B')))['id'])
  const asks = await waitingCard(
    again,
    await until(() => turnsOf(again, b)[0]?.['run_id'] as string | null),
  )
  expect(jobOf(again, 'A')).toMatchObject({ state: 'waiting_on_you', closed_at: null })
  expect(turnsOf(again, a)).toHaveLength(1)
  expect(jobOf(again, 'C')).toBeUndefined()

  // Try again, while the later call asks: queued, and begun only once that one's turn is over.
  const reply = String(turnsOf(again, a)[0]!['message_id'])
  await again.api('POST', `/api/rooms/${roomId}/messages/${reply}/retry`, {})
  await again.server.ingest.drain()
  expect(turnsOf(again, a)[1]).toMatchObject({ state: 'pending', run_id: null })
  await again.request('POST', `/api/approvals/${String(asks['id'])}/decision`, { choice: 'deny' })
  const over = await ended(again, b, 0)
  const second = await until(() => {
    const row = turnsOf(again, a)[1]
    return row?.['run_id'] ? row : null
  })
  expect(String(second['started_at']) >= String(over['ended_at'])).toBe(true)
  // Now that one holds the line again: the third call waits until both have ended.
  const retried = await waitingCard(again, String(second['run_id']))
  await again.api('POST', `/api/jobs/${b}/end`, {})
  await again.server.ingest.drain()
  expect(jobOf(again, 'C')).toBeUndefined()
  await again.request('POST', `/api/approvals/${String(retried['id'])}/decision`, { choice: 'deny' }) // prettier-ignore
  await ended(again, a, 1)
  await again.api('POST', `/api/jobs/${a}/end`, {})
  await until(() => jobOf(again, 'C'))
}, 40_000)
