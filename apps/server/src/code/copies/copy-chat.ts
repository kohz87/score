import type { DatabaseSync } from 'node:sqlite'
import type { FolderRef } from '@score/contract'
import { runningCompactions } from '../../domain/coding-context.ts'
import { goalProjectId, projectFolder } from '../../domain/workspaces.ts'
import { codingFolderOf, isCodingId } from '../../engines/engine-of.ts'
import { HttpError } from '../../errors.ts'
import { isClosed, type CodeFolders, type OpenFolder } from '../folders.ts'
import type { Chat } from './copy-store.ts'

// What a chat's copy has to know of the chat and its agent (decision 239).

const conflict = (message: string) => new HttpError(409, 'conflict', message)

/**
 * A program that may still be at work though its run is over: no proof ended its launch (`ended` is only written with one), or its
 * processes weren't seen to end. The run's own `unconfirmed` says only how it once ended: it stays when the program is proven gone, or the person let it go.
 */
const UNPROVEN = `SELECT 1 FROM coding_launches l WHERE l.agent_id = ?1
    AND l.phase NOT IN ('ended', 'settled') AND l.waiver = 0
    AND NOT EXISTS (SELECT 1 FROM runs r
      WHERE r.id = l.run_id AND r.status IN ('queued', 'running', 'waiting_for_approval'))
  UNION ALL SELECT 1 FROM coding_processes p LEFT JOIN runs r ON r.id = p.run_id
    WHERE p.unresolved = 1 AND (r.id IS NULL OR r.profile = ?1) LIMIT 1`

/**
 * Nothing works or waits to work in this chat's copy. A turn that waits would find another branch, or no copy. The agent's work in
 * other chats doesn't count, but for a program that nobody knows to have ended: it can be in any folder.
 */
export function assertIdle(sqlite: DatabaseSync, { jobId, agentId }: Chat): void {
  const turns = sqlite
    .prepare(
      `SELECT DISTINCT m.state FROM message_runs m WHERE m.job_id = ? AND m.agent_id = ?
         AND m.state IN ('pending', 'active')`,
    )
    .all(jobId, agentId)
    .map((row) => row['state'])
  if (turns.includes('active'))
    throw conflict('The agent is still at work in this chat. Wait for it or stop it first.')
  if (runningCompactions(sqlite, jobId).some((run) => run.agentId === agentId))
    throw conflict('The agent is summing up this chat. Wait for it or stop it first.')
  if (turns.length > 0)
    throw conflict(
      'A message in this chat still waits for the agent. Wait for the answer or take the message back first.',
    )
  if (sqlite.prepare(UNPROVEN).get(agentId) !== undefined)
    throw conflict(
      'Score couldn’t make sure that this agent’s last program has ended, and it could still be writing in the copy. Look on the agent’s page first.',
    )
}

export interface ChatFolder {
  ref: FolderRef
  /** As the settings write it. */
  chosen: string
}
/** The folder that a goal of this chat is copied from when this agent starts it: a project, or its own. */
export function folderOfChat(sqlite: DatabaseSync, { jobId, agentId }: Chat): ChatFolder {
  const job = sqlite
    .prepare('SELECT state FROM jobs WHERE id = ? AND deleted_at IS NULL')
    .get(jobId)
  if (!job) throw new HttpError(404, 'not_found', 'Couldn’t find that chat.')
  if (job['state'] === 'closed') throw conflict('This job is closed. Reopen it first.')
  const own = codingFolderOf(sqlite, agentId)
  if (own === null || !isCodingId(sqlite, agentId))
    throw conflict('Only Claude Code and Codex agents work in a copy of a project.')
  const id = goalProjectId(sqlite, { jobId, agentId })
  if (id === null) return { ref: `agent:${agentId}`, chosen: own }
  return { ref: `project:${id}`, chosen: projectFolder(sqlite, id)!.path }
}

/** Whether the chat is still there, and when its agent last began something in it. */
export function lifeOf(sqlite: DatabaseSync, { jobId, agentId }: Chat) {
  const last = sqlite
    .prepare('SELECT max(created_at) AS at FROM message_runs WHERE job_id = ? AND agent_id = ?')
    .get(jobId, agentId)?.['at']
  const job = sqlite.prepare('SELECT 1 FROM jobs WHERE id = ? AND deleted_at IS NULL').get(jobId)
  return { last: typeof last === 'string' ? last : '', chatIsThere: job !== undefined }
}

/** The project as Git in the box can take it; refuses with a sentence. */
export async function openProject(
  folders: Pick<CodeFolders, 'openFolder'>,
  ref: FolderRef,
): Promise<OpenFolder> {
  const folder = await folders.openFolder(ref)
  if (isClosed(folder)) throw new HttpError(folder.status, folder.code, folder.reason)
  const reason = folder.git.reason ?? folder.box.reason
  if (reason !== null) throw conflict(reason)
  return folder
}
