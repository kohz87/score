import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  AppDataSchema,
  AppFileSchema,
  AppRefreshSchema,
  AppVersionStateSchema,
  type AppData,
  type AppDetail,
  type AppFile,
  type AppJson,
  type AppPatch,
  type AppRefresh,
  type AppSummary,
  type ModelChoice,
} from '@score/contract'
import { z } from 'zod'
import type { Who } from '../domain/boards/apply.ts'
import { nameOf } from '../domain/boards/names.ts'
import { lifecycleOf } from '../domain/agent-lifecycle.ts'
import { getScoreAgent } from '../domain/score-agents/store.ts'
import { isLeftInHermes, isRemovedAgent } from '../engines/engine-of.ts'
import { HttpError } from '../errors.ts'
import { freeName } from './names.ts'
import type { RenewedApp } from './renewal.ts'
import { stepsFor, type Act, type Versions } from './versions.ts'

// The only SQL on `apps` and `app_versions`. Everything that writes is called inside one transaction of `hub/ingest.ts`.

export const sha256Of = (html: string): string => createHash('sha256').update(html).digest('hex')
const parsed = <T>(schema: z.ZodType<T>) => z.string().transform((text) => schema.parse(JSON.parse(text))) // prettier-ignore

const AppRow = z.object({
  ...{ id: z.string(), name: z.string(), roomId: z.string().nullable() },
  ...{ title: z.string().nullable(), file: parsed(AppFileSchema).nullable() },
  ...{ madeBy: z.string().nullable(), version: z.number(), waiting: z.number().nullable() },
  ...{ refresh: parsed(AppRefreshSchema), asksModel: z.number(), updatedAt: z.string() },
  ...{ providerId: z.string().nullable(), model: z.string().nullable() },
  ...{ tokensPerDay: z.number(), moneyPerDay: z.number().nullable(), dataAt: z.string().nullable() },
}) // prettier-ignore
type AppRow = z.infer<typeof AppRow>
const APP = `SELECT a.id, a.name, r.id AS roomId, r.name AS title, a.from_file AS file, a.made_by AS madeBy,
    a.current_version AS version, a.refresh, a.asks_model AS asksModel, a.updated_at AS updatedAt,
    a.model_provider AS providerId, a.model, a.tokens_per_day AS tokensPerDay, a.money_per_day AS moneyPerDay, a.data_at AS dataAt,
    (SELECT max(n) FROM app_versions v WHERE v.app_id = a.id AND v.state = 'waiting') AS waiting
  FROM apps a LEFT JOIN rooms r ON r.id = a.room_id`

/** One that was deleted isn't there any more. */
function appRow(sqlite: DatabaseSync, id: string): AppRow {
  const row = sqlite.prepare(`${APP} WHERE a.id = ? AND a.deleted_at IS NULL`).get(id)
  if (row === undefined) throw new HttpError(404, 'not_found', 'Couldn’t find that app.')
  return AppRow.parse(row)
}

/** The agent to ask for a change; null for one that has left, for nobody can ask it. */
export function makerOf(
  sqlite: DatabaseSync,
  agentId: string | null,
  named = nameOf(sqlite),
): AppSummary['madeBy'] {
  const left =
    agentId === null ||
    isRemovedAgent(sqlite, agentId) ||
    isLeftInHermes(sqlite, agentId) ||
    lifecycleOf(sqlite, agentId)?.state === 'removed'
  return left ? null : { id: agentId, name: named({ kind: 'agent', id: agentId }).name }
}

function summaryFrom(sqlite: DatabaseSync, named: ReturnType<typeof nameOf>) {
  return (row: AppRow): AppSummary => {
    const { id, name, roomId, title, file, madeBy, version, waiting, refresh, updatedAt } = row
    return {
      ...{ id, name, version, waiting, refresh, updatedAt, asksModel: row.asksModel === 1 },
      from: roomId === null ? null : { roomId, title: title ?? '', file },
      madeBy: makerOf(sqlite, madeBy, named),
    }
  }
}

export const listApps = (sqlite: DatabaseSync): AppSummary[] =>
  sqlite
    .prepare(`${APP} WHERE a.deleted_at IS NULL ORDER BY a.updated_at DESC, a.id`)
    .all()
    .map((row) => AppRow.parse(row))
    .map(summaryFrom(sqlite, nameOf(sqlite)))

export const summaryOf = (sqlite: DatabaseSync, id: string): AppSummary =>
  summaryFrom(sqlite, nameOf(sqlite))(appRow(sqlite, id))

export function renewedApp(sqlite: DatabaseSync, id: string): RenewedApp {
  const { name, roomId, madeBy, refresh } = appRow(sqlite, id)
  return { id, name, roomId, madeBy, refresh }
}

