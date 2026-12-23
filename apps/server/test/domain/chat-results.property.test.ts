import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import {
  chatMade,
  decodeResultsCursor,
  JOBS_LOOKED_AT,
} from '../../src/domain/exchanges/chat-results.ts'
import { createJob } from '../../src/domain/exchanges/store.ts'
import { exchangeHarness, type Harness } from './exchange-harness.ts'

// U18-c: page by page, every job of a chat that made something is met once, whatever happened in which order.

let h: Harness
beforeEach(() => {
  h = exchangeHarness()
})
afterEach(() => h.close())

let seq = 0
function say(jobId: string, parts: unknown[], agentId = 'builder') {
  const at = h.tick()
  const id = `x${++seq}`
  h.db.sqlite
    .prepare(
      `INSERT INTO messages (id, room_id, job_id, author_kind, author_agent_id, "to", parts, refs, streaming, created_at, updated_at)
       VALUES (?, 'team', ?, 'agent', ?, '[]', ?, '[]', 0, ?, ?)`,
    )
    .run(id, jobId, agentId, JSON.stringify(parts), at, at)
  return id
}
const job = (title: string) =>
  createJob(h.db.sqlite, 'team', title, h.tick(), {}, { allowBusy: true }).job.id
const file = (path: string, agentId = 'builder') => ({ kind: 'workspace', agentId, path })

function pages(limit: number) {
  const all: ReturnType<typeof chatMade>['jobs'] = []
  let cursor: string | null = null
  do {
    const page = chatMade(
      h.db.sqlite,
      'team',
      limit,
      cursor === null ? undefined : decodeResultsCursor(cursor, 'team'),
    )
    expect(page.jobs.length).toBeLessThanOrEqual(limit)
    all.push(...page.jobs)
    cursor = page.nextCursor
  } while (cursor !== null)
  return all
}

const event = fc.oneof(
  fc.record({ is: fc.constant('file' as const), job: fc.nat(4), name: fc.nat(3) }),
  fc.record({ is: fc.constant('text' as const), job: fc.nat(4), name: fc.nat(3) }),
)

test('every hand-over is in its own job once, in pages of any size; jobs without a file are left out', () => {
  fc.assert(
    fc.property(
      fc.array(event, { maxLength: 25 }),
      fc.integer({ min: 1, max: 4 }),
      (events, limit) => {
        h.close()
        h = exchangeHarness()
        const jobs = Array.from({ length: 4 }, (_, index) => job(`Job ${index}`))
        jobs.push(h.job())
        const wanted = new Map<string, string[]>()
        const spoke: string[] = []
        for (const one of events) {
          const jobId = jobs[one.job]!
          spoke.unshift(jobId)
          if (one.is === 'text') say(jobId, [{ kind: 'text', text: '"kind":"workspace"' }])
          else {
            const path = `notes/${one.name}.md`
            const id = say(jobId, [file(path)])
            wanted.set(jobId, [...(wanted.get(jobId) ?? []), `draft:${id}:${path}`])
          }
        }
        const got = pages(limit)
        expect(new Set(got.map((one) => one.jobId)).size).toBe(got.length)
        expect(
          new Map(
            got.map((one) => [
              one.jobId,
              one.made.flatMap((made) => ('draftId' in made ? [made.draftId] : [])),
            ]),
          ),
        ).toEqual(wanted)
        // Newest first, by when an agent last wrote in it.
        expect(got.map((one) => one.jobId)).toEqual(
          [...new Set(spoke)].filter((jobId) => wanted.has(jobId)),
        )
      },
    ),
    { numRuns: 40 },
  )
}, 60_000)

test('a step that wrote a file names it, once its edits are gone from Watch too; reads and failures don’t', () => {
  h.ask('builder', 'Build it.')
  const { runId } = h.start('builder')
  const step = h.db.sqlite.prepare(
    "INSERT INTO tool_calls (run_id, seq, tool, preview, status, started_at, ended_at) VALUES (?, ?, ?, ?, ?, '2026-01-01T00:00:00.000Z', ?)",
  )
  const steps: [string, string, string][] = [
    ['write_file', 'a.md', 'ok'],
    ['Edit', '/work/b.md', 'ok'],
    ['read_file', 'read.md', 'ok'],
    ['write_file', 'failed.md', 'error'],
    ['patch', '*** Begin Patch\n*** Add File: c.md', 'ok'],
    ['write_file', 'cut-off-na…', 'ok'],
  ]
  steps.forEach(([tool, preview, status], index) =>
    step.run(runId, index + 1, tool, preview, status, h.tick()),
  )
  h.db.sqlite
    .prepare(
      "INSERT INTO watch_frames (agent_id, seq, at, run_id, surface, payload, caption) VALUES ('builder', 1, ?, ?, 'editor', ?, 'Wrote')",
    )
    .run(h.tick(), runId, JSON.stringify({ path: 'seen.md', diff: '+x' }))
  const paths = pages(8)[0]!.made.map((made) => ('path' in made ? made.path : ''))
  expect(paths.toSorted()).toEqual(['/work/b.md', 'a.md', 'seen.md'])
})

test('a deleted job or message shows nothing, and a file in another agent’s folder is never named', () => {
  const gone = job('Gone')
  say(gone, [file('gone.md')])
  h.db.sqlite.prepare("UPDATE jobs SET deleted_at = 'x' WHERE id = ?").run(gone)
  const kept = job('Kept')
  const removed = say(kept, [file('removed.md')])
  h.db.sqlite.prepare("UPDATE messages SET deleted_at = 'x' WHERE id = ?").run(removed)
  say(kept, [file('theirs.md', 'designer')])
  expect(pages(8)).toEqual([])
})

test('many jobs without a file are passed over in bounded steps', () => {
  const first = job('First')
  say(first, [file('a.md')])
  for (let index = 0; index < JOBS_LOOKED_AT + 5; index++)
    say(job('Talk'), [{ kind: 'text', text: 'x' }])
  const page = chatMade(h.db.sqlite, 'team', 8)
  expect([page.jobs.length, page.nextCursor === null]).toEqual([0, false])
  expect(pages(8).map((one) => one.jobId)).toEqual([first])
})

test('a cursor of another room or a broken one is refused', () => {
  expect(() => decodeResultsCursor('nonsense', 'team')).toThrow(/Reload/)
  const other = Buffer.from(JSON.stringify({ roomId: 'other', at: 'x', id: 'y' })).toString(
    'base64url',
  )
  expect(() => decodeResultsCursor(other, 'team')).toThrow(/Reload/)
})
