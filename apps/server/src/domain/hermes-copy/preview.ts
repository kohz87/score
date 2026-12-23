import {
  CopyPartSchema,
  CopyTextSchema,
  HermesCopyPreviewSchema,
  type CopyPart,
  type CopyText,
  type HermesCopyPreview,
  type HermesCopyTarget,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z, ZodError } from 'zod'
import { HttpError } from '../../errors.ts'
import { redactKeys } from '../../redact-keys.ts'
import { listProviderRows, type ModelProviderRow } from '../model-providers.ts'
import { notesOf } from '../score-agents/memory.ts'
import { profileTexts } from '../score-agents/store.ts'
import { listSkills } from '../skills/store.ts'
import {
  assertOnHermes,
  commandsFor,
  gatewaysToStop,
  holdCommand,
  othersOnHermes,
  ownBlockers,
  pauseCommand,
} from './blockers.ts'
import { hashOf } from './plan-items.ts'
import { inOrder, planCopy, type CopyPlan, type Found, type Have, type Read } from './plan.ts'
import type { PlannedTexts } from './plan-texts.ts'
import { STANDARD_SOULS } from './standard-texts.ts'
import type { CopySources, HermesSource } from './types.ts'

/** What isn't in Hermes or the database. */
export interface CopyAround extends Pick<Have, 'mapJob' | 'mapTask'> {
  /** Whether a key for this provider can be used now. */
  hasKey(row: ModelProviderRow): boolean
  /** Null: not known. */
  codexModels(): Promise<readonly string[] | null>
  standardSouls?: ReadonlySet<string>
}
/** What the move needs of a look: the plan that belongs to the digest, and what was read, without its texts. */
export interface CopyLook {
  plan: CopyPlan
  sources: CopySources
  preview: HermesCopyPreview
}

const UNREAD = 'Something in Hermes couldn’t be read.'
/** For the person. A message of the system or of a check can hold paths and texts, and says nothing to them. */
function reasonOf(error: unknown): string {
  if (!(error instanceof Error) || error instanceof ZodError) return UNREAD
  if (!(error instanceof HttpError) && 'code' in error) return UNREAD
  const line = redactKeys(error.message).split('\n', 1)[0]!.trim()
  return line === '' ? UNREAD : line.slice(0, 300)
}

/** All parts at the same time. One that fails is a reason, and never an empty part. */
async function readAll(source: HermesSource, agentId: string): Promise<Found> {
  const read = async <T>(ask: () => Promise<T>): Promise<Read<T>> => {
    try {
      return { value: await ask() }
    } catch (error) {
      return { error: reasonOf(error) }
    }
  }
  const [texts, model, notes, skills, jobs, tasks, extras] = await Promise.all([
    read(() => source.texts(agentId)),
    read(() => source.model(agentId)),
    read(() => source.notes(agentId)),
    read(() => source.skills(agentId)),
    read(() => source.jobs(agentId)),
    read(() => source.tasks(agentId)),
    read(() => source.extras(agentId)),
  ])
  return inOrder({ texts, model, notes, skills, jobs, tasks, extras })
}

