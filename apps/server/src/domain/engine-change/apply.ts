import { CODING_INSTRUCTIONS_MAX, type EngineChanged, type ModelChoice } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { isCodingRuntime } from '../../engines/engine-of.ts'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { codingSide, enterCoding } from '../../runtimes/coding/engine-change.ts'
import { lifecycleOf } from '../agent-lifecycle.ts'
import { defaultAgentStyle, readAgent, readAgentStyle, writeAgentStyle } from '../agents.ts'
import { providerRef } from '../model-provider-ref.ts'
import { blockersOf, shownBlockers } from './blockers.ts'
import { changeableFrom, textDigest, type ChangeableEngine } from './preview.ts'
import { oneText, profileSide, restProfile, writeProfile } from './profile-rows.ts'
import { dropRights, refuseBlocked, settleChange } from './shared.ts'

export interface ChangeRequest {
  agentId: string
  to: ChangeableEngine
  model?: ModelChoice | undefined
  /** `folderAfter` as the caller read it, and the checked real path: a check needs the disk, which no transaction waits for. */
  folder: { stored: string | null; real: string | null }
  /** `instructions.digest` of the preview; the route asks for it. */
  instructionsDigest?: string | undefined
}

/** What both sides say about the agent, and what counts on the new engine. */
function sides(sqlite: DatabaseSync, agentId: string, to: ChangeableEngine) {
  const profile = profileSide(sqlite, agentId)
  const coding = codingSide(sqlite, agentId)
  if (isCodingRuntime(to)) {
    // The coding program's row rested meanwhile, so the profile is always the newer one.
    const { name, role, workspace, text } = profile!
    return {
      next: { name, role, workspace: workspace ?? coding?.workspace ?? null, text },
      profile,
      coding,
    }
  }
  // When it left, the row got the profile's values. One that differs now was changed there since, and is the newer one.
  const { name, role, workspace, text } = coding!
  // A profile without a folder has no shell and no file tools: that was the person's choice for this engine. The other
  // engine can't do without one, so the row's folder says nothing about it.
  const folder = profile && profile.workspace === null ? null : workspace
  return { next: { name, role, workspace: folder, text }, profile, coding }
}

/** The folder the agent would work in after the change; null: it has none, and Codex needs one made. */
export const folderAfter = (
  sqlite: DatabaseSync,
  agentId: string,
  to: ChangeableEngine,
): string | null => {
  changeableFrom(sqlite, agentId, to)
  return sides(sqlite, agentId, to).next.workspace
}

/**
 * Gives the agent its other engine, in the caller's transaction. Everything is read again here: what stood in the way, both
 * sides and the folder may have changed since the person looked.
 */
export function changeEngine(
  sqlite: DatabaseSync,
  { agentId, to, model, folder, instructionsDigest }: ChangeRequest,
  now: string,
): { drafts: DomainEventDraft[]; changed: EngineChanged } {
  const from = changeableFrom(sqlite, agentId, to)
  const blockers = blockersOf(sqlite, agentId, to)
  refuseBlocked(blockers, { shown: shownBlockers(blockers) })
  const { next, profile, coding } = sides(sqlite, agentId, to)
  if (next.workspace !== folder.stored)
    throw new HttpError(409, 'conflict', 'This agent was changed meanwhile. Try again.')

  if (
    isCodingRuntime(to) &&
    instructionsDigest !== undefined &&
    textDigest(next.text) !== instructionsDigest
  )
    throw new HttpError(
      409,
      'instructions_changed',
      'Personality or instructions were changed meanwhile. Read the text again, then change the engine.',
    )

  const other = isCodingRuntime(to) ? coding : profile
  const shownName = lifecycleOf(sqlite, agentId)?.display_name != null
  const differ = {
    // A name given on the agent's page is shown on every engine, before either side's own.
    name: !shownName && other?.name !== next.name,
    role: other?.role !== next.role,
    workspace: (isCodingRuntime(to) ? profile?.workspace : coding?.workspace) !== other?.workspace,
    instructions: other?.text !== next.text,
  }
  const keptOwnFolder = !isCodingRuntime(to) && profile?.workspace === null
  const keptTheirs = isCodingRuntime(to) && profile?.workspace === null
  const taken: EngineChanged['taken'] =
    other === null
      ? []
      : (['name', 'role', 'workspace', 'instructions'] as const)
          .filter((field) => differ[field])
          .map((field) => ({
            field,
            from: field === 'workspace' && (keptOwnFolder || keptTheirs) ? to : from,
          }))

  const style =
    readAgentStyle(sqlite, agentId) ?? readAgent(sqlite, agentId)?.style ?? defaultAgentStyle(0)
  const { reset, ...off } = dropRights(sqlite, agentId, now)
  if (isCodingRuntime(to)) {
    const bytes = Buffer.byteLength(next.text)
    if (bytes > CODING_INSTRUCTIONS_MAX)
      throw new HttpError(
        422,
        'instructions_too_long',
        `Personality and instructions are ${bytes} bytes together. Codex takes ${CODING_INSTRUCTIONS_MAX} at most, so shorten them first.`,
        { bytes, limit: CODING_INSTRUCTIONS_MAX },
      )
    if (folder.real === null) throw new Error('A coding agent needs a folder')
    restProfile(sqlite, agentId, to, now)
    const { made } = enterCoding(
      sqlite,
      agentId,
      { ...next, workspace: folder.real, runtime: to, style },
      now,
    )
    if (made) reset.push('access')
  } else {
    if (!model) throw new HttpError(422, 'model_missing', 'Choose a model for this agent.')
    if (providerRef(sqlite, model.providerId) === null)
      throw new HttpError(422, 'provider_missing', 'Choose one of your providers.')
    const text = profile && oneText(sqlite, agentId) === next.text ? null : next.text
    writeProfile(sqlite, agentId, { ...next, engine: to, workspace: folder.real, model, text }, now)
  }
  writeAgentStyle(sqlite, agentId, style, now)

  const drafts = settleChange(sqlite, { agentId, from, to }, now)
  return { drafts, changed: { engine: to, reset, ...off, taken } }
}
