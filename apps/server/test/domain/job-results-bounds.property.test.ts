import { JobResultsSchema } from '@score/contract'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { RESULT_TURNS } from '../../src/domain/exchanges/result-reads.ts'
import { jobResults } from '../../src/domain/exchanges/results.ts'
import { jobWorkbench } from '../../src/domain/exchanges/workbench.ts'
import { AGENTS, exchangeHarness, type Harness } from './exchange-harness.ts'

// NT-8: an open Results panel reads a bounded part of its job. Before, it parsed every agent message and every frame.

let h: Harness
beforeEach(() => {
  h = exchangeHarness()
})
afterEach(() => h.close())
const results = () => JobResultsSchema.parse({ asOfSeq: 0, ...jobResults(h.db.sqlite, h.job()) })

let seq = 0
function say(agentId: string, parts: unknown[]) {
  const at = h.tick()
  h.db.sqlite
    .prepare(
      `INSERT INTO messages (id, room_id, job_id, author_kind, author_agent_id, "to", parts, refs, streaming, created_at, updated_at)
       VALUES (?, 'team', ?, 'agent', ?, '[]', ?, '[]', 0, ?, ?)`,
    )
    .run(`x${++seq}`, h.job(), agentId, JSON.stringify(parts), at, at)
}
function frame(agentId: string, runId: string, surface: string, payload: unknown): number {
  h.db.sqlite
    .prepare(
      'INSERT INTO watch_frames (agent_id, seq, at, run_id, surface, payload, caption) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(agentId, ++seq, h.tick(), runId, surface, JSON.stringify(payload), 'Did it')
  return seq
}

const agent = fc.constantFrom(...AGENTS)
const event = fc.oneof(
  fc.record({ is: fc.constant('text' as const), agent }),
  fc.record({ is: fc.constant('file' as const), agent, at: fc.nat(3), added: fc.nat(9) }),
  fc.record({ is: fc.constant('document' as const), agent }),
  fc.record({ is: fc.constant('workspace' as const), agent }),
  fc.record({ is: fc.constant('terminal' as const), agent }),
  fc.record({ is: fc.constant('page' as const), agent, clean: fc.boolean() }),
)

test('NT-8: every file, draft, preview and screen of a job is found, whatever is between them', () => {
  fc.assert(
    fc.property(fc.array(event, { maxLength: 40 }), (events) => {
      h.close()
      h = exchangeHarness()
      const files = new Map<string, number>()
      const screens = new Map<string, number>()
      let preview: string | undefined
      let drafts = 0
      const runs = new Map<string, string>()
      for (const id of AGENTS) {
        h.ask(id, 'Go.')
        runs.set(id, h.start(id).runId)
      }
      for (const one of events) {
        const run = runs.get(one.agent)!
        if (one.is === 'text')
          say(one.agent, [{ kind: 'text', text: 'It says "kind":"file" here.' }])
        if (one.is === 'file') {
          const path = `src/${one.at}.ts`
          say(one.agent, [
            { kind: 'text', text: 'Done.' },
            { kind: 'file', path, added: one.added, removed: 0 },
          ])
          files.set(path, (files.get(path) ?? 0) + one.added)
        }
        if (one.is === 'document' || one.is === 'workspace') drafts++
        if (one.is === 'document')
          say(one.agent, [
            {
              kind: 'document',
              mediaId: 'a'.repeat(64),
              name: 'a.pdf',
              contentType: 'application/pdf',
              size: 1,
            },
          ])
        if (one.is === 'workspace')
          say(one.agent, [{ kind: 'workspace', agentId: one.agent, path: 'notes/a.md' }])
        if (one.is === 'terminal') screens.set(one.agent, frame(one.agent, run, 'terminal', {}))
        if (one.is === 'page') {
          const at = frame(
            one.agent,
            run,
            'browser',
            one.clean ? { url: 'http://a.example' } : { url: 1 },
          )
          screens.set(one.agent, at)
          if (one.clean) preview = `preview:${one.agent}:${at}`
        }
      }
      const { items, screens: shown } = results()
      const change = items.find((item) => item.kind === 'change')
      expect(new Map(change?.files.map((file) => [file.path, file.added]))).toEqual(files)
      expect(items.filter((item) => item.kind === 'draft')).toHaveLength(drafts)
      expect(new Map(shown.map((screen) => [screen.agentId, screen.seq]))).toEqual(screens)
      // Twenty broken pages in a row are not looked past.
      const broken = events.filter((one) => one.is === 'page' && !one.clean).length
      if (broken < 20) expect(items.find((item) => item.kind === 'preview')?.id).toBe(preview)
    }),
    { numRuns: 40 },
  )
}, 60_000)

test('NT-8: a message without a result is not read, and of the turns only the newest are', () => {
  h.ask('builder', 'Build it.')
  const { runId } = h.start('builder')
  frame('builder', runId, 'editor', { path: 'src/old.ts', diff: '+old', language: null })
  say('builder', [{ kind: 'file', path: 'src/kept.ts', added: 2, removed: 1 }])
  // Reading it would throw: no part is of this kind.
  say('builder', [{ kind: 'no such part' }])
  expect(results().items[0]).toMatchObject({
    files: [{ path: 'src/kept.ts' }, { path: 'src/old.ts' }],
  })
  expect(jobWorkbench(h.db.sqlite, h.job()).files.map((file) => file.exact)).toEqual([true])
  const { id } = h.db.sqlite.prepare('SELECT id FROM messages LIMIT 1').get() as { id: string }
  h.db.sqlite
    .prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
       INSERT INTO message_runs (message_id, room_id, agent_id, chain_id, hop, turn_id, parent_message_id, input, agents,
         created_at, job_id, state)
       SELECT 'n' || i, 'team', 'lead', ?, 1, 'n' || i, ?, 'x', '[]', ?, ?, 'completed' FROM n`,
    )
    .run(RESULT_TURNS, id, id, h.tick(), h.job())
  // The file a message names stays, the frame of a turn that far back is no longer looked at.
  expect(results()).toMatchObject({ items: [{ files: [{ path: 'src/kept.ts' }] }], screens: [] })
  expect(jobWorkbench(h.db.sqlite, h.job()).files).toEqual([])
})
