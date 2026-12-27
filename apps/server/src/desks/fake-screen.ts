import type { Socket } from 'node:net'
import { duplexPair } from 'node:stream'
import type { FakeBrowser } from './browser/fake-browser.ts'
import { drawPage } from './browser/fake-picture.ts'

// The screen of a made-up desk: it speaks as Xvnc does to `RfbSession`, shows the page of the made-up browser, and turns a
// person's mouse and keys into theirs. Nothing of it leaves this process.

/** Bytes of each message of a client's by its first byte. `SetEncodings` (2) says its own length. */
const LENGTHS: Record<number, number> = { 0: 20, 3: 10, 4: 8, 5: 6 }
/** So soon a change of the page shows. */
const LOOK_MS = 50
const KEYS: Record<number, string> = {
  0xff08: 'Backspace',
  0xff09: 'Tab',
  0xff0d: 'Enter',
  0xff1b: 'Escape',
}

/** The viewer's end of a new connection to it. */
export function connectFakeScreen(browser: FakeBrowser): Socket {
  const [ours, theirs] = duplexPair()
  let pending = Buffer.alloc(0)
  /** Version, choice of sign-in, start. */
  let greeting = 0
  let pressed = false

  let shown: Buffer | null = null
  let looks: NodeJS.Timeout | undefined

  /** `changed`: only what differs is asked for, and as at a real screen the answer waits until something does. */
  const show = (changed: boolean) => {
    clearTimeout(looks)
    const drawn = browser.drawn()
    const [width, height] = drawn.size
    const dots = Buffer.from(drawPage(drawn))
    if (changed && shown?.equals(dots)) {
      looks = setTimeout(() => show(true), LOOK_MS)
      looks.unref()
      return
    }
    shown = dots
    const head = Buffer.alloc(16)
    head.writeUInt16BE(1, 2)
    head.writeUInt16BE(width, 8)
    head.writeUInt16BE(height, 10)
    theirs.write(Buffer.concat([head, dots]))
  }
  const hello = () => {
    const [width, height] = browser.drawn().size
    const start = Buffer.alloc(24)
    start.writeUInt16BE(width, 0)
    start.writeUInt16BE(height, 2)
    theirs.write(start)
  }
  function act(message: Buffer): void {
    const kind = message[0]
    if (kind === 3) show(message[1] === 1)
    if (kind === 4 && message[1] === 1) {
      const keysym = message.readUInt32BE(4)
      const key = KEYS[keysym]
      if (key !== undefined) browser.person({ key })
      else if (keysym >= 0x20 && keysym <= 0xff)
        browser.person({ type: String.fromCharCode(keysym) })
      else if (keysym >= 0x01000100)
        browser.person({ type: String.fromCodePoint(keysym - 0x01000000) })
    }
    if (kind === 5) {
      const down = (message[1]! & 1) === 1
      if (pressed && !down)
        browser.person({ click: [message.readUInt16BE(2), message.readUInt16BE(4)] })
      pressed = down
    }
  }
  /** One message, or false when it isn't whole yet. */
  function step(): boolean {
    const take = (length: number) => {
      if (pending.length < length) return null
      const taken = pending.subarray(0, length)
      pending = pending.subarray(length)
      return taken
    }
    if (greeting < 3) {
      if (!take(greeting === 0 ? 12 : 1)) return false
      greeting += 1
      if (greeting === 1) theirs.write(Buffer.from([1, 1]))
      else if (greeting === 2) theirs.write(Buffer.alloc(4))
      else hello()
      return true
    }
    const kind = pending[0]
    if (kind === undefined || (kind === 2 && pending.length < 4)) return false
    const length = kind === 2 ? 4 + 4 * pending.readUInt16BE(2) : LENGTHS[kind]
    // Nothing else is ever sent by Score.
    if (length === undefined) return (theirs.destroy(), false)
    const message = take(length)
    if (message) act(message)
    return message !== null
  }
  theirs.on('error', () => undefined)
  theirs.on('close', () => clearTimeout(looks))
  theirs.on('end', () => theirs.destroy())
  theirs.on('data', (chunk: Buffer) => {
    pending = Buffer.concat([pending, chunk])
    while (step());
  })
  theirs.write('RFB 003.008\n')
  return ours as unknown as Socket
}
