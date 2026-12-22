import {
  CODING_INSTRUCTIONS_MAX,
  EngineChangePreviewSchema,
  type EngineChangePreview,
} from '@score/contract'
import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  engineOf,
  isCodingRuntime,
  isHermesRuntime,
  isOwnEngine,
  runtimeOfAgent,
  type OwnEngine,
} from '../../engines/engine-of.ts'
import { engineLabel, engineOffSentence } from '../../engines/labels.ts'
import { HttpError } from '../../errors.ts'
import { accessOnReturn, codingSide } from '../../runtimes/coding/engine-change.ts'
import { readAgent } from '../agents.ts'
import { noSuchAgent } from '../score-agents/lifecycle.ts'
import { blockersOf, shownBlockers } from './blockers.ts'
import { oneText, profileSide } from './profile-rows.ts'

/** Hermes is left by a copy only, and the way back there is its own transaction (RT.R7-4). */
export type ChangeableEngine = OwnEngine

/** The engine a request names, unless the agent can't go there: nobody can go back to Hermes yet. */
export function changeableTo(to: EngineChangePreview['to']): ChangeableEngine {
  if (isOwnEngine(to)) return to
  throw new HttpError(422, 'unsupported_agent', 'This agent can’t go back to Hermes.')
}

/** Ties a change to the text the person saw. */
export const textDigest = (text: string): string => createHash('sha256').update(text).digest('hex')

/** The engine the agent has now, or why it can't get another one. */
export function changeableFrom(
  sqlite: DatabaseSync,
  agentId: string,
  to: ChangeableEngine,
): ChangeableEngine {
  const runtime = runtimeOfAgent(sqlite, agentId)
  if (isHermesRuntime(runtime)) {
    if (!readAgent(sqlite, agentId)) throw noSuchAgent()
    throw new HttpError(
      422,
      'unsupported_agent',
      'An agent that runs on Hermes can’t be changed yet.',
    )
  }
  const from = engineOf(sqlite, agentId)
  if (!from || !isOwnEngine(from))
    throw new HttpError(422, 'unsupported_agent', engineOffSentence(runtime))
  const there = isCodingRuntime(from) ? codingSide(sqlite, agentId) : profileSide(sqlite, agentId)
  if (!there) throw noSuchAgent()
  if (from === to)
    throw new HttpError(409, 'conflict', `This agent already runs on ${engineLabel(to)}.`)
  return from
}

/** What a change would do and what stands in its way. Changes nothing. */
export function previewEngineChange(
  sqlite: DatabaseSync,
  agentId: string,
  to: ChangeableEngine,
): EngineChangePreview {
  const from = changeableFrom(sqlite, agentId, to)
  const text = oneText(sqlite, agentId)
  return EngineChangePreviewSchema.parse({
    from,
    to,
    blockers: shownBlockers(blockersOf(sqlite, agentId, to)),
    instructions: isCodingRuntime(to)
      ? {
          text,
          bytes: Buffer.byteLength(text),
          limit: CODING_INSTRUCTIONS_MAX,
          digest: textDigest(text),
        }
      : null,
    access: isCodingRuntime(to) ? accessOnReturn(sqlite, agentId) : null,
  })
}
