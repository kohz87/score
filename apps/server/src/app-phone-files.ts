import type { ScoreDb } from './db/index.ts'
import { filesOf, ownPath } from './domain/exchanges/chat-files.ts'
import { madeIn } from './domain/exchanges/chat-results.ts'
import { readTaskRow } from './domain/score-tasks/rows.ts'
import type { AppApiDeps } from './phone/api/context.ts'
import { foldersOf, type AgentWorkspaces } from './workspace/agent-workspace.ts'

/**
 * The files of a task's work by the rules of the chat's Results, also what a command wrote and nobody handed over; the app says how
 * many of them its result doesn't show. In a Direct chat, whose one job holds all its talk, those since the last try began.
 */
export const filesBeside =
  ({ db, workspaces }: { db: ScoreDb; workspaces: AgentWorkspaces }): AppApiDeps['filesBeside'] =>
  async (taskId, shown) => {
    const made = db.read((sqlite) => {
      const task = readTaskRow(sqlite, taskId)
      const job = sqlite.prepare('SELECT is_default FROM jobs WHERE id = ?').get(task?.job_id ?? '')
      if (!task?.job_id || !job) return []
      const [from, to] = [task.started_at ?? '', task.completed_at ?? task.ended_at ?? '~']
      return madeIn(sqlite, task.job_id).made.filter(
        ({ at }) => job['is_default'] === 0 || (at >= from && at <= to),
      )
    })
    if (!made.length) return 0
    const folders = new Map(
      await Promise.all(
        [...new Set(made.map(({ agentId }) => agentId))].map(
          async (id) => [id, await foldersOf(workspaces, id).catch((): string[] => [])] as const,
        ),
      ),
    )
    const here = new Set(
      shown.map(({ from }) => {
        if ('mediaId' in from) return from.mediaId
        const own = ownPath(from.path, folders.get(from.agentId) ?? [])
        return `${from.agentId}/${typeof own === 'string' ? from.path : own.path}`
      }),
    )
    return filesOf(made, folders).files.filter(
      ({ removed, agentId, target }) =>
        !removed &&
        !here.has(target.kind === 'document' ? target.mediaId : `${agentId}/${target.path}`),
    ).length
  }
