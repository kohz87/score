import type { CodeComment, GitLogEntry } from '@score/contract'
import { ApiError } from '../../data/api.ts'

// The words of Code. Names of files, branches and what stands in a folder are the agents' words: what can't be seen in them, or
// turns the direction of the text, is written out.

export const written = (name: string): string =>
  name.replace(
    /[\p{Cc}\p{Cf}\u2028\u2029]/gu,
    (sign) => `\\u{${sign.codePointAt(0)!.toString(16)}}`,
  )

// Controls, everything without a look of its own (direction, zero width, fillers) and spaces that only look like one: the
// server's own list (tools/card.ts). Line breaks and tabs stay.
const UNSEEN = /(?![\n\t ])[\p{Cc}\p{Cf}\p{Cn}\p{Co}\p{Cs}\p{Z}\p{DI}\u2800]/gu
const asCode = (sign: string) => `\\u{${sign.codePointAt(0)!.toString(16)}}`

/** A text of many lines, or one the server has written out already: only what still can't be seen is written out. */
export const unseen = (text: string): string => text.replace(UNSEEN, asCode)

/** On one line, and never the same for two different texts: what a person says yes to. */
export const exactly = (text: string): string =>
  unseen(text.replaceAll('\\u{', '\\u{5c}u{')).replace(/[\n\t]/g, asCode)

/** In a message to an agent: a quote that the name can't end. */
export const quoted = (name: string): string => `\`${exactly(name).replaceAll('`', '\\u{60}')}\``

/** The names Score never opens for anybody (`workspace/policy.ts` on the server; a test holds the two together). */
const KEY_NAMES =
  /^(?:\.env.*|.*\.(?:pem|key|p12|pfx)|id_(?:rsa|ed25519|ecdsa|dsa).*|auth\.json|\.netrc)$/is
export const mayHoldKey = (path: string): boolean =>
  path.split('/').some((name) => KEY_NAMES.test(name))

export const NO_KEYS = 'Don’t type keys here.'

export function sizeOf(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** "2 commits ago", from the log of Git; empty when nothing was committed since, or nothing is known. */
export function commitsSince(at: string, log: readonly GitLogEntry[], most: number): string {
  const count = log.filter((entry) => Date.parse(entry.at) > Date.parse(at)).length
  if (count === 0) return ''
  if (count === log.length && count >= most) return `more than ${count} commits ago`
  return `${count} ${count === 1 ? 'commit' : 'commits'} ago`
}

/** Where a comment stands, in the prototype's words: "on line 5". */
export function placeOf({ line, place }: Pick<CodeComment, 'line' | 'place'>): string {
  if (place === 'gone') return `on line ${line}, which is gone`
  return place === 'moved' ? `on line ${line}, moved` : `on line ${line}`
}

/** The server's own sentence when it refuses. */
export function sentenceOf(error: unknown, otherwise: string): string {
  if (error instanceof ApiError && error.status >= 400 && error.status < 500) return error.message
  return otherwise
}

export const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
export const parentOf = (path: string): string => path.split('/').slice(0, -1).join('/')
export const joined = (folder: string, name: string): string =>
  folder ? `${folder}/${name}` : name
