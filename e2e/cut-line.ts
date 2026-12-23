import { createServer, request } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'

/** What one browser window is connected through, so that a test can cut it and mend it. */
export interface Line {
  /** For the `proxy` of a browser context. */
  server: string
  cut(): void
  mend(): void
  close(): Promise<void>
}

/** Playwright's own `setOffline` lets a stream go on that is open already; a lost connection doesn't. */
export async function openLine(): Promise<Line> {
  const sockets = new Set<Socket>()
  let whole = true
  const proxy = createServer((asked, answer) => {
    const url = new URL(asked.url!)
    // Only to the server of the tests on this computer.
    if (url.hostname !== '127.0.0.1') return void answer.writeHead(403).end()
    const { method, headers } = asked
    const onward = request(url, { method, headers }, (got) => {
      answer.writeHead(got.statusCode!, got.headers)
      got.pipe(answer)
      got.on('error', () => answer.destroy())
    })
    onward.on('error', () => answer.destroy())
    answer.on('close', () => onward.destroy())
    asked.pipe(onward)
  })
  proxy.on('connection', (socket) => {
    if (!whole) return void socket.destroy()
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  const drop = () => {
    for (const socket of sockets) socket.destroy()
  }
  await new Promise<void>((ready) => proxy.listen(0, '127.0.0.1', ready))
  return {
    server: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`,
    cut() {
      whole = false
      drop()
    },
    mend() {
      whole = true
    },
    close() {
      drop()
      return new Promise((closed) => proxy.close(() => closed()))
    },
  }
}
