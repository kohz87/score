import type { CheckedCall } from '../tools/types.ts'
import { canonicalJson, sha256 } from '../tools/digest.ts'
import { kindsOfArguments } from './arguments.ts'
import { kindsOfWords, wordsOf } from './words.ts'

// For which tools a yes may also cover "the next ones like it" in the same answer (RT.R3-31): those whose name says for certain
// that they read, write a draft, or move something to the trash, which can be undone. Never one that sends, shares, pays,
// deletes for good, or whose name Score doesn't understand.

type McpCall = Extract<CheckedCall, { tool: 'mcp' }>
const FOR_GOOD = /perm|forever|for_?good|skip_?(?:the_?)?trash|hard|purge|expunge|irrevers/i
const TRASH = new Set(['trash', 'trashes', 'trashed'])

export function mayCoverNext(call: McpCall, saysReadOnly: boolean | null): boolean {
  // Without one thing that it is about, the next one could only be the very same call.
  if (thingsOf(call.args)?.ids.length !== 1) return false
  const words = wordsOf(call.name)
  const named = kindsOfWords(words, wordsOf(call.serverId))
  const reads = named.includes('read')
  const given = kindsOfArguments(call.args, { words, reads })
  if (named.length === 0 || (saysReadOnly === false && reads)) return false
  if (FOR_GOOD.test(call.name) || FOR_GOOD.test(JSON.stringify(Object.keys(call.args))))
    return false
  const trash =
    words.some((word) => TRASH.has(word)) &&
    // `empty_trash`, `delete_from_trash`: that ends it for good.
    words.every((word) => TRASH.has(word) || !kindsOfWords([word]).includes('delete')) &&
    !words.includes('empty')
  if (given.some((kind) => kind !== 'read' && kind !== 'draft')) return false
  return named.every((kind) => kind === 'read' || kind === 'draft' || (kind === 'delete' && trash))
}

/** An argument that names the thing itself. One for another thing, as `parent_id` or `label_id`, says what is done with it. */
const THING =
  /^(?:ids?|(?:thread|message|event|file|item|ticket|issue|conversation|page|record|task)_?ids?)$/i
/** With a digit in it: `all`, `me` or `*` would be more than one thing. */
const ID = /^(?=.*\d)[\w.:=+-]{1,200}$/

/** The things a call is about, and the one argument that names them. Null: that can't be told for certain. */
export function thingsOf(
  args: Record<string, unknown>,
): { key: string; ids: readonly string[] } | null {
  const [named, another] = Object.entries(args).filter(([key]) => THING.test(key))
  if (!named || another) return null
  const [key, value] = named
  const ids: unknown[] = Array.isArray(value) ? value : [value]
  const isId = (id: unknown): id is string => typeof id === 'string' && ID.test(id)
  return ids.length > 0 && ids.every(isId) ? { key, ids } : null
}

/**
 * What a call has to share with the one that was allowed: everything but which thing it is about. A digest, so that no word of
 * the arguments is kept twice.
 */
export function shapeOf(args: Record<string, unknown>): string {
  const things = thingsOf(args)
  const free = things?.ids.length === 1 ? things.key : null
  const rest = Object.entries(args).filter(([key]) => key !== free)
  return sha256(canonicalJson([free, Array.isArray(args[free ?? '']), Object.fromEntries(rest)]))
}
