import { randomUUID } from 'node:crypto'
import type { FolderRef, StreamEvent } from '@score/contract'
import type { ScoreDb } from '../db/index.ts'
import { roomWorkspacePathFor } from '../domain/workspaces.ts'
import { isCodingId } from '../engines/engine-of.ts'
import type { DeepReadonly, Ingest } from '../hub/ingest.ts'
import { folderKey, type AgentWorkspaces } from '../workspace/agent-workspace.ts'
import type { CodeFolders } from './folders.ts'

// `code.folder.changed` (RT.U4-2): something in a folder may be different, look again. Nobody watches the disk, for a folder
// can hold 100,000 files; it is told after Score wrote, after a command or Git in the box, and when an agent's step ended.

/** At most one event for each ref in this time. */
export const TELL_EVERY_MS = 1000

export interface CodeChanged {
  /** This folder may have changed. The event comes soon, not at once, for each ref of the folder. */
  tell(key: string): void
  /** Ends the waiting ones and waits for the one under way. */
  close(): Promise<void>
}

export interface CodeChangedDeps {
  db: ScoreDb
  ingest: Ingest
  folders: Pick<CodeFolders, 'sameFolder'>
  /** Changes made through an agent's Workspace page, its chats and its apps. */
  agents: Pick<AgentWorkspaces, 'onChange'>
  onError(this: void, error: unknown): void
  clock?: () => number
  /** Does it after that time; answers with how to call it off. */
  later?: (work: () => void, ms: number) => () => void
}

function byTimer(work: () => void, ms: number): () => void {
  const timer = setTimeout(work, ms)
  timer.unref()
  return () => clearTimeout(timer)
}

const ENDED = new Set(['completed', 'failed', 'cancelled', 'interrupted'])
/** Whose step or run ended with this event, and in which run. */
function ended(event: DeepReadonly<StreamEvent>): { agentId: string; runId: string | null } | null {
  if (event.type === 'run.updated')
    return ENDED.has(event.data.status)
      ? { agentId: event.data.agentId, runId: event.data.id }
      : null
  if (event.type !== 'watch.frame') return null
  const { surface, terminal, agentId, runId } = event.data
  const over = surface === 'editor' || terminal?.status === 'ok' || terminal?.status === 'error'
  return over ? { agentId, runId } : null
}

export function createCodeChanged(deps: CodeChangedDeps): CodeChanged {
  const { db, ingest, folders, agents, onError, clock = Date.now, later = byTimer } = deps
  /** Keys of folders, and refs of agents whose own folder it is. */
  const waiting = new Set<string>()
  let callOff: (() => void) | undefined
  let telling: Promise<void> | undefined
  let last = -Infinity
  let closed = false

  function plan(): void {
    if (closed || callOff || telling || waiting.size === 0) return
    // A clock that was set back doesn't make anybody wait longer than that.
    const wait = Math.min(Math.max(last + TELL_EVERY_MS - clock(), 0), TELL_EVERY_MS)
    callOff = later(() => {
      callOff = undefined
      telling = send()
        .catch(onError)
        .finally(() => {
          telling = undefined
          plan()
        })
    }, wait)
  }

  async function send(): Promise<void> {
    const told = [...waiting]
    waiting.clear()
    const refs = new Set<FolderRef>()
    try {
      for (const one of told) for (const ref of await folders.sameFolder(one)) refs.add(ref)
      if (refs.size > 0)
        await ingest.submit({
          source: 'code',
          identity: randomUUID(),
          apply: () =>
            [...refs].map((folder) => ({ type: 'code.folder.changed' as const, data: { folder } })),
        })
    } finally {
      last = clock()
    }
  }

  function tell(keyOrRef: string): void {
    if (closed) return
    waiting.add(keyOrRef)
    plan()
  }

  /** The folder a step was in: a coding agent's can be the project of its chat, whose real path is stored. */
  function folderOf(agentId: string, runId: string | null): string {
    const project = db.read((sqlite) => {
      if (runId === null || !isCodingId(sqlite, agentId)) return null
      const row = sqlite.prepare('SELECT room_id FROM message_runs WHERE run_id = ?').get(runId)
      return row === undefined
        ? null
        : roomWorkspacePathFor(sqlite, String(row['room_id']), agentId)
    })
    return project === null ? `agent:${agentId}` : folderKey(project)
  }

  const quiet = [
    agents.onChange((root) => tell(folderKey(root))),
    ingest.onCommitted((events) => {
      for (const event of events) {
        const step = ended(event)
        if (step) tell(folderOf(step.agentId, step.runId))
      }
    }),
  ]
  return {
    tell,
    async close() {
      closed = true
      for (const stop of quiet) stop()
      callOff?.()
      await telling
    },
  }
}
