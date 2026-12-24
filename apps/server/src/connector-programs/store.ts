import { ConnectorProgramSchema } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { Sealer } from '../auth/sealing.ts'
import type { ScoreDb } from '../db/index.ts'
import { insertMcpServer, mcpServerRow, patchMcpServer } from '../domain/mcp-servers/store.ts'
import { registerKnownSecret } from '../redact.ts'
import type { LocalProcess } from '../runtimes/score/sandbox/local-ending.ts'
import { canonicalJson, sha256 } from '../runtimes/score/tools/digest.ts'
import { ProgramError, type Code, type ProgramRow, type ProgramWords } from './types.ts'

// `connector_programs` and `connector_program_runs`: the only SQL on them, apart from the one question of
// domain/mcp-servers/tools.ts. A program's digest covers all that a person approves; it is worked out from the columns at
// every read, so a row that was changed by hand is another program.

const json = <T extends z.ZodType>(schema: T) =>
  z
    .string()
    .transform((text): unknown => JSON.parse(text))
    .pipe(schema)
const CodeSchema = z.object({
  folder: z.string().nullable(),
  hash: z.string(),
  files: z.number(),
  bytes: z.number(),
  start: z.object({ with: z.enum(['node', 'python', 'itself']), file: z.string().nullable() }),
  runtime: z.string().nullable(),
})
/** As the page takes them: a row that it couldn't show is one that can't be read. */
const { command, args, env, network, folders, source } = ConnectorProgramSchema.shape
const RowSchema = z.object({
  server_id: z.string(),
  base: z.string(),
  command,
  args: json(args),
  env: json(z.array(z.object({ name: env.element, sealed: z.string() }))),
  network,
  folders: json(folders),
  source,
  code: json(CodeSchema).nullable(),
  approved_digest: z.string().nullable(),
  own_of: z.string().nullable(),
  changed_at: z.string(),
})
/** This one can't be read. Every other goes on. */
export class UnreadableProgram extends ProgramError {
  constructor() {
    super(
      'Score can’t read what it stored of this program, so it doesn’t run. Remove it and add it again with another name.',
    )
  }
}

export function digestOf(id: string, words: ProgramWords, code: Code | null): string {
  const { command, args, env, network, folders, source } = words
  const all = { id, command, args, env, network, folders, source, code }
  // Through JSON: what zod made of a row is the same plain data.
  return sha256(`connector-program:v1\n${canonicalJson(JSON.parse(JSON.stringify(all)))}`)
}
/** Which program a folder of its own belongs to: another command, other arguments or other code is another program. */
export const ownKey = ({ command, args, code }: Pick<ProgramRow, 'command' | 'args' | 'code'>) =>
  sha256(`connector-own:v1\n${canonicalJson({ command, args, code: code?.hash ?? null })}`)
/** In groups: a long run of letters and digits would be taken for a key and hidden on the card of an approval. */
const addressOf = (id: string, digest: string) =>
  `program://${id}/${digest.match(/.{8}/g)!.join('-')}`

const JOINED = `SELECT p.* FROM connector_programs p JOIN mcp_servers s ON s.id = p.server_id
  WHERE s.removed_at IS NULL`
function readRow(value: unknown): ProgramRow {
  const read = RowSchema.safeParse(value)
  if (!read.success) throw new UnreadableProgram()
  const { server_id: id, approved_digest, ...row } = read.data
  const digest = digestOf(id, row, row.code)
  return { ...row, id, digest, approved: approved_digest === digest }
}
export function programRow(sqlite: DatabaseSync, id: string): ProgramRow | null {
  const row = sqlite.prepare(`${JOINED} AND p.server_id = ?`).get(id)
  return row === undefined ? null : readRow(row)
}
/** Those that can be read. */
export const programRows = (sqlite: DatabaseSync): ProgramRow[] =>
  sqlite
    .prepare(`${JOINED} ORDER BY p.server_id`)
    .all()
    .flatMap((value) => {
      try {
        return [readRow(value)]
      } catch {
        return []
      }
    })

/** False when the id is taken, also by a connector that was removed. */
export function insertProgram(
  sqlite: DatabaseSync,
  at: { id: string; label: string; base: string },
  words: ProgramWords,
  code: Code | null,
  now: string,
): boolean {
  const { id, label, base } = at
  const digest = digestOf(id, words, code)
  const server = {
    ...{ id, label, url: addressOf(id, digest), origin: `program://${id}`, local: true },
    ...({ auth: 'none', headerName: null, secretSealed: null } as const),
  }
  if (!insertMcpServer(sqlite, server, now)) return false
  sqlite
    .prepare(
      `INSERT INTO connector_programs (server_id, base, command, args, env, network, folders, source, code, digest, changed_at)
       VALUES (:id, :base, :command, :args, :env, :network, :folders, :source, :code, :digest, :now)`,
    )
    .run({ ...columns(words, code), id, base, digest, now })
  return true
}
const columns = ({ command, args, env, network, folders, source }: ProgramWords, code: Code | null) => ({
  ...{ command, network, source, args: JSON.stringify(args), env: JSON.stringify(env) },
  ...{ folders: JSON.stringify(folders), code: code && JSON.stringify(code) },
}) // prettier-ignore

