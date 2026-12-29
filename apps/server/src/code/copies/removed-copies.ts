import { randomUUID } from 'node:crypto'
import { chmod, lstat, mkdir, readdir, readFile, realpath, rename, rmdir, unlink, writeFile } from 'node:fs/promises' // prettier-ignore
import path from 'node:path'
import { z } from 'zod'
import { DISK_FREE_MIN_BYTES, type Disk } from '../../runtimes/score/sandbox/disk-guard.ts'
import { withKeyedLock } from '../../keyed-lock.ts'
import { WorkspaceAccess } from '../../workspace/workspace-access.ts'
import { MADE_AGAIN } from '../git-setup/leave-out.ts'
import { ID, isThere, partsOf, removeTree, type MayGo } from './copy-place.ts'
import type { CopyRow } from './copy-store.ts'
import { bytesToWrite, copyTree, isSame, walkTree } from './copy-tree.ts'
import { NotKept, noteOfKept, staysWords } from './removed-words.ts'

// Nothing of a copy is deleted at once (decision 259). All of it goes to `<Score's data>/removed-copies/<id>/copy`, with its whole Git,
// and lies there for 30 days: also what nobody could name. Only known folders of packages and caches that Git ignores go at once. A
// record beside it says what it is, written before anything is moved, and after the time only what it names goes: that folder with
// that number on the disk.

export const KEEP_DAYS = 30
export const KEEP_MAX_BYTES = 2 * 1024 ** 3
const DAY_MS = 86_400_000
const [RECORD, NOTE, WHOLE, PART] = ['record.json', 'About this folder.txt', 'copy', 'copy.part']

const RecordSchema = z.strictObject({
  ...{ id: z.string().regex(ID), at: z.iso.datetime(), from: z.string(), source: z.string() },
  ...{ branch: z.string().nullable(), main: z.string() },
  /** The number of the folder "copy". Absent: it isn't whole yet, so what it is made from is still there. */
  ino: z.string().optional(),
  /** The copy, when that isn't the id of this: something was written in it after it was kept once. */
  of: z.string().regex(ID).optional(),
  /** Ways of the packages and caches in it that needn't be kept. */
  goes: z.array(z.string()).optional(),
  /** How long it has lain here by the clock, a day at most from one look to the next, and when the last look was. */
  ...{ age: z.number().optional(), seen: z.iso.datetime().optional() },
})
type Record = z.infer<typeof RecordSchema>
type Kept = Pick<CopyRow, 'id' | 'root' | 'source' | 'branch' | 'main'>
export interface KeptFiles {
  /** Names in the copy. */
  inside: readonly string[]
  /** And all that lies in the folders above it. */
  above: boolean
}
export interface RemovedCopies {
  /** Before Remove: which folders go at once, why it can't be removed, and where the rest will lie. */
  look(row: CopyRow): Promise<{ goes: string[]; stays: string | null; where: string }>
  /**
   * All that has to be kept of it is in Score's data folder when this ends. Rejects with `NotKept`: then nothing was removed. Comes
   * back with whether a file is there as it is now, for right before it goes.
   */
  keep(row: CopyRow): Promise<MayGo>
  /** The same for single files, which stay where they are. Returns where they are kept. */
  keepFiles(row: CopyRow, files: KeptFiles): Promise<string>
  /** What is older than 30 days goes. */
  clear(): Promise<void>
}

const asBytes = (name: string) => Buffer.from(name).toString('latin1')
const goesOf = (records: readonly Record[]) => records.flatMap(({ goes = [] }) => goes.map(asBytes))
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code
const inoOf = (at: string): Promise<string | null> =>
  lstat(at, { bigint: true }).then(
    ({ ino }) => String(ino),
    (error: unknown) => {
      if (codeOf(error) === 'ENOENT') return null
      throw error
    },
  )

