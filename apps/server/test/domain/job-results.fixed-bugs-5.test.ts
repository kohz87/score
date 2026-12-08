// EG.5: 36e09b82 (3.14 review) editor frames are merged with file parts, not used only when there are none.
import fc from 'fast-check'
import { JobResultsSchema } from '@score/contract'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { diffCounts, jobResults } from '../../src/domain/exchanges/results.ts'
import { exchangeHarness, type Harness } from './exchange-harness.ts'

let h: Harness
beforeEach(() => {
  h = exchangeHarness()
})
afterEach(() => h.close())

const results = () => JobResultsSchema.parse({ asOfSeq: 0, ...jobResults(h.db.sqlite, h.job()) })

function filePart(agentId: string, file: { path: string; added: number; removed: number }) {
  const at = h.tick()
  h.db.sqlite
    .prepare(
      `INSERT INTO messages (id, room_id, job_id, author_kind, author_agent_id, "to", parts, refs, streaming, created_at, updated_at)
       VALUES (?, 'team', ?, 'agent', ?, '[]', ?, '[]', 0, ?, ?)`,
    )
    .run(`x${at}`, h.job(), agentId, JSON.stringify([{ kind: 'file', ...file }]), at, at)
}

function editorFrame(agentId: string, runId: string, seq: number, path: string, diff: string) {
  h.db.sqlite
    .prepare(
      'INSERT INTO watch_frames (agent_id, seq, at, run_id, surface, payload, caption) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(agentId, seq, h.tick(), runId, 'editor', JSON.stringify({ path, diff }), 'Edited')
}

test('a file part and editor frames in one job list both; a path a part reports keeps the part numbers', () => {
  h.ask('builder', 'Fix the map.')
  const running = h.start('builder')
  filePart('builder', { path: 'api/events.py', added: 12, removed: 2 })
  // The same path as the part (not counted twice) and a path no part named (added from its diff).
  editorFrame('builder', running.runId, 1, 'api/events.py', '@@ -1 +1,3 @@\n-a\n+b\n+c\n+d')
  editorFrame('builder', running.runId, 2, 'docs/MAP.md', '@@ -1,2 +1,3 @@\n-old\n+new\n+more')
  const [change] = results().items
  expect(change).toMatchObject({ kind: 'change' })
  expect(change!.kind === 'change' && change!.files).toEqual([
    { path: 'api/events.py', added: 12, removed: 2, by: ['builder'] },
    { path: 'docs/MAP.md', added: 2, removed: 1, by: ['builder'] },
  ])
})

test('diffCounts counts changed lines and never the +++ / --- headers', () => {
  const body = fc.array(
    fc.oneof(
      fc
        .string({ maxLength: 10 })
        .map((s) => `+${s.replace(/[\n\r]/g, '')}`)
        .filter((l) => !l.startsWith('+++')),
      fc
        .string({ maxLength: 10 })
        .map((s) => `-${s.replace(/[\n\r]/g, '')}`)
        .filter((l) => !l.startsWith('---')),
      fc.string({ maxLength: 10 }).map((s) => ` ${s.replace(/[\n\r]/g, '')}`),
    ),
    { maxLength: 30 },
  )
  fc.assert(
    fc.property(body, (lines) => {
      const diff = ['--- a/x', '+++ b/x', '@@ -1 +1 @@', ...lines].join('\n')
      expect(diffCounts(diff)).toEqual({
        added: lines.filter((l) => l.startsWith('+')).length,
        removed: lines.filter((l) => l.startsWith('-')).length,
      })
    }),
    { numRuns: 60 },
  )
})
