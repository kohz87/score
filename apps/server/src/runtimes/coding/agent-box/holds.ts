import { createHash } from 'node:crypto'
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { processStart } from '../proc.ts'
import { inFolder } from './in-folder.ts'
import type { Placeholder } from './survey.ts'

// Score's own empty files in a project (decision 266). Taken away while another command's box has one bound, the kernel would
// take it out of that box too, and the place would be free. So they go with the last command in this folder.

const LOCK_TRIES = 1_000
const LOCK_EVERY_MS = 10

const pause = (ms: number) => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
const me = () => `${process.pid}-${processStart(process.pid) ?? '0'}`
const lives = (mark: string): boolean => {
  const [pid, start] = mark.split('-')
  return processStart(Number(pid)) === start
}

function locked<T>(dir: string, act: () => T): T {
  const lock = join(dir, 'lock')
  for (let left = LOCK_TRIES; ; left -= 1)
    try {
      writeFileSync(lock, me(), { flag: 'wx', mode: 0o600 })
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      if (left === 0) throw new Error('Another command holds this project', { cause: error })
      let holder = ''
      try {
        holder = readFileSync(lock, 'utf8')
      } catch {
        // Given back in this moment.
      }
      // Empty: it is just being written.
      if (holder !== '' && !lives(holder)) rmSync(lock, { force: true })
      else pause(LOCK_EVERY_MS)
    }
  try {
    return act()
  } finally {
    rmSync(lock, { force: true })
  }
}

const isMark = (name: string) => /^\d+-\d+$/.test(name)
const madeIn = (dir: string): Placeholder[] => {
  try {
    return JSON.parse(readFileSync(join(dir, 'made.json'), 'utf8')) as Placeholder[]
  } catch {
    return []
  }
}

const fill = ({ path, text }: Placeholder) =>
  inFolder(dirname(path), (way) => {
    const at = join(way, basename(path))
    if (text === null) mkdirSync(at)
    else writeFileSync(at, text, { flag: 'wx' })
    return true
  })
/** Only while it is as Score made it. */
const clear = ({ path, text }: Placeholder) =>
  inFolder(dirname(path), (way) => {
    const at = join(way, basename(path))
    try {
      if (text === null) rmdirSync(at)
      else if (statSync(at).size === text.length && readFileSync(at, 'utf8') === text)
        unlinkSync(at)
    } catch {
      // Somebody uses it by now, so it is theirs.
    }
  })

export interface Hold {
  release(): void
}

/**
 * Looks at the project with `look`, puts Score's empty ones where it says, and keeps them until the last hold of this folder is
 * given back. Nothing else looks or takes away meanwhile. `alone`: no other command runs here.
 */
export function holdFolder<T extends { placeholders: readonly Placeholder[] }>(
  stateDir: string,
  folder: string,
  look: (alone: boolean) => T,
): Hold & { seen: T } {
  const dir = join(stateDir, createHash('sha256').update(folder).digest('hex').slice(0, 32))
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const mark = join(dir, me())
  const others = () => {
    const marks = readdirSync(dir).filter((name) => isMark(name) && name !== me())
    for (const name of marks) if (!lives(name)) rmSync(join(dir, name), { force: true })
    return marks.filter(lives).length > 0
  }
  const release = () =>
    locked(dir, () => {
      rmSync(mark, { force: true })
      if (others()) return
      for (const one of madeIn(dir)) clear(one)
      rmSync(join(dir, 'made.json'), { force: true })
    })
  const seen = locked(dir, () => {
    const found = look(!others())
    // Written down first: what a computer that goes off leaves behind is known then.
    const made = [...madeIn(dir), ...found.placeholders]
    writeFileSync(join(dir, 'made.json'), JSON.stringify(made), { mode: 0o600 })
    writeFileSync(mark, '', { mode: 0o600 })
    for (const one of found.placeholders)
      if (fill(one) === null) throw new Error(`${one.path} can’t be kept free`)
    return found
  })
  return { release, seen }
}
