import { WorkspaceNamesSchema } from '@score/contract'
import { apiFetch } from '../../data/api.ts'

// Which names in the agents' texts are files of their folders (RT.U1-22). The names on screen are asked about together, one
// request for each agent; until there is an answer, and when there is none, a name is just words.

/** The names one request may hold (contract §8). */
const TOGETHER = 200
const WAIT_MS = 50
const nameKey = (agentId: string, name: string) => `${agentId}\n${name}`

type Ask = (agentId: string, names: string[]) => Promise<ReadonlyMap<string, string>>

const askServer: Ask = async (agentId, names) => {
  const { files } = WorkspaceNamesSchema.parse(
    await apiFetch(`agents/${encodeURIComponent(agentId)}/workspace/names`, {
      method: 'POST',
      body: JSON.stringify({ names }),
    }),
  )
  return new Map(files.map(({ name, path }) => [name, path]))
}

export class NamedFiles {
  /** The path in the folder; null: no such file. */
  private readonly known = new Map<string, string | null>()
  /** Names on screen, and how often. */
  private readonly shown = new Map<string, { agentId: string; name: string; count: number }>()
  private readonly wanted = new Map<string, Set<string>>()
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

  pathOf(agentId: string, name: string): string | null {
    return this.known.get(nameKey(agentId, name)) ?? null
  }

  /** The name is on screen until the answer is called. */
  show(agentId: string, name: string): () => void {
    const key = nameKey(agentId, name)
    const one = this.shown.get(key) ?? { agentId, name, count: 0 }
    one.count += 1
    this.shown.set(key, one)
    if (!this.known.has(key)) this.want(agentId, name)
    return () => {
      one.count -= 1
      if (one.count === 0) this.shown.delete(key)
    }
  }

  /** The agent worked: its files may be others now. Links stay until the new answer. */
  refresh(agentId: string): void {
    for (const key of this.known.keys())
      if (key.startsWith(`${agentId}\n`) && !this.shown.has(key)) this.known.delete(key)
    for (const one of this.shown.values()) if (one.agentId === agentId) this.want(agentId, one.name)
  }

  private want(agentId: string, name: string): void {
    this.wanted.set(agentId, (this.wanted.get(agentId) ?? new Set()).add(name))
    this.timer ??= setTimeout(() => {
      this.timer = undefined
      const asked = [...this.wanted]
      this.wanted.clear()
      for (const [agent, names] of asked)
        for (let at = 0, all = [...names]; at < all.length; at += TOGETHER)
          void this.look(agent, all.slice(at, at + TOGETHER))
    }, WAIT_MS)
  }

  private async look(agentId: string, names: string[]): Promise<void> {
    let found: ReadonlyMap<string, string>
    try {
      found = await this.ask(agentId, names)
    } catch {
      // Asked again when the agent works, or the name comes on screen again.
      return
    }
    for (const name of names) this.known.set(nameKey(agentId, name), found.get(name) ?? null)
    for (const listener of [...this.listeners]) listener()
  }
}
