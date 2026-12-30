import type { WebSearchServiceId } from '@score/contract'
import { z } from 'zod'
import { plain } from './plain.ts'
import { BROWSER_ARGUMENTS, browserCall, isBrowserTool } from './browser-call.ts'
import { canonicalJson } from './digest.ts'
import { hostKeyOf } from './host-key.ts'
import {
  ARGUMENTS_MAX_BYTES,
  SEARCH_NEED_MAX_BYTES,
  SEARCH_QUERY_MAX_BYTES,
  SHELL_TIMEOUT_MAX_MS,
  SHELL_TIMEOUT_MS,
} from './limits.ts'
import type { NameTable } from './names.ts'
import { DESKTOP_ARGUMENTS, desktopCall, isDesktopTool } from './desktop-call.ts'
import type { BrowserNow, CheckedCall } from './types.ts'

// The model's words become a checked call here or nowhere. An error names the field and the rule, never the value: the value
// can hold a key, and the text goes to the transcript.

export const COMMAND_MAX_BYTES = 32_768
export const PATH_MAX_BYTES = 4096
export const TEXT_MAX_BYTES = 262_144
export const READ_MAX_LINES = 2000

const text = (min: 0 | 1, max: number) =>
  z.string({ error: 'must be text' }).refine(
    (value) => {
      const size = Buffer.byteLength(value)
      return size >= min && size <= max
    },
    { error: `must be ${min} to ${max} bytes long` },
  )
const whole = (min: number, max: number) => {
  const error = `must be a whole number from ${min} to ${max}`
  return z.int({ error }).min(min, { error }).max(max, { error })
}
const path = text(1, PATH_MAX_BYTES)

type BuiltIn = Exclude<CheckedCall, { tool: 'mcp' | 'own' | 'browser' | 'desktop' | 'web_search' }>
type Arguments<K extends BuiltIn['tool']> = Omit<Extract<BuiltIn, { tool: K }>, 'tool'>

/** The arguments of the built-in tools; the schemas a model is sent are made from these (RT.R3-8). */
export const BUILT_IN_ARGUMENTS = {
  shell: z.strictObject({
    command: text(1, COMMAND_MAX_BYTES),
    timeoutMs: whole(1000, SHELL_TIMEOUT_MAX_MS).default(SHELL_TIMEOUT_MS),
  }),
  read_file: z.strictObject({
    path,
    offset: whole(1, Number.MAX_SAFE_INTEGER).default(1),
    limit: whole(1, READ_MAX_LINES).default(READ_MAX_LINES),
  }),
  search_files: z.strictObject({ pattern: text(1, PATH_MAX_BYTES), path: path.default('.') }),
  write_file: z.strictObject({ path, text: text(0, TEXT_MAX_BYTES) }),
  edit_file: z.strictObject({ path, old: text(1, TEXT_MAX_BYTES), new: text(0, TEXT_MAX_BYTES) }),
  web_fetch: z.strictObject({
    url: text(1, PATH_MAX_BYTES).refine((url) => hostKeyOf(url) !== null, {
      error: 'must be a whole http or https address',
    }),
  }),
} satisfies { [K in BuiltIn['tool']]: z.ZodType<Arguments<K>> }

/** One line without hidden marks: what a person sees of it is what goes out. */
const words = (max: number) => text(1, max).transform(plain).pipe(text(1, max))
export const WEB_SEARCH_ARGUMENTS = z.strictObject({
  query: words(SEARCH_QUERY_MAX_BYTES),
  need: words(SEARCH_NEED_MAX_BYTES),
})
/** Where the words of a search go now, or why it is off. */
export type SearchPlace =
  | { providerId: string; origin: string }
  | { service: WebSearchServiceId; origin: string }
  | { problem: string }

const isBuiltIn = (name: string): name is BuiltIn['tool'] => Object.hasOwn(BUILT_IN_ARGUMENTS, name)

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Only for what `canonicalJson` took, so it ends. */
function holdsNul(value: unknown): boolean {
  if (typeof value === 'string') return value.includes('\0')
  if (typeof value !== 'object' || value === null) return false
  return Object.entries(value).some(([key, item]) => key.includes('\0') || holdsNul(item))
}

function firstRule(error: z.ZodError): string {
  const issue = error.issues[0]
  // The model made the name of an unknown field up, so it isn't repeated.
  if (!issue || issue.code === 'unrecognized_keys')
    return 'The arguments hold a field that this tool does not have.'
  return `\`${issue.path.join('.')}\` ${issue.message}.`
}

/**
 * `table`: the names of the request this call answers. An MCP tool's address and digest are what the model was shown.
 * `browser`: what Score itself knows of the browser this session uses. `search`: the connection that searches now.
 */
export function checkCall(
  name: string,
  args: unknown,
  table: NameTable,
  browser: BrowserNow | null = null,
  search: SearchPlace | null = null,
): { ok: true; call: CheckedCall } | { ok: false; text: string } {
  const tool = table.fromModel(name)
  if (tool === null) return { ok: false, text: 'There is no tool with this name.' }
  if (!isObject(args)) return { ok: false, text: 'The arguments must be an object.' }
  let size: number
  try {
    // Before zod, which leaves some fields out without a word (`__proto__`).
    size = Buffer.byteLength(canonicalJson(args))
  } catch {
    return { ok: false, text: 'The arguments must be plain JSON with whole characters.' }
  }
  if (holdsNul(args)) return { ok: false, text: 'The arguments must not hold a NUL character.' }

  if (typeof tool === 'string' && isBuiltIn(tool)) {
    const checked = BUILT_IN_ARGUMENTS[tool].safeParse(args)
    if (!checked.success) return { ok: false, text: firstRule(checked.error) }
    // `satisfies` above ties each schema to its kind of call.
    return { ok: true, call: { tool, ...checked.data } as BuiltIn }
  }
  if (typeof tool === 'string' && isBrowserTool(tool)) {
    const checked = BROWSER_ARGUMENTS[tool].safeParse(args)
    return checked.success
      ? browserCall(tool, checked.data, browser)
      : { ok: false, text: firstRule(checked.error) }
  }
  if (typeof tool === 'string' && isDesktopTool(tool)) {
    const checked = DESKTOP_ARGUMENTS[tool].safeParse(args)
    return checked.success
      ? { ok: true, call: desktopCall(tool, checked.data) }
      : { ok: false, text: firstRule(checked.error) }
  }
  if (tool === 'web_search') {
    const checked = WEB_SEARCH_ARGUMENTS.safeParse(args)
    if (!checked.success) return { ok: false, text: firstRule(checked.error) }
    if (!search || 'problem' in search)
      return { ok: false, text: search?.problem ?? 'Web search is off.' }
    const { query, need } = checked.data
    const { origin } = search
    return 'service' in search
      ? { ok: true, call: { tool, query, service: search.service, origin } }
      : { ok: true, call: { tool, query, need, providerId: search.providerId, origin } }
  }
  if (size > ARGUMENTS_MAX_BYTES)
    return { ok: false, text: `The arguments must be at most ${ARGUMENTS_MAX_BYTES} bytes long.` }
  const copy = structuredClone(args)
  if (typeof tool === 'string') return { ok: true, call: { tool: 'own', name: tool, args: copy } }
  const { serverId, address, toolDigest } = tool
  return {
    ok: true,
    call: { tool: 'mcp', serverId, address, name: tool.name, toolDigest, args: copy },
  }
}
