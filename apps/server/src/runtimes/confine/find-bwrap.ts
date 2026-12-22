import { lstatSync, type Stats } from 'node:fs'
import { join } from 'node:path'

export type FoundBwrap =
  | {
      ok: true
      path: string
      /** An older install that runs as root to make its namespaces. Accepted, and said. */
      setuid: boolean
    }
  | { ok: false; reason: string }

type Facts = Pick<Stats, 'isFile' | 'uid' | 'mode'>

const lstat = (path: string): Facts | null => {
  try {
    return lstatSync(path)
  } catch {
    return null
  }
}

/** The system's bwrap. Never looked up on PATH: whoever can change PATH could put another program in its place. */
export function findBwrap(
  read: (path: string) => Facts | null = lstat,
  folders: readonly string[] = ['/usr/bin', '/bin'],
): FoundBwrap {
  let refused: string | null = null
  for (const folder of folders) {
    const path = join(folder, 'bwrap')
    const facts = read(path)
    if (facts === null) continue
    if (facts.isFile() && facts.uid === 0 && (facts.mode & 0o022) === 0 && facts.mode & 0o111)
      return { ok: true, path, setuid: (facts.mode & 0o4000) !== 0 }
    refused ??= path
  }
  return {
    ok: false,
    reason:
      refused === null
        ? 'bwrap isn’t installed.'
        : `${refused} isn’t a program that only the system can change, so Score doesn’t use it.`,
  }
}
