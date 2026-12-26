import { isObject, type Json } from './mcp-json.ts'

// The headers that a server of protocol 2026-07-28 wants beside each request: what stands in the message once more, so that a
// proxy can read it (page "Streamable HTTP" of the specification). A server refuses a request whose headers say something else
// than its body, so they are made here only, and from the text that is sent.

/** An argument that goes into a header of its own: `Mcp-Param-` and this name, from this place in the arguments. */
export interface HeaderParam {
  name: string
  path: readonly string[]
}

const ANNOTATION = 'x-mcp-header'
const TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/
/** Of a schema: names that a server chose, each with a schema of its own. */
const NAMED = new Set([
  ...['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas'],
  'dependencies',
])
/** Of a schema: values, where the word would be a value too. */
const VALUES = new Set(['default', 'const', 'enum', 'example', 'examples'])

function isPrimitive(type: unknown): boolean {
  const types = (Array.isArray(type) ? type : [type]).filter((one) => one !== 'null')
  return types.length === 1 && ['integer', 'string', 'boolean'].includes(types[0] as string)
}

/**
 * The arguments that a tool's schema wants in headers. Null: it says so in a way that isn't allowed, and then the
 * specification forbids to use the tool.
 */
export function headerParams(schema: unknown): HeaderParam[] | null {
  const found = new Map<string, HeaderParam>()
  /** `path` null: the way here isn't one through `properties` alone. */
  const allowed = (node: unknown, path: readonly string[] | null): boolean => {
    if (Array.isArray(node)) return node.every((item) => allowed(item, null))
    if (!isObject(node)) return true
    return Object.entries(node).every(([word, value]) => {
      if (word === ANNOTATION) {
        if (typeof value !== 'string' || !TOKEN.test(value) || !isPrimitive(node['type']))
          return false
        const key = value.toLowerCase()
        if (path === null || found.has(key)) return false
        found.set(key, { name: value, path })
        return true
      }
      if (VALUES.has(word)) return true
      if (!NAMED.has(word) || !isObject(value)) return allowed(value, null)
      return Object.entries(value).every(([name, inner]) =>
        allowed(inner, word === 'properties' && path ? [...path, name] : null),
      )
    })
  }
  return allowed(schema, []) ? [...found.values()] : null
}

const VISIBLE = /^[\x21-\x7e](?:[\t\x20-\x7e]*[\x21-\x7e])?$/
/** What is written like the mark itself would be read as marked. */
const looksMarked = (text: string) => text.startsWith('=?base64?') && text.endsWith('?=')

/** A text as a header can hold it. Nothing in it can end the line. */
export function headerValue(text: string): string {
  if (text === '' || (VISIBLE.test(text) && !looksMarked(text))) return text
  return `=?base64?${Buffer.from(text, 'utf8').toString('base64')}?=`
}

/** Null: there is nothing to say, or it is no value that a header can hold. */
function textOf(value: unknown): string | null {
  if (typeof value === 'string') return value
  if (typeof value === 'boolean') return String(value)
  if (typeof value !== 'number') return null
  // `String` would write a large one as 1e+21.
  return Number.isInteger(value) ? BigInt(value).toString() : String(value)
}

function valueAt(args: unknown, path: readonly string[]): unknown {
  let at = args
  for (const name of path) {
    if (!isObject(at) || !Object.hasOwn(at, name)) return undefined
    at = at[name]
  }
  return at
}

const NAMES_ONE = new Set(['tools/call', 'resources/read', 'prompts/get'])

/** All that goes beside `body`, the message as it is sent. */
export function mirrored(body: string, params: readonly HeaderParam[]): Record<string, string> {
  const { method, params: said } = JSON.parse(body) as { method: string; params: Json }
  const meta = said['_meta'] as Json
  const headers: Record<string, string> = {
    'mcp-protocol-version': String(meta['io.modelcontextprotocol/protocolVersion']),
    'mcp-method': method,
  }
  if (!NAMES_ONE.has(method)) return headers
  headers['mcp-name'] = headerValue(String(said['name'] ?? said['uri']))
  for (const { name, path } of params) {
    const text = textOf(valueAt(said['arguments'], path))
    // With this in front no name of a server's can be that of another header.
    if (text !== null) headers[`mcp-param-${name.toLowerCase()}`] = headerValue(text)
  }
  return headers
}

const MISMATCH = -32020
const OLDER_MISMATCH = -32001

/**
 * The server refused a request for its headers, so it did nothing. The older number has other meanings elsewhere, also after
 * some of the work: it counts only with the status of a refusal, and when its text begins with these words.
 */
export const isHeaderMismatch = ({
  error,
  code,
  status,
}: {
  error: string
  code?: number
  status?: number
}) =>
  code === MISMATCH
    ? (status ?? 400) === 400
    : code === OLDER_MISMATCH && status === 400 && /^header[\s_-]?mismatch/i.test(error)
