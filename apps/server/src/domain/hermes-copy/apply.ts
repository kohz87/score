import {
  CODING_INSTRUCTIONS_MAX,
  type EngineChanged,
  type HermesCopyRequest,
  type ModelChoice,
} from '@score/contract'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from '../../db/index.ts'
import { HERMES, isCodingRuntime } from '../../engines/engine-of.ts'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft, Ingest } from '../../hub/ingest.ts'
import { enterCoding } from '../../runtimes/coding/engine-change.ts'
import { updateCodingAgent } from '../../runtimes/coding/store.ts'
import type { RootPolicy } from '../../workspace/policy.ts'
import { noteMadeFolder } from '../../workspace/made-folders.ts'
import { defaultAgentStyle, readAgent, readAgentStyle, writeAgentStyle } from '../agents.ts'
import { profileSide } from '../engine-change/profile-rows.ts'
import { dropRights, refuseBlocked, settleChange } from '../engine-change/shared.ts'
import { providerRef } from '../model-provider-ref.ts'
import { knownFacts } from '../../knowledge/memory/known-facts.ts'
import { factOf } from '../../knowledge/memory/lines.ts'
import { addRow } from '../score-agents/memory-rows.ts'
import { noSuchAgent } from '../score-agents/lifecycle.ts'
import { AGENT_SKILLS_MAX, getSkill, putSkill, setSkillFor, skillNamesOf } from '../skills/store.ts'
import { workAround } from './around.ts'
import { boardChanges } from './board.ts'
import { hiddenHermesWork } from './copy-notes.ts'
import { folderFor, type MovedFolder } from './folder.ts'
import { addMove, justAfter, writeMovedProfile, writeTexts } from './moved-rows.ts'
import { joinedText, type PlannedTexts } from './plan-texts.ts'
import type { CopyPlan } from './plan.ts'
import {
  judgeCopy,
  ownTexts,
  readCopy,
  type CopyAround,
  type CopyLook,
  type CopyRead,
} from './preview.ts'
import type { CopiedWork, HermesSource, Taken } from './types.ts'

// The move of an agent from Hermes to Score or Codex (RT.R7-4). Hermes is only read, and only before the transaction: the
// move writes nothing there, and calls nothing there once it is made.

export interface MoveDeps extends Pick<CopyAround, 'hasKey' | 'codexModels' | 'standardSouls'> {
  db: ScoreDb
  ingest: Pick<Ingest, 'submit'>
  source: HermesSource
  work: CopiedWork
  /** The folder it works in now, on this computer; null when it has none. */
  folderOf(agentId: string): Promise<string | null>
  policy: RootPolicy
  workspaceBase(): string
  /** Throws unless it is the security password. Asked for Codex, which runs commands as the person's own account. */
  confirm(password: string | undefined): Promise<void>
  clock?: (() => number) | undefined
}
export interface Moved {
  drafts: DomainEventDraft[]
  changed: EngineChanged
}

/** Everything the transaction needs that isn't in the database. */
export interface ReadyMove {
  agentId: string
  request: HermesCopyRequest
  read: CopyRead
  folder: MovedFolder
  around: Pick<CopyAround, 'hasKey' | 'standardSouls'>
  work: CopiedWork
}

/** The plan as it is now, if it is the one the person saw and nothing stands in its way. */
function agreed(
  sqlite: DatabaseSync,
  { agentId, request, read, around }: Omit<ReadyMove, 'folder' | 'work'>,
  now: string,
): CopyLook {
  const look = judgeCopy(read, sqlite, agentId, request.to, {
    ...around,
    ...workAround(sqlite, agentId, now),
  })
  if (look.preview.digest !== request.digest)
    throw new HttpError(
      409,
      'copy_changed',
      'Something changed in Hermes since you looked. Look again.',
    )
  refuseBlocked(look.preview.blockers)
  return look
}

/** The planned things that are ticked. A tick that the preview didn't offer is a mistake, never left out in silence. */
function ticked<T extends { id: string }>(planned: readonly T[], ids: readonly string[]): T[] {
  const wanted = new Set(ids)
  const found = planned.filter(({ id }) => wanted.has(id))
  if (found.length !== wanted.size)
    throw new HttpError(400, 'bad_request', 'One of the ticked things can’t be copied. Look again.')
  return found
}

