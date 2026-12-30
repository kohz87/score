import { folderOfMessage, messageOfFolder, WorkspaceNamesSchema } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '../../data/api.ts'

// Which names in the agents' texts are files of their folders (RT.U1-22). The names on screen are asked about together, one
// request for each agent; until there is an answer, and when there is none, a name is just words.

/** The names one request may hold (contract §8). */
const TOGETHER = 200
const WAIT_MS = 50
const nameKey = (agentId: string, name: string, folder = '') => `${agentId}\n${folder}\n${name}`

/** A name, and with `folder` the message it stands in: its turn may have worked in another folder than the agent's own. */
export type AskedName = { name: string; folder?: string | undefined }
export type FoundName = AskedName & { path: string; at?: string | undefined }
type Ask = (agentId: string, names: AskedName[]) => Promise<readonly FoundName[]>

const askServer: Ask = async (agentId, names) => {
  const { files } = WorkspaceNamesSchema.parse(
    await apiFetch(`agents/${encodeURIComponent(agentId)}/workspace/names`, {
      method: 'POST',
      body: JSON.stringify({
        names: names.map(({ name, folder }) =>
          folder ? { name, messageId: messageOfFolder(folder) } : name,
        ),
      }),
    }),
  )
  return files.map(({ name, path, messageId, folder }) => ({
    ...{ name, path, at: folder },
    folder: messageId === undefined ? undefined : folderOfMessage(messageId),
  }))
}

export class NamedFiles {
  /** The path in the folder, and which one; null: no such file. */
  private readonly known = new Map<string, FoundName | null>()
  /** Names on screen, and how often. */
  private readonly shown = new Map<string, AskedName & { agentId: string; count: number }>()
  private readonly wanted = new Map<string, Map<string, AskedName>>()
  private readonly listeners = new Set<() => void>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private readonly ask: Ask

  constructor(ask: Ask = askServer) {
    this.ask = ask
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  pathOf(agentId: string, name: string, folder?: string): string | null {
    return this.known.get(nameKey(agentId, name, folder))?.path ?? null
  }
  folderOf(agentId: string, name: string, folder?: string): string | undefined {
    return this.known.get(nameKey(agentId, name, folder))?.at
  }

  /** The name is on screen until the answer is called. */
  show(agentId: string, name: string, folder?: string): () => void {
    const key = nameKey(agentId, name, folder)
    const one = this.shown.get(key) ?? { agentId, name, folder, count: 0 }
    one.count += 1
    this.shown.set(key, one)
    if (!this.known.has(key)) this.want(agentId, { name, folder })
    return () => {
      one.count -= 1
      if (one.count === 0) this.shown.delete(key)
    }
  }

  /** The agent worked: its files may be others now. Links stay until the new answer. */
  refresh(agentId: string): void {
    for (const key of this.known.keys())
      if (key.startsWith(`${agentId}\n`) && !this.shown.has(key)) this.known.delete(key)
    for (const one of this.shown.values()) if (one.agentId === agentId) this.want(agentId, one)
  }

  private want(agentId: string, { name, folder }: AskedName): void {
    const asked = this.wanted.get(agentId) ?? new Map<string, AskedName>()
    this.wanted.set(agentId, asked.set(nameKey(agentId, name, folder), { name, folder }))
    this.timer ??= setTimeout(() => {
      this.timer = undefined
      const asked = [...this.wanted]
      this.wanted.clear()
      for (const [agent, names] of asked)
        for (let at = 0, all = [...names.values()]; at < all.length; at += TOGETHER)
          void this.look(agent, all.slice(at, at + TOGETHER))
    }, WAIT_MS)
  }

  private async look(agentId: string, names: AskedName[]): Promise<void> {
    const keyOf = ({ name, folder }: AskedName) => nameKey(agentId, name, folder)
    let found: ReadonlyMap<string, FoundName>
    try {
      found = new Map((await this.ask(agentId, names)).map((one) => [keyOf(one), one]))
    } catch {
      // Asked again when the agent works, or the name comes on screen again.
      return
    }
    for (const one of names) this.known.set(keyOf(one), found.get(keyOf(one)) ?? null)
    for (const listener of [...this.listeners]) listener()
  }
}

/**
 * Whether an open file is one of the agent's own folder, which its Workspace page and Code open by the agent's name. One that is
 * named by its message (`of:`) has to be asked about; until then, and in another folder, there is no way there.
 */
export function useIsOwnFile(
  agentId: string | null,
  path: string | null,
  folder: string | undefined,
): boolean {
  const asks = agentId !== null && path !== null && folder?.startsWith('of:') === true
  const { data } = useQuery({
    queryKey: ['bold', 'file-folder', agentId, folder, path],
    queryFn: () => askServer(agentId!, [{ name: path!, folder }]),
    enabled: asks,
    retry: false,
  })
  return asks ? data?.[0] !== undefined && data[0].at === undefined : folder === undefined
}
