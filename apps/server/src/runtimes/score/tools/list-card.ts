import { isGoogles } from '../../../domain/connector-sign-in/google.ts'
import { isProgram } from '../../../domain/mcp-servers/store.ts'
import { redactBounded } from '../../../redact.ts'
import { wordsOf } from '../actions/words.ts'
import { escapeUnseen } from './card.ts'
import type { CheckedCall } from './types.ts'

// The few words of a card for several calls of one connector's tool. What each call is stands in the list itself.

type McpCall = Extract<CheckedCall, { tool: 'mcp' }>
const NOUNS: readonly (readonly [RegExp, string, string])[] = [
  [/^(?:threads?|conversations?)$/, 'conversation', 'conversations'],
  [/^(?:messages?|e?mails?)$/, 'message', 'messages'],
  [/^files?$/, 'file', 'files'],
]
const ONLY_TRASH = new Set(['move', 'to', 'the', 'trash', 'gmail', 'drive'])

/** Null: Score doesn't know for certain what the tool does, so the card names the tool. */
function trashes({ address, name }: McpCall, count: number): string | null {
  const words = wordsOf(name)
  if (!isGoogles(address) || !words.includes('trash')) return null
  const noun = NOUNS.find(([is]) => words.some((word) => is.test(word)))
  if (!noun || !words.every((word) => ONLY_TRASH.has(word) || noun[0].test(word))) return null
  return `Move ${count} ${noun[count === 1 ? 1 : 2]} to the trash`
}

/** Null for one call of a tool that Score knows nothing about: that card keeps its words. */
export function listTitle(call: McpCall, count: number, server: string): string | null {
  const known = trashes(call, count)
  if (known || count === 1) return known
  return escapeUnseen(`Use “${call.name}” of ${server} ${count} times`)
}

/** What "for this job" covers, in a few words. Where it goes is said only when Score doesn't know the service. */
export function listGrant({ address, name }: McpCall, server: string): string {
  const where = isGoogles(address)
    ? ''
    : isProgram({ url: address })
      ? ', a program on this computer'
      : ` (${address})`
  return escapeUnseen(`every use of “${name}” of ${server}${where} in this job`)
}

const COMMAND_BYTES = 1800
/** What the row itself holds: the beginning. A card shows the list. */
export function listCommand(shown: readonly string[]): string {
  if (shown.length === 1) return shown[0]!
  const whole = shown.map((text, at) => `${at + 1}. ${text.replace(/\s*\n\s*/g, ' ')}`).join('\n')
  return redactBounded(whole, COMMAND_BYTES)
}

/** The title of a card with a question of the server's own. The words themselves stand below it, as the server's. */
export const asksTitle = (server: string, count: number): string =>
  escapeUnseen(count === 1 ? `${server} asks` : `${server} asks about ${count} calls`)
