import type { LineParser } from './types.ts'

/** A record that shows nothing in the chat is told at most this often. */
const TELL_EVERY_MS = 5_000

/**
 * The parser as a launch gets it: `tell` hears of a record no event comes from. A program that sends only those works and
 * is not silent (RT.CC-10); the others tell it by their events.
 */
export function heard<P extends LineParser>(
  parser: P,
  tell: () => void,
  clock: () => number = () => performance.now(),
): P {
  const parse = parser.parse.bind(parser)
  let toldAt = -Infinity
  parser.parse = (line) => {
    const events = parse(line)
    if (events.length === 0 && clock() - toldAt >= TELL_EVERY_MS) {
      toldAt = clock()
      tell()
    }
    return events
  }
  return parser
}
