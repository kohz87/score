import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { HttpError } from '../errors.ts'
import { redactValue } from '../redact.ts'
import { isOrchestrationTool, ownTools } from './handlers/index.ts'
import type { OrchestrationTool } from './handlers/orchestration.ts'
import type { Caller, HandlerDeps } from './handlers/types.ts'

export type McpToolDeps = HandlerDeps

const text = (value: unknown): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(value) }],
})
const failure = (message: string): CallToolResult => ({
  isError: true,
  content: [{ type: 'text', text: message }],
})

/** The tool names each server registered, in order: what its `tools/list` hands the client (3.7.8). */
const registered = new WeakMap<McpServer, string[]>()
export const servedToolNames = (server: McpServer): readonly string[] =>
  registered.get(server) ?? []

/**
 * One MCP server per request, bound to the agent the bearer token named (contract §13). The agent id is a closure
 * value: no tool takes an agent argument, so a prompt-injected agent cannot act as another one. Every call re-checks the
 * switches, so turning access off takes effect on the next call.
 */
export function createMcpServer(
  agentId: string,
  deps: McpToolDeps,
  /** Brackets each tool run so the route can hold its concurrency permit until the work is done; `undefined` = refused. */
  begin: () => (() => void) | undefined = () => () => undefined,
): McpServer {
  const { access } = deps
  const caller: Caller = { agentId, via: 'mcp' }
  const server = new McpServer({ name: 'score', version: '1' })
  const names: string[] = []
  registered.set(server, names)
  const register = server.registerTool.bind(server)
  // Every registration goes through here, so the list can't drift from what tools/list answers.
  server.registerTool = ((
    name: string,
    ...rest: Parameters<typeof register> extends [string, ...infer R] ? R : never
  ) => {
    names.push(name)
    return (register as (name: string, ...args: typeof rest) => ReturnType<typeof register>)(
      name,
      ...rest,
    )
  }) as typeof server.registerTool

  function guarded<A>(write: boolean, run: (args: A) => Promise<unknown> | unknown) {
    return async (args: A): Promise<CallToolResult> => {
      const end = begin()
      if (!end) return failure('aborted: the MCP request ended before this tool could start')
      try {
        const state = access.get(agentId)
        if (!state.enabled)
          throw new HttpError(403, 'mcp_off', 'MCP access is turned off for this agent in Score')
        if (write && !state.writesEnabled)
          throw new HttpError(
            403,
            'mcp_writes_off',
            'Writing through MCP is turned off for this agent in Score. Read tools still work.',
          )
        return text(await run(args))
      } catch (error) {
        // The details (the current etag of a conflict, retryAfterSeconds) are what the agent needs to act, as on the
        // bridge path; only the error's own typed payload, redacted, never a stack.
        if (error instanceof HttpError)
          return failure(
            error.details === undefined
              ? `${error.code}: ${error.message}`
              : `${error.code}: ${error.message}\n${JSON.stringify({ details: redactValue(error.details) })}`,
          )
        throw error
      } finally {
        end()
      }
    }
  }

  // They have a switch check of their own, and answer with a receipt.
  const orch =
    (tool: OrchestrationTool) =>
    async (args: Record<string, unknown>): Promise<CallToolResult> => {
      const state = access.get(agentId)
      if (!state.enabled)
        return failure('mcp_off: MCP access is turned off for this agent in Score')
      const outcome = await tool.run(caller, args, deps)
      if (outcome.kind === 'unauthorized') return failure(`unauthorized: ${outcome.message}`)
      const receipt = outcome.receipt
      return { ...text(receipt), ...(receipt.status === 'ok' ? {} : { isError: true }) }
    }

  for (const tool of ownTools(deps)) {
    const { name, description, input } = tool
    const run = isOrchestrationTool(tool)
      ? orch(tool)
      : guarded(tool.writes, (args: Record<string, unknown>) => tool.run(caller, args, deps))
    // Without a schema the SDK lists a plain empty object; an empty shape would be listed differently.
    if (Object.keys(input).length === 0) server.registerTool(name, { description }, () => run({}))
    else server.registerTool(name, { description, inputSchema: input }, run)
  }
  return server
}
