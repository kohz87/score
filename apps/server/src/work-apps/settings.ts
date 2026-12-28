import type { WorkAppPut, WorkApps } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { variableProblem } from '../connector-programs/code-words.ts'
import { splitCommand } from '../domain/orchestration/check-command.ts'
import { codingFolderOf, isCodingId, ownAgentIds } from '../engines/engine-of.ts'
import { HttpError } from '../errors.ts'
import { realOf } from '../runtimes/coding/asks/files.ts'
import { listRefusal } from '../runtimes/coding/long-work/list-rule.ts'
import { scriptRefusal } from '../runtimes/coding/long-work/list-scripts.ts'
import { siteOfApp } from './address.ts'
import { appOfFolder, dropApp, putApp, type AppSeals } from './store.ts'

// What a person can say of a project's app (decision 250). Who may say it is `http/work-apps.ts`.

const no = (message: string) => new HttpError(422, 'unsupported', message)

const MAY =
  'only a plain command can, and nothing that starts another command, has a secret in it, publishes or deletes. Of npm, pnpm, yarn and bun that is “npm run dev” or “npm start”. Put anything longer in a script of the project.'

/**
 * Why this can't run in the box of the app, in a sentence; null: it can. For the app itself and for what runs before it, when a person
 * says it and again at each start, with the package.json of the copy. The rule is that of the lists (decision 245).
 */
export function appCommandProblem(command: string, folder: string): string | null {
  if (listRefusal(command, true) !== null || !splitCommand(command).ok)
    return `“${command}” can’t run here: ${MAY}`
  return scriptRefusal(command, folder, true)
}

/** The real folders this agent works in: its own and those of its projects. */
export function appFolders(sqlite: DatabaseSync, agentId: string): string[] {
  const there = ownAgentIds(sqlite).includes(agentId) && isCodingId(sqlite, agentId)
  const own = there ? codingFolderOf(sqlite, agentId) : null
  if (own === null) throw new HttpError(404, 'not_found', 'Couldn’t find that coding agent.')
  const projects = sqlite
    .prepare(
      `SELECT w.path FROM workspaces w JOIN workspace_agents a ON a.workspace_id = w.id
       WHERE a.agent_id = ? ORDER BY w.name, w.id`,
    )
    .all(agentId)
    .map(({ path }) => String(path))
  return [...new Set([own, ...projects].map(realOf))]
}

export function appsOf(sqlite: DatabaseSync, agentId: string): WorkApps['folders'] {
  return appFolders(sqlite, agentId).map((folder) => {
    const app = appOfFolder(sqlite, folder)
    return {
      folder,
      app: app && {
        ...{ command: app.command, address: app.address },
        values: app.values.map(({ name }) => name),
        database: app.database,
      },
    }
  })
}

/** What is wrong with it, before anybody is asked for a password. */
export function checkApp(sqlite: DatabaseSync, agentId: string, asked: WorkAppPut): void {
  if (!appFolders(sqlite, agentId).includes(asked.folder))
    throw no('This agent doesn’t work in that folder.')
  const command = appCommandProblem(asked.command, asked.folder)
  if (command !== null) throw no(command)
  if (siteOfApp(asked.address) === null)
    throw no('Give the address as the app says it: http://localhost: and a number from 1024 on, with nothing after it.') // prettier-ignore
  if (asked.database !== null) {
    const wrong =
      asked.database === 'PORT' ? 'Score sets PORT itself.' : variableProblem(asked.database, '')
    if (wrong !== null) throw no(wrong)
    if (asked.values.some(({ name }) => name === asked.database))
      throw no(`${asked.database} gets the address of the database, so take it off the values.`)
  }
  const known = new Set(appOfFolder(sqlite, asked.folder)?.values.map(({ name }) => name))
  for (const { name, value } of asked.values) {
    const wrong = name === 'PORT' ? 'Score sets PORT itself.' : variableProblem(name, value ?? '')
    if (wrong !== null) throw no(wrong)
    if (value === undefined && !known.has(name)) throw no(`Give ${name} a value.`)
  }
}
/** Only after the security password. */
export function saveApp(
  sqlite: DatabaseSync,
  agentId: string,
  asked: WorkAppPut,
  seals: Pick<AppSeals, 'seal'>,
  now: string,
): void {
  checkApp(sqlite, agentId, asked)
  const { folder, command, address } = asked
  const old = new Map(appOfFolder(sqlite, folder)?.values.map(({ name, sealed }) => [name, sealed]))
  const values = asked.values.map(({ name, value }) => ({
    name,
    sealed: value === undefined ? old.get(name)! : seals.seal(folder, name, value),
  }))
  const { database } = asked
  putApp(sqlite, { folder, command, address: siteOfApp(address)!, values, database }, now)
}
/** Only that of a folder this agent works in. */
export function removeApp(sqlite: DatabaseSync, agentId: string, folder: string): void {
  if (appFolders(sqlite, agentId).includes(folder)) dropApp(sqlite, folder)
}
