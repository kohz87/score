import { spawn } from 'node:child_process'
import { accessSync, constants, mkdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { StartDocker } from './docker-client.ts'

// The only file of this folder that starts a process (scripts/process-starts-static.test.mjs).

export const startProcess: StartDocker = (file, args, { env, stdin }) => {
  const child = spawn(file, args, { cwd: '/', env, stdio: 'pipe', windowsHide: true })
  const ended = new Promise<number | null>((resolve) => {
    child.on('error', () => resolve(null))
    child.on('close', (code) => resolve(code))
  })
  // A program that ends without reading its input isn't an error of ours.
  child.stdin.on('error', () => undefined)
  child.stdin.end(stdin)
  return {
    onOutput(listener) {
      child.stdout.on('data', (chunk: Buffer) => listener('out', chunk))
      child.stderr.on('data', (chunk: Buffer) => listener('err', chunk))
    },
    ended,
    kill() {
      child.kill('SIGKILL')
      child.stdout.destroy()
      child.stderr.destroy()
    },
  }
}

/** Never looked for in `PATH`, which a person's shell or a project can change. */
const PLACES = ['/usr/bin/docker', '/usr/local/bin/docker', '/bin/docker']

export function findDocker(places: readonly string[] = PLACES): string | null {
  for (const path of places)
    try {
      accessSync(path, constants.X_OK)
      if (statSync(path).isFile()) return path
    } catch {
      // Not here.
    }
  return null
}

/** Makes `<home>/docker-client` anew: `docker` reads its settings there, and there must be none. */
export function emptyClientFolder(home: string): string {
  const folder = join(home, 'docker-client')
  rmSync(folder, { recursive: true, force: true })
  mkdirSync(folder, { mode: 0o700 })
  return folder
}
