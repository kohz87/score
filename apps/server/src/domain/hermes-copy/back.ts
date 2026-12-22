import type { EngineChanged } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { engineOf, HERMES, isCodingRuntime } from '../../engines/engine-of.ts'
import { HttpError } from '../../errors.ts'
import { codingSide } from '../../runtimes/coding/engine-change.ts'
import { defaultAgentStyle, readAgent, readAgentStyle, writeAgentStyle } from '../agents.ts'
import { blockersOf, shownBlockers } from '../engine-change/blockers.ts'
import { oneText, profileSide, restProfile } from '../engine-change/profile-rows.ts'
import { dropRights, refuseBlocked, settleChange } from '../engine-change/shared.ts'
import { noSuchAgent } from '../score-agents/lifecycle.ts'
import { commandsBack } from './blockers.ts'
import { originalJobs } from './copy-notes.ts'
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
  const agent = readAgent(sqlite, agentId)
  if (!agent) throw noSuchAgent()
  const from = engineOf(sqlite, agentId)
  const move = openMove(sqlite, agentId)
  if (!move || from === null || from === HERMES || !profileSide(sqlite, agentId))
    throw new HttpError(422, 'unsupported_agent', 'This agent can’t go back to Hermes.')
  const blockers = blockersOf(sqlite, agentId, HERMES)
  refuseBlocked(blockers, { shown: shownBlockers(blockers) })

  const style = readAgentStyle(sqlite, agentId) ?? agent.style ?? defaultAgentStyle(0)
  if (isCodingRuntime(from)) saveCodingSide(sqlite, agentId, move.movedAt, now)
  const reset = dropRights(sqlite, agentId, now)
  restProfile(sqlite, agentId, HERMES, now)
  writeAgentStyle(sqlite, agentId, style, now)

  const { turns } = sqlite
    .prepare(
      `SELECT count(*) AS turns FROM message_runs t JOIN runs r ON r.id = t.run_id
       WHERE t.agent_id = ?1 AND r.started_at >= ?2 AND coalesce(r.runtime, ?3) != ?3`,
    )
    .get(agentId, move.movedAt, HERMES) as { turns: number }
  const back: NonNullable<EngineChanged['back']> = {
    turns,
    texts: changedSinceMove(sqlite, agentId),
    jobsOff: work.undo(sqlite, move.taken, now),
    commands: commandsBack(agentId, originalJobs(sqlite, agentId, move.taken.jobs)),
  }
  sqlite.prepare('UPDATE hermes_copies SET returned_at = ? WHERE id = ?').run(now, move.id)
  return {
    drafts: settleChange(sqlite, { agentId, from, to: HERMES }, now),
    changed: { engine: HERMES, reset, taken: [], back },
  }
}
