import {
  defaultQuotaFloor,
  EffortWordSchema,
  CodingPermissionSchema,
  CodingQuotaSchema,
  CodingRuntimeSchema,
  ShapeSchema,
  type AgentStyle,
  type CodingPermission,
  type CodingQuota,
  type CodingRuntime,
  ClaudeAdvisorModelSchema,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { ScreenKind } from '../../desks/types.ts'
import { oneScreen } from '../../domain/one-screen.ts'
import { hasLeftCoding, isReservedId } from '../../engines/engine-of.ts'

const RowSchema = z.object({
  id: z.string(),
  name: z.string(),
  role: z.string(),
  instructions: z.string(),
  runtime: CodingRuntimeSchema,
  workspace: z.string(),
  permission: CodingPermissionSchema,
  model: z.string().nullable(),
  effort: z.string().nullable(),
  advisor_model: z.string().nullable().optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  shape: ShapeSchema,
  quota_floor_percent: z.int().min(0).max(50),
  may_schedule: z.union([z.literal(0), z.literal(1)]),
  long_work: z.union([z.literal(0), z.literal(1)]),
  browser: z.union([z.literal(0), z.literal(1)]),
  desktop: z.union([z.literal(0), z.literal(1)]),
  long_background: z.union([z.literal(0), z.literal(1)]),
  box_commands: z.union([z.literal(0), z.literal(1)]),
  created_at: z.iso.datetime(),
  removed_at: z.string().nullable(),
})
export interface StoredCodingAgent {
  id: string
  name: string
  role: string
  /** The owner's "Personality and instructions" (PLAN 8.8). */
  instructions: string
  runtime: CodingRuntime
  workspace: string
  permission: CodingPermission
  model: string | null
  /** Reasoning effort for the CLI; null = Default. */
  effort: string | null
  /** 3.14.1: Claude Code's own advisor model on every turn; null = none. */
  advisorModel: 'sonnet' | 'opus' | 'fable' | null
  style: AgentStyle
  quotaFloorPercent: number
  /** "May work on schedules" (RT.CC-1); means something only for a personal program. */
  maySchedule: boolean
  /** Long work (LW-2): no end by the clock, messages while it works, commands in the background. Written only by `turnLongWork`. */
  longWork: boolean
  /** A browser of its own in long work, for the app it works on (decision 249). */
  browser: boolean
  /** A Linux desktop instead (decision 263): never both. */
  desktop: boolean
  /** In long work, whether commands may run beside it. */
  longBackground: boolean
  /** Its commands run in a closed box without asking (decision 266); means something only for Claude Code on Workspace write. */
  boxCommands: boolean
  createdAt: string
  removedAt: string | null
}
const toAgent = (value: unknown): StoredCodingAgent => {
  const row = RowSchema.parse(value)
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    instructions: row.instructions,
    runtime: row.runtime,
    workspace: row.workspace,
    permission: row.permission,
    model: row.model,
    // A hand-edited or damaged value reads as Default, so one bad row can't fail the whole list.
    effort: EffortWordSchema.safeParse(row.effort).success ? row.effort : null,
    advisorModel: ClaudeAdvisorModelSchema.safeParse(row.advisor_model).data ?? null,
    style: { color: row.color, shape: row.shape },
    quotaFloorPercent: row.quota_floor_percent,
    maySchedule: row.may_schedule === 1,
    longWork: row.long_work === 1,
    browser: row.browser === 1,
    desktop: row.desktop === 1,
    longBackground: row.long_background === 1,
    boxCommands: row.box_commands === 1,
    createdAt: row.created_at,
    removedAt: row.removed_at,
  }
}