/** Folders that a program makes again by their names and by what lies beside them, whatever Git says of them. */
async function madeAgainIn(root: string): Promise<string[]> {
  const access = new WorkspaceAccess(root, [])
  const [found, open]: [string[], string[]] = [[], ['']]
  while (open.length > 0) {
    const at = open.pop()!
    // One that can't be read is kept as it is.
    const held = await access.acquireDir(path.join(root, at)).catch(() => null)
    if (held === null) continue
    try {
      for (const entry of await readdir(held.base, { withFileTypes: true })) {
        const { name } = entry
        if (!entry.isDirectory() || name === '.git') continue
        const tells = Object.hasOwn(MADE_AGAIN.folders, name) ? MADE_AGAIN.folders[name] : undefined
        let isOne = tells?.length === 0
        for (const tell of tells ?? []) isOne ||= await isThere(`${held.base}/${tell}`)
        ;(isOne ? found : open).push(path.join(at, name))
      }
    } finally {
      await held.close()
    }
  }
  return found
}

export function createRemovedCopies(deps: {
  /** Score's data folder, and the person's home. */
  home: string
  person: string
  disk: Disk
  max?: number
  ignored(row: CopyRow, names: readonly string[]): Promise<ReadonlySet<string>>
  clock(): number
  onError(this: void, error: unknown): void
}): RemovedCopies {
  const { home, person, disk, max = KEEP_MAX_BYTES, ignored, clock, onError } = deps
  const base = path.join(home, 'removed-copies')
  const own = (id: string, ...names: string[]) => path.join(base, id, ...names)
  const whereOf = (id: string) => {
    const rel = path.relative(person, own(id))
    return rel.startsWith('..') ? own(id) : `~/${rel}`
  }
  const size = (folder: string) => disk.size(folder, new AbortController().signal)
  /** What a folder is kept in and what is told of it change only one after another. */
  const alone = <T>(id: string, work: () => Promise<T>) => withKeyedLock(`removed-copy:${id}`, work)

  async function plan(row: CopyRow) {
    const { root, id, source } = row
    const { place, way } = partsOf(root, id)
    const names = await madeAgainIn(root)
    // Without Git's word they are kept too.
    const known = names.length
      ? await ignored(row, names).catch(() => new Set<string>())
      : new Set()
    const goes = names.filter((name) => known.has(name))
    let bytes = await size(path.join(place, way[0]!))
    for (const name of goes) bytes -= await size(path.join(root, name))
    // The history that the project has too doesn't count, or a large project's copy could never go.
    bytes -= Math.min(await size(path.join(root, '.git')), await size(path.join(source, '.git')))
    return { goes, stays: bytes > max ? staysWords(bytes, max, root) : null }
  }

  async function begin(row: Kept, id: string, goes?: string[]): Promise<Record> {
    const { root: from, source, branch, main } = row
    await mkdir(own(id), { recursive: true, mode: 0o700 })
    const at = new Date(clock()).toISOString()
    await writeFile(own(id, NOTE), noteOfKept({ from, source, branch }))
    const of = goes && row.id !== id ? { of: row.id } : {}
    const record = { id, at, from, source, branch, main, ...of, ...(goes && { goes }) }
    await write(record)
    return record
  }
  async function write(record: Record): Promise<void> {
    const next = own(record.id, `${RECORD}.new`)
    await writeFile(next, JSON.stringify(record), { flush: true })
    await rename(next, own(record.id, RECORD))
  }
  async function read(id: string): Promise<Record | null> {
    const text = await readFile(own(id, RECORD), 'utf8').catch((error: unknown) => {
      if (codeOf(error) === 'ENOENT') return null
      throw error
    })
    if (text === null) return null
    const record = RecordSchema.parse(JSON.parse(text))
    return record.id === id ? record : null
  }
  /** The record goes last, so a removal that was cut off is done to its end by the next one. */
  async function takeAway(id: string): Promise<void> {
    const record = await read(id)
    if (record === null) return
    const ino = await inoOf(own(id, WHOLE))
    if (ino !== null && ino !== record.ino)
      throw new Error(`${own(id, WHOLE)} isn’t the folder that Score kept, so it stays.`)
    const held = await new WorkspaceAccess(await realpath(own(id)), []).strictParent([])
    try {
      const { dev } = await lstat(`${held.base}/.`)
      for (const name of [PART, WHOLE]) await removeTree(held.base, Buffer.from(name), dev)
      for (const name of [NOTE, `${RECORD}.new`, RECORD])
        await unlink(`${held.base}/${name}`).catch(() => undefined)
    } finally {
      await held.close()
    }
    await rmdir(own(id)).catch(() => undefined)
  }

  /** On the same disk one step, and nothing is copied. False: it is another disk. */
  async function move(top: string, record: Record): Promise<boolean> {
    const st = await lstat(top)
    // A folder can only be moved by someone who may write in it.
    if (st.isDirectory() && (st.mode & 0o700) !== 0o700) await chmod(top, 0o700)
    await write({ ...record, ino: (await inoOf(top))! })
    try {
      await rename(top, own(record.id, WHOLE))
      return true
    } catch (error) {
      if (codeOf(error) !== 'EXDEV') throw error
      await write(record)
      return false
    }
  }
  async function assertSpace(id: string, bytes: number): Promise<void> {
    if ((await disk.free(own(id))) < bytes + DISK_FREE_MIN_BYTES)
      throw Object.assign(new Error('There is too little space for it.'), { code: 'ENOSPC' })
  }
  async function copyOver(top: string, record: Record): Promise<void> {
    const leave = new Set(record.goes?.map(asBytes))
    await assertSpace(record.id, await bytesToWrite(Buffer.from(top), leave))
    const { dev } = await lstat(top)
    await copyTree(Buffer.from(top), Buffer.from(own(record.id, PART)), dev, leave)
    await write({ ...record, ino: (await inoOf(own(record.id, PART)))! })
    await rename(own(record.id, PART), own(record.id, WHOLE))
  }
  /** What went along and needn't be kept. Where that fails it only lies there for as long as the rest. */
  async function prune(kept: string, goes: readonly string[]): Promise<void> {
    for (const name of goes)
      try {
        const parts = name.split('/')
        const held = await new WorkspaceAccess(await realpath(kept), []).strictParent(parts.slice(0, -1)) // prettier-ignore
        try {
          await removeTree(
            held.base,
            Buffer.from(parts.at(-1)!),
            (await lstat(`${held.base}/.`)).dev,
          )
        } finally {
          await held.close()
        }
      } catch (error) {
        onError(error)
      }
  }
  /** Undoes what was begun here when it fails; what it was to be made from is still there then. */
  async function orNothing<T>(
    id: string,
    what: 'copy' | 'files',
    work: () => Promise<T>,
  ): Promise<T> {
    return alone(id, async () => {
      try {
        return await work()
      } catch (error) {
        await takeAway(id).catch(onError)
        throw error instanceof NotKept ? error : new NotKept(what, error)
      }
    })
  }
  async function keepWhole(row: CopyRow, top: string, id: string): Promise<Record> {
    const { way } = partsOf(row.root, row.id)
    const [record, isMoved] = await orNothing(id, 'copy', async () => {
      const { goes, stays } = await plan(row)
      if (stays !== null) throw new NotKept('copy', null, stays)
      await takeAway(id)
      const begun = await begin(
        row,
        id,
        goes.map((name) => path.join(...way.slice(1), name)),
      )
      if (await move(top, begun)) return [begun, true] as const
      await copyOver(top, begun)
      return [begun, false] as const
    })
    if (isMoved) await prune(own(id, WHOLE), record.goes ?? [])
    return record
  }
  const idsHere = async () => (await readdir(base).catch(() => [])).filter((id) => ID.test(id))
  /** Where all of this copy was kept before, whole each time. */
  async function keptOf(copy: string): Promise<Record[]> {
    const found: Record[] = []
    for (const id of await idsHere()) {
      const record = await read(id).catch(() => null)
      if (record?.ino === undefined || (record.of ?? id) !== copy) continue
      if ((await inoOf(own(id, WHOLE))) === record.ino) found.push(record)
    }
    return found
  }
  /** Byte for byte, and in one that no link leads out of. */
  async function isKeptIn(records: readonly Record[]): Promise<MayGo> {
    const goes = goesOf(records)
    const wholes: Buffer[] = []
    for (const { id } of records)
      wholes.push(await realpath(own(id, WHOLE), { encoding: 'buffer' }))
    return async (at, way) => {
      if (goes.some((one) => way === one || way.startsWith(`${one}/`))) return true
      const st = await lstat(at).catch(() => null)
      // Pipes and sockets have nothing in them.
      if (st && !st.isFile() && !st.isSymbolicLink()) return true
      for (const whole of wholes) {
        const there = Buffer.concat([whole, Buffer.from(way && `/${way}`, 'latin1')])
        const folder = there.subarray(0, there.lastIndexOf('/'))
        const real = await realpath(folder, { encoding: 'buffer' }).catch(() => null)
        if (real?.equals(folder) && (await isSame(at, there))) return true
      }
      return false
    }
  }
  async function isAllKept(top: string, records: readonly Record[]): Promise<boolean> {
    if (records.length === 0) return false
    const isKept = await isKeptIn(records)
    let isAll = true
    await walkTree(Buffer.from(top), new Set(goesOf(records)), async (at, way, st) => {
      if (isAll && !st.isDirectory()) isAll = await isKept(at, way)
    })
    return isAll
  }

  return {
    async look(row) {
      const { goes, stays } = await plan(row)
      const names = new Set(goes.map((name) => path.basename(name)))
      return { goes: [...names].sort(), stays, where: whereOf(row.id) }
    },
    async keep(row) {
      const { id } = row
      const { place, way } = partsOf(row.root, id)
      // Away, and so perhaps the copy isn't gone.
      if (!(await isThere(place))) throw new Error('Score’s folder for copies isn’t there.')
      const held = await new WorkspaceAccess(place, [])
        .acquireDir(place)
        .catch((error: unknown) => {
          throw new NotKept('copy', error)
        })
      try {
        const top = `${held.base}/${way[0]!}`
        const kept = await keptOf(id)
        // An earlier try can have kept it, and only its removal was cut off. What was written since is kept beside that.
        if ((await isThere(top)) && !(await isAllKept(top, kept)))
          kept.push(await keepWhole(row, top, kept.length === 0 ? id : randomUUID()))
        return await isKeptIn(kept)
      } finally {
        await held.close()
      }
    },
    async keepFiles(row, { inside, above }) {
      const id = randomUUID()
      const { place, way } = partsOf(row.root, row.id)
      await orNothing(id, 'files', async () => {
        const record = await begin(row, id)
        await mkdir(own(id, WHOLE), { mode: 0o700 })
        await write({ ...record, ino: (await inoOf(own(id, WHOLE)))! })
        const { dev } = await lstat(row.root)
        const [from, itself] = [path.join(place, way[0]!), new Set([path.join(...way.slice(1))])]
        let bytes = above ? await bytesToWrite(Buffer.from(from), itself) : 0
        for (const name of inside) bytes += await bytesToWrite(Buffer.from(path.join(row.root, name)), new Set()) // prettier-ignore
        await assertSpace(id, bytes)
        const to = new WorkspaceAccess(await realpath(own(id, WHOLE)), [])
        for (const name of inside) {
          const parts = name.split('/')
          const folder = await new WorkspaceAccess(row.root, []).strictParent(parts.slice(0, -1))
          try {
            const at = await to.madeParent(['in the copy', ...parts.slice(0, -1)], () => undefined)
            try {
              const [one, other] = [folder, at].map((held) =>
                Buffer.from(`${held.base}/${parts.at(-1)!}`),
              )
              await copyTree(one!, other!, dev, new Set())
            } finally {
              await at.close()
            }
          } finally {
            await folder.close()
          }
        }
        if (!above) return
        const beside = Buffer.from(path.join(to.root, 'above the copy'))
        await copyTree(Buffer.from(from), beside, dev, itself)
      })
      return whereOf(id)
    },
    async clear() {
      for (const id of await idsHere())
        await alone(id, async () => {
          const record = await read(id)
          if (record === null) return
          // A clock can be wrong, or set, or jump: no look adds more than a day, so nothing goes before 30 of them.
          const since = clock() - Date.parse(record.seen ?? record.at)
          const age = (record.age ?? 0) + Math.min(Math.max(since, 0), DAY_MS)
          if (age >= KEEP_DAYS * DAY_MS) await takeAway(id)
          else await write({ ...record, age, seen: new Date(clock()).toISOString() })
        }).catch(onError)
    },
  }
}
