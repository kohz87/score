import type { CodeComment, GitLogEntry } from '@score/contract'
import { ApiError } from '../../data/api.ts'

// The words of Code. Names of files, branches and what stands in a folder are the agents' words: what can't be seen in them, or
// turns the direction of the text, is written out.

export const written = (name: string): string =>
  name.replace(
    /[\p{Cc}\p{Cf}\u2028\u2029]/gu,
    (sign) => `\\u{${sign.codePointAt(0)!.toString(16)}}`,
  )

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
