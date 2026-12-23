import type { CodePresence } from '@score/contract'
import type { ScoreDb } from '../db/index.ts'
import { editorFramesSince } from '../domain/watch-read.ts'
import type { AgentWorkspaces } from '../workspace/agent-workspace.ts'
import { assertAllowedSegments, parseRelativePath, WorkspaceError } from '../workspace/policy.ts'
import type { CodeFolders, OpenFiles } from './folders.ts'
import { folderOfRun } from './run-folder.ts'
import { isOnTeam } from './to-agent.ts'

// Who changes a file of a folder right now (RT.U4-6), from what Score recorded of the agents' steps. A run that ended is gone
// at once, whatever it did a moment ago.

export const PRESENT_MS = 2 * 60_000

export interface CodePresenceReader {
  /** `now`: the time in milliseconds. */
  whoIsIn(folder: Pick<OpenFiles, 'key' | 'root'>, now: number): Promise<CodePresence['agents']>
}

/** The path in the folder, or null: outside it, or a file that Score never opens. */
export function pathIn(path: string, bases: readonly string[]): string | null {
  const base = bases.find((one) => path.startsWith(`${one}/`))
  try {
    const segments = parseRelativePath(base === undefined ? path : path.slice(base.length + 1))
    assertAllowedSegments(segments, 'read')
    return segments.join('/') || null
  } catch (error) {
    if (error instanceof WorkspaceError) return null
    throw error
  }
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/
const CUT = /^… \d+ more lines$/

/**
 * The line of the last change in a recorded diff. Null when the diff doesn't say: a file that was written whole, a piece whose
 * place in the file nobody knows, or a diff of which the end is missing.
 */
export function lineOfChange(diff: string): number | null {
  let last: number | null = null
  let left = { old: 0, new: 0 }
  let at = 0
  let placed = false
  for (const raw of diff.split('\n')) {
    if (left.old <= 0 && left.new <= 0) {
      const hunk = HUNK.exec(raw)
      if (hunk) {
        const [, start, oldCount, begin, newCount, rest] = hunk
        left = { old: Number(oldCount ?? 1), new: Number(newCount ?? 1) }
        at = Number(begin)
        placed = !rest!.includes('fragment') && !(Number(start) === 0 && left.old === 0)
        last = null
      } else if (CUT.test(raw)) return null
      continue
    }
    if (raw.startsWith('\\')) continue
    if (raw.startsWith('-')) {
      if (placed) last = Math.max(at, 1)
      left.old -= 1
    } else if (raw.startsWith('+')) {
      if (placed) last = at
      at += 1
      left.new -= 1
    } else if (raw.startsWith(' ')) {
      at += 1
      left.old -= 1
      left.new -= 1
    } else return null
  }
  return left.old > 0 || left.new > 0 ? null : last
}

export function createCodePresence(deps: {
  db: ScoreDb
  folders: Pick<CodeFolders, 'sameFolder'>
  agents: Pick<AgentWorkspaces, 'alias'>
}): CodePresenceReader {
  const { db, folders, agents } = deps
  return {
    async whoIsIn({ key, root }, now) {
      const here = new Set<string>([key, ...(await folders.sameFolder(key))])
      const since = new Date(now - PRESENT_MS).toISOString()
      return db.read((sqlite) => {
        const shown = new Map<string, CodePresence['agents'][number]>()
        for (const { agentId, runId, at, path: named, diff } of editorFramesSince(sqlite, since)) {
          if (!isOnTeam(sqlite, agentId)) continue
          if (!here.has(folderOfRun(sqlite, agentId, runId))) continue
          const alias = agents.alias(agentId)
          const path = pathIn(named, alias === null ? [root] : [alias, root])
          const place = JSON.stringify([agentId, path])
          if (path === null || shown.has(place)) continue
          shown.set(place, { agentId, path, line: lineOfChange(diff), at })
        }
        return [...shown.values()]
      })
    },
  }
}