/** One spelling of the same data: the names of an object in their order, and every text with its own end. */
function spelled(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(spelled).join(',')}]`
  if (typeof value === 'object' && value !== null)
    return `{${Object.entries(value)
      .filter(([, one]) => one !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([name, one]) => `${JSON.stringify(name)}:${spelled(one)}`)
      .join(',')}}`
  return JSON.stringify(value) ?? 'null'
}

/** Each part that was read, by its digest and length. One that wasn't is missing. */
function sourcesOf(found: Found): CopySources {
  const sources: CopySources = []
  const add = <T>(read: Read<T>, parts: Partial<Record<CopyPart, (value: T) => unknown>>) => {
    if ('error' in read) return
    for (const part of CopyPartSchema.options) {
      const pick = parts[part]
      if (pick === undefined) continue
      const text = spelled(pick(read.value))
      sources.push({ part, digest: hashOf(text), bytes: Buffer.byteLength(text) })
    }
  }
  add(found.texts, {
    role: ({ role }) => role,
    persona: ({ soul }) => soul,
    instructions: ({ agents }) => agents,
  })
  add(found.model, { model: (value) => value })
  add(found.notes, { notes: (value) => value })
  add(found.skills, { skills: (value) => value })
  add(found.jobs, { jobs: (value) => value })
  add(found.tasks, { tasks: (value) => value })
  add(found.extras, {
    approvals: ({ approvals }) => approvals,
    tools: ({ tools }) => tools,
    // The state of the gateway is about being reached, too, and has no part of its own.
    channels: ({ channels, gateway }) => ({ channels, gateway }),
    sessions: ({ outsideSessions }) => outsideSessions,
  })
  return sources
}

const LastMove = z.object({ moved_at: z.string(), sources: z.string() })
const RoleRow = z.object({ role: z.string() })

/**
 * The agent's texts in Score that a person changed since its last move. A role has no time of its own, so it is compared with
 * what the move read; a long one was cut then, and is always among them. `role`: the one it has on Codex, which isn't stored in
 * the profile yet.
 */
export function changedSinceMove(sqlite: DatabaseSync, agentId: string, role?: string): CopyText[] {
  const last = sqlite
    .prepare(
      'SELECT moved_at, sources FROM hermes_copies WHERE agent_id = ? ORDER BY moved_at DESC, rowid DESC LIMIT 1',
    )
    .get(agentId)
  const profile = sqlite
    .prepare('SELECT role FROM agent_profiles WHERE id = ? AND removed_at IS NULL')
    .get(agentId)
  if (last === undefined || profile === undefined) return []
  const { moved_at, sources } = LastMove.parse(last)
  const before = z
    .array(z.object({ part: z.string(), digest: z.string() }))
    .parse(JSON.parse(sources))
    .find(({ part }) => part === 'role')?.digest
  const since = sqlite
    .prepare('SELECT section FROM agent_profile_texts WHERE agent_id = ? AND updated_at > ?')
    .all(agentId, moved_at)
    .map((row) => z.object({ section: z.string() }).parse(row).section)
  return CopyTextSchema.options.filter((part) =>
    part === 'role'
      ? hashOf(spelled(role ?? RoleRow.parse(profile).role)) !== before
      : since.includes(part),
  )
}

/** The three texts of the profile in Score. */
export function ownTexts(sqlite: DatabaseSync, agentId: string): PlannedTexts | null {
  const profile = sqlite
    .prepare('SELECT role FROM agent_profiles WHERE id = ? AND removed_at IS NULL')
    .get(agentId)
  if (profile === undefined) return null
  const { persona, instructions } = profileTexts(sqlite, agentId)
  const { role } = RoleRow.parse(profile)
  return { role, persona: persona.text, instructions: instructions.text }
}

/** For an agent that moved before and went back: those of its changed texts where the plan has others. */
function changedInScore(
  sqlite: DatabaseSync,
  agentId: string,
  plan: CopyPlan,
): HermesCopyPreview['changedInScore'] {
  const own = ownTexts(sqlite, agentId)
  if (own === null) return []
  return changedSinceMove(sqlite, agentId)
    .filter((part) => own[part] !== plan.profile[part])
    .map((part) => ({ part, text: redactKeys(own[part]) }))
}

/** What goes to the browser at once. The texts a person reads first come first. */
export const SHOWN_BYTES = 1_048_576
const FIRST: readonly CopyPart[] = ['role', 'persona', 'instructions', 'notes', 'jobs', 'tasks']

/** `whole`: "Show all" of this part. A text that doesn't fit is null, and its `bytes` say that there is one. */
function shownParts(plan: CopyPlan, whole: CopyPart | undefined): HermesCopyPreview['parts'] {
  let room = SHOWN_BYTES
  const order = [...FIRST, ...CopyPartSchema.options.filter((part) => !FIRST.includes(part))]
  const shown = new Map(
    order.map((part) => [
      part,
      plan.parts[part].items.map((item) => {
        if (part === whole) return item
        if (item.bytes > room) return { ...item, text: null }
        room -= item.bytes
        return item
      }),
    ]),
  )
  return CopyPartSchema.options.map((part) => ({
    ...{ part, items: shown.get(part)!, failed: plan.parts[part].failed },
  }))
}

/** What was read outside the database. It stays as it is while Score's side is asked, once or again. */
export interface CopyRead {
  found: Found
  codexModels: readonly string[] | null
  /** Of the profile `default`, when its gateway may be stopped after this move. */
  shared: 'on' | 'off' | 'unknown' | null
}

export async function readCopy(
  source: HermesSource,
  sqlite: DatabaseSync,
  agentId: string,
  around: Pick<CopyAround, 'codexModels'>,
): Promise<CopyRead> {
  assertOnHermes(sqlite, agentId)
  const [found, codexModels, shared] = await Promise.all([
    readAll(source, agentId),
    around.codexModels().catch(() => null),
    // Only whether the gateway of `default` is on, for the last agent's move.
    gatewaysToStop(sqlite, agentId).includes('default') && agentId !== 'default'
      ? source.extras('default').then(
          ({ gateway }) => gateway,
          () => 'unknown' as const,
        )
      : null,
  ])
  return { found, codexModels, shared }
}

/** The plan for what was read, with Score as it is now. The move asks it in its transaction, so both see the same. */
export function judgeCopy(
  { found, codexModels, shared }: CopyRead,
  sqlite: DatabaseSync,
  agentId: string,
  to: HermesCopyTarget,
  around: Omit<CopyAround, 'codexModels'>,
  whole?: CopyPart,
): CopyLook {
  assertOnHermes(sqlite, agentId)
  const plan = planCopy(found, to, {
    ...{ agentId, codexModels, mapJob: around.mapJob, mapTask: around.mapTask },
    providers: listProviderRows(sqlite).map((row) => ({
      ...{ id: row.id, kind: row.kind, origin: row.origin, hasKey: around.hasKey(row) },
    })),
    skills: listSkills(sqlite),
    notes: notesOf(sqlite, agentId).map(({ text }) => text),
    standardSouls: around.standardSouls ?? STANDARD_SOULS,
    last: othersOnHermes(sqlite, agentId).length === 0,
  })
  const sources = sourcesOf(found)
  const changed = changedInScore(sqlite, agentId, plan)
  const parts = CopyPartSchema.options.map((part) => ({
    part,
    failed: plan.parts[part].failed !== null,
    items: plan.parts[part].items.map(({ id, result, why }) => ({ id, result, why })),
  }))
  const { signIn, profile } = plan
  const digest = hashOf(spelled({ to, sources, parts, signIn, profile, changed }))

  const own = 'error' in found.extras ? 'unknown' : found.extras.value.gateway
  const gateways = gatewaysToStop(sqlite, agentId).map((id) => ({
    id,
    state: id === agentId ? own : (shared ?? 'unknown'),
  }))
  const tasks = 'error' in found.tasks ? [] : found.tasks.value
  /** Without a command for it, its name says what to do. */
  const byHand = (blocker: CopyPlan['blockers'][number]) => {
    const { kind, id, label } = blocker
    if (kind === 'hermes_job' && pauseCommand(agentId, id) === null)
      return { ...blocker, label: `${label}: turn it off in Hermes by hand` }
    const task = kind === 'hermes_ready' && tasks.find((one) => one.id === id)
    return task && holdCommand(task) === null
      ? { ...blocker, label: `${label}: hold it in Hermes by hand` }
      : blocker
  }
  const preview = HermesCopyPreviewSchema.parse({
    ...{ agentId, to, digest, parts: shownParts(plan, whole), changedInScore: changed },
    blockers: [...ownBlockers(sqlite, agentId, to), ...plan.blockers.map(byHand)],
    first: commandsFor(
      agentId,
      {
        jobs: 'error' in found.jobs ? [] : found.jobs.value,
        tasks,
      },
      gateways,
    ),
    model: { suggested: profile.model, signIn },
  })
  return { plan, sources, preview }
}

/** Reads Hermes and then, in one go, Score: nothing is waited for between the questions to the database. */
export async function lookAtCopy(
  source: HermesSource,
  sqlite: DatabaseSync,
  agentId: string,
  to: HermesCopyTarget,
  around: CopyAround,
  whole?: CopyPart,
): Promise<CopyLook> {
  const read = await readCopy(source, sqlite, agentId, around)
  return judgeCopy(read, sqlite, agentId, to, around, whole)
}

export const previewCopy = async (
  ...look: Parameters<typeof lookAtCopy>
): Promise<HermesCopyPreview> => (await lookAtCopy(...look)).preview
