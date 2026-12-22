import fs from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { HermesSignIn, HermesSource } from '../../domain/hermes-copy/types.ts'
import type { ProviderBase } from '../../domain/engine/provider-base.ts'
import { HttpError } from '../../errors.ts'
import { parseNote } from '../../knowledge/note.ts'
import type { HermesPort } from '../port.ts'
import { readCopyJobs } from './copy-jobs.ts'
import { clean, COPY_LIMITS, hasFolder, ReadBudget, refused, textOf } from './copy-safe.ts'
import { readSkills } from './copy-skills.ts'
import { readCopyTasks } from './copy-tasks.ts'
import { MEMORY_FILES, memoryEntries, readRegularFile } from './memory.ts'
import { ProfileNameSchema } from './paths.ts'
import { profileHome } from './routines.ts'

// Everything the copy from Hermes may know (RT.R7-2). It can't write: it gets no other member of the port, opens files read-only,
// and only these: profile.yaml, the two of memories/, skills/, cron/jobs.json, gateway_state.json and the board.

/** Members that only read. A new one is added here by name, and its test asks whether it is one. */
export type CopyReads = Pick<
  HermesPort,
  | 'status'
  | 'listAgentDetails'
  | 'readAgentFile'
  | 'readModelSettings'
  | 'readApprovals'
  | 'listProviders'
  | 'listAgentChannels'
  | 'listOutsideSessions'
>

/** The port's list ends here: as many as this means "or more". */
const SESSIONS_LISTED = 200
const MAX_STATE_BYTES = 1024 * 1024
const RoleSchema = z.object({
  description: z.string().nullish(),
  role: z.string().nullish(),
})

const exists = (path: string) => fs.lstatSync(path, { throwIfNoEntry: false }) !== undefined

function wholeText(path: string, name: string, budget: ReadBudget): string | null {
  let file: ReturnType<typeof readRegularFile>
  try {
    file = readRegularFile(path)
  } catch (error) {
    throw refused(`${name}: ${error instanceof HttpError ? error.message : 'it can’t be opened.'}`)
  }
  if (!file) return null
  budget.spend(file.bytes.length)
  const text = textOf(file.bytes)
  if (text === null) throw refused(`${name} isn’t text.`)
  return text
}

/** The Team page reads this file line by line, which is too little for a text that goes on in the next line. */
function roleOf(home: string, budget: ReadBudget): string {
  const text = wholeText(join(home, 'profile.yaml'), 'profile.yaml', budget)
  if (text === null) return ''
  const block = `---\n${text.replace(/^\uFEFF?(?:---[ \t]*\r?\n)?/, '')}\n---\n`
  const { frontmatter, prefix } = parseNote(block)
  const role = RoleSchema.safeParse(frontmatter)
  if (prefix !== block || !role.success)
    throw refused('profile.yaml isn’t in the form it should have.')
  return role.data.description?.trim() || role.data.role?.trim() || ''
}

function signInOf(provider: string, listed: readonly ProviderBase[]): HermesSignIn {
  if (provider === 'openai-codex') return 'chatgpt'
  const item = listed.find(({ id }) => id === provider)
  // `signIn` says what a provider would take; only these two say what it has.
  return item?.keySet || (item?.status !== 'missing' && item?.detail.startsWith('API key'))
    ? 'key'
    : 'other'
}

/** The port reads a broken file as one without channels; here that would be "none" for "not known". */
function assertGatewayState(home: string, budget: ReadBudget): void {
  try {
    const file = readRegularFile(join(home, 'gateway_state.json'), MAX_STATE_BYTES)
    if (!file) return
    budget.spend(file.bytes.length)
    z.looseObject({}).parse(JSON.parse(file.bytes.toString('utf8')))
  } catch {
    throw refused('The state of its gateway can’t be read, so its channels aren’t known.')
  }
}

function gatewayOf(port: CopyReads, id: string, home: string): 'on' | 'off' | 'unknown' {
  const { reachable, servedProfiles } = port.status().hermes
  if (!reachable) return 'unknown'
  if (servedProfiles.includes(id)) return 'on'
  // A gateway of its own may run beside the shared one, and its file says nothing sure about that.
  return exists(join(home, 'gateway_state.json')) ? 'unknown' : 'off'
}

