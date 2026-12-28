import { createHash } from 'node:crypto'
import path from 'node:path'
import type { Brought } from '../../domain/goals/work/place.ts'

// What the person brought along for a goal is never committed (decision 241). Ignore files can't promise that: a rule of the project
// comes before Score's, and an agent can commit by itself. So Score knows each file by its name and by what is in it.

/** The ids that Git would give this text, also with other line ends. Too little to tell it from other files: none. */
export function idsOf(text: Buffer): string[] {
  if (text.toString('latin1').replace(/[^A-Za-z0-9\x80-\xff]/g, '').length < 4) return []
  const plain = Buffer.from(text.toString('latin1').replaceAll('\r\n', '\n'), 'latin1')
  return [text, plain].flatMap((one) =>
    ['sha1', 'sha256'].map((kind) =>
      createHash(kind).update(`blob ${one.length}\0`).update(one).digest('hex'),
    ),
  )
}
export interface Never {
  /** In the copy. */
  names: string[]
  ids: string[]
}
export const neverOf = (brought: readonly Brought[]): Never => ({
  names: brought.flatMap(({ place }) => (path.isAbsolute(place) ? [] : [place])),
  ids: [...new Set(brought.flatMap(({ ids }) => ids))],
})
