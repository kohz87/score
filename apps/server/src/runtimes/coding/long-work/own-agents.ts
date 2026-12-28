import { lstatSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { Sender } from '../asks/ask-session.ts'

const Id = z.string().min(1).max(200)
const Started = z.object({
  ...{ type: z.literal('system'), subtype: z.literal('task_started') },
  ...{ task_type: z.literal('local_agent'), task_id: Id, description: z.string() },
  ...{ tool_use_id: Id.optional(), parent_task_id: Id.optional(), spawn_depth: z.int().optional() },
})
const Calls = z.object({
  type: z.literal('assistant'),
  message: z.object({ content: z.array(z.object({ type: z.string() }).loose()) }),
})
const Isolated = z.object({
  ...{ type: z.literal('tool_use'), id: Id },
  input: z.object({ isolation: z.literal('worktree') }),
})

interface OwnAgent {
  name: string
  /** Of the agent that started it; null: the turn itself did. */
  parent: string | null
  /** It has a copy of its own, or so the call said. */
  isolated: boolean
  /** Its place in the tree wasn't told whole. */
  odd: boolean
}

/** The agents a turn of Claude Code started itself: which one asks something, and in which folder it works (LW-2). */
export class OwnAgents {
  private readonly agents = new Map<string, OwnAgent>()
  private readonly isolated = new Set<string>()

  /** `folder`: the real one of the turn. */
  constructor(private readonly folder: string) {}

  record(value: unknown): void {
    for (const block of Calls.safeParse(value).data?.message.content ?? []) {
      const { data } = Isolated.safeParse(block)
      if (data) this.isolated.add(data.id)
    }
    const { data } = Started.safeParse(value)
    if (!data) return
    const { task_id: id, tool_use_id: call, parent_task_id: parent = null } = data
    this.agents.set(id, {
      ...{ name: data.description, parent },
      isolated: call !== undefined && this.isolated.has(call),
      odd: parent === null && (data.spawn_depth ?? 1) > 1,
    })
  }

  /** Null: it can't be told, and then nothing may be asked for it. */
  of(id: string): Sender | null {
    const name = this.agents.get(id)?.name
    const seen = new Set<string>()
    for (let at: string | null = id; at !== null && !seen.has(at);) {
      seen.add(at)
      const agent = this.agents.get(at)
      if (name === undefined || !agent || agent.odd) return null
      const copy = this.copyOf(at)
      if (copy === 'odd' || (copy === null && agent.isolated)) return null
      if (copy !== null) return { id, name, folder: copy, own: true }
      if (agent.parent === null) return { id, name, folder: this.folder, own: false }
      // Without a copy it works where the one that started it does.
      at = agent.parent
    }
    return null
  }

  /** Where Claude Code puts the copy of the agent with this number (runbook, point 11). */
  private copyOf(id: string): string | null {
    if (!/^[\w-]+$/.test(id)) return 'odd'
    const path = join(this.folder, '.claude', 'worktrees', `agent-${id}`)
    try {
      // A link could name one folder on the card and lead to another.
      return lstatSync(path).isDirectory() && realpathSync(path) === path ? path : 'odd'
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'ENOENT' ? null : 'odd'
    }
  }
}
