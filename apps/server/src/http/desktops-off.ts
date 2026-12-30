import { AgentSummarySchema } from '@score/contract'
import { randomUUID } from 'node:crypto'
import type { ScoreDb } from '../db/index.ts'
import { readAgent } from '../domain/agents.ts'
import { desktopUsers, turnDesktopsOff } from '../engines/own-desktops.ts'
import type { EnginePort } from '../engines/registry.ts'
import type { Ingest } from '../hub/ingest.ts'
import type { CodingRuntime } from '../runtimes/coding/service.ts'
import type { ServerDesks } from '../start-server-desks.ts'
import type { DesktopsOff } from './linux-desktop.ts'

/** Turns off the desktops of all agents at once: Score's own and the coding ones (LD-21). */
export function desktopsOff(deps: {
  db: ScoreDb
  ingest: Pick<Ingest, 'submit'>
  port: EnginePort
  desks: Pick<ServerDesks, 'stopDesktops'>
  coding: Pick<CodingRuntime, 'screens'> | undefined
  /** Of Score's own agents: what they read there counts no more. */
  endScreen: ((agentId: string) => void) | undefined
  onError(this: void, error: unknown): void
}): DesktopsOff {
  const { db, ingest, port, desks, coding, endScreen, onError } = deps
  return {
    async usedBy() {
      const ids = desktopUsers(db.sqlite)
      if (ids.length === 0) return []
      const agents = await port.engines.listAgents()
      return agents.filter(({ id }) => ids.includes(id)).map(({ name }) => name)
    },
    async turnOff() {
      let had: string[] = []
      await ingest.submit({
        ...{ source: 'linux-desktop', identity: `off:${randomUUID()}` },
        apply({ sqlite }) {
          had = turnDesktopsOff(sqlite)
          // Open pages show their switches by it.
          return had.flatMap((id) => {
            const agent = readAgent(sqlite, id)
            return agent
              ? [{ type: 'agent.updated' as const, data: AgentSummarySchema.parse(agent) }]
              : []
          })
        },
      })
      return had
    },
    async stop(ids) {
      // The turn first: it is told, and whatever it waits for ends.
      const turns = ids.map((id) => coding?.screens?.stop(id))
      for (const id of ids) endScreen?.(id)
      for (const one of await Promise.allSettled([...turns, desks.stopDesktops(ids)]))
        if (one.status === 'rejected') onError(one.reason)
    },
  }
}
