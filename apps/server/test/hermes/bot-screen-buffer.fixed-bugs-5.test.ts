import fc from 'fast-check'
import { expect, test } from 'vitest'
import { RfbSession } from '../../src/hermes/live/bot-screen-protocol.ts'
import { MAX_SIDE } from '../../src/hermes/live/bot-screen-types.ts'

// Fixed-bugs-5 (3.3.0 review, b705fa75): the RFB reader holds a bounded amount of unparsed input. More than one raw
// full frame at the size cap plus 1 MiB closes the session instead of buffering without limit.

const LIMIT = MAX_SIDE * MAX_SIDE * 4 + (1 << 20)

function fakeSocket() {
  const handlers = new Map<string, (arg: never) => void>()
  const socket = {
    write: () => true,
    destroy: () => undefined,
    on(event: string, handler: (arg: never) => void) {
      handlers.set(event, handler)
      return socket
    },
  }
  return {
    socket,
    send: (chunk: Buffer) => (handlers.get('data') as (chunk: Buffer) => void)(chunk),
  }
}

test('input beyond the unparsed-input bound closes the session; input within it is only parsed', () => {
  fc.assert(
    fc.property(fc.integer({ min: -4, max: 4 }), (delta) => {
      const { socket, send } = fakeSocket()
      const session = new RfbSession(socket as never)
      send(Buffer.alloc(LIMIT + delta))
      expect(session.closed).toBe(true)
      if (delta > 0) expect(session.error).toBe('The screen sent more than Score can hold.')
      // Within the bound the zeros are read as a handshake and refused for what they are, not for their size.
      else expect(session.error).not.toBe('The screen sent more than Score can hold.')
    }),
    { numRuns: 9 },
  )
})
