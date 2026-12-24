import {
  CODE_LINES_MAX,
  CODE_LINES_MAX_CHARS,
  FolderRefSchema,
  type CodeAboutPart,
  type CodeAboutRequest,
  type CodeFolderAgents,
  type FolderRef,
} from '@score/contract'
import type { ScoreDb } from '../db/index.ts'
import { listSharedWorkspaces } from '../domain/workspaces.ts'
import { isCodingId } from '../engines/engine-of.ts'
import type { EnginePort } from '../engines/registry.ts'
import { HttpError } from '../errors.ts'
import { redact } from '../redact.ts'
import { getCodingAgent } from '../runtimes/coding/store.ts'
import { parseRelativePath, WorkspaceError } from '../workspace/policy.ts'
import { screenWords } from './agent-words.ts'
import { opened } from './comments.ts'
import { canWrite, isClosed, type CodeFolders, type OpenFiles } from './folders.ts'
import { isOnTeam } from './to-agent.ts'

// Whom a person can ask in a folder of Code, and what goes along with what they write there (RT.U4-13). Nothing here gives an
// agent a right: it is told where it works already, and one that doesn't work in the folder isn't asked about it.

export interface CodeScreenDeps {
  db: ScoreDb
  folders: Pick<CodeFolders, 'openFiles' | 'nameOf'>
  engines: Pick<EnginePort['engines'], 'listAgents' | 'offReason'>
}
export interface AboutScreen {
  /** For the message. */
  part: CodeAboutPart
  /** For the agent, behind the person's words. */
  note: string
}
export interface CodeScreen {
  agents(ref: FolderRef): Promise<CodeFolderAgents>
  /** Refuses with a sentence what the agent can't work on, or what isn't a file of the folder. */
  about(agentId: string, request: CodeAboutRequest): Promise<AboutScreen>
  /** The same again for a message that was corrected. A file that is gone since is still named. */
  again(agentId: string, part: CodeAboutPart): Promise<AboutScreen>
}

const NOT_HERE = 'This agent doesn’t work in this folder. Choose one that does.'

export function createCodeScreen({ db, folders, engines }: CodeScreenDeps): CodeScreen {
  /** The folder as this agent has it, looked up now: its own, or a project it is in. Null: it can't open it. */
  async function placeOf(agentId: string, { key }: OpenFiles): Promise<FolderRef | null> {
    const own = FolderRefSchema.safeParse(`agent:${agentId}`).data
    if (own === undefined) return null
    const refs = [own]
    // Only a coding agent ever works in a project; for the others being in it is a note of the person's.
    if (db.read((sqlite) => isCodingId(sqlite, agentId)))
      for (const { id, agentIds } of db.read(listSharedWorkspaces))
        if (agentIds.includes(agentId)) refs.push(`project:${id}`)
    for (const ref of refs) {
      const files = await folders.openFiles(ref)
      if (!isClosed(files) && files.key === key) return ref
    }
    return null
  }

  async function named(agentId: string, folder: FolderRef) {
    const files = opened(await folders.openFiles(folder))
    const worksIn = await placeOf(agentId, files)
    if (worksIn === null) throw new HttpError(409, 'conflict', NOT_HERE)
    const name = await folders.nameOf(folder)
    return { files, part: { kind: 'code' as const, folder, name, worksIn } }
  }

  return {
    async agents(ref) {
      const files = opened(await folders.openFiles(ref))
      const [listed, open] = await Promise.all([engines.listAgents(), canWrite(files.root)])
      const team = db.read((sqlite) => listed.filter(({ id }) => isOnTeam(sqlite, id)))
      const found = await Promise.all(
        team.map(async ({ id: agentId }) => {
          if (engines.offReason(agentId) !== null) return []
          const place = await placeOf(agentId, files)
          if (place === null) return []
          const only = db.read(
            (sqlite) =>
              isCodingId(sqlite, agentId) &&
              getCodingAgent(sqlite, agentId)?.permission === 'read-only',
          )
          return [{ agentId, can: only || !open ? ('read' as const) : ('write' as const) }]
        }),
      )
      return { agents: found.flat() }
    },

    async about(agentId, { folder, root, path, lines }) {
      const { files, part } = await named(agentId, folder)
      if (files.root !== root)
        throw new HttpError(
          409,
          'workspace_changed',
          'This folder changed after it was shown. Reload it.',
          { root: files.root },
        )
      const file = path === null ? null : await fileIn(files, path)
      return {
        part: {
          ...{ ...part, path: file },
          lines: lines && { from: lines.from, to: lines.to },
        },
        note: screenWords({ path: file, lines: lines && { ...lines, text: redact(lines.text) } }),
      }
    },

    async again(agentId, { folder, path, lines }) {
      const { files, part } = await named(agentId, folder)
      const text = path === null || lines === null ? null : await linesNow(files, path, lines)
      return {
        part: { ...part, path, lines },
        note: screenWords({ path, lines: lines && { ...lines, text } }),
      }
    },
  }
}

/** A path the person had on the screen: a file in this folder that Score opens. It isn't read. */
async function fileIn({ workspace }: OpenFiles, path: string): Promise<string> {
  try {
    if (await workspace.has(path)) return parseRelativePath(path).join('/')
  } catch (error) {
    if (error instanceof WorkspaceError)
      throw new HttpError(error.status, error.code, error.message, error.details)
    throw error
  }
  throw new HttpError(404, 'not_found', 'This file isn’t in the folder any more.')
}

async function linesNow(
  { workspace }: OpenFiles,
  path: string,
  { from, to }: { from: number; to: number },
): Promise<string | null> {
  try {
    const file = await workspace.read(path)
    if (file.kind !== 'text') return null
    const chosen = file.content
      .split(/\r\n?|\n/)
      .slice(from - 1, Math.min(to, from - 1 + CODE_LINES_MAX))
    if (chosen.length === 0) return null
    return redact(chosen.join('\n').slice(0, CODE_LINES_MAX_CHARS).toWellFormed())
  } catch (error) {
    if (error instanceof WorkspaceError) return null
    throw error
  }
}
