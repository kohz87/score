import { isAtLeast } from './drivers.ts'
import { ticketFor, type Ticket } from './memory/ticket.ts'
import { OWN_NOTES } from './instructions.ts'
import { MEMORY_SERVER, type CodingMemory, type MemoryLaunch } from './memory/types.ts'
import { McpSession } from './screen/mcp-session.ts'
import type { ScreenLaunch } from './screen/types.ts'
import { LINE_FILE, type Driver } from './service-asks.ts'
import { CodingRuntimeLong } from './service-long.ts'
import type { ActiveRun } from './service-types.ts'
import type { ParserOptions } from './types.ts'

/** Longer than Score takes for any answer (`memory/turn.ts`). */
const TOOL_WAIT_MS = 60_000
const ENOUGH = 'This turn has asked for its notes too often. Go on without them.'

/** An agent's own notes in Knowledge as a tool of its program, in ordinary turns and in long work. */
export abstract class CodingRuntimeMemory extends CodingRuntimeLong {
  /** Set once, before the first turn. */
  ownMemory: CodingMemory | null = null

  /** For one launch. Null: this turn has no such tool, and everything is as without it. */
  private async memoryOf(
    entry: ActiveRun,
    driver: Driver,
    attempt: number,
    temporary: string[],
  ): Promise<MemoryLaunch | null> {
    // Of a launch before this one.
    entry.endMemory?.()
    delete entry.endMemory
    // What a step of an orchestration is started with was approved as it is.
    if (entry.owner || entry.unattended || !driver.memory || !this.ownMemory) return null
    const { version } = await this.deps.locator.detect(driver)
    if (version === null || !isAtLeast(version, driver.memory.since)) return null
    const { agentId, runId, turnId } = entry
    const turn = this.ownMemory.begin({ agentId, runId, turnId })
    if (!turn) return null
    let token: string | undefined
    let ticket: Ticket | undefined
    const end = () => {
      turn.end()
      if (token !== undefined) this.line.forget(token)
      ticket?.close()
    }
    entry.endMemory = end
    try {
      const socket = await this.line.listen()
      const about = { name: MEMORY_SERVER, enough: ENOUGH }
      token = this.line.expectSession((send) => {
        ticket?.close()
        return new McpSession(send, turn, this.deps.onError, about)
      })
      ticket = await ticketFor(socket, token)
      const start = { command: process.execPath, args: [LINE_FILE, ticket.path, 'memory'] }
      const servers = { [MEMORY_SERVER]: { type: 'stdio', ...start, timeout: TOOL_WAIT_MS } }
      const file = this.fileFor(entry, attempt, temporary)('mcp-memory', { mcpServers: servers })
      return { ...start, file, waitMs: TOOL_WAIT_MS }
    } catch (error) {
      this.deps.onError?.(error)
      end()
      delete entry.endMemory
      return null
    }
  }

  /** For the reader of the program's stream. The servers are made after it. */
  protected parsing(entry: ActiveRun, cwd: string): ParserOptions {
    return { cwd, memory: () => entry.endMemory !== undefined }
  }

  /** What Score's own tool servers give this launch, and what Score says about them. */
  protected async serversOf(
    entry: ActiveRun,
    driver: Driver,
    attempt: number,
    temporary: string[],
  ): Promise<{
    screen: ScreenLaunch | null
    memory: MemoryLaunch | null
    words: { screen: string | null; notes: string }
  }> {
    const screen = await this.screenOf(entry, attempt, temporary)
    const memory = await this.memoryOf(entry, driver, attempt, temporary)
    const words = { screen: this.screenWords(entry, screen), notes: memory ? OWN_NOTES : '' }
    return { screen, memory, words }
  }
}
