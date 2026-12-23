import type { DatabaseSync } from 'node:sqlite'
import { approvalDraft, patchApproval } from '../../domain/approval-store.ts'
import { projectTask, readProjectedTask, taskSummary } from '../../domain/tasks.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'

/**
 * RT.U1-30: the sample story repeats every three minutes with new ids (`task-docs-0`, `task-docs-1`…), and a restart
 * begins at 0 again. Each time one of its asks comes up, the same ask of the other rounds closes, so a test copy that
 * runs for days asks once and not a hundred times.
 */
export function closeOtherRounds(
  sqlite: DatabaseSync,
  id: string,
  now: string,
): DomainEventDraft[] {
  const base = id.replace(/-\d+$/, '')
  if (base === id) return []
  const others = (sql: string) =>
    sqlite
      .prepare(sql)
      .all(`${base}-[0-9]*`, id)
      .map((row) => String(row.id))
  const drafts: DomainEventDraft[] = []
  for (const other of others(
    `SELECT id FROM approvals
     WHERE id GLOB ? AND id <> ? AND closed_reason IS NULL AND decision_choice IS NULL`,
  )) {
    sqlite
      .prepare(`UPDATE runs SET status = 'completed', ended_at = ?, updated_at = ? WHERE id = ?`)
      .run(now, now, `fake-approval-run:${other}`)
    patchApproval(sqlite, other, { closed_reason: 'task_moved', closed_at: now }, now)
    drafts.push(...approvalDraft(sqlite, other, { now: Date.parse(now) }))
  }
  for (const other of others('SELECT id FROM task_projections WHERE id GLOB ? AND id <> ?')) {
    const task = readProjectedTask(sqlite, other)
    if (task?.column !== 'needs_you') continue
    const done = {
      ...task,
      column: 'done' as const,
      hermesStatus: 'done',
      badge: null,
      updatedAt: now,
    }
    projectTask(sqlite, done)
    drafts.push({ type: 'task.upserted', data: taskSummary(done) })
  }
  return drafts
}
