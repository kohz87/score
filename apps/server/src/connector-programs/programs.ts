import {
  ProgramFolderSchema,
  type ConnectorProgram,
  type CreateProgramRequest,
  type PutProgramRequest,
} from '@score/contract'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from '../db/index.ts'
import { holdsMcpSecret, mcpServerRow, withoutMcpSecrets } from '../domain/mcp-servers/store.ts'
import { saveMcpTools, usableTools } from '../domain/mcp-servers/tools.ts'
import { withKeyedLock } from '../keyed-lock.ts'
import { redact, withoutKnownSecrets } from '../redact.ts'
import { variableProblem } from './code-words.ts'
import type { KeeperDeps, ProgramAnswer, ProgramKeeper } from './keeper-types.ts'
import type { Known, ProgramMaker } from './maker.ts'
import { toHide, type Said } from './said.ts'
import {
  approveProgram,
  changeProgram,
  forgetProgram,
  insertProgram,
  ownKey,
  programRow,
  programRows,
  removedPrograms,
  takeOwn,
  UnreadableProgram,
  type ProgramSeals,
} from './store.ts'
import { ProgramError, type ProgramRow, type ProgramWords } from './types.ts'
import { meaningOf } from './words.ts'

// Connectors that are programs, joined (RT.R3-11): what the routes may do with one, and what the tools may. A tool can only
// ask for a program that a person approved; it can't change one, fetch one or say yes to one.

/** What a person typed can't be taken as it is: a sentence for the page. */
export class ProgramRefusal extends Error {
  override readonly name = 'ProgramRefusal'
  constructor(
    readonly kind: 'words' | 'taken' | 'other' | 'gone',
    message: string,
  ) {
    super(message)
  }
}
const OTHER = 'This program changed. Look at it again.'
const GONE = 'Couldn’t find that connector.'
const SAID_SHOWN = 4000
/** Of a row that can't be read nothing is said but that. */
const UNREADABLE = {
  ...{ command: '?', args: [], env: [], network: 'none', folders: [], source: null, fetches: null },
  ...{
    code: null,
    state: 'broken',
    digest: '0'.repeat(64),
    running: false,
    said: '',
    stored: false,
  },
  changedAt: null,
} satisfies Omit<ConnectorProgram, 'problem'>
const UNSHOWN = 'its name holds a character that can’t be shown, or is too long. Rename the folder.'

export interface ProgramsDeps {
  db: ScoreDb
  seals: ProgramSeals
  keeper: ProgramKeeper
  maker: ProgramMaker
  /** The folder of all desks, for a new one. */
  base(this: void): string
  /** The real path of a folder a person named, or a `ProgramError` with the reason. */
  folder(this: void, path: string): Promise<string>
  now(this: void): number
  onError(this: void, error: unknown): void
  /** Something about this one is another now: whoever shows it reads it again. */
  onChange(this: void, id: string): void
}
export type ConnectorPrograms = ReturnType<typeof createConnectorPrograms>
/** All that the tools of agents get. */
export type ProgramTools = Pick<ConnectorPrograms, 'call' | 'learn'>

