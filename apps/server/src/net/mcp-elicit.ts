import type { ServerAnswer } from '@score/contract'
import { isObject, type Json } from './mcp-json.ts'

// How a server asks the person something, on the wire (RT.R3-31). There are two ways. A server of protocol 2026-07-28 answers a
// call with `input_required`, and gets the same call again with the answer. An older one sends a request of its own inside the
// open answer. What a question may ask and who answers it is decided elsewhere (`tools/server-question.ts`, the gate).

export const STATELESS_VERSION = '2026-07-28'
export const CLIENT = { name: 'Score', version: '1' } as const
export const CAN_ASK = { elicitation: { form: {} } } as const
/** What goes with each request of the newer way: there is no greeting that could have said it. */
export const STATELESS_META = {
  'io.modelcontextprotocol/protocolVersion': STATELESS_VERSION,
  'io.modelcontextprotocol/clientInfo': CLIENT,
  'io.modelcontextprotocol/clientCapabilities': CAN_ASK,
} as const
const NEEDS_CAPABILITY = -32021
/** Questions of one call that reach a person. A server that goes on after that isn't waiting for answers. */
export const MAX_ROUNDS = 3
const STATE_MAX = 65_536

export type ElicitAnswer =
  { action: 'accept'; content: ServerAnswer } | { action: 'decline' } | { action: 'cancel' }
/**
 * Asks whoever may answer. `signal`: nobody needs the answer any more. It never rejects for another reason. What it gets is
 * the server's `params`, unchecked.
 */
export type McpAsk = (params: unknown, signal: AbortSignal) => Promise<ElicitAnswer>

export interface ErrorReply {
  error: string
  code?: number
  data?: unknown
  /** Of an answer that wasn't 2xx. */
  status?: number
}

/** The server refused because Score didn't say that a person can be asked. Then it did nothing (Google's pages). */
export function wantsForm({ code, data }: ErrorReply): boolean {
  if (code !== NEEDS_CAPABILITY || !isObject(data)) return false
  const needed = data['requiredCapabilities']
  if (!isObject(needed) || !isObject(needed['elicitation'])) return false
  // Anything beside it is something that Score can't do.
  const [all, ways] = [Object.keys(needed), Object.keys(needed['elicitation'])]
  return all.length === 1 && ways.every((way) => way === 'form')
}

/** It names the versions it knows, and this one isn't among them: it did nothing, and knows only the older way. */
export function knowsNoStateless({ data, status }: ErrorReply): boolean {
  const known = isObject(data) ? data['supported'] : undefined
  return status === 400 && Array.isArray(known) && !known.includes(STATELESS_VERSION)
}

/** What a server that waits for an answer keeps: it goes back as it came. */
export interface Pending {
  round: number
  params: Json
}
export interface InputWanted {
  /** The server's name for the question, and what it asks. Null: something else than one question to a person. */
  one: { key: string; params: unknown } | null
  keys: string[]
  state: Json
}

/** A kind of answer that Score doesn't know counts as none (2026-07-28). One that says nothing about it is whole. */
export const isKnownResult = (result: unknown): boolean =>
  !isObject(result) ||
  [undefined, 'complete', 'input_required'].includes(result['resultType'] as string | undefined)

/** Null: this is a whole answer. `unreadable`: it wants something, and nobody can say what. */
export function inputWanted(result: unknown): InputWanted | 'unreadable' | null {
  if (!isObject(result) || result['resultType'] !== 'input_required') return null
  const { inputRequests: asked, requestState: state } = result
  if (!isObject(asked) || Object.keys(asked).length === 0) return 'unreadable'
  if (state !== undefined && JSON.stringify(state).length > STATE_MAX) return 'unreadable'
  const keys = Object.keys(asked)
  const first = asked[keys[0]!]
  const one =
    keys.length === 1 && isObject(first) && first['method'] === 'elicitation/create'
      ? { key: keys[0]!, params: first['params'] }
      : null
  return { one, keys, state: state === undefined ? {} : { requestState: state } }
}

/** What goes with the same call the second time. */
export const answered = (
  { keys, state }: Pick<InputWanted, 'keys' | 'state'>,
  answer: ElicitAnswer,
): Json => ({ ...state, inputResponses: Object.fromEntries(keys.map((key) => [key, answer])) })