export function createCopySource(
  deps: { hermesHome: string; port: CopyReads },
  limits: { ms: number; bytes: number } = COPY_LIMITS,
): HermesSource {
  const { hermesHome, port } = deps
  const open = new Map<string, { budget: ReadBudget; parts: number }>()

  /** One part of one agent. All parts read at the same time share the limits. Nothing leaves but through `clean`. */
  async function part<T>(
    id: string,
    name: string,
    read: (home: string, budget: ReadBudget) => Promise<T>,
  ): Promise<T> {
    const home = ProfileNameSchema.safeParse(id).success ? profileHome(hermesHome, id) : null
    if (home === null) throw new HttpError(404, 'not_found', 'Couldn’t find that agent in Hermes.')
    const shared = open.get(id) ?? { budget: new ReadBudget(limits), parts: 0 }
    open.set(id, shared)
    shared.parts++
    try {
      return clean(await shared.budget.within(read(home, shared.budget)))
    } catch (error) {
      const why = error instanceof HttpError ? ` ${error.message}` : ''
      throw new HttpError(502, 'hermes_unavailable', `Couldn’t read the ${name} from Hermes.${why}`)
    } finally {
      if (--shared.parts === 0) open.delete(id)
    }
  }

  return {
    texts: (id) =>
      part(id, 'role and instructions', async (home, budget) => {
        const text = async (file: 'SOUL.md' | 'AGENTS.md') => {
          // The port gives an empty text for a file that isn't there.
          if (!exists(join(home, file))) return null
          const { content } = await port.readAgentFile(id, file)
          budget.spend(Buffer.byteLength(content))
          return content
        }
        return {
          role: roleOf(home, budget),
          soul: await text('SOUL.md'),
          agents: await text('AGENTS.md'),
        }
      }),
    model: (id) =>
      part(id, 'model', async (home) => {
        if (!exists(join(home, 'config.yaml'))) return null
        const [details, settings, providers] = await Promise.all([
          port.listAgentDetails(),
          port.readModelSettings(id),
          port.listProviders(),
        ])
        // Null there is "none" as well as "couldn't be read".
        const model = details.find((agent) => agent.id === id)?.model
        if (!model) throw refused('Hermes didn’t say which one it is.')
        if (!settings.fallbacksEditable)
          throw refused('Its list of spare models has settings Score doesn’t know.')
        // Without a provider the port has a sentence in its place.
        const provider = /\s/.test(model.via) ? 'unknown' : model.via
        return {
          provider,
          model: model.id,
          fallbacks: settings.fallbacks,
          signIn: signInOf(provider, providers),
        }
      }),
    notes: (id) =>
      part(id, 'notes', async (home, budget) => {
        const folder = join(home, 'memories')
        if (!hasFolder(folder, 'memories')) return []
        return MEMORY_FILES.flatMap(({ name, about }) =>
          memoryEntries(wholeText(join(folder, name), name, budget) ?? '').map((text) => ({
            about,
            text,
          })),
        )
      }),
    skills: (id) => part(id, 'skills', async (home, budget) => readSkills(home, budget)),
    jobs: (id) => part(id, 'repeating jobs', async (home, budget) => readCopyJobs(home, budget)),
    tasks: (id) => part(id, 'tasks', async (_, budget) => readCopyTasks(hermesHome, id, budget)),
    extras: (id) =>
      part(id, 'approval rules, tools and channels', async (home, budget) => {
        assertGatewayState(hermesHome, budget)
        if (home !== hermesHome) assertGatewayState(home, budget)
        const [approvals, details, channels, sessions] = await Promise.all([
          port.readApprovals(id),
          port.listAgentDetails(),
          port.listAgentChannels(id),
          port.listOutsideSessions([id]),
        ])
        const tools = details.find((agent) => agent.id === id)?.tools ?? []
        // Hermes lists the ones that are off too, so an empty list is one that couldn't be read.
        if (tools.length === 0) throw refused('Hermes didn’t say which tools it has.')
        const known = !sessions.unavailable.includes(id) && sessions.items.length < SESSIONS_LISTED
        return {
          approvals: [
            `Mode: ${approvals.mode}`,
            ...approvals.allowlist.map((rule) => `Always allowed: ${rule}`),
            ...approvals.deny.map((rule) => `Never allowed: ${rule}`),
          ],
          tools: tools.filter((tool) => tool.enabled).map((tool) => tool.label),
          // One that is set up but not connected just now has a detail.
          channels: channels.items
            .filter((channel) => channel.status === 'connected' || channel.detail !== null)
            .map((channel) => channel.label),
          outsideSessions: known ? sessions.items.length : null,
          gateway: gatewayOf(port, id, home),
        }
      }),
  }
}
