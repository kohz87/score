import { lstat, mkdir, realpath, stat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { WorkspaceBase } from '@score/contract'
import { z } from 'zod'
import type { Config } from '../config.ts'
import type { ScoreDb } from '../db/index.ts'
import { HttpError } from '../errors.ts'
import { checkFutureRoot, checkRoot, expandHome, type RootPolicy } from './policy.ts'

// The folder new agents' own workspaces are made in (RT-runtime.md 10). Read at every use, so a saved change applies to the
// next agent; an existing agent keeps its full stored path.

const KEY = 'workspaces.base'
type BaseConfig = Pick<Config, 'mode' | 'workspaces'>

/** The first one found: SCORE_WORKSPACES, the saved setting, ~/score-workspaces. Fake mode never leaves the temp folder. */
export function workspaceBase(config: BaseConfig, db: ScoreDb | undefined): WorkspaceBase {
  if (config.mode === 'fake') return { base: join(tmpdir(), 'score-workspaces'), source: 'default' }
  if (config.workspaces)
    return { base: expandHome(config.workspaces, homedir()), source: 'environment' }
  const row = db?.sqlite.prepare('SELECT value FROM meta WHERE key = ?').get(KEY) as
    { value: string } | undefined
  return row
    ? { base: row.value, source: 'setting' }
    : { base: join(homedir(), 'score-workspaces'), source: 'default' }
}

const DESKS = 'desks'
const DESK_BASES = 'desks.bases'
const DeskBases = z.array(z.string())
/** Every folder that was the base while a desk could start in it: a sign-in may lie in each. */
function deskBases(sqlite: DatabaseSync): string[] {
  const row = sqlite.prepare('SELECT value FROM meta WHERE key = ?').get(DESK_BASES)
  return row === undefined ? [] : DeskBases.parse(JSON.parse(String(row['value'])))
}
/** Remembers it for good: what lies there stays forbidden, and is found when an agent is removed. */
export function noteDeskBase(db: ScoreDb, base: string): void {
  if (deskBases(db.sqlite).includes(base)) return
  db.tx((sqlite) => save(sqlite, DESK_BASES, JSON.stringify([...deskBases(sqlite), base])))
}
const save = (sqlite: DatabaseSync, key: string, value: string) =>
  sqlite
    .prepare(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    )
    .run(key, value)

/**
 * Where the desks keep their browsers' profiles, sign-ins included (`desks/desk-folder.ts`). Those beside the usual base and
 * beside every earlier one stay when another one is chosen.
 */
export const deskFolders = (config: BaseConfig, db: ScoreDb | undefined): string[] => [
  ...new Set([
    join(workspaceBase(config, db).base, DESKS),
    join(workspaceBase({ mode: config.mode, workspaces: undefined }, undefined).base, DESKS),
    ...(db ? deskBases(db.sqlite) : []).map((base) => join(base, DESKS)),
  ]),
]

/** The rules for the base itself, which holds the desks and is nobody's workspace. */
async function baseRules(base: string, policy: RootPolicy): Promise<RootPolicy> {
  const real = (folder: string) => realpath(folder).catch(() => resolve(folder))
  const own = await real(expandHome(base.trim(), policy.home))
  const kept: string[] = []
  for (const folder of policy.alsoForbidden ?? [])
    if (basename(folder) !== DESKS || (await real(dirname(folder))) !== own) kept.push(folder)
  const desks = (policy.desks ?? []).filter((folder) => kept.includes(folder))
  return { home: policy.home, forbidden: policy.forbidden, alsoForbidden: kept, desks }
}

export async function setWorkspaceBase(
  config: BaseConfig,
  db: ScoreDb,
  policy: RootPolicy,
  wanted: string,
): Promise<WorkspaceBase> {
  if (config.mode === 'fake')
    throw new HttpError(409, 'read_only', 'Fake mode always uses a temporary folder.')
  if (config.workspaces)
    throw new HttpError(
      409,
      'read_only',
      'This folder is set by SCORE_WORKSPACES where Score is started, so it can’t be changed here.',
    )
  const checked = await checkRoot(wanted, await baseRules(wanted, policy))
  if (!checked.ok) throw new HttpError(422, 'workspace_unavailable', checked.reason)
  noteDeskBase(db, workspaceBase(config, db).base)
  db.tx((sqlite) => save(sqlite, KEY, checked.real))
  return workspaceBase(config, db)
}

/**
 * Makes `<base>/<id>`, and the base when it is missing, after both pass the rules; answers the resolved folder. `mode` is for
 * a folder that is made now: one that is there already keeps its own. With `onlyNew` such a folder is refused, a link too,
 * unless it is one of `onlyNew.own`, this agent's own: it can hold another agent's work. `onlyNew.plan` is told of the folder
 * right before it is made, and `made` once it was, unless it was there already.
 */
export async function makeAgentWorkspace(
  base: string,
  id: string,
  policy: RootPolicy,
  {
    mode = 0o777,
    onlyNew,
    made,
  }: {
    mode?: number
    onlyNew?: { own: readonly string[]; plan?: (folder: string) => void }
    made?: (folder: string) => Promise<void>
  } = {},
): Promise<string> {
  const folder = join(base, id)
  const rules = await baseRules(base, policy)
  // One that is there already must also belong to the user: it can come from the environment, which nobody checked.
  const there = await stat(base).then(
    () => true,
    () => false,
  )
  const owned = there ? await checkRoot(base, rules) : null
  if (owned && !owned.ok)
    throw new HttpError(
      422,
      'workspace_unavailable',
      `Score can’t make agents’ folders in ${base}. ${owned.reason}`,
    )
  const refused = (await checkFutureRoot(base, rules)) ?? (await checkFutureRoot(folder, policy))
  if (refused !== null) throw new HttpError(422, 'workspace_unavailable', refused)
  let isNew = false
  try {
    await mkdir(base, { recursive: true })
    if (onlyNew?.plan) {
      const real = join(await realpath(base), id)
      const free = await lstat(real).then(
        () => false,
        () => true,
      )
      if (free) onlyNew.plan(real)
    }
    // Of one that was there already, `recursive` says nothing.
    isNew = (await mkdir(folder, { recursive: !onlyNew, mode })) !== undefined || Boolean(onlyNew)
  } catch (error) {
    if (!onlyNew || (error as NodeJS.ErrnoException).code !== 'EEXIST')
      throw new HttpError(422, 'workspace_unavailable', `Score can’t make a folder in ${base}.`)
    if (!onlyNew.own.includes(await realpath(folder).catch(() => '')))
      throw new HttpError(
        422,
        'workspace_unavailable',
        `There is already something at ${folder}. Look at what it holds, and choose it as the folder if this agent should work there.`,
      )
  }
  const checked = await checkRoot(folder, policy)
  if (!checked.ok) throw new HttpError(422, 'workspace_unavailable', checked.reason)
  if (isNew) await made?.(checked.real)
  return checked.real
}