export function createConnectorPrograms(deps: ProgramsDeps) {
  const { db, seals, keeper, maker, folder: realFolder, onError, onChange } = deps
  const now = () => new Date(deps.now()).toISOString()
  // Tests kill a server while it works, and make the next one in the same process.
  const mine = randomUUID()
  const locked = <T>(id: string, work: () => Promise<T>) =>
    withKeyedLock(`connector-program:${mine}:${id}`, work)
  const fetching = new Map<string, AbortController>()
  const rowOf = (id: string) => db.read((sqlite) => programRow(sqlite, id))

  // The redactor knows every stored value before the first request. One that doesn't open stops nothing: its program says so.
  for (const row of programRows(db.sqlite))
    try {
      seals.open(row)
    } catch {
      // Told when it is needed.
    }

  function meaning(command: string, args: readonly string[], source: boolean): Known {
    const said = meaningOf(command, args, source)
    if (said.kind === 'no') throw new ProgramRefusal('words', said.why)
    return said
  }
  /** Its values that are to be found in no answer; none when they don't open. */
  function secretsOf(row: ProgramRow): string[] {
    try {
      return toHide(seals.open(row))
    } catch {
      return []
    }
  }
  const secrets = (id: string): string[] => {
    try {
      const row = rowOf(id)
      return row ? secretsOf(row) : []
    } catch {
      return []
    }
  }
  /** The end of what it wrote, without the values of the program that wrote it and without those that are stored now. */
  function shownEnd({ text, values }: Said, stored: readonly string[]): string {
    const clean = redact(withoutMcpSecrets(text, [...values, ...stored])).trimEnd()
    if (clean.length <= SAID_SHOWN) return clean
    const cut = clean.slice(-SAID_SHOWN)
    return cut.slice(cut.indexOf('\n') + 1)
  }

  /** A link can lead to a name that nobody typed, so the real one is looked at like a typed one. */
  async function placeOf(path: string): Promise<string> {
    const real = await realFolder(path)
    if (!ProgramFolderSchema.shape.path.safeParse(real).success)
      throw new ProgramRefusal('words', `${path}: ${UNSHOWN}`)
    return real
  }

  /** The words as they are stored: real paths, sealed values. */
  async function wordsOf(
    id: string,
    body: Pick<PutProgramRequest, 'command' | 'args' | 'env' | 'network' | 'folders' | 'source'>,
    before: ProgramRow | null,
  ): Promise<ProgramWords> {
    const { command, args, network } = body
    try {
      const folders = []
      for (const { path, write } of body.folders) folders.push({ path: await placeOf(path), write })
      if (new Set(folders.map(({ path }) => path)).size !== folders.length)
        throw new ProgramRefusal('words', 'Two of these folders are the same one.')
      const source = body.source === undefined ? null : await placeOf(body.source)
      const env = body.env.map(({ name, value }) => {
        const why = variableProblem(name, value ?? '')
        if (why !== null) throw new ProgramRefusal('words', why)
        const sealed =
          value === undefined
            ? before?.env.find((one) => one.name === name)?.sealed
            : seals.seal(id, name, value)
        if (sealed === undefined) throw new ProgramRefusal('words', `Enter a value for ${name}.`)
        return { name, sealed }
      })
      return { command, args, env, network, folders, source }
    } catch (error) {
      if (error instanceof ProgramError) throw new ProgramRefusal('words', error.message)
      throw error
    }
  }
  const asRefusal = (error: unknown): unknown =>
    error instanceof ProgramError ? new ProgramRefusal('words', error.message) : error

  async function forget(at: { id: string; base: string }): Promise<void> {
    if (!(await keeper.stop(at.id))) return
    await maker.forget(at)
    db.tx((sqlite) => forgetProgram(sqlite, at.id))
  }

  async function fetchCode(id: string, digest: string, signal: AbortSignal): Promise<void> {
    const row = rowOf(id)
    if (row?.digest !== digest) throw new ProgramRefusal('other', OTHER)
    const means = meaning(row.command, row.args, row.source !== null)
    if (means.kind !== 'package')
      throw new ProgramRefusal('words', 'There is nothing to fetch for this program.')
    if (!(await keeper.stop(id)))
      throw new ProgramError('It is still ending. Try again in a moment.')
    keeper.tryAgain(id)
    const code = await maker.fetch(row, means, signal)
    const stored = db.tx((sqlite) => {
      if (programRow(sqlite, id)?.digest !== digest) return false
      changeProgram(sqlite, id, row, code, now())
      return true
    })
    await maker.tidy(row, stored ? code : row.code)
    onChange(id)
    if (!stored) throw new ProgramRefusal('other', OTHER)
  }

  return {
    /** Null: this connector has an address. */
    view(sqlite: DatabaseSync, id: string): ConnectorProgram | null {
      let row: ProgramRow | null
      try {
        row = programRow(sqlite, id)
      } catch (error) {
        if (error instanceof UnreadableProgram) return { ...UNREADABLE, problem: error.message }
        throw error
      }
      if (!row) return null
      const said = meaningOf(row.command, row.args, row.source !== null)
      const { running, problem, said: wrote } = keeper.state(id)
      const { command, args, network, folders, source, code, digest } = row
      return {
        ...{ command: withoutKnownSecrets(command), args: args.map(withoutKnownSecrets) },
        ...{ env: row.env.map(({ name }) => name), network, folders, source, digest, running },
        fetches:
          said.kind === 'package'
            ? { from: said.from, name: said.name, version: said.version }
            : null,
        code: code?.folder ? { files: code.files, bytes: code.bytes } : null,
        state: code === null ? 'fetch' : row.approved ? 'ready' : 'approve',
        ...{ problem, said: shownEnd(wrote, secretsOf(row)), changedAt: row.changed_at },
        stored: !row.approved && row.own_of !== null && row.own_of !== ownKey(row),
      }
    },

    create: ({ id, label, ...body }: Omit<CreateProgramRequest, 'password'>): Promise<void> =>
      locked(id, async () => {
        const means = meaning(body.command, body.args, body.source !== undefined)
        const taken = () =>
          new ProgramRefusal('taken', 'This ID is or was used by a connector. Choose another.')
        const isTaken = db.sqlite.prepare('SELECT 1 FROM mcp_servers WHERE id = ?').get(id)
        if (isTaken) throw taken()
        const words = await wordsOf(id, body, null)
        const at = { id, base: deps.base() }
        const code = await maker.code(at, means, words.source).catch((error: unknown) => {
          throw asRefusal(error)
        })
        if (!db.tx((sqlite) => insertProgram(sqlite, { ...at, label }, words, code, now())))
          throw taken()
      }),

    /** Everything about it but its name. The old one ends before the new one is stored. */
    change: (id: string, body: Omit<PutProgramRequest, 'password'>): Promise<void> =>
      locked(id, async () => {
        const means = meaning(body.command, body.args, body.source !== undefined)
        const before = rowOf(id)
        if (!before) throw new ProgramRefusal('gone', GONE)
        const words = await wordsOf(id, body, before)
        const old = meaningOf(before.command, before.args, before.source !== null)
        const same =
          means.kind === 'package' &&
          old.kind === 'package' &&
          (['from', 'name', 'version', 'bin'] as const).every((key) => means[key] === old[key])
        const code = same
          ? before.code
          : await maker.code(before, means, words.source).catch((error: unknown) => {
              throw asRefusal(error)
            })
        const stored = db.tx((sqlite) => {
          if (!programRow(sqlite, id)) return false
          changeProgram(sqlite, id, words, code, now())
          return true
        })
        if (!stored) throw new ProgramRefusal('gone', GONE)
        onChange(id)
        keeper.tryAgain(id)
        const ended = await keeper.stop(id)
        keeper.forgetSaid(id)
        if (ended) await maker.tidy(before, code)
      }),

    /** Fetches the code of exactly this one. Whatever comes waits for a person's yes. */
    fetch: (id: string, digest: string): Promise<void> =>
      locked(id, async () => {
        const ends = new AbortController()
        fetching.set(id, ends)
        try {
          await fetchCode(id, digest, ends.signal)
        } catch (error) {
          throw ends.signal.aborted ? new ProgramRefusal('gone', GONE) : error
        } finally {
          fetching.delete(id)
        }
      }),

    /** `keep`: what an earlier version of it stored stays. Else it starts with an empty folder. */
    approve(id: string, digest: string, keep = false): void {
      if (!db.tx((sqlite) => approveProgram(sqlite, id, digest, now(), keep)))
        throw new ProgramRefusal('other', OTHER)
      onChange(id)
      keeper.tryAgain(id)
    },

    /** After its row was marked as removed. What can't be ended now is forgotten at the next start of Score. */
    removed: (id: string): Promise<void> => {
      // What is being fetched for it has the lock.
      fetching.get(id)?.abort()
      return locked(id, async () => {
        const at = removedPrograms(db.sqlite).find((one) => one.id === id)
        if (at) await forget(at)
      }).catch(onError)
    },

    /** Test: starts it if need be, and stores its tools. */
    async list(id: string): Promise<void> {
      keeper.tryAgain(id)
      await keeper.list(id, new AbortController().signal)
    },
    /** For the start of a turn: the same, but one that failed too often stays off. */
    learn: (id: string) => keeper.list(id, new AbortController().signal),

    /** Its answer, and every value that must not be shown of it: those of the program that answered, and those stored now. */
    async call(...asked: Parameters<ProgramKeeper['call']>): Promise<ProgramAnswer> {
      const answer = await keeper.call(...asked)
      return { ...answer, hidden: [...answer.hidden, ...secrets(asked[0])] }
    },
    secrets,

    async cleanUp(): Promise<void> {
      await keeper.cleanUp()
      for (const at of removedPrograms(db.sqlite))
        void locked(at.id, () => forget(at)).catch(onError)
      // Of a Score that was killed between a copy and its row, or while it deleted.
      for (const { id } of programRows(db.sqlite))
        void locked(id, async () => {
          const row = rowOf(id)
          if (row) await maker.tidy(row, row.code)
        }).catch(onError)
    },
    close: () => keeper.close(),
  }
}

