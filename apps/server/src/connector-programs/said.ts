import { StringDecoder } from 'node:string_decoder'
import { withoutMcpSecrets } from '../domain/mcp-servers/store.ts'
import type { ProgramBox } from './box-start.ts'
import type { Line } from './line.ts'
import type { Pace } from './pace.ts'

// What a program writes beside its answers, for its page: the end of it, together with the values this very program was
// given. Those are what has to be taken out of it, whatever the person has changed since.

const KEPT = 65_536
/** Shorter ones are words like “true”, and hiding those would hide every answer. */
const SECRET_MIN = 8
export const toHide = (values: Readonly<Record<string, string>>): string[] =>
  Object.values(values).filter((value) => value.length >= SECRET_MIN)

export interface Said {
  text: string
  /** The values of the one that wrote it. */
  values: readonly string[]
}
export const NOTHING_SAID: Said = { text: '', values: [] }

/** Reads the box from now on. `flooded`: it writes more than Score can read. */
export function hear(
  one: { said: Said },
  box: Pick<ProgramBox, 'onOutput'>,
  given: Readonly<Record<string, string>>,
  line: Pick<Line, 'take'> | null,
  pace: Pace,
  flooded: () => void,
): void {
  const values = toHide(given)
  const letters = new StringDecoder('utf8')
  let text = ''
  let over = false
  one.said = { text, values }
  box.onOutput((stream, piece) => {
    if (over) return
    if (stream === 'out' && line) return line.take(piece)
    if (!pace('bytes', piece.length)) {
      over = true
      return flooded()
    }
    text += letters.write(piece)
    // Taken out before the cut, which is at the start of a line: half a secret would no longer be known as one.
    if (text.length > KEPT) {
      const cut = withoutMcpSecrets(text, values).slice(-KEPT)
      text = cut.includes('\n') ? cut.slice(cut.indexOf('\n') + 1) : ''
    }
    one.said = { text, values }
  })
}
