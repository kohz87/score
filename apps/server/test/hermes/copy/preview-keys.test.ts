import { CopyPartSchema } from '@score/contract'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { previewCopy } from '../../../src/domain/hermes-copy/preview.ts'
import { insertRow } from '../../db-helpers.ts'
import { migrated } from '../../engines/engines-helpers.ts'
import { shapedKey } from '../../helpers/made-up-keys.ts'
import { mappers } from '../../hermes-copy/copy-helpers.ts'
import { addTask, madeUpHermes, skillFile, textsIn, type MadeUpHermes } from './source-helpers.ts'

// Contract section 26: no string of the preview that comes from Hermes holds a key, whatever it is there: a text, a name, a
// reason, a blocker or a command.

let hermes: MadeUpHermes
beforeEach(() => {
  hermes = madeUpHermes()
})
afterEach(() => hermes.remove())

test('a key planted in any place of Hermes is in no string of the preview (property)', async () => {
  const { sqlite } = migrated()
  insertRow(sqlite, 'agents_proj', { id: 'lead', detail: JSON.stringify({ name: 'lead' }) })
  const board = hermes.board()
  addTask(board, 'first', { assignee: 'builder' })
  addTask(board, 't1', { status: 'running' })
  board.exec(`
    INSERT INTO task_links VALUES ('first', 't1');
    INSERT INTO task_comments (task_id, author, body, created_at) VALUES ('t1', 'lead', '', 1);
    INSERT INTO task_events (task_id, kind, payload, created_at) VALUES ('t1', 'blocked', '{}', 1);
  `)
  const labels = new Set<string>()
  await fc.assert(
    fc.asyncProperty(shapedKey, async (key) => {
      const name = `My ${key} name`
      hermes.write('profile.yaml', `description: ${JSON.stringify(name)}\n`)
      hermes.write('config.yaml', 'model: x\n')
      for (const file of ['SOUL.md', 'AGENTS.md', 'memories/MEMORY.md', 'memories/USER.md'])
        hermes.write(file, `Text\n${key}`)
      hermes.write('skills/team/plan/SKILL.md', skillFile('plan', key))
      hermes.write(`skills/team/plan/${key}.md`, 'x')
      const job = { prompt: name, schedule_display: name, [`new ${key}`]: 'x', enabled: true }
      const jobs = [{ id: 'j1', name, ...job }]
      hermes.write('cron/jobs.json', JSON.stringify({ jobs }))
      board.prepare('UPDATE tasks SET title = ?1, body = ?1, result = ?1').run(name)
      board.prepare('UPDATE task_comments SET author = ?1, body = ?1').run(name)
      board.prepare('UPDATE task_events SET payload = ?').run(JSON.stringify({ reason: name }))
      Object.assign(hermes.answers, {
        readApprovals: async () => ({ mode: name, allowlist: [name], deny: [name] }),
        listAgentDetails: async () => [
          {
            id: 'lead',
            model: { id: name, label: name, via: name, fallback: null },
            tools: [{ id: 'web', label: name, kind: 'builtin', enabled: true }],
          },
        ],
      })
      for (const to of ['score', 'codex'] as const) {
        const preview = await previewCopy(hermes.source(), sqlite, 'lead', to, {
          ...{ ...mappers, hasKey: () => true, codexModels: () => Promise.resolve(['m']) },
        })
        // Compared as true or false: a failed test must not print a key either.
        expect(textsIn(preview).some((text) => text.includes(key))).toBe(false)
        for (const { part, items, failed } of preview.parts) {
          expect([part, failed]).toEqual([part, null])
          for (const { label } of items) if (label.includes('[redacted]')) labels.add(part)
        }
        for (const { kind, label } of preview.blockers)
          if (label.includes('[redacted]')) labels.add(kind)
      }
    }),
    { numRuns: 25 },
  )
  // The key really was in names, and not only in texts.
  expect([...labels].sort()).toEqual(
    expect.arrayContaining(['hermes_job', 'hermes_task', 'jobs', 'tasks']),
  )
  expect(CopyPartSchema.options).toHaveLength(12)
})
