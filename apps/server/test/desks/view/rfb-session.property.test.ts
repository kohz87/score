import fc from 'fast-check'
import { expect, test } from 'vitest'
import { RfbSession } from '../../../src/desks/view/rfb-session.ts'
import { hello, rawRect, resizeRect, update } from './rfb-stream.ts'

// A socket cuts the screen's bytes anywhere. The pictures may not depend on where: they are compared with a plain model
// of the screen, not with a second run of the reader.

type Step =
  | { kind: 'paint'; at: [number, number, number, number]; seed: number }
  | { kind: 'resize'; width: number; height: number }
  | { kind: 'bell' }
  | { kind: 'clipboard'; length: number }
  | { kind: 'colours'; count: number }

const side = fc.integer({ min: 1, max: 12 })
const step: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant('paint' as const),
      at: fc.tuple(fc.nat(), fc.nat(), fc.nat(), fc.nat()),
      seed: fc.nat(255),
    }),
  },
  fc.record({ kind: fc.constant('resize' as const), width: side, height: side }),
  fc.constant({ kind: 'bell' as const }),
  fc.record({ kind: fc.constant('clipboard' as const), length: fc.nat(40) }),
  fc.record({ kind: fc.constant('colours' as const), count: fc.nat(5) }),
)

/** The stream of these steps, and where each picture is complete, as the model paints it. */
function record(width: number, height: number, steps: Step[]) {
  const stream = [hello(width, height)]
  const pictures: { end: number; picture: string }[] = []
  let screen = new Uint8Array(width * height * 4)
  for (const item of steps) {
    if (item.kind === 'paint') {
      const [a, b, c, d] = item.at
      const x = a % width
      const y = b % height
      const w = c % (width - x + 1)
      const h = d % (height - y + 1)
      const pixels = Uint8Array.from({ length: w * h * 4 }, (_, i) => (item.seed + i * 7) & 255)
      for (let row = 0; row < h; row++)
        for (let i = 0; i < w * 4; i++)
          screen[((y + row) * width + x) * 4 + i] = pixels[row * w * 4 + i]!
      stream.push(update(rawRect(x, y, w, h, pixels)))
    } else if (item.kind === 'resize') {
      width = item.width
      height = item.height
      screen = new Uint8Array(width * height * 4)
      stream.push(update(resizeRect(width, height)))
    } else if (item.kind === 'bell') {
      stream.push(Buffer.from([2]))
      continue
    } else if (item.kind === 'clipboard') {
      const head = Buffer.alloc(8)
      head[0] = 3
      head.writeUInt32BE(item.length, 4)
      stream.push(head, Buffer.alloc(item.length, 0xff))
      continue
    } else {
      const head = Buffer.alloc(6)
      head[0] = 1
      head.writeUInt16BE(item.count, 4)
      stream.push(head, Buffer.alloc(item.count * 6, 0xff))
      continue
    }
    pictures.push({
      end: Buffer.concat(stream).length,
      picture: `${width}x${height} ${Buffer.from(screen).toString('hex')}`,
    })
  }
  return { stream: Buffer.concat(stream), pictures }
}

const shown = (session: RfbSession) =>
  `${session.width}x${session.height} ${Buffer.from(session.pixels()).toString('hex')}`

test('the pictures are the same wherever the stream is cut', () => {
  fc.assert(
    fc.property(
      side,
      side,
      fc.array(step, { minLength: 1, maxLength: 12 }),
      fc.array(fc.nat(), { maxLength: 60 }),
      fc.array(fc.nat(), { maxLength: 4 }),
      (width, height, steps, anywhere, atPictures) => {
        const { stream, pictures } = record(width, height, steps)
        let receive: (chunk: Buffer) => void = () => undefined
        const socket = {
          write: () => true,
          destroy: () => undefined,
          on(event: string, handler: (chunk: Buffer) => void) {
            if (event === 'data') receive = handler
            return socket
          },
        }
        // A clock far from 0: nobody is looking, so the reader starts no timer.
        const session = new RfbSession(socket as never, () => 1_000_000)
        // Some cuts fall exactly where a picture is complete: there it can be compared before the next one starts.
        const cuts = [
          ...anywhere.map((cut) => cut % stream.length),
          ...(pictures.length ? atPictures.map((at) => pictures[at % pictures.length]!.end) : []),
          stream.length,
        ]
        let from = 0
        for (const end of [...new Set(cuts)].sort((a, b) => a - b)) {
          receive(stream.subarray(from, end))
          from = end
          const done = pictures.filter((picture) => picture.end <= end)
          expect(session.error).toBeNull()
          expect(session.seq).toBe(done.length)
          if (done.at(-1)?.end === end) expect(shown(session)).toBe(done.at(-1)!.picture)
        }
      },
    ),
    { numRuns: 150 },
  )
})