function picked(look: CopyLook, request: HermesCopyRequest) {
  const { plan, preview } = look
  const kept = new Set(preview.changedInScore.map(({ part }) => part))
  if (request.keep.some((part) => !kept.has(part)))
    throw new HttpError(
      400,
      'bad_request',
      'There is no changed text in Score to keep. Look again.',
    )
  return {
    notes: ticked(plan.notes, request.notes),
    skills: ticked(plan.skills, request.skills),
    jobs: ticked(plan.jobs, request.jobs).map(({ job }) => job),
    tasks: ticked(plan.tasks, request.tasks).map(({ task }) => task),
  }
}

export async function prepareMove(
  deps: MoveDeps,
  agentId: string,
  request: HermesCopyRequest,
): Promise<ReadyMove> {
  const coding = isCodingRuntime(request.to)
  if (coding) await deps.confirm(request.password)
  const { sqlite } = deps.db
  const read = await readCopy(deps.source, sqlite, agentId, deps)
  const { hasKey, standardSouls, work } = deps
  const around = { hasKey, ...(standardSouls ? { standardSouls } : {}) }
  const now = new Date((deps.clock ?? Date.now)()).toISOString()
  // Asked again in the transaction. Here it keeps a move that can't be made from leaving a folder behind.
  picked(agreed(sqlite, { agentId, request, read, around }, now), request)
  const noteMade = (made: string) => noteMadeFolder(deps.db, agentId, made, now)
  const folder = await folderFor({ ...deps, noteMade }, agentId, {
    wanted: await deps.folderOf(agentId),
    earlier: profileSide(sqlite, agentId)?.workspace ?? null,
    needed: coding,
  })
  return { agentId, request, read, folder, around, work }
}

/** They go into the agent's folder in Knowledge as soon as the move is made (`memory/vault-rows.ts`). */
function addNotes(
  sqlite: DatabaseSync,
  agentId: string,
  notes: CopyPlan['notes'],
  now: string,
): string[] {
  // Score has some of them already, from an earlier move.
  const known = new Set(knownFacts(sqlite, agentId))
  return notes.flatMap(({ about, texts }) =>
    texts.flatMap((text) => {
      if (known.has(factOf(text))) return []
      known.add(factOf(text))
      return [addRow(sqlite, { agentId, about, text }, now)]
    }),
  )
}

/** The team gets the ones it hasn't, and only this agent is given them. */
function addSkills(
  sqlite: DatabaseSync,
  agentId: string,
  skills: CopyPlan['skills'],
  now: string,
): string[] {
  const names = new Set([
    ...skillNamesOf(sqlite, agentId),
    ...skills.map(({ skill }) => skill.name),
  ])
  if (names.size > AGENT_SKILLS_MAX)
    throw new HttpError(
      422,
      'bad_request',
      `An agent has at most ${AGENT_SKILLS_MAX} skills, and this would make ${names.size}. Untick some.`,
    )
  const made: string[] = []
  for (const { skill } of skills) {
    if (getSkill(sqlite, skill.name)?.digest !== skill.digest) {
      putSkill(sqlite, skill, undefined, now)
      made.push(skill.name)
    }
    setSkillFor(sqlite, agentId, skill.name, true, now)
  }
  return made
}

function modelFor(sqlite: DatabaseSync, model: ModelChoice | null, plan: CopyPlan) {
  if (model === null) throw new HttpError(422, 'model_missing', 'Choose a model for this agent.')
  if (providerRef(sqlite, model.providerId) === null)
    throw new HttpError(422, 'provider_missing', 'Choose one of your providers.')
  const { providerId, model: name } = model
  const fallbacks = plan.profile.fallbacks.filter(
    (spare) => spare.providerId !== providerId || spare.model !== name,
  )
  return { choice: { providerId, model: name }, fallbacks }
}