/** What counts when the app asks a model. */
export function askingOf(
  sqlite: DatabaseSync,
  id: string,
): Pick<AppDetail, 'asksModel' | 'model' | 'limits'> {
  const { asksModel, providerId, model, tokensPerDay, moneyPerDay } = appRow(sqlite, id)
  return {
    asksModel: asksModel === 1,
    model: providerId === null || model === null ? null : { providerId, model },
    limits: { tokensPerDay, moneyPerDay },
  }
}

/** The model of its maker, when that is an agent of Score's own: only then Score has a key for it. */
export function makersModel(sqlite: DatabaseSync, id: string): ModelChoice | null {
  const maker = makerOf(sqlite, appRow(sqlite, id).madeBy)
  return (maker && getScoreAgent(sqlite, maker.id)?.model) ?? null
}

const VersionRow = z.object({
  ...{ n: z.number(), at: z.string(), note: z.string(), state: AppVersionStateSchema },
  ...{ sha256: z.string(), byKind: z.enum(['person', 'agent']), byId: z.string() },
})
const versionRows = (sqlite: DatabaseSync, id: string) =>
  z.array(VersionRow).parse(
    sqlite
      .prepare(
        `SELECT n, made_at AS at, note, state, sha256, by_kind AS byKind, by_id AS byId
         FROM app_versions WHERE app_id = ? ORDER BY n DESC`,
      )
      .all(id),
  )

/** What the tables say of an app. */
export type StoredApp = Omit<AppDetail, 'today' | 'problems' | 'refreshProblem' | 'scripts'>
export function readApp(sqlite: DatabaseSync, id: string): StoredApp & { sha256: string } {
  const row = appRow(sqlite, id)
  const named = nameOf(sqlite)
  const all = versionRows(sqlite, id)
  return {
    ...summaryFrom(sqlite, named)(row),
    versions: all.map(({ n, at, note, state, byKind, byId }) => ({
      ...{ n, by: named({ kind: byKind, id: byId }), at, note, state },
    })),
    ...askingOf(sqlite, id),
    dataAt: row.dataAt,
    sha256: all.find(({ n }) => n === row.version)!.sha256,
  }
}

export function readPage(sqlite: DatabaseSync, id: string, n: number): string {
  appRow(sqlite, id)
  const row = sqlite.prepare('SELECT html FROM app_versions WHERE app_id = ? AND n = ?').get(id, n)
  if (row === undefined) throw new HttpError(404, 'not_found', 'Couldn’t find that version.')
  return z.string().parse(row['html'])
}

export function readData(sqlite: DatabaseSync, id: string): AppData {
  const { dataAt } = appRow(sqlite, id)
  const row = sqlite.prepare('SELECT data, state FROM apps WHERE id = ?').get(id)
  const { data, state } = z
    .object({ data: z.string().nullable(), state: z.string().nullable() })
    .parse(row)
  return AppDataSchema.parse({
    data: JSON.parse(data ?? 'null') as unknown,
    at: dataAt,
    state: JSON.parse(state ?? 'null') as unknown,
  })
}

export const saveState = (sqlite: DatabaseSync, id: string, state: AppJson): void => {
  appRow(sqlite, id)
  sqlite.prepare('UPDATE apps SET state = ? WHERE id = ?').run(JSON.stringify(state), id)
}

export const freeAppName = (sqlite: DatabaseSync, name: string): string =>
  freeName(
    name,
    sqlite
      .prepare('SELECT name FROM apps WHERE deleted_at IS NULL')
      .all()
      .map((row) => String(row['name'])),
  )

export interface Origin {
  roomId: string
  file: AppFile
  maker: string | null
}
export interface NewVersion {
  html: string
  by: Who
  runId: string | null
  note: string
}

const INSERT = `INSERT INTO app_versions (app_id, n, state, note, made_at, by_kind, by_id, run_id, sha256, html)`
const touch = (sqlite: DatabaseSync, id: string, now: string) =>
  sqlite.prepare('UPDATE apps SET updated_at = ? WHERE id = ?').run(now, id)

