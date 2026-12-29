import { randomUUID } from 'node:crypto'
import { chmod, lstat, mkdir, readdir, readFile, realpath, rename, rmdir, unlink, writeFile } from 'node:fs/promises' // prettier-ignore
import path from 'node:path'
import { z } from 'zod'
import { DISK_FREE_MIN_BYTES, type Disk } from '../../runtimes/score/sandbox/disk-guard.ts'
import { WorkspaceAccess } from '../../workspace/workspace-access.ts'
import { MADE_AGAIN } from '../git-setup/leave-out.ts'
import { ID, isThere, partsOf, removeTree } from './copy-place.ts'
import type { CopyRow } from './copy-store.ts'
import { copyTree } from './copy-tree.ts'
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
})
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
  /** All that has to be kept of it is in Score's data folder when this ends. Rejects with `NotKept`: then nothing was removed. */
  keep(row: CopyRow): Promise<void>
  /** The same for single files, which stay where they are. Returns where they are kept. */
  keepFiles(row: CopyRow, files: KeptFiles): Promise<string>
  /** What is older than 30 days goes. */
  clear(): Promise<void>
}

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
    return { goes, bytes, stays: bytes > max ? staysWords(bytes, max, root) : null }
  }

  async function begin(row: Kept, id: string): Promise<z.infer<typeof RecordSchema>> {
    const { root: from, source, branch, main } = row
    await mkdir(own(id), { recursive: true, mode: 0o700 })
    const at = new Date(clock()).toISOString()
    const until = new Date(clock() + KEEP_DAYS * DAY_MS).toISOString().slice(0, 10)
    await writeFile(own(id, NOTE), noteOfKept({ from, source, branch, until }))
    const record = { id, at, from, source, branch, main }
    await write(record)
    return record
  }
  async function write(record: z.infer<typeof RecordSchema>): Promise<void> {
    const next = own(record.id, `${RECORD}.new`)
    await writeFile(next, JSON.stringify(record), { flush: true })
    await rename(next, own(record.id, RECORD))
  }
  async function read(id: string): Promise<z.infer<typeof RecordSchema> | null> {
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
  async function move(top: string, record: z.infer<typeof RecordSchema>): Promise<boolean> {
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
  async function copyOver(
    top: string,
    record: z.infer<typeof RecordSchema>,
    bytes: number,
    leave: string[],
  ) {
    if ((await disk.free(own(record.id))) < bytes + DISK_FREE_MIN_BYTES)
      throw Object.assign(new Error('There is too little space for it.'), { code: 'ENOSPC' })
    const names = leave.map((name) => Buffer.from(name).toString('latin1'))
    const { dev } = await lstat(top)
    await copyTree(Buffer.from(top), Buffer.from(own(record.id, PART)), dev, new Set(names))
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
    try {
      return await work()
    } catch (error) {
      await takeAway(id).catch(onError)
      throw error instanceof NotKept ? error : new NotKept(what, error)
    }
  }

  return {
    async look(row) {
      const { goes, stays } = await plan(row)
      const names = new Set(goes.map((name) => path.basename(name)))
      return { goes: [...names].sort(), stays, where: whereOf(row.id) }
    },
    async keep(row) {
      const { id, root } = row
      const { place, way } = partsOf(root, id)
      // Away, and so perhaps the copy isn't gone.
      if (!(await isThere(place))) throw new Error('Score’s folder for copies isn’t there.')
      const held = await new WorkspaceAccess(place, [])
        .acquireDir(place)
        .catch((error: unknown) => {
          throw new NotKept('copy', error)
        })
      try {
        const top = `${held.base}/${way[0]!}`
        if (!(await isThere(top))) return
        // An earlier try kept all of it, and only its removal was cut off.
        const before = await read(id).catch(() => null)
        if (before?.ino !== undefined && (await inoOf(own(id, WHOLE))) === before.ino) return
        const moved = await orNothing(id, 'copy', async () => {
          const { goes, bytes, stays } = await plan(row)
          if (stays !== null) throw new NotKept('copy', null, stays)
          await takeAway(id)
          const record = await begin(row, id)
          if (await move(top, record)) return goes
          const inTop = goes.map((name) => path.join(...way.slice(1), name))
          await copyOver(top, record, bytes, inTop)
          return []
        })
        await prune(own(id, WHOLE, ...way.slice(1)), moved)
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
        const to = new WorkspaceAccess(await realpath(own(id, WHOLE)), [])
        for (const name of inside) {
          const parts = name.split('/')
          const from = await new WorkspaceAccess(row.root, []).strictParent(parts.slice(0, -1))
          try {
            const at = await to.madeParent(['in the copy', ...parts.slice(0, -1)], () => undefined)
            try {
              const [one, other] = [from, at].map((held) =>
                Buffer.from(`${held.base}/${parts.at(-1)!}`),
              )
              await copyTree(one!, other!, dev, new Set())
            } finally {
              await at.close()
            }
          } finally {
            await from.close()
          }
        }
        if (!above) return
        const way1 = new Set([path.join(...way.slice(1))])
        const from = Buffer.from(path.join(place, way[0]!))
        await copyTree(from, Buffer.from(path.join(to.root, 'above the copy')), dev, way1)
      })
      return whereOf(id)
    },
    async clear() {
      const ids = await readdir(base).catch(() => [])
      for (const id of ids)
        if (ID.test(id))
          try {
            const record = await read(id)
            if (record && clock() - Date.parse(record.at) > KEEP_DAYS * DAY_MS) await takeAway(id)
          } catch (error) {
            onError(error)
          }
    },
  }
}
