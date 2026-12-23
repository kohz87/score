import { INLINE_FILE_BYTES } from '../domain/attachment-input.ts'
import { redact } from '../redact.ts'
import { isBlockedName } from '../workspace/policy.ts'

// The changes that go to a reviewer as a file (RT.U4-6). Pure.

export const DIFF_MAX_BYTES = 1024 * 1024
export const DIFF_NAME = 'changes.txt'

export interface ReviewChange {
  path: string
  /** Of a renamed or copied file: its old path. */
  from?: string
  /** Null: it is no text, or too large to be shown. */
  diff: string | null
}
export interface Packed {
  files: string[]
  /** Their diffs, whole ones only; null when none fits. */
  bytes: Buffer | null
  attached: 'whole' | 'part' | 'none'
  /** Files whose diff isn't in it. */
  left: string[]
  /** Files whose diff is in it, but past what an agent is given of an attached file. */
  past: string[]
  /** How many were left out for their name. */
  secret: number
}

const isSecret = ({ path, from }: ReviewChange): boolean =>
  [path, from ?? ''].some((one) => one.split('/').some(isBlockedName))

/** What makes a file more than plain text for Score, a zero byte or a colour, is shown as a box. */
const plain = (text: string): string =>
  redact(text.toWellFormed().replace(/(?![\t\n\f\r])\p{Cc}/gu, '\uFFFD'))

export function packed(changes: readonly ReviewChange[], most = DIFF_MAX_BYTES): Packed {
  const shown = changes.filter((change) => !isSecret(change))
  const pieces: Buffer[] = []
  const [left, past]: [string[], string[]] = [[], []]
  let size = 0
  for (const { path, diff } of shown) {
    const piece = diff ? Buffer.from(plain(diff.endsWith('\n') ? diff : `${diff}\n`)) : null
    if (!piece || size + piece.length > most) {
      left.push(path)
      continue
    }
    pieces.push(piece)
    size += piece.length
    if (size > INLINE_FILE_BYTES) past.push(path)
  }
  return {
    files: shown.map(({ path }) => path),
    bytes: pieces.length > 0 ? Buffer.concat(pieces) : null,
    attached: pieces.length === 0 ? 'none' : left.length > 0 ? 'part' : 'whole',
    ...{ left, past, secret: changes.length - shown.length },
  }
}
