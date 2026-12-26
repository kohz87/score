import { STATELESS_VERSION } from '../net/mcp-elicit.ts'

// What a server of protocol 2026-07-28 checks before it does anything: the headers against the message, by the words of the
// specification. For made-up servers. Written apart from the code that makes the headers (`net/mcp-headers.ts`) and shares
// nothing with it, so that a fault there is refused here.

type Json = Record<string, unknown>
const isJson = (value: unknown): value is Json => typeof value === 'object' && value !== null
interface Sent {
  /** Names in small letters. */
  headers: Readonly<Record<string, string>>
  message: Json
}
export interface HeaderFault {
  code: number
  message: string
}

const VERSION = 'io.modelcontextprotocol/protocolVersion'
const ABLE = 'io.modelcontextprotocol/clientCapabilities'

/** What a header says; null: it isn't written as the rules want. */
export function headerSays(value: string): string | null {
  if (value !== value.trim() || !/^[\t\x20-\x7e]*$/.test(value)) return null
  if (!value.startsWith('=?base64?') || !value.endsWith('?=')) return value
  const inside = value.slice('=?base64?'.length, -'?='.length)
  const bytes = Buffer.from(inside, 'base64')
  return bytes.toString('base64') === inside ? bytes.toString('utf8') : null
}

/** The arguments of this call that must stand in headers, by the header's name. */
function wanted(schema: unknown, args: unknown, into = new Map<string, unknown>()) {
  const properties = isJson(schema) ? schema['properties'] : undefined
  if (!isJson(properties)) return into
  for (const [name, inner] of Object.entries(properties)) {
    const value = isJson(args) && Object.hasOwn(args, name) ? args[name] : undefined
    if (!isJson(inner) || value === undefined || value === null) continue
    const header = inner['x-mcp-header']
    if (typeof header === 'string') into.set(`mcp-param-${header.toLowerCase()}`, value)
    wanted(inner, value, into)
  }
  return into
}

const same = (said: string | null, value: unknown): boolean =>
  said !== null &&
  (typeof value === 'number'
    ? /^-?\d+(?:\.\d+)?$/.test(said) && Number(said) === value
    : said === String(value))

/** Null: nothing is wrong, or it is a request of an older version, which has none of these rules. */
export function headerFault(
  { headers, message }: Sent,
  schemaOf: (tool: string) => unknown,
): HeaderFault | null {
  const { method, params } = message
  const { _meta: meta, name, uri, arguments: args } = isJson(params) ? params : {}
  const version = isJson(meta) ? meta[VERSION] : undefined
  if (version !== STATELESS_VERSION && headers['mcp-protocol-version'] !== STATELESS_VERSION)
    return null
  // No word of a value here either: it could be private.
  const wrong = (header: string) => ({ code: -32020, message: `Header mismatch: ${header}` })
  if (headers['mcp-protocol-version'] !== version) return wrong('MCP-Protocol-Version')
  if (headers['mcp-method'] !== method) return wrong('Mcp-Method')
  const named = ['tools/call', 'resources/read', 'prompts/get'].includes(String(method))
  if (named && !same(headerSays(headers['mcp-name'] ?? '\n'), name ?? uri)) return wrong('Mcp-Name')
  const must =
    method === 'tools/call' ? wanted(schemaOf(String(name)), args) : new Map<string, unknown>()
  for (const [header, value] of must)
    if (!same(headerSays(headers[header] ?? '\n'), value)) return wrong(header)
  for (const header of Object.keys(headers))
    if (header.startsWith('mcp-param-') && !must.has(header)) return wrong(header)
  if (!isJson(meta) || !isJson(meta[ABLE]))
    return { code: -32602, message: 'Invalid params: clientCapabilities is missing' }
  const accept = headers['accept'] ?? ''
  return ['application/json', 'text/event-stream'].every((type) => accept.includes(type))
    ? null
    : { code: -32600, message: 'Accept has to name both kinds of answer' }
}