/** Stores what it is from now on. The yes ends, and so do the levels of its tools and what was allowed for a job. */
export function changeProgram(
  sqlite: DatabaseSync,
  id: string,
  words: ProgramWords,
  code: Code | null,
  now: string,
): void {
  const digest = digestOf(id, words, code)
  sqlite
    .prepare(
      `UPDATE connector_programs SET command = :command, args = :args, env = :env, network = :network,
         folders = :folders, source = :source, code = :code, digest = :digest, approved_digest = NULL, approved_at = NULL,
         changed_at = :now
       WHERE server_id = :id`,
    )
    .run({ ...columns(words, code), id, digest, now })
  patchMcpServer(sqlite, { ...mcpServerRow(sqlite, id)!, url: addressOf(id, digest) }, now)
}

/** From now on its own folder is this program's. */
export const takeOwn = (sqlite: DatabaseSync, row: ProgramRow): void =>
  void sqlite
    .prepare('UPDATE connector_programs SET own_of = ? WHERE server_id = ?')
    .run(ownKey(row), row.id)

/** The person's yes to the program with this digest; `keep`: what another version stored stays for it. False, and nothing changed, when it is another one by now. */
export function approveProgram(
  sqlite: DatabaseSync,
  id: string,
  digest: string,
  now: string,
  keep = false,
): boolean {
  const row = programRow(sqlite, id)
  if (row?.digest !== digest || row.code === null) return false
  sqlite
    .prepare(
      'UPDATE connector_programs SET approved_digest = ?, approved_at = ? WHERE server_id = ?',
    )
    .run(digest, now, id)
  if (keep && row.own_of !== null) takeOwn(sqlite, row)
  return true
}

/** Removed connectors whose folder may still be there. */
export const removedPrograms = (sqlite: DatabaseSync): { id: string; base: string }[] =>
  sqlite
    .prepare(
      `SELECT p.server_id AS id, p.base FROM connector_programs p JOIN mcp_servers s ON s.id = p.server_id
       WHERE s.removed_at IS NOT NULL`,
    )
    .all()
    .map((row) => z.object({ id: z.string(), base: z.string() }).parse(row))
export const forgetProgram = (sqlite: DatabaseSync, id: string): void =>
  void sqlite.prepare('DELETE FROM connector_programs WHERE server_id = ?').run(id)

export interface ProgramSeals {
  seal(id: string, name: string, value: string): string
  /** The values as they are. Throws when one doesn't open. */
  open(row: Pick<ProgramRow, 'id' | 'env'>): Record<string, string>
}
export function programSeals(sealer: () => Sealer): ProgramSeals {
  const contextOf = (id: string, name: string) => `connector-env:v1:${id}:${name}`
  return {
    seal(id, name, value) {
      registerKnownSecret(value)
      return sealer().seal(value, contextOf(id, name))
    },
    open({ id, env }) {
      const values: Record<string, string> = {}
      for (const { name, sealed } of env) {
        const value = sealer().unseal(sealed, contextOf(id, name))
        if (value === null) throw new Error('A value of a program does not open')
        registerKnownSecret(value)
        values[name] = value
      }
      return values
    },
  }
}

type RunRow = Omit<LocalProcess, 'processes'> & {
  process: LocalProcess['processes'][number]
  bootId: string
}
export interface ProgramRuns {
  /** Committed, and safe from a power cut, before it returns. Throws while another box of this connector has a row. */
  made(run: Omit<RunRow, 'bootId'> & { unit: string }): void
  gone(id: string): void
  open(): RunRow[]
}
const RunSchema = z.object({
  id: z.string(),
  server_id: z.string(),
  pid: z.number().int(),
  process_start: z.string().regex(/^\d+@.+$/),
})
/** `process_start` holds `<start time>@<boot>`, as in `local-store.ts`; `runId` is the connector. */
export function createProgramRuns(
  db: ScoreDb,
  now: () => number,
  bootId: () => string | null,
): ProgramRuns {
  return {
    made({ id, runId, process: { pid, startTime }, unit }) {
      const boot = bootId()
      if (boot === null) throw new Error('This computer doesn’t say when it was started')
      db.durableTx((sqlite) => {
        sqlite
          .prepare('INSERT INTO connector_program_runs VALUES (?, ?, ?, ?, ?, ?)')
          .run(id, runId, pid, `${startTime}@${boot}`, unit, new Date(now()).toISOString())
      })
    },
    gone: (id) =>
      db.tx((sqlite) => {
        sqlite.prepare('DELETE FROM connector_program_runs WHERE id = ?').run(id)
      }),
    open: () =>
      db.sqlite
        .prepare('SELECT id, server_id, pid, process_start FROM connector_program_runs ORDER BY id')
        .all()
        .map((value) => {
          const { id, server_id: runId, pid, process_start } = RunSchema.parse(value)
          const at = process_start.indexOf('@')
          const process = { pid, startTime: process_start.slice(0, at) }
          return { id, runId, process, bootId: process_start.slice(at + 1) }
        }),
  }
}
