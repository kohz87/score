import {
  CopyTextSchema,
  EngineChangePreviewSchema,
  type BackToHermes,
  type EngineChangePreview,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { engineOf, HERMES, isCodingRuntime } from '../../engines/engine-of.ts'
import { HttpError } from '../../errors.ts'
import { codingSide } from '../../runtimes/coding/engine-change.ts'
import { defaultAgentStyle, readAgent, readAgentStyle, writeAgentStyle } from '../agents.ts'
import { blockersOf, shownBlockers } from '../engine-change/blockers.ts'
import { oneText, profileSide, restProfile } from '../engine-change/profile-rows.ts'
import { readRow } from '../repeating/rows.ts'
import { dropRights, refuseBlocked, settleChange } from '../engine-change/shared.ts'
import { noSuchAgent } from '../score-agents/lifecycle.ts'
import { commandsBack } from './blockers.ts'
import { boardChanges } from './board.ts'
import { hiddenHermesWork, originalJobs } from './copy-notes.ts'
import type { Moved } from './apply.ts'
import { justAfter, openMove, writeTexts } from './moved-rows.ts'
import { changedSinceMove } from './preview.ts'
import type { CopiedWork } from './types.ts'

/** What was changed while the agent was on Codex goes into its profile, which is what a second move offers. */
function saveCodingSide(sqlite: DatabaseSync, agentId: string, movedAt: string, now: string): void {
  const side = codingSide(sqlite, agentId)
  if (!side) return
  sqlite
    .prepare('UPDATE agent_profiles SET name = ?, role = ?, workspace = ? WHERE id = ?')
    .run(side.name, side.role, side.workspace, agentId)
  // The two sections can't be told apart in one text.
  if (oneText(sqlite, agentId) !== side.text)
    writeTexts(sqlite, agentId, { persona: '', instructions: side.text }, () =>
      justAfter(movedAt, now),
    )
}

/** The agent, its engine and the move that can be taken back, or why there is none. */
function canGoBack(sqlite: DatabaseSync, agentId: string) {
  const agent = readAgent(sqlite, agentId)
  if (!agent) throw noSuchAgent()
  const from = engineOf(sqlite, agentId)
  const move = openMove(sqlite, agentId)
  if (!move || from === null || from === HERMES || !profileSide(sqlite, agentId))
    throw new HttpError(422, 'unsupported_agent', 'This agent can’t go back to Hermes.')
  return { agent, from, move }
}

/** What Hermes doesn't know, and what the person does there. The same before the way back and in its transaction. */
function whatItMeans(
  sqlite: DatabaseSync,
  agentId: string,
  { from, move }: Pick<ReturnType<typeof canGoBack>, 'from' | 'move'>,
): BackToHermes {
  const { turns } = sqlite
    .prepare(
      `SELECT count(*) AS turns FROM message_runs t JOIN runs r ON r.id = t.run_id
       WHERE t.agent_id = ?1 AND r.started_at >= ?2 AND coalesce(r.runtime, ?3) != ?3`,
    )
    .get(agentId, move.movedAt, HERMES) as { turns: number }
  const side = isCodingRuntime(from) ? codingSide(sqlite, agentId) : null
  const texts = new Set(changedSinceMove(sqlite, agentId, side?.role))
  if (side && oneText(sqlite, agentId) !== side.text) texts.add('persona').add('instructions')
  return {
    turns,
    texts: CopyTextSchema.options.filter((part) => texts.has(part)),
    jobsOff: move.taken.jobs.flatMap((id) => {
      const job = readRow(sqlite, id)
      return job?.enabled && job.removed_at === null ? [job.title] : []
    }),
    commands: commandsBack(agentId, originalJobs(sqlite, agentId, move.taken.jobs)),
  }
}

/** Changes nothing. */
export function previewReturn(sqlite: DatabaseSync, agentId: string): EngineChangePreview {
  const { from, move } = canGoBack(sqlite, agentId)
  return EngineChangePreviewSchema.parse({
    ...{ from, to: HERMES, instructions: null, access: null },
    blockers: shownBlockers(blockersOf(sqlite, agentId, HERMES)),
    back: whatItMeans(sqlite, agentId, { from, move }),
  })
}

/**
 * Takes the last move back, in the caller's transaction. Nothing of Score is thrown away: the profile, its texts, notes and
 * skills rest, and a second move offers them. Hermes isn't told; the answer says what it doesn't know, and which commands
 * turn its jobs and its gateway on again.
 */
export function returnToHermes(
  sqlite: DatabaseSync,
  work: Pick<CopiedWork, 'undo'>,
  agentId: string,
  now: string,
): Moved {
  const { agent, from, move } = canGoBack(sqlite, agentId)
  const blockers = blockersOf(sqlite, agentId, HERMES)
  refuseBlocked(blockers, { shown: shownBlockers(blockers) })

  const hidden = hiddenHermesWork(sqlite).tasks
  const style = readAgentStyle(sqlite, agentId) ?? agent.style ?? defaultAgentStyle(0)
  const back = whatItMeans(sqlite, agentId, { from, move })
  if (isCodingRuntime(from)) saveCodingSide(sqlite, agentId, move.movedAt, now)
  const reset = dropRights(sqlite, agentId, now)
  restProfile(sqlite, agentId, HERMES, now)
  writeAgentStyle(sqlite, agentId, style, now)

  back.jobsOff = work.undo(sqlite, move.taken, now)
  sqlite.prepare('UPDATE hermes_copies SET returned_at = ? WHERE id = ?').run(now, move.id)
  const drafts = settleChange(sqlite, { agentId, from, to: HERMES }, now)
  return {
    drafts: [...drafts, ...boardChanges(sqlite, hidden, [])],
    changed: { engine: HERMES, reset, taken: [], back },
  }
}