// An agent on another engine keeps its row for the way back (RT.R3-13), but is no coding agent meanwhile.
export function listCodingAgents(sqlite: DatabaseSync, withRemoved = false): StoredCodingAgent[] {
  return sqlite
    .prepare(
      `SELECT * FROM coding_agents ${withRemoved ? '' : 'WHERE removed_at IS NULL'} ORDER BY created_at, id`,
    )
    .all()
    .map(toAgent)
    .filter((agent) => withRemoved || !hasLeftCoding(sqlite, agent.id))
}
export function getCodingAgent(
  sqlite: DatabaseSync,
  id: string,
  withRemoved = false,
): StoredCodingAgent | null {
  const row = sqlite.prepare('SELECT * FROM coding_agents WHERE id = ?').get(id)
  const agent = row === undefined ? null : toAgent(row)
  if (!agent || withRemoved) return agent
  return agent.removedAt === null && !hasLeftCoding(sqlite, id) ? agent : null
}
export function isCodingAgent(sqlite: DatabaseSync, id: string): boolean {
  return (
    sqlite.prepare('SELECT 1 FROM coding_agents WHERE id = ? AND removed_at IS NULL').get(id) !==
      undefined && !hasLeftCoding(sqlite, id)
  )
}
/** What a person turned on for it; null: it has no screen. */
export function codingScreen(sqlite: DatabaseSync, id: string): ScreenKind | null {
  const agent = getCodingAgent(sqlite, id)
  return agent?.desktop ? 'desktop' : agent?.browser ? 'browser' : null
}
export function insertCodingAgent(
  sqlite: DatabaseSync,
  agent: Omit<
    StoredCodingAgent,
    | 'removedAt'
    | 'maySchedule'
    | 'longWork'
    | 'browser'
    | 'desktop'
    | 'longBackground'
    | 'boxCommands'
    | 'quotaFloorPercent'
    | 'instructions'
    | 'effort'
    | 'advisorModel'
  > & {
    effort?: string | null
    quotaFloorPercent?: number
    instructions?: string
  },
): void {
  if (isReservedId(agent.id)) throw new Error('This id is Score’s own')
  sqlite
    .prepare(
      `INSERT INTO coding_agents (id, name, role, instructions, runtime, workspace, permission, model, effort, color, shape, created_at, quota_floor_percent)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      agent.id,
      agent.name,
      agent.role,
      agent.instructions ?? '',
      agent.runtime,
      agent.workspace,
      agent.permission,
      agent.model,
      agent.effort ?? null,
      agent.style.color,
      agent.style.shape,
      agent.createdAt,
      agent.quotaFloorPercent ?? defaultQuotaFloor(agent.runtime),
    )
}
export function updateCodingAgent(
  sqlite: DatabaseSync,
  id: string,
  patch: Partial<
    Pick<
      StoredCodingAgent,
      | 'name'
      | 'role'
      | 'instructions'
      | 'permission'
      | 'model'
      | 'effort'
      | 'advisorModel'
      | 'workspace'
      | 'quotaFloorPercent'
      | 'maySchedule'
      | 'browser'
      | 'desktop'
      | 'boxCommands'
    >
  >,
): void {
  const columns: Record<string, string> = {
    name: 'name',
    role: 'role',
    instructions: 'instructions',
    permission: 'permission',
    model: 'model',
    effort: 'effort',
    advisorModel: 'advisor_model',
    workspace: 'workspace',
    quotaFloorPercent: 'quota_floor_percent',
    maySchedule: 'may_schedule',
    browser: 'browser',
    desktop: 'desktop',
    boxCommands: 'box_commands',
  }
  const changes = Object.entries({ ...patch, ...oneScreen('browser', patch) }).filter(
    (change): change is [string, string | number | boolean | null] => change[1] !== undefined,
  )
  if (changes.length === 0) return
  // In one go: no moment has both screens on.
  sqlite
    .prepare(
      `UPDATE coding_agents SET ${changes.map(([key]) => `${columns[key]!} = ?`).join(', ')} WHERE id = ?`,
    )
    .run(...changes.map(([, value]) => (typeof value === 'boolean' ? Number(value) : value)), id)
}
export function removeCodingAgent(sqlite: DatabaseSync, id: string, now: string): void {
  sqlite.prepare('UPDATE coding_agents SET removed_at = ? WHERE id = ?').run(now, id)
  // Same transaction: a deleted agent's MCP token and switches must not outlive it.
  sqlite.prepare('DELETE FROM mcp_access WHERE agent_id = ?').run(id)
}

// A coding CLI's own session per (job, agent) (PLAN 11.1b; per room before): a job's turns resume it.
export function cliSessionFor(sqlite: DatabaseSync, jobId: string, agentId: string): string | null {
  const row = sqlite
    .prepare('SELECT session_id FROM coding_sessions WHERE job_id = ? AND agent_id = ?')
    .get(jobId, agentId) as { session_id: string } | undefined
  return row?.session_id ?? null
}
export function rememberCliSession(
  sqlite: DatabaseSync,
  jobId: string,
  agentId: string,
  sessionId: string,
  now: string,
): void {
  sqlite
    .prepare(
      `INSERT INTO coding_sessions (job_id, agent_id, session_id, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (job_id, agent_id) DO UPDATE SET steps_hash = CASE WHEN session_id = excluded.session_id THEN steps_hash END,
         session_id = excluded.session_id, updated_at = excluded.updated_at`,
    )
    .run(jobId, agentId, sessionId, now)
}
export const NOTHING_TOLD = { sent: '', stepsSent: '' }
/**
 * What this session has, as hashes ('' = nothing): the role/instructions block it last received, and Score's words on keeping its
 * steps. Sessions from before Score sent either have nothing.
 */
export function cliSessionTold(sqlite: DatabaseSync, jobId: string, agentId: string) {
  const row = sqlite
    .prepare(
      'SELECT instructions_hash AS sent, steps_hash AS steps FROM coding_sessions WHERE job_id = ? AND agent_id = ?',
    )
    .get(jobId, agentId) as { sent: string | null; steps: string | null } | undefined
  return { sent: row?.sent ?? '', stepsSent: row?.steps ?? '' }
}
/** `steps` null: nothing new was said of them. */
export function rememberCliInstructions(
  sqlite: DatabaseSync,
  jobId: string,
  agentId: string,
  { sent, steps }: { sent: string; steps: string | null },
): void {
  sqlite
    .prepare(
      `UPDATE coding_sessions SET instructions_hash = ?, steps_hash = coalesce(?, steps_hash)
       WHERE job_id = ? AND agent_id = ?`,
    )
    .run(sent === '' ? null : sent, steps, jobId, agentId)
}
export function forgetCliSession(sqlite: DatabaseSync, jobId: string, agentId: string): void {
  sqlite
    .prepare('DELETE FROM coding_sessions WHERE job_id = ? AND agent_id = ?')
    .run(jobId, agentId)
}

const QuotaRowSchema = z.object({
  agent_id: z.string(),
  runtime: CodingRuntimeSchema,
  seen_at: z.iso.datetime(),
  source: z.enum(['turn', 'log']),
  windows: z.string(),
})
const toQuota = (value: unknown): CodingQuota | null => {
  const row = QuotaRowSchema.safeParse(value)
  if (!row.success) return null
  let windows: unknown
  try {
    windows = JSON.parse(row.data.windows)
  } catch {
    return null
  }
  const parsed = CodingQuotaSchema.safeParse({
    runtime: row.data.runtime,
    seenAt: row.data.seen_at,
    source: row.data.source,
    windows,
  })
  return parsed.success ? parsed.data : null
}

/** The latest quota reading of this agent (replaces the previous one). Only these validated numbers are stored. */
export function saveCodingQuota(sqlite: DatabaseSync, agentId: string, quota: CodingQuota): void {
  const valid = CodingQuotaSchema.parse(quota)
  sqlite
    .prepare(
      `INSERT INTO coding_quota (agent_id, runtime, seen_at, source, windows) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(agent_id) DO UPDATE SET runtime = excluded.runtime, seen_at = excluded.seen_at,
         source = excluded.source, windows = excluded.windows`,
    )
    .run(agentId, valid.runtime, valid.seenAt, valid.source, JSON.stringify(valid.windows))
}
export function getCodingQuota(sqlite: DatabaseSync, agentId: string): CodingQuota | null {
  const row = sqlite.prepare('SELECT * FROM coding_quota WHERE agent_id = ?').get(agentId)
  return row === undefined ? null : toQuota(row)
}
/** The most recent reading of any live agent of this runtime. */
export function latestCodingQuota(
  sqlite: DatabaseSync,
  runtime: CodingRuntime,
): CodingQuota | null {
  const row = sqlite
    .prepare(
      `SELECT q.* FROM coding_quota q JOIN coding_agents a ON a.id = q.agent_id
        WHERE q.runtime = ? AND a.removed_at IS NULL ORDER BY q.seen_at DESC LIMIT 1`,
    )
    .get(runtime)
  return row === undefined ? null : toQuota(row)
}

/** A coding agent on the level that changes no file. */
export const onlyReads = (sqlite: DatabaseSync, id: string): boolean =>
  getCodingAgent(sqlite, id)?.permission === 'read-only'

/** All that decides what a coding agent may do; null for any other agent. */
export function codingRights(sqlite: DatabaseSync, id: string) {
  const agent = getCodingAgent(sqlite, id)
  if (!agent) return null
  const { runtime, permission, workspace, maySchedule } = agent
  return { fullAccess: permission === 'full', facts: [runtime, permission, workspace, maySchedule] }
}

/** Whether the switch for long work is on for this agent. */
export const worksLong = (sqlite: DatabaseSync, id: string): boolean =>
  sqlite.prepare('SELECT 1 FROM coding_agents WHERE id = ? AND long_work = 1').get(id) !== undefined
