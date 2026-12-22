import { ModelError } from '../types.ts'

/** What the vendor's server answered, before any package looked at it. */
export interface Answer {
  status: number
  retryAfter: string | null
}

export interface Wire {
  fetch: typeof globalThis.fetch
  answer(): Answer | null
  /** Whether the `[DONE]` line came. Always false when nobody asked for it. */
  done(): boolean
}

/**
 * A `fetch` for exactly one model call. A second request is refused: the Google package sends one by itself to continue a
 * long reply, and that would be a paid call without a row of its own (RT-runtime.md 13 #29).
 */
export function oneRequest(base: typeof globalThis.fetch, doneLine: boolean): Wire {
  let used = false
  let answer: Answer | null = null
  let done = false
  return {
    answer: () => answer,
    done: () => done,
    async fetch(input, init) {
      if (used) throw new ModelError('incomplete')
      used = true
      const response = await base(input, init)
      answer = { status: response.status, retryAfter: response.headers.get('retry-after') }
      if (!doneLine || !response.ok || !response.body) return response
      const body = untilDone(response.body, () => (done = true))
      return new Response(body, { status: response.status, headers: response.headers })
    },
  }
}

const DONE = /^data: ?\[DONE\]$/
const LONGEST = 'data: [DONE]'.length

/** The body up to and including its `[DONE]` line. What comes later isn't read, so a connection left open can't hold it up. */
function untilDone(
  body: ReadableStream<Uint8Array>,
  onDone: () => void,
): ReadableStream<Uint8Array> {
  const reader = body.getReader()
  // The start of the current line; one character more than the mark is enough to know it isn't one.
  let line = ''
  let afterReturn = false
  // The event being read already has data, so a mark in it is part of that data.
  let inData = false

  /** The length of the piece up to the end of the mark, or -1. */
  function find(piece: Uint8Array): number {
    for (const [index, byte] of piece.entries()) {
      const skip = byte === 10 && afterReturn
      afterReturn = byte === 13
      if (skip) continue
      if (byte !== 10 && byte !== 13) {
        if (line.length <= LONGEST) line += String.fromCharCode(byte)
        continue
      }
      if (!inData && DONE.test(line)) return index + 1
      if (line === '') inData = false
      else if (line.startsWith('data')) inData = true
      line = ''
    }
    return -1
  }

  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const { done, value } = await reader.read()
        if (done) {
          // The mark is whole without its line end too.
          if (!inData && DONE.test(line)) onDone()
          return controller.close()
        }
        const end = find(value)
        if (end < 0) return controller.enqueue(value)
        onDone()
        controller.enqueue(value.subarray(0, end))
        controller.close()
        reader.cancel().catch(() => {})
      },
      cancel: (reason) => reader.cancel(reason),
    },
    { highWaterMark: 0 },
  )
}
