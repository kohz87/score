import fc from 'fast-check'
import { expect, test } from 'vitest'
import { lineOfChange, pathIn, PRESENT_MS } from '../../src/code/presence.ts'
import { unifiedDiff } from '../../src/domain/line-diff.ts'
import { editorFramesFromTool } from '../../src/domain/watch-diff.ts'
import { recordFrame } from '../../src/domain/watch-store.ts'
import { insertRow } from '../db-helpers.ts'
import { commentPlace, type CommentPlace } from './comment-helpers.ts'
import { AGENT, code, NOW, PROJECT } from './helpers.ts'

const DIFF = '--- a\n+++ a\n@@ -4,3 +4,3 @@\n keep\n-old\n+new\n keep\n'
const nowMs = Date.parse(NOW)
let n = 0
function run(h: CommentPlace, agentId: string, status = 'running'): string {
  const id = `presence-${(n += 1)}`
  insertRow(h.at.db.sqlite, 'runs', {
    ...{ id, profile: agentId, origin: 'score', status, started_at: NOW, updated_at: NOW },
  })
  return id
}
function edit(
  h: CommentPlace,
  {
    runId,
    agentId = 'builder',
    path = 'a.ts',
    ago = 1000,
    diff = DIFF,
  }: {
    runId: string | null
    agentId?: string
    path?: string
    ago?: number
    diff?: string
  },
) {
  recordFrame(h.at.db.sqlite, {
    ...{ agentId, runId, at: new Date(nowMs - ago).toISOString(), callKey: `call-${(n += 1)}` },
    ...{ surface: 'editor', payload: { path, diff, language: null }, caption: 'Edited' },
  })
}
const who = async (h: CommentPlace, ref = AGENT) =>
  (
    await h.ok<{ agents: { agentId: string; path: string; line: number | null }[] }>(
      ...(['GET', `${code(ref)}/presence`] as const),
    )
  ).agents

test('who changes a file is shown with the line of the last change, by whichever name the agent has for it', async () => {
  const h = commentPlace()
  const runId = run(h, 'builder')
  edit(h, { runId, path: 'old.ts' })
  for (const path of ['src/a.ts', './src//a.ts', '/workspace/src/a.ts', `${h.at.own}/src/a.ts`]) {
    edit(h, { runId, path })
    // The newest change of a run counts, not all it did.
    expect(await who(h), path).toMatchObject([{ agentId: 'builder', path: 'src/a.ts', line: 5 }])
  }
  expect(await who(h, 'project:twin')).toHaveLength(1)
  expect(await who(h, PROJECT)).toEqual([])
  expect(await who(h, 'agent:designer')).toEqual([])
})

test('nobody is shown for a run that ended or crashed, an old change, a removed agent, or a file outside', async () => {
  const h = commentPlace()
  const nobody = async () => expect(await who(h)).toEqual([])
  edit(h, { runId: null })
  await nobody()
  for (const status of ['completed', 'failed', 'interrupted', 'cancelled'])
    edit(h, { runId: run(h, 'builder', status) })
  await nobody()
  const runId = run(h, 'builder')
  edit(h, { runId, ago: PRESENT_MS + 1 })
  await nobody()
  for (const path of [
    '../x',
    '/etc/hosts',
    `${h.at.outside}/x`,
    `${h.at.own}`,
    `${h.at.own}x/a`,
    '/workspace/../x',
    '.git/config',
    'id_rsa',
  ]) {
    edit(h, { runId, path })
    await nobody()
  }
  edit(h, { runId })
  expect(await who(h)).toHaveLength(1)
  insertRow(h.at.db.sqlite, 'agent_lifecycle', {
    ...{ agent_id: 'builder', incarnation_id: crypto.randomUUID(), state: 'removed' },
  })
  await nobody()
})

const change = fc.record({
  agentId: fc.constantFrom('builder', 'designer'),
  status: fc.constantFrom('queued', 'running', 'waiting_for_approval', 'completed', 'failed'),
  end: fc.constantFrom(null, 'completed', 'failed', 'interrupted', 'cancelled'),
  ago: fc.constantFrom(0, 1000, PRESENT_MS - 1, PRESENT_MS + 1, 9 * PRESENT_MS),
  path: fc.constantFrom('a.ts', 'b/c.ts', '/etc/x', '../a.ts'),
})

test('U4-6c: whatever was recorded, only a run that is active now shows its agent', async () => {
  const h = commentPlace()
  await fc.assert(
    fc.asyncProperty(fc.array(change, { maxLength: 8 }), async (changes) => {
      h.at.db.sqlite.exec('DELETE FROM watch_frames')
      const due: string[] = []
      for (const { agentId, status, end, ago, path } of changes) {
        const runId = run(h, agentId, status)
        edit(h, { runId, agentId, ago, path })
        if (end) h.at.db.sqlite.prepare('UPDATE runs SET status = ? WHERE id = ?').run(end, runId)
        const active = !end && !['completed', 'failed'].includes(status)
        const inside = path === 'a.ts' || path === 'b/c.ts'
        if (agentId === 'builder' && active && ago <= PRESENT_MS && inside) due.push(path)
      }
      expect((await who(h)).map(({ path }) => path).sort()).toEqual([...new Set(due)].sort())
    }),
    { numRuns: 60 },
  )
}, 60_000)

test('the line is one that was changed; when the diff doesn’t say, there is none', () => {
  const text = fc.array(fc.constantFrom('a', 'b', 'c', ''), { minLength: 1, maxLength: 30 })
  fc.assert(
    fc.property(text, text, (before, after) => {
      const [old, now] = [before, after].map((lines) => `${lines.join('\n')}\n`) as [string, string]
      const line = lineOfChange(unifiedDiff(old, now))
      if (old === now) expect(line).toBeNull()
      else {
        expect(line).toBeGreaterThanOrEqual(1)
        // After a removed last line it is the place where that stood.
        expect(line).toBeLessThanOrEqual(after.length + 1)
      }
    }),
    { numRuns: 200 },
  )
  const piece = { path: 'a', old_string: 'x\n', new_string: 'y\n' }
  const whole = { path: 'a', content: 'x\ny\n' }
  for (const [tool, args] of [
    ['patch', piece],
    ['write_file', whole],
  ] as const) {
    const [frame] = editorFramesFromTool(tool, args, {})
    expect(frame!.diff, tool).not.toBe('')
    expect(lineOfChange(frame!.diff), tool).toBeNull()
  }
  for (const diff of [
    '',
    'words',
    `${DIFF}… 7 more lines\n`,
    DIFF.slice(0, -8),
    '@@ -1 +1 @@\nodd',
  ])
    expect(lineOfChange(diff), diff).toBeNull()
  // Of two changes in one step the last one counts.
  expect(lineOfChange(`${DIFF}--- a\n+++ a\n@@ -40,0 +41,2 @@\n+x\n+y\n`)).toBe(42)
  expect(pathIn('a/./b', [])).toBe('a/b')
})
