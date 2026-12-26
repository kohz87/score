import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { actsInProcess, engineOf } from '../../engines/engine-of.ts'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { mcpAccessState } from '../../mcp/access.ts'
import { canonicalJson, sha256 } from '../../runtimes/score/tools/digest.ts'
import { codingRights } from '../../runtimes/coding/store.ts'
import { getScoreAgent } from '../score-agents/store.ts'
import { readBaseline, readOverrides } from '../team-rules.ts'
import { homeChanged, mainAgent } from './main.ts'
import { takesWork } from './team-text.ts'

// “After reading mail or the web: start it anyway”, for the agents the person ticks (RT.U5-6, decision 230). A tick is bound to
// what the agent may do at that moment: with any other rights it counts no more, so nobody grows into it.

interface Rights {
  /** Why it can't be ticked; null: it can. */
  problem: string | null
  rights: string
}
const Tools = z.array(
  z.object({
    server: z.string(),
    name: z.string(),
    level: z.string(),
    digest: z.string(),
    reads: z.int().nullable(),
  }),
)

function rightsOf(sqlite: DatabaseSync, agentId: string): Rights {
  const say = (problem: string | null, facts: unknown): Rights => ({
    problem,
    rights: sha256(canonicalJson(JSON.parse(JSON.stringify(facts)))),
  })
  const engine = engineOf(sqlite, agentId)
  const rules = [readBaseline(sqlite), readOverrides(sqlite, agentId)] as const
  const own = mcpAccessState(sqlite, agentId)
  const access = [own.enabled, own.writesEnabled]
  const coding = codingRights(sqlite, agentId)
  if (coding)
    return say(coding.fullAccess ? 'It has full access to this computer.' : null, [
      engine,
      ...coding.facts,
      access,
    ])
  const agent = getScoreAgent(sqlite, agentId)
  if (!agent || !actsInProcess(sqlite, agentId))
    return say('Score can’t see everything it may do.', [engine ?? 'none'])
  const { sandbox, network, workspace, screen, webSearch } = agent
  const tools = Tools.parse(
    sqlite
      .prepare(
        `SELECT s.id AS server, t.name, t.level, t.digest, t.read_only_hint AS reads
         FROM mcp_server_agents a JOIN mcp_servers s ON s.id = a.server_id AND s.removed_at IS NULL
         JOIN mcp_server_tools t ON t.server_id = s.id AND t.gone_at IS NULL
         WHERE a.agent_id = ? AND t.level != 'off' ORDER BY s.id, t.name`,
      )
      .all(agentId),
  )
  const [{ mode, goAhead }, { withoutGoAhead }] = rules
  const problem =
    mode === 'off'
      ? 'Your agents may do everything without asking (Settings, Rules).'
      : goAhead.some((key) => !withoutGoAhead.includes(key))
        ? 'It may run some commands that need care without asking.'
        : sandbox === 'docker' && network
          ? 'Its commands reach the internet without asking.'
          : tools.some(({ level, reads }) => level === 'run' && reads !== 1)
            ? 'It may use a connector that can change or send something without asking.'
            : null
  return say(problem, [
    ...[engine, sandbox, network, workspace, screen, webSearch, ...rules, tools],
    access,
  ])
}

export interface AnywayChoice {
  agentId: string
  on: boolean
  problem: string | null
}

const tickOf = (sqlite: DatabaseSync, giver: string, agentId: string) =>
  sqlite
    .prepare('SELECT rights FROM start_anyway WHERE giver = ? AND agent_id = ?')
    .get(giver, agentId)?.['rights']

/** Read at every giving, so a change of rights that nobody told this file about ends the choice too. */
export function startsAnyway(sqlite: DatabaseSync, giver: string, agentId: string): boolean {
  const ticked = tickOf(sqlite, giver, agentId)
  if (ticked === undefined) return false
  const { problem, rights } = rightsOf(sqlite, agentId)
  return problem === null && rights === ticked
}

/** For the page: every agent the main agent can give work to. */
export function anywayChoices(sqlite: DatabaseSync): AnywayChoice[] {
  const main = mainAgent(sqlite)
  if (!main) return []
  return sqlite
    .prepare('SELECT id FROM agents_proj ORDER BY id')
    .all()
    .map((row) => String(row['id']))
    .filter((id) => id !== main.agentId && takesWork(sqlite, id))
    .map((agentId) => ({
      agentId,
      on: startsAnyway(sqlite, main.agentId, agentId),
      problem: rightsOf(sqlite, agentId).problem,
    }))
}

/** `verified`: the security password was right just before; turning it off needs none. */
export function setAnyway(
  sqlite: DatabaseSync,
  { giver, agentId, on, verified }: { giver: string; agentId: string; on: boolean; verified: boolean }, // prettier-ignore
  now: string,
): DomainEventDraft[] {
  if (mainAgent(sqlite)?.agentId !== giver)
    throw new HttpError(
      409,
      'conflict',
      'Another agent is your main agent by now. Look at the rules again.',
    )
  if (!on)
    sqlite.prepare('DELETE FROM start_anyway WHERE giver = ? AND agent_id = ?').run(giver, agentId)
  else {
    if (!verified) throw new HttpError(403, 'password_needed', 'This takes your security password.')
    if (!takesWork(sqlite, agentId))
      throw new HttpError(404, 'not_found', 'Couldn’t find that agent.')
    const { problem, rights } = rightsOf(sqlite, agentId)
    if (problem !== null) throw new HttpError(422, 'too_many_rights', problem)
    sqlite
      .prepare(
        `INSERT INTO start_anyway (giver, agent_id, rights, at) VALUES (?, ?, ?, ?)
         ON CONFLICT (giver, agent_id) DO UPDATE SET rights = excluded.rights, at = excluded.at`,
      )
      .run(giver, agentId, rights, now)
  }
  return [homeChanged(sqlite)]
}

/** For an agent that is removed: nobody who gets its id later may have what it was allowed. */
export const removeAnyway = (sqlite: DatabaseSync, agentId: string): void =>
  void sqlite.prepare('DELETE FROM start_anyway WHERE giver = ?1 OR agent_id = ?1').run(agentId)