/** The whole move, in the caller's transaction. Everything of Score is read again here. */
export function applyMove(sqlite: DatabaseSync, ready: ReadyMove, now: string): Moved {
  const { agentId, request, folder } = ready
  const { to, keep } = request
  const look = agreed(sqlite, ready, now)
  const { plan } = look
  const hidden = hiddenHermesWork(sqlite).tasks
  const picks = picked(look, request)
  const agent = readAgent(sqlite, agentId)
  if (!agent) throw noSuchAgent()

  const id = randomUUID()
  const before = profileSide(sqlite, agentId)
  const own = ownTexts(sqlite, agentId)
  const textOf = (part: keyof PlannedTexts) =>
    keep.includes(part) && own ? own[part] : plan.profile[part]
  const texts = {
    role: textOf('role'),
    persona: textOf('persona'),
    instructions: textOf('instructions'),
  }
  const style = readAgentStyle(sqlite, agentId) ?? agent.style ?? defaultAgentStyle(0)
  const { name } = agent
  const model = isCodingRuntime(to) ? null : modelFor(sqlite, request.model, plan)

  const { reset, ...off } = dropRights(sqlite, agentId, now)
  const profile = { id: agentId, engine: to, name, role: texts.role, workspace: folder.real }
  writeMovedProfile(sqlite, { ...profile, model, copyId: id }, now)
  // One that was kept is still the person's: at a third move it has to be offered again.
  writeTexts(sqlite, agentId, texts, (part) => (keep.includes(part) ? justAfter(now) : now))
  if (isCodingRuntime(to)) {
    const text = joinedText(texts)
    const bytes = Buffer.byteLength(text)
    if (bytes > CODING_INSTRUCTIONS_MAX)
      throw new HttpError(
        422,
        'instructions_too_long',
        `Persona and Instructions are ${bytes} bytes together. Codex takes ${CODING_INSTRUCTIONS_MAX} at most, so shorten them first.`,
        { bytes, limit: CODING_INSTRUCTIONS_MAX },
      )
    if (folder.real === null) throw new Error('A coding agent needs a folder')
    const side = { name, role: texts.role, workspace: folder.real, text }
    if (enterCoding(sqlite, agentId, { ...side, runtime: to, style }, now).made)
      reset.push('access')
    // As the preview said: this model, or Codex' own choice.
    if (plan.parts.model.items.length > 0)
      updateCodingAgent(sqlite, agentId, { model: plan.profile.codexModel })
  }
  writeAgentStyle(sqlite, agentId, style, now)

  const taken: Taken = {
    notes: addNotes(sqlite, agentId, picks.notes, now),
    skills: addSkills(sqlite, agentId, picks.skills, now),
    ...ready.work.copy(sqlite, {
      ...{ id, agentId, to, at: now, jobs: picks.jobs, tasks: picks.tasks },
    }),
  }
  addMove(sqlite, { id, agentId, to, sources: look.sources, taken }, now)

  const differ = {
    name: before?.name !== name,
    role: own?.role !== plan.profile.role,
    workspace: before?.workspace !== folder.real,
    instructions:
      own?.persona !== plan.profile.persona || own.instructions !== plan.profile.instructions,
  }
  const keptBoth = keep.includes('persona') || keep.includes('instructions')
  const changed: EngineChanged = {
    engine: to,
    ...{ reset, ...off },
    taken:
      before === null
        ? []
        : (['name', 'role', 'workspace', 'instructions'] as const)
            .filter((field) => differ[field])
            .map((field) => ({
              field,
              from:
                (field === 'role' && keep.includes('role')) ||
                (field === 'instructions' && keptBoth)
                  ? to
                  : HERMES,
            })),
    ...(folder.instead === null ? {} : { newFolder: folder.instead }),
  }
  const drafts = settleChange(sqlite, { agentId, from: HERMES, to }, now)
  const copies = taken.tasks.map((task) => task.id)
  return { drafts: [...drafts, ...boardChanges(sqlite, hidden, copies)], changed }
}

/** Reads Hermes again and makes the move in one transaction, or nothing of it. */
export async function moveFromHermes(
  deps: MoveDeps,
  agentId: string,
  request: HermesCopyRequest,
): Promise<Moved> {
  const ready = await prepareMove(deps, agentId, request)
  let moved: Moved | undefined
  await deps.ingest.submit({
    source: 'agent-engine',
    identity: `move:${agentId}:${randomUUID()}`,
    apply({ sqlite, now }) {
      moved = applyMove(sqlite, ready, now)
      return moved.drafts
    },
  })
  return moved!
}
