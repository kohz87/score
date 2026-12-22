import { createHash } from 'node:crypto'

// Some vendors refuse a tool name with a dot or a slash, so the model sees another spelling, and one table maps it back.

/** The tool of an MCP server, with the server's address and the tool's digest at the moment the model was shown it. */
export interface McpToolName {
  serverId: string
  name: string
  /** Where a call goes: scheme, host, port and path. */
  address: string
  toolDigest: string
}
/** One of Score's own names (`shell`, `orch.start`), or the tool of an MCP server. */
export type ToolName = string | McpToolName

/** The tool that writes a note. Its calls are the only thing in a transcript that ever changes (`blank-note.ts`). */
export const REMEMBER_TOOL = 'remember'

/** Tool names a model may see. */
export const MODEL_NAME = /^[A-Za-z0-9_-]{1,64}$/
const MAX = 64

const spelled = (name: string): string => name.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, MAX) || '_'

/** What names a tool: its address and digest can change under the same name. */
type NameOf = string | Pick<McpToolName, 'serverId' | 'name'>

export function modelName(name: NameOf): string {
  return spelled(typeof name === 'string' ? name : `mcp_${name.serverId}_${name.name}`)
}

export interface NameTable {
  /** Null: the tool isn't in the table. */
  toModel(name: NameOf): string | null
  /** Null: an unknown tool. */
  fromModel(name: string): ToolName | null
}

const identity = (name: NameOf): string =>
  JSON.stringify(typeof name === 'string' ? [name] : [name.serverId, name.name])

/**
 * Two tools never share a name: the later one gets a suffix from the hash of its own. So the order counts; list Score's own
 * tools first, and no server can take the name of one of them.
 */
export function nameTable(names: readonly ToolName[]): NameTable {
  const toModel = new Map<string, string>()
  const fromModel = new Map<string, ToolName>()
  for (const name of names) {
    const id = identity(name)
    if (toModel.has(id)) continue
    const plain = modelName(name)
    let shown = plain
    for (let round = 0; fromModel.has(shown); round += 1) {
      const hash = createHash('sha256').update(`${round}:${id}`).digest('hex').slice(0, 8)
      shown = `${plain.slice(0, MAX - hash.length - 1)}_${hash}`
    }
    toModel.set(id, shown)
    fromModel.set(shown, typeof name === 'string' ? name : { ...name })
  }
  return {
    toModel: (name) => toModel.get(identity(name)) ?? null,
    fromModel: (name) => fromModel.get(name) ?? null,
  }
}
