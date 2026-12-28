import type { WorkAppPut, WorkApps } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { variableProblem } from '../connector-programs/code-words.ts'
import { splitCommand } from '../domain/orchestration/check-command.ts'
import { HttpError } from '../errors.ts'
import { realOf } from '../runtimes/coding/asks/files.ts'
import { getCodingAgent } from '../runtimes/coding/store.ts'
import { siteOfApp } from './address.ts'
import { appOfFolder, dropApp, putApp, type AppSeals } from './store.ts'

// What a person can say of a project's app (decision 249). Who may say it is `http/work-apps.ts`.

const no = (message: string) => new HttpError(422, 'unsupported', message)

/** One plain command, as on the lists of commands that run with nobody looking. */
const PLAIN = /^[A-Za-z0-9_@+:,./=-]+(?: [A-Za-z0-9_@+:,./=-]+)*$/
/** They hide what they start, or want rights. */
const STARTS_OTHERS =
  /^(?:(?:ba|z|k|c|tc|da|fi|a)?sh|env|sudo|doas|su|pkexec|busybox|nohup|setsid|timeout|time|nice|xargs|exec|eval|command|docker|podman|systemctl|systemd-run|bwrap|ssh)$/

/** Why this can't start an app, in a sentence; null: it can. */
export function appCommandProblem(command: string): string | null {
  if (!PLAIN.test(command))
    return 'Only a plain command can start the app: letters, digits and simple signs, with one space between words. Put anything longer in a script of the project, such as “npm run dev”.'
  const split = splitCommand(command)
  if (!split.ok) return split.reason
  const program = split.argv[0]!
  if (/^[-=]/.test(program) || program.includes('=')) return 'Begin with the program’s name.'
  return STARTS_OTHERS.test(program.slice(program.lastIndexOf('/') + 1))
    ? 'This starts another command, which could hide what it does. Write that command itself.'
    : null
}

/** The real folders this agent works in: its own and those of its projects. */
export function appFolders(sqlite: DatabaseSync, agentId: string): string[] {
  const agent = getCodingAgent(sqlite, agentId)
  if (!agent) throw new HttpError(404, 'not_found', 'Couldn’t find that coding agent.')
  const projects = sqlite
    .prepare(
      `SELECT w.path FROM workspaces w JOIN workspace_agents a ON a.workspace_id = w.id
       WHERE a.agent_id = ? ORDER BY w.name, w.id`,
    )
    .all(agentId)
    .map(({ path }) => String(path))
  return [...new Set([agent.workspace, ...projects].map(realOf))]
}

export function appsOf(sqlite: DatabaseSync, agentId: string): WorkApps['folders'] {
  return appFolders(sqlite, agentId).map((folder) => {
    const app = appOfFolder(sqlite, folder)
    return {
      folder,
      app: app && {
        ...{ command: app.command, address: app.address },
        values: app.values.map(({ name }) => name),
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
  putApp(sqlite, { folder, command, address: siteOfApp(address)!, values }, now)
}
/** Only that of a folder this agent works in. */
export function removeApp(sqlite: DatabaseSync, agentId: string, folder: string): void {
  if (appFolders(sqlite, agentId).includes(folder)) dropApp(sqlite, folder)
}
