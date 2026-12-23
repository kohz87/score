import { StringDecoder } from 'node:string_decoder'
import { keySafeCut, redactKeys } from '../../../redact-keys.ts'
import { withoutTornEnd } from '../tools/tool-text.ts'

// What a command prints, in pieces while it runs, for a person's page. Keys are taken out here, before a piece leaves the
// sandbox: only what no key can reach across goes on, which is whole lines, and what may still become a key waits.

/** At most four pieces a second. Between two of them output is only collected, so a key search never runs for each byte. */
export const PIECE_MS = 250

/** One that isn't ended on its line is no sequence: its first characters go with the control characters. */
const SEQUENCES =
  // eslint-disable-next-line no-control-regex
  /(?:\u001b\[|\u009b)[0-?]*[ -/]*[@-~]|(?:\u001b[\]PX^_]|[\u0090\u0098\u009d-\u009f])[^\u0007\u001b\u009c\n\r]*(?:\u0007|\u001b\\|\u009c)|\u001b[ -/]*[0-~]/g
/** Not the line's end and the tab. With them the characters that turn the direction of a text. */
const CONTROLS = /[^\P{Cc}\n\t]|[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu

/**
 * Without colours and other control codes. Before the search for keys: a code in the middle of one hides it, and whoever took
 * the codes out later would put it together again.
 */
export const plainOutput = (text: string): string =>
  text.replace(SEQUENCES, '').replace(/\r\n?/g, '\n').replace(CONTROLS, '')

type Stream = 'out' | 'err'

export function createPieces(onPiece: (text: string) => void) {
  const streams = {
    out: { decoder: new StringDecoder('utf8'), line: '', held: '', fresh: false },
    err: { decoder: new StringDecoder('utf8'), line: '', held: '', fresh: false },
  }
  let last: Stream | null = null
  let lineIsOpen = false
  let deaf = false

  function say(stream: Stream, text: string): void {
    if (text === '' || deaf) return
    // The two never stand on one line: half a key in each would be one there.
    const piece = lineIsOpen && last !== stream ? `\n${text}` : text
    last = stream
    lineIsOpen = !text.endsWith('\n')
    try {
      onPiece(piece)
    } catch {
      // The command goes on without its listener.
      deaf = true
    }
  }

  function sayWholeLines(name: Stream): void {
    const stream = streams[name]
    if (!stream.fresh) return
    stream.fresh = false
    // A `\r` at the very end may be the first half of a line's end.
    const end = Math.max(
      stream.line.lastIndexOf('\n'),
      stream.line.length > 1 ? stream.line.lastIndexOf('\r', stream.line.length - 2) : -1,
    )
    if (end < 0) return
    stream.held += plainOutput(stream.line.slice(0, end + 1))
    stream.line = stream.line.slice(end + 1)
    const cut = keySafeCut(stream.held)
    const text = redactKeys(stream.held.slice(0, cut))
    stream.held = stream.held.slice(cut)
    say(name, text)
  }

  /** What was still waiting. `cut`: the output may stop in the middle of a key. */
  function sayRest(name: Stream, cut: boolean): void {
    const stream = streams[name]
    stream.line += stream.decoder.end()
    stream.fresh = true
    sayWholeLines(name)
    const rest = stream.held + plainOutput(stream.line)
    if (!cut) return say(name, redactKeys(rest))
    // Lines that waited may be the first ones of a private key. Nothing would tell its lines from others without the end.
    if (stream.held === '') say(name, withoutTornEnd(Buffer.from(rest), redactKeys).text.toString())
  }

  return {
    take(stream: Stream, chunk: Buffer): void {
      streams[stream].line += streams[stream].decoder.write(chunk)
      streams[stream].fresh = true
    },
    flush(): void {
      sayWholeLines('out')
      sayWholeLines('err')
    },
    /** The last pieces. Call it once, and nothing after it. */
    end(cut: boolean): void {
      sayRest('out', cut)
      sayRest('err', cut)
    },
  }
}
