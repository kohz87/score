import { folderOfMessage } from '@score/contract'
import type { ScoreDb } from './db/index.ts'
import { filesOf, madePath } from './domain/exchanges/chat-files.ts'
import { madeIn } from './domain/exchanges/chat-results.ts'
import { messagePlace } from './domain/run-place.ts'
import { readTaskRow } from './domain/score-tasks/rows.ts'
import { HttpError } from './errors.ts'
import { readNamed } from './http/reply-picture.ts'
import type { AppApiDeps, ReadNamedForPhones } from './phone/api/context.ts'
import { holdsKey } from './telegram/files.ts'
import { foldersOf, type AgentWorkspaces } from './workspace/agent-workspace.ts'

const nameOf = (
  agentId: string,
  { path, folder = '' }: { path: string; folder?: string | undefined },
) => `${agentId}@${folder}/${path}`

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
    const placeOf = ({ agentId, folder }: { agentId: string; folder?: string | undefined }) =>
      folder?.startsWith('of:')
        ? db.read((sqlite) => messagePlace(sqlite, agentId, folder.slice(3)))
        : undefined
    const here = new Set(
      shown.map(({ from }) => {
        if ('mediaId' in from) return from.mediaId
        const own = madePath(from.path, placeOf(from), folders.get(from.agentId) ?? [])
        return typeof own === 'string' ? `${from.agentId}/${from.path}` : nameOf(from.agentId, own)
      }),
    )
    return filesOf(made, folders).files.filter(
      ({ removed, agentId, target }) =>
        !removed &&
        !here.has(target.kind === 'document' ? target.mediaId : nameOf(agentId, target)),
    ).length
  }

/** What a reply names, in the folder where its turn worked. As with every file for a phone, one that has a key in it stays in Score. */
export const namedForPhones =
  (workspaces: AgentWorkspaces): ReadNamedForPhones =>
  async ({ agentId, messageId, name }) => {
    const found = await readNamed(workspaces, { agentId, name, folder: folderOfMessage(messageId) })
    if (holdsKey(found.bytes))
      throw new HttpError(409, 'only_in_score', 'This holds something that looks like a key, so it stays in Score.') // prettier-ignore
    return found
  }
