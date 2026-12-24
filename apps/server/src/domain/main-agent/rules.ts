import {
  needsPassword,
  ActionKindSchema,
  ActionRuleSchema,
  DEFAULT_ACTION_RULES,
  type ActionKind,
  type ActionRule,
  type ActionRules,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { endGrants } from '../../runtimes/score/grants.ts'
import { homeChanged, mainAgent } from './main.ts'

// What the person said the main agent may do by itself (RT.U5-1, step B). Kept for each agent: another main agent begins with
// the defaults. What a rule does to a call is `runtimes/score/actions/rules.ts`.

const Rows = z.array(z.object({ kind: ActionKindSchema, rule: ActionRuleSchema }))

const rulesOf = (sqlite: DatabaseSync, agentId: string): ActionRules => ({
  ...DEFAULT_ACTION_RULES,
  ...Object.fromEntries(
    Rows.parse(
      sqlite.prepare('SELECT kind, rule FROM main_agent_rules WHERE agent_id = ?').all(agentId),
    ).map(({ kind, rule }) => [kind, rule]),
  ),
})

/** Null: this isn't the main agent, and nothing here is about it. Read at every call, wherever the main agent works. */
export const rulesFor = (sqlite: DatabaseSync, agentId: string): ActionRules | null =>
  mainAgent(sqlite)?.agentId === agentId ? rulesOf(sqlite, agentId) : null

export function homeRules(sqlite: DatabaseSync): { agentId: string; rules: ActionRules } | null {
  const main = mainAgent(sqlite)
  return main && { agentId: main.agentId, rules: rulesOf(sqlite, main.agentId) }
}

/** `verified`: the security password was right just before. What the agent was allowed "for this job" was allowed under other rules, so it ends. */
export function setRule(
  sqlite: DatabaseSync,
  {
    agentId,
    kind,
    rule,
    verified,
  }: { agentId: string; kind: ActionKind; rule: ActionRule; verified: boolean },
  now: string,
): DomainEventDraft[] {
  const rules = rulesFor(sqlite, agentId)
  if (!rules)
    throw new HttpError(
      409,
      'conflict',
      'Another agent is your main agent by now. Look at the rules again.',
    )
  if (rules[kind] === rule) return []
  if (needsPassword(kind, rule) && !verified)
    throw new HttpError(403, 'password_needed', 'This takes your security password.')
  sqlite
    .prepare(
      `INSERT INTO main_agent_rules (agent_id, kind, rule, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (agent_id, kind) DO UPDATE SET rule = excluded.rule, updated_at = excluded.updated_at`,
    )
    .run(agentId, kind, rule, now)
  endGrants(sqlite, { agentId }, now)
  return [homeChanged(sqlite)]
}

/** For an agent that is removed: nobody who gets its id later may have what it was allowed. */
export function removeRules(sqlite: DatabaseSync, agentId: string): void {
  sqlite.prepare('DELETE FROM main_agent_rules WHERE agent_id = ?').run(agentId)
}
