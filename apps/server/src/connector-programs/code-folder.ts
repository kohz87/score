import { createHash, randomBytes } from 'node:crypto'
import { constants as C } from 'node:fs'
import fs from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { isBlockedName, isGitName, isInside } from '../workspace/policy.ts'
import { WorkspaceAccess } from '../workspace/workspace-access.ts'
import type { ProgramPlace } from './place.ts'
import { ProgramError } from './types.ts'

// The code that a person approves: copied or fetched once into a folder of Score's, and from then on known by one hash over
// every name, right, link and byte in it. It is hashed again before every start.

export const CODE_MAX_FILES = 50_000
export const CODE_MAX_BYTES = 1024 ** 3
const TOO_MUCH = 'That is more than 50,000 files or 1 GB, so Score doesn’t take it as a program.'
const CHANGED = 'The folder changed while Score copied it. Try again.'
const TOGETHER = 16

export interface CodeFacts {
  hash: string
  files: number
  bytes: number
}
export const newCodeName = (): string => `code-${randomBytes(8).toString('hex')}`

/** Reads one file to its end, never through a link and never something that isn't a file. */
async function eachPiece(path: string, take: (piece: Buffer) => unknown): Promise<number> {
  const file = await fs.open(path, C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK)
  try {
    const stat = await file.stat()
    if (!stat.isFile()) throw new Error('Not a file')
    for await (const piece of file.createReadStream({ autoClose: false }))
      await take(piece as Buffer)
    return stat.mode
  } finally {
    await file.close()
  }
}

/** Counts what is taken, and throws when it is too much. */
function meter() {
  const seen = { files: 0, bytes: 0 }
  return {
    seen,
    entry: () => void ((seen.files += 1) > CODE_MAX_FILES && tooMuch()),
    piece: (piece: Buffer) => void ((seen.bytes += piece.length) > CODE_MAX_BYTES && tooMuch()),
  }
}
function tooMuch(): never {
  throw new ProgramError(TOO_MUCH)
}

/**
 * Whether a link in `root` leads out of it, walked as the kernel does: `..` after a link is the folder above where that led.
 * A name that isn't there leads nowhere.
 */
async function leadsOut(root: string, link: string): Promise<boolean> {
  let at = dirname(link)
  let left = [link.slice(at.length + 1)]
  for (let links = 0; left.length > 0;) {
    const [part, ...rest] = left as [string, ...string[]]
    left = rest
    if (part === '' || part === '.') continue
    at = part === '..' ? dirname(at) : join(at, part)
    if (!isInside(root, at)) return true
    if (part === '..' || !(await fs.lstat(at).catch(() => null))?.isSymbolicLink()) continue
    const target = await fs.readlink(at)
    if ((links += 1) > 40 || isAbsolute(target)) return true
    left = [...target.split('/'), ...left]
    at = dirname(at)
  }
  return false
}

/**
 * The hash of everything under `root`. Throws when something in it is neither a file, a folder nor a link, and when a link
 * leads out of it: what is there can change after a person's yes.
 */
export async function hashFolder(root: string): Promise<CodeFacts> {
  const { seen, entry, piece } = meter()
  const lines: string[] = []
  const line = (...parts: unknown[]) => lines.push(JSON.stringify(parts))
  const visit = async (folder: string): Promise<void> => {
    const names = await fs.readdir(join(root, folder))
    const one = async (name: string): Promise<void> => {
      const path = folder === '' ? name : `${folder}/${name}`
      const full = join(root, path)
      const stat = await fs.lstat(full)
      entry()
      if (stat.isDirectory()) {
        line('folder', path)
        await visit(path)
      } else if (stat.isSymbolicLink()) {
        if (await leadsOut(root, full))
          throw new ProgramError(
            `${path} is a link that leads out of this folder, and what is there could change after your yes. Put the file itself there, or leave the link out.`,
          )
        line('link', path, await fs.readlink(full))
      } else {
        const hash = createHash('sha256')
        const mode = await eachPiece(full, (some) => {
          piece(some)
          hash.update(some)
        })
        line('file', path, (mode & 0o111) !== 0, hash.digest('hex'))
      }
    }
    for (let at = 0; at < names.length; at += TOGETHER)
      await Promise.all(names.slice(at, at + TOGETHER).map(one))
  }
  await visit('')
  const hash = createHash('sha256').update(`connector-code:v1\n${lines.sort().join('\n')}`)
  return { hash: hash.digest('hex'), ...seen }
}

/** The same for one program of this computer. */
export async function hashFile(path: string): Promise<CodeFacts> {
  const hash = createHash('sha256').update('connector-file:v1\n')
  let bytes = 0
  await eachPiece(path, (piece) => {
    bytes += piece.length
    hash.update(piece)
  })
  return { hash: hash.digest('hex'), files: 1, bytes }
}

/**
 * Copies a person's folder, which an agent may be working in at this moment: each folder is held open while it is read, so a
 * name that is swapped for a link leads nowhere. Links are copied as links. Git's folder and files that hold keys by their
 * name stay behind.
 */
async function copyInto(source: string, target: string): Promise<void> {
  const { entry, piece } = meter()
  const access = new WorkspaceAccess(source, [])
  const visit = async (from: string, to: string): Promise<void> => {
    const dir = await access.acquireDir(from)
    try {
      for (const name of await fs.readdir(dir.base)) {
        if (isGitName(name) || isBlockedName(name)) continue
        const [here, there] = [`${dir.base}/${name}`, join(to, name)]
        const stat = await fs.lstat(here)
        entry()
        if (stat.isDirectory()) {
          await fs.mkdir(there, { mode: 0o700 })
          await visit(join(from, name), there)
        } else if (stat.isSymbolicLink()) await fs.symlink(await fs.readlink(here), there)
        else if (stat.isFile()) {
          const out = await fs.open(there, 'wx', 0o600)
          try {
            const mode = await eachPiece(here, async (some) => {
              piece(some)
              await out.appendFile(some)
            })
            await out.chmod((mode & 0o111) === 0 ? 0o400 : 0o500)
          } finally {
            await out.close()
          }
        }
      }
    } finally {
      await dir.close()
    }
  }
  await visit(source, target)
}

/** Copies the folder beside the program's own one, under a new name. */
export async function copyCode(source: string, place: ProgramPlace): Promise<string> {
  const name = newCodeName()
  const target = join(place.top, name)
  await fs.mkdir(target, { mode: 0o700 })
  try {
    await copyInto(source, target)
    return name
  } catch (error) {
    await fs.rm(target, { recursive: true, force: true })
    throw error instanceof ProgramError ? error : new ProgramError(CHANGED)
  }
}

/** Everything in the program's place that isn't its own folder, the way out or the code in use. */
export async function dropOldCode(place: ProgramPlace, keep: string | null): Promise<void> {
  for (const name of await fs.readdir(place.top).catch(() => []))
    if (/^(?:code|fetch|old)-[0-9a-f]{16}$/.test(name) && name !== keep)
      await fs.rm(join(place.top, name), { recursive: true, force: true })
}
