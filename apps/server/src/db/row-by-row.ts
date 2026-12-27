import type { DatabaseSync, SQLInputValue, StatementSync } from 'node:sqlite'
import { z, ZodError } from 'zod'

// One row that can't be read must never stop the others. What Score does every few seconds goes row by row through here:
// an error that is about the row takes back that row's work alone, is told once, and the next row has its turn. An error that
// is about the machine (the database is busy, the disk is full) is thrown on: it is true for every row, and the pass stops.

const [CONSTRAINT, MISMATCH, GENERAL] = [19, 20, 1]
const codeOf = (error: unknown): { code?: unknown; errcode?: unknown; syscall?: unknown } =>
  typeof error === 'object' && error !== null ? error : {}

/** Whether what is stored in one row is to blame. Everything the database or the system reports itself is not, but for a row it refuses. */
export function isOfTheRow(error: unknown): boolean {
  const { code, errcode, syscall } = codeOf(error)
  if (code === 'ERR_SQLITE_ERROR') {
    // The low byte is the kind; the rest says more about it.
    const kind = typeof errcode === 'number' ? errcode & 0xff : -1
    if (kind === CONSTRAINT || kind === MISMATCH) return true
    return kind === GENERAL && /malformed JSON|JSON path/i.test((error as Error).message)
  }
  // A closed database, a lock nobody gave back, and whatever the system refused.
  return code !== 'ERR_INVALID_STATE' && code !== 'ELOCKED' && syscall === undefined
}

/** SQLite holds larger whole numbers than JavaScript: node refuses the whole answer for a single one of them. */
const isTooLarge = (error: unknown): boolean =>
  codeOf(error).code === 'ERR_OUT_OF_RANGE' && /^Value is too large/.test((error as Error).message)

/** Only that something stored has another shape than Score knows: for a place where other errors have a meaning of their own. */
export const cantBeRead = (error: unknown): boolean =>
  error instanceof ZodError ||
  error instanceof SyntaxError ||
  isTooLarge(error) ||
  (codeOf(error).code === 'ERR_SQLITE_ERROR' && isOfTheRow(error))

/**
 * All rows, also when one holds a number that is too large: that one stays a `bigint`, which no schema takes for a number, so
 * it is the trouble of its own row. For every read of many rows that are then taken one by one.
 */
export function rowsOf(
  statement: StatementSync,
  ...values: SQLInputValue[]
): Record<string, unknown>[] {
  try {
    return statement.all(...values)
  } catch (error) {
    if (!isTooLarge(error)) throw error
  }
  statement.setReadBigInts(true)
  try {
    const small = (value: unknown) =>
      typeof value === 'bigint' && Number.isSafeInteger(Number(value)) ? Number(value) : value
    return statement
      .all(...values)
      .map((row) =>
        Object.fromEntries(Object.entries(row).map(([name, value]) => [name, small(value)])),
      )
  } finally {
    statement.setReadBigInts(false)
  }
}
/** The first of them. */
export const rowOf = (statement: StatementSync, ...values: SQLInputValue[]) =>
  rowsOf(statement, ...values)[0]

/**
 * JSON of one column, checked for what the reader goes by: a column that is valid JSON of another shape (`null`, a list) is
 * something stored that can't be read, not an error of Score's own at the first look into it.
 */
export const storedAs = <T extends z.ZodType>(schema: T, text: string): z.output<T> =>
  schema.parse(JSON.parse(text))
/** Any object, for a reader that copes with whatever is missing in it. */
export const AnyObject = z.looseObject({})

export type Apart<T> = { ok: true; value: T } | { ok: false; error: unknown }

/** Reads something of one row: what is wrong with the row comes back as an answer. */
export function readApart<T>(work: () => T): Apart<T> {
  try {
    return { ok: true, value: work() }
  } catch (error) {
    if (!isOfTheRow(error)) throw error
    return { ok: false, error }
  }
}

/** The same inside a transaction, for work that writes: what it wrote is taken back, and the transaction goes on. */
export function writeApart<T>(sqlite: DatabaseSync, work: () => T): Apart<T> {
  sqlite.exec('SAVEPOINT one_row')
  const done = readApart(() => {
    const value = work()
    sqlite.exec('RELEASE one_row')
    return value
  })
  if (!done.ok) sqlite.exec('ROLLBACK TO one_row; RELEASE one_row')
  return done
}

const textOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Says what is wrong with a row once, not at every pass: again only when something else is wrong with it. */
export class Troubles {
  private readonly said = new Map<string, string>()
  constructor(private readonly say: (error: Error) => void) {}

  /** Whether that is wrong with it for the first time. */
  isNew(what: string, error: unknown): boolean {
    const why = textOf(error)
    if (this.said.get(what) === why) return false
    this.said.set(what, why)
    return true
  }

  /** `what` names the row, such as "Run orc_1": it is what the log says, and what is remembered. */
  tell(what: string, error: unknown): void {
    if (!this.isNew(what, error)) return
    const why = textOf(error)
    const said = cantBeRead(error) ? 'can’t be read' : 'went wrong'
    this.say(new Error(`${what} ${said}, so it is left out: ${why}`, { cause: error }))
  }

  /** It is tried again: what is still wrong then is told again. */
  forget(what: string): void {
    this.said.delete(what)
  }
}

/** For what has no log of its own at hand. */
export const toConsole = new Troubles((error) => console.error(error.message))

/** What `work` makes of each row, in their order. One that can't be read is told and left out; without `troubles` it throws. */
export const eachRow = <R, T>(
  rows: readonly R[],
  nameOf: (row: R) => string,
  work: (row: R) => readonly T[],
  troubles: Troubles | undefined,
): T[] => each(rows, nameOf, work, troubles, readApart)

/** The same inside a transaction, for work that writes: what it wrote for a row left out is taken back. */
export const eachWritten = <R, T>(
  sqlite: DatabaseSync,
  rows: readonly R[],
  nameOf: (row: R) => string,
  work: (row: R) => readonly T[],
  troubles: Troubles | undefined,
): T[] => each(rows, nameOf, work, troubles, (one) => writeApart(sqlite, one))

function each<R, T>(
  rows: readonly R[],
  nameOf: (row: R) => string,
  work: (row: R) => readonly T[],
  troubles: Troubles | undefined,
  apart: (one: () => readonly T[]) => Apart<readonly T[]>,
): T[] {
  return rows.flatMap((row) => {
    if (!troubles) return work(row)
    const done = apart(() => work(row))
    if (done.ok) return done.value
    troubles.tell(nameOf(row), done.error)
    return []
  })
}
