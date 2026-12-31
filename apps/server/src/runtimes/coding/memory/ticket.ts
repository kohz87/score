import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { closeSync, constants, openSync, rmSync, writeSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const MKFIFO = '/usr/bin/mkfifo'

export interface Ticket {
  /** What the bridge opens. It gives its text once. */
  path: string
  /** Any number of times. */
  close(): void
}

/**
 * The word with which one launch opens its line, in a named pipe beside the socket: it is in the kernel's memory, never on a disk, in
 * an argument or in the environment. Whoever reads it takes it out. Score holds the pipe open, or its text would be gone at once.
 */
export async function ticketFor(socket: string, token: string): Promise<Ticket> {
  const path = join(dirname(socket), `t-${randomBytes(8).toString('hex')}`)
  await run(MKFIFO, ['-m', '600', path], { timeout: 5_000 })
  let held: number | null = null
  const close = () => {
    if (held !== null) closeSync(held)
    held = null
    rmSync(path, { force: true })
  }
  try {
    held = openSync(path, constants.O_RDWR | constants.O_NONBLOCK)
    writeSync(held, JSON.stringify({ socket, token }))
  } catch (error) {
    close()
    throw error
  }
  return { path, close }
}
