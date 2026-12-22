import { mkdir, realpath, stat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WorkspaceBase } from '@score/contract'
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
  const checked = await checkRoot(wanted, policy)
  if (!checked.ok) throw new HttpError(422, 'workspace_unavailable', checked.reason)
  db.tx((sqlite) =>
    sqlite
      .prepare(
        'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      )
      .run(KEY, checked.real),
  )
  return workspaceBase(config, db)
}

/**
 * Makes `<base>/<id>`, and the base when it is missing, after both pass the rules; answers the resolved folder. `mode` is for
 * a folder that is made now: one that is there already keeps its own. With `onlyNew` such a folder is refused, a link too,
 * unless it is `onlyNew.own`, the one this agent works in: it can hold another agent's work.
 */
export async function makeAgentWorkspace(
  base: string,
  id: string,
  policy: RootPolicy,
  { mode = 0o777, onlyNew }: { mode?: number; onlyNew?: { own: string | null } } = {},
): Promise<string> {
  const folder = join(base, id)
  // One that is there already must also belong to the user: it can come from the environment, which nobody checked.
  const there = await stat(base).then(
    () => true,
    () => false,
  )
  const owned = there ? await checkRoot(base, policy) : null
  if (owned && !owned.ok)
    throw new HttpError(
      422,
      'workspace_unavailable',
      `Score can’t make agents’ folders in ${base}. ${owned.reason}`,
    )
  const refused = (await checkFutureRoot(base, policy)) ?? (await checkFutureRoot(folder, policy))
  if (refused !== null) throw new HttpError(422, 'workspace_unavailable', refused)
  try {
    await mkdir(base, { recursive: true })
    await mkdir(folder, { recursive: !onlyNew, mode })
  } catch (error) {
    if (!onlyNew || (error as NodeJS.ErrnoException).code !== 'EEXIST')
      throw new HttpError(422, 'workspace_unavailable', `Score can’t make a folder in ${base}.`)
    if (onlyNew.own === null || (await realpath(folder).catch(() => null)) !== onlyNew.own)
      throw new HttpError(
        422,
        'workspace_unavailable',
        `There is already something at ${folder}. Look at what it holds, and choose it as the folder if this agent should work there.`,
      )
  }
  const checked = await checkRoot(folder, policy)
  if (!checked.ok) throw new HttpError(422, 'workspace_unavailable', checked.reason)
  return checked.real
}
