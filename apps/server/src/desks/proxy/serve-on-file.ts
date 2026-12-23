import { chmod, lstat, unlink } from 'node:fs/promises'
import { createServer } from 'node:net'
import type { Duplex } from 'node:stream'

/** Hands over each connection made at a file socket. */
export type Serve = (
  path: string,
  onConnection: (socket: Duplex) => void,
) => Promise<{ close(): Promise<void> }>

/** The folder around it has mode 0700, so nobody gets in before the file has its own. */
export const serveOnFile: Serve = async (path, onConnection) => {
  // Left by a Score that was killed. Anything but a socket stays, and listening then fails.
  const before = await lstat(path).catch(() => null)
  if (before?.isSocket()) await unlink(path)
  const server = createServer({ allowHalfOpen: true }, onConnection)
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(path, resolve)
  })
  server.on('error', () => {})
  const close = () => new Promise<void>((resolve) => server.close(() => resolve()))
  try {
    await chmod(path, 0o600)
  } catch (error) {
    await close()
    throw error
  }
  return { close }
}
