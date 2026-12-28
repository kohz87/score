import { chmodSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import type { Duplex } from 'node:stream'

// The way to an app in its box (decision 250), from Score's side: the box calls, Score answers. Lines wait here until the browser
// of the agent needs one. What the box says on a line that nobody took is no answer to anything, so that line is cut.

const KEPT = 32
const WAIT_MS = 5000

export interface AppLines {
  /** Null when none comes in time, or it is over, also by the signal. */
  take(signal?: AbortSignal): Promise<Duplex | null>
  close(): Promise<void>
}

export async function listenForApp(socketPath: string, waitMs = WAIT_MS): Promise<AppLines> {
  const spare: Socket[] = []
  const all = new Set<Socket>()
  const waiting: ((line: Socket | null) => void)[] = []
  let closed = false

  const drop = (line: Socket) => {
    const at = spare.indexOf(line)
    if (at >= 0) spare.splice(at, 1)
  }
  const hand = (line: Socket, to: (line: Socket) => void) => {
    line.removeAllListeners('data')
    // Not paused: whoever takes it listens as to any new connection, and nothing comes before the first request.
    to(line)
  }
  const server: Server = createServer((line) => {
    if (closed || spare.length >= KEPT) return void line.destroy()
    all.add(line)
    line.on('error', () => line.destroy())
    line.once('close', () => {
      all.delete(line)
      drop(line)
    })
    const next = waiting.shift()
    if (next) return hand(line, next)
    spare.push(line)
    line.once('data', () => line.destroy())
    line.once('end', () => {
      if (spare.includes(line)) line.destroy()
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(socketPath, () => {
      server.off('error', reject)
      resolve()
    })
  })
  server.on('error', () => undefined)
  chmodSync(socketPath, 0o600)

  return {
    take(signal) {
      if (closed || signal?.aborted) return Promise.resolve(null)
      return new Promise((resolve) => {
        const line = spare.shift()
        if (line) return hand(line, resolve)
        const done = (found: Socket | null) => {
          clearTimeout(timer)
          signal?.removeEventListener('abort', leave)
          resolve(found)
        }
        const leave = () => {
          waiting.splice(waiting.indexOf(done), 1)
          done(null)
        }
        const timer = setTimeout(leave, waitMs)
        signal?.addEventListener('abort', leave, { once: true })
        waiting.push(done)
      })
    },
    async close() {
      closed = true
      for (const done of waiting.splice(0)) done(null)
      const ended = new Promise<void>((resolve) => server.close(() => resolve()))
      for (const line of all) line.destroy()
      await ended
    },
  }
}

/** Whether the app answers at all, whatever it says. */
export async function answers(
  take: (signal: AbortSignal) => Promise<Duplex | null>,
  host: string,
  signal: AbortSignal,
): Promise<boolean> {
  const line = await take(signal)
  if (!line) return false
  return new Promise((resolve) => {
    let said = ''
    const end = (yes: boolean) => {
      signal.removeEventListener('abort', stop)
      line.destroy()
      resolve(yes)
    }
    const stop = () => end(false)
    if (signal.aborted) return stop()
    signal.addEventListener('abort', stop, { once: true })
    line.on('error', stop)
    line.on('close', stop)
    line.on('end', stop)
    line.on('data', (bytes: Buffer) => {
      said += bytes.toString('latin1')
      if (said.length >= 5) end(said.startsWith('HTTP/'))
    })
    line.resume()
    line.write(`GET / HTTP/1.1\r\nHost: ${host}\r\nAccept: text/html\r\nConnection: close\r\n\r\n`)
  })
}
