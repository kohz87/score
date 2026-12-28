import { createHash } from 'node:crypto'
import path from 'node:path'

// What the person brought along for a goal is never committed (decision 241). Ignore files can't promise that: a rule of the project
// comes before Score's, and an agent can commit by itself. So Score knows each file by its name and by what is in it, for all goals
// of the project: the branch of one can come into the next.

/** The ids that Git would give this text, also with other line ends. Too little to tell it from other files: none. */
export function idsOf(text: Buffer): string[] {
  if (text.toString('latin1').replace(/[^A-Za-z0-9\x80-\xff]/g, '').length < 4) return []
  const plain = Buffer.from(text.toString('latin1').replaceAll('\r\n', '\n'), 'latin1')
  const lined = Buffer.from(plain.toString('latin1').replaceAll('\n', '\r\n'), 'latin1')
  return [text, plain, lined].flatMap((one) =>
    ['sha1', 'sha256'].map((kind) =>
      createHash(kind).update(`blob ${one.length}\0`).update(one).digest('hex'),
    ),
  )
}
export interface Never {
  /** In the copy. */
  names: string[]
  ids: string[]
  /** Of these names the person said since that it is another file; as `folded`. Its text is looked at all the same. */
  freed: string[]
}
/** Two names are one here, as in the box: some disks tell no capitals apart. */
export const folded = (name: string): string => name.normalize('NFC').toLowerCase()
/** Null: it lies above the copy, and so outside its Git. */
export const nameInCopy = (place: string): string | null => (path.isAbsolute(place) ? null : place)
