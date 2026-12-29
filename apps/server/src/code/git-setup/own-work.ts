import { randomBytes, randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises' // prettier-ignore
import path from 'node:path'
import { z } from 'zod'
import { HttpError } from '../../errors.ts'

// Where the first version of a folder is made (decision 258): beside the goals' copies, in the folder of the agents' workspaces. Not
// in Score's data folder, for no box ever gets into that (BUG NEW GG-24). Only two things ever lie in the person's folder: beside
// the index of a repository that is there already, and, when the disk is another one, the finished repository on its last step. For
// each such folder there is a record in Score's data, written before it is made, and nothing is taken away but what a record names,
// with the same number on the same disk. A name alone never says that something is Score's.

const MarkSchema = z.strictObject({
  path: z.string(),
  /** Absent: Score didn't get further than making it, so nothing of its own is in it. */
  is: z.strictObject({ dev: z.string(), ino: z.string() }).optional(),
})
type Mark = z.infer<typeof MarkSchema>
const MarksSchema = z.array(MarkSchema)

export interface OwnWork {
  /** A new empty folder, with its record. */
  makeAt(place: string): Promise<void>
  /** Takes away all of it, wherever it lies. */
  end(): Promise<void>
}
export interface OwnWorks {
  begin(): Promise<OwnWork>
  /** What a run left behind that was killed. What can't be taken away stays with its record, and holds nobody up. */
  clear(): Promise<void>
}

export interface Texts {
  keep(this: void, name: string, data: Buffer): Promise<void>
  /** Its number, which is the name of its file. */
  numberOf(this: void, name: string): number | undefined
}
/** The bytes of each file that is saved, in "texts" in this folder; a second text for one name takes the place of the first. */
export async function createTexts(place: string): Promise<Texts> {
  const folder = path.join(place, 'texts')
  const numbers = new Map<string, number>()
  await mkdir(folder)
  return {
    numberOf: (name) => numbers.get(name),
    async keep(name, data) {
      const n = numbers.get(name) ?? numbers.size
      numbers.set(name, n)
      await writeFile(path.join(folder, String(n)), data)
    },
  }
}

export const OWN_FAILURE = 'not_kept'
/** For the person: a failure of the disk under what Score makes on the way. Any other error stays what it is. */
export function ownFailure(error: unknown): unknown {
  const { code = '' } = error as NodeJS.ErrnoException
  if (!/^E[A-Z0-9]+$/.test(code)) return error
  const isFull = code === 'ENOSPC' || code === 'EDQUOT'
  const why = isFull
    ? 'the disk is full. Make room'
    : `it couldn’t write on the disk (${code}). Look into that`
  return new HttpError(500, OWN_FAILURE, `Score couldn’t keep the first version: ${why}, then try again. No Git was set up.`) // prettier-ignore
}

/** A name that nobody has. */
export const newName = () => `score-${randomBytes(16).toString('hex')}`

/** Under way in this Score. No other one has the same data folder (`db/lock.ts`). */
const underWay = new Set<string>()
/** Null when it isn't there. Any other failure goes on, for then nobody knows. */
const unlessGone = (error: NodeJS.ErrnoException) => {
  if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null
  throw error
}
const idOf = async (at: string) => {
  const found = await lstat(at, { bigint: true }).catch(unlessGone)
  return found && { dev: String(found.dev), ino: String(found.ino), isFolder: found.isDirectory() }
}

async function takeAway({ path: at, is }: Mark): Promise<void> {
  // It takes away an empty folder and nothing else.
  if (!is) return rmdir(at).catch(() => undefined)
  const found = await idOf(at)
  if (!found?.isFolder || found.dev !== is.dev || found.ino !== is.ino) return
  // Git's lock is Score's own when it is the same file as the index that was made here.
  const lock = path.join(path.dirname(at), 'index.lock')
  const [held, index] = [await idOf(lock), await idOf(path.join(at, 'index'))]
  if (held && index && held.dev === index.dev && held.ino === index.ino) await unlink(lock)
  await rm(at, { recursive: true, force: true })
}

/** `home`: Score's data folder. `onError`: what couldn't be taken away; the next `clear` tries again. */
export function createOwnWorks(home: string, onError: (error: unknown) => void): OwnWorks {
  const base = path.join(home, 'code', 'first')
  const recordOf = (id: string) => path.join(base, id, 'place.json')
  async function write(id: string, marks: readonly Mark[]): Promise<void> {
    const next = `${recordOf(id)}.new`
    await writeFile(next, JSON.stringify(marks), { flush: true })
    await rename(next, recordOf(id))
  }
  async function remove(id: string): Promise<void> {
    const text = await readFile(recordOf(id), 'utf8').catch(unlessGone)
    if (text !== null) for (const mark of MarksSchema.parse(JSON.parse(text))) await takeAway(mark)
    await rm(path.join(base, id), { recursive: true, force: true })
  }
  return {
    async begin() {
      const id = randomUUID()
      const marks: Mark[] = []
      underWay.add(id)
      try {
        await mkdir(path.join(base, id), { recursive: true, mode: 0o700 })
      } catch (error) {
        underWay.delete(id)
        throw error
      }
      return {
        async makeAt(place) {
          await write(id, [...marks, { path: place }])
          await mkdir(place, { mode: 0o700 })
          const { dev, ino } = await lstat(place, { bigint: true })
          marks.push({ path: place, is: { dev: String(dev), ino: String(ino) } })
          await write(id, marks)
        },
        async end() {
          await remove(id).catch(onError)
          underWay.delete(id)
        },
      }
    },
    async clear() {
      const ids = await readdir(base).catch(() => [])
      for (const id of ids) if (!underWay.has(id)) await remove(id).catch(onError)
    },
  }
}