/** With its first version, which a person saved. Gives its id. */
export function createApp(
  sqlite: DatabaseSync,
  name: string,
  { roomId, file, maker }: Origin,
  { html, by, runId, note }: NewVersion,
  now: string,
): string {
  const id = randomUUID()
  sqlite
    .prepare(`${INSERT} VALUES (?, 1, 'accepted', ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, note, now, by.kind, by.id, runId, sha256Of(html), html)
  sqlite
    .prepare(
      `INSERT INTO apps (id, name, room_id, from_file, made_by, current_version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
    )
    .run(id, freeAppName(sqlite, name), roomId, JSON.stringify(file), maker, now, now)
  return id
}

/** Does what `stepsFor` says; `text` puts the new version's text in. False when nothing changed. */
function follow(
  sqlite: DatabaseSync,
  id: string,
  act: Act,
  now: string,
  text?: (n: number, state: string, note: string) => void,
): boolean {
  const versions: Versions = { current: appRow(sqlite, id).version, all: versionRows(sqlite, id) }
  const steps = stepsFor(versions, act)
  if (steps === null) return false
  const decide = sqlite.prepare('UPDATE app_versions SET state = ? WHERE app_id = ? AND n = ?')
  if (steps.decline !== undefined) decide.run('declined', id, steps.decline)
  if (steps.accept !== undefined) decide.run('accepted', id, steps.accept)
  if (steps.add) text!(steps.add.n, steps.add.state, steps.add.note)
  if (steps.forget !== undefined)
    sqlite.prepare('DELETE FROM app_versions WHERE app_id = ? AND n = ?').run(id, steps.forget)
  if (steps.run !== undefined)
    sqlite.prepare('UPDATE apps SET current_version = ? WHERE id = ?').run(steps.run, id)
  touch(sqlite, id, now)
  return true
}

/** A person's runs at once; an agent's waits. False when the text is there already. */
export function addVersion(
  sqlite: DatabaseSync,
  id: string,
  { html, by, runId, note }: NewVersion,
  now: string,
): boolean {
  const sha256 = sha256Of(html)
  const act: Act = { do: by.kind === 'person' ? 'save' : 'propose', sha256 }
  return follow(sqlite, id, act, now, (n, state) =>
    sqlite
      .prepare(`${INSERT} VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, n, state, note, now, by.kind, by.id, runId, sha256, html),
  )
}

/** The app is now of this file, so the panel knows it again. Its maker stays, if there is one to ask. */
export function movedTo(sqlite: DatabaseSync, id: string, { roomId, file, maker }: Origin): void {
  const known = summaryOf(sqlite, id).madeBy?.id ?? maker
  sqlite
    .prepare(
      'UPDATE apps SET room_id = ?, from_file = ?, made_by = coalesce(?, made_by) WHERE id = ?',
    )
    .run(roomId, JSON.stringify(file), known, id)
}

export const decideVersion = (
  sqlite: DatabaseSync,
  id: string,
  act: { do: 'accept' | 'decline' | 'forget'; n: number },
  now: string,
): boolean => follow(sqlite, id, act, now)

/** A new version with the text of an old one. */
export const restoreVersion = (
  sqlite: DatabaseSync,
  id: string,
  old: number,
  by: Who,
  now: string,
): boolean =>
  follow(sqlite, id, { do: 'restore', n: old }, now, (n, state, note) =>
    sqlite
      .prepare(
        `${INSERT} SELECT app_id, ?, ?, ?, ?, ?, ?, NULL, sha256, html FROM app_versions WHERE app_id = ? AND n = ?`,
      )
      .run(n, state, note, now, by.kind, by.id, id, old),
  )

export function patchApp(
  sqlite: DatabaseSync,
  id: string,
  patch: Omit<AppPatch, 'refresh'> & { refresh?: AppRefresh | undefined },
  now: string,
): void {
  appRow(sqlite, id)
  const { name, refresh, asksModel, model, limits } = patch
  const set = (columns: string, ...values: (string | number | null)[]) =>
    sqlite.prepare(`UPDATE apps SET ${columns} WHERE id = ?`).run(...values, id)
  if (name !== undefined) set('name = ?', name)
  if (refresh !== undefined) set('refresh = ?', JSON.stringify(refresh))
  if (asksModel !== undefined) set('asks_model = ?', Number(asksModel))
  if (model !== undefined)
    set('model_provider = ?, model = ?', model?.providerId ?? null, model?.model ?? null)
  if (limits) set('tokens_per_day = ?, money_per_day = ?', limits.tokensPerDay, limits.moneyPerDay)
  touch(sqlite, id, now)
}

/** Its versions and data stay until `forgetApps`. */
export function deleteApp(sqlite: DatabaseSync, id: string, now: string): void {
  appRow(sqlite, id)
  sqlite.prepare('UPDATE apps SET deleted_at = ?, updated_at = ? WHERE id = ?').run(now, now, id)
}

/** One deleted after that time comes back; false when it is there. */
export function undeleteApp(sqlite: DatabaseSync, id: string, after: string, now: string): boolean {
  const { changes } = sqlite
    .prepare('UPDATE apps SET deleted_at = NULL, updated_at = ? WHERE id = ? AND deleted_at > ?')
    .run(now, id, after)
  if (changes === 0) appRow(sqlite, id)
  return changes > 0
}

/** Takes away for good every app that was deleted at that time or before, with its versions. */
export const forgetApps = (sqlite: DatabaseSync, until: string): number =>
  Number(sqlite.prepare('DELETE FROM apps WHERE deleted_at <= ?').run(until).changes)
