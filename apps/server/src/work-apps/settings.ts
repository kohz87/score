import type { WorkAppPut, WorkApps } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { variableProblem } from '../connector-programs/code-words.ts'
import { splitCommand } from '../domain/orchestration/check-command.ts'
import { codingFolderOf, isCodingId, ownAgentIds } from '../engines/engine-of.ts'
import { HttpError } from '../errors.ts'
import { realOf } from '../runtimes/coding/asks/files.ts'
import { listRefusal } from '../runtimes/coding/long-work/list-rule.ts'
import { siteOfApp } from './address.ts'
import { appOfFolder, dropApp, putApp, type AppSeals } from './store.ts'

// What a person can say of a project's app (decision 250). Who may say it is `http/work-apps.ts`.

const no = (message: string) => new HttpError(422, 'unsupported', message)

const NOT_A_START =
  'Only a plain command can start the app: nothing that starts another command, has a secret in it, publishes or deletes. Put anything longer in a script of the project, such as “npm run dev”.'

/** Why this can't start an app, in a sentence; null: it can. The rule of the other commands that run with nobody looking. */
export function appCommandProblem(command: string): string | null {
  if (listRefusal(command) !== null) return NOT_A_START
  const split = splitCommand(command)
  return split.ok ? null : split.reason
}

const NOT_BEFORE =
  'can’t run before the app: only a plain command can, and nothing that starts another command, has a secret in it or deletes. Put anything longer in a script of the project.'
/** Words of database tools. In a box without a network nothing is published with them: it is the app's own database that changes. */
const OF_DATABASES = /\b(?:deploy|push|reset)\b/g
/** The same for what runs before it. */
export const prepareProblem = (command: string): string | null =>
  appCommandProblem(/\bgit\b/i.test(command) ? command : command.replace(OF_DATABASES, 'apply')) ===
  null
    ? null
    : `“${command}” ${NOT_BEFORE}`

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
        ...{ database: app.database, prepare: app.prepare },
      },
    }
  })
}

/** What is wrong with it, before anybody is asked for a password. */
export function checkApp(sqlite: DatabaseSync, agentId: string, asked: WorkAppPut): void {
  if (!appFolders(sqlite, agentId).includes(asked.folder))
    throw no('This agent doesn’t work in that folder.')
  const command = appCommandProblem(asked.command)
  if (command !== null) throw no(command)
  if (siteOfApp(asked.address) === null)
    throw no('Give the address as the app says it: http://localhost: and a number from 1024 on, with nothing after it.') // prettier-ignore
  for (const { command } of asked.prepare) {
    const wrong = prepareProblem(command)
    if (wrong !== null) throw no(wrong)
  }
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
  const prepare = asked.prepare.map(({ command, onlyNew }) => ({
    command,
    // Without a database nothing is ever new.
    onlyNew: onlyNew && asked.database !== null,
  }))
  const { database } = asked
  putApp(sqlite, { folder, command, address: siteOfApp(address)!, values, database, prepare }, now)
}
/** Only that of a folder this agent works in. */
export function removeApp(sqlite: DatabaseSync, agentId: string, folder: string): void {
  if (appFolders(sqlite, agentId).includes(folder)) dropApp(sqlite, folder)
}