/** Compares what is on the disk with what was approved, right before a start. */
export function createCheck({
  db,
  seals,
  maker,
  folder,
  now,
  onChange,
}: Pick<ProgramsDeps, 'db' | 'seals' | 'folder' | 'now' | 'onChange'> & {
  maker(this: void): ProgramMaker
}): (row: ProgramRow) => Promise<Omit<Awaited<ReturnType<KeeperDeps['checked']>>, 'code'>> {
  return async (row) => {
    const { code } = row
    if (code === null) throw new ProgramError('Its code has to be fetched first.')
    const other = await maker().other(row, code)
    if (other && other.hash !== code.hash && code.folder !== null)
      throw new ProgramError(
        'Its code isn’t what you approved any more, so Score doesn’t start it. Change the connector to copy it again, or fetch it again.',
      )
    if (other) {
      const at = new Date(now()).toISOString()
      db.tx((sqlite) => {
        if (programRow(sqlite, row.id)?.digest === row.digest)
          changeProgram(sqlite, row.id, row, other, at)
      })
      onChange(row.id)
      throw new ProgramError(
        'This program, or the one of this computer that runs it, was replaced since you approved it. Look at it and approve it again.',
      )
    }
    for (const { path } of row.folders)
      if ((await folder(path)) !== path)
        throw new ProgramError(`${path} leads somewhere else now. Change the connector.`)
    let values: Record<string, string>
    try {
      values = seals.open(row)
    } catch {
      throw new ProgramError('Score couldn’t open its stored values. Enter them again.')
    }
    const means = meaningOf(row.command, row.args, row.source !== null)
    if (means.kind === 'no') throw new ProgramError(means.why)
    for (const [name, value] of Object.entries(values)) {
      const why = variableProblem(name, value)
      if (why !== null) throw new ProgramError(why)
    }
    // Its folder is another program's, and the person didn't say that this one gets it.
    if (row.own_of !== ownKey(row)) {
      await maker().emptyOwn(row)
      db.tx((sqlite) => {
        if (programRow(sqlite, row.id)?.digest === row.digest) takeOwn(sqlite, row)
      })
    }
    return { starts: code.start, args: means.args, folders: row.folders, values }
  }
}

/** Stores what a program lists, while it is still the same one. */
export const storeTools =
  ({ db, seals, now }: Pick<ProgramsDeps, 'db' | 'seals' | 'now'>): KeeperDeps['listed'] =>
  (row, listed) => {
    const values = toHide(seals.open(row))
    // A name or a schema can't be shown in part, so a tool that repeats a value isn't one Score can use.
    const tools = usableTools(listed, null).filter(
      ({ name, description, schema }) =>
        !values.some((value) => holdsMcpSecret(`${name}\n${description}\n${schema}`, value)),
    )
    db.tx((sqlite) => {
      if (programRow(sqlite, row.id)?.digest !== row.digest || !mcpServerRow(sqlite, row.id)) return
      saveMcpTools(sqlite, row.id, tools, new Date(now()).toISOString())
    })
  }
