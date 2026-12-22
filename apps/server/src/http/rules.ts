import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  AgentDetailSchema,
  AgentPermissionsResponseSchema,
  AgentSummarySchema,
  NeverGlobSchema,
  PatchPermissionRequestSchema,
  PutRulesRequestSchema,
  type AgentDetail,
  type RulesResponse,
} from '@score/contract'
import { humanGuard } from '../auth/human.ts'
import type { ScoreDb } from '../db/index.ts'
import { readAgent, readAgentNames, readAgentStyle, storeAgent } from '../domain/agents.ts'
import { unifiedDiff } from '../domain/line-diff.ts'
import { getScoreAgent, listScoreAgents } from '../domain/score-agents/store.ts'
import {
  addOverride,
  ownPermissions,
  readBaseline,
  readOverrides,
  removeOverride,
  writeBaseline,
} from '../domain/team-rules.ts'
import { isHermesRuntime, isRemovedAgent, runtimeOfAgent } from '../engines/engine-of.ts'
import { HttpError } from '../errors.ts'
import type { EnginePort } from '../engines/registry.ts'
import {
  KNOWN_PATTERN_KEYS,
  ALWAYS_BLOCKED_KEYS,
  drifted,
  expectedConfig,
  goAheadRule,
  isKnownPatternKey,
  type ApprovalConfig,
} from '../hermes/index.ts'
import {
  NEVER_PREFIX,
  neverId,
  neverRule,
  patternLabel,
  type AgentOverrides,
  type Baseline,
} from '../domain/engine/approval-rules.ts'
import type { Ingest } from '../hub/ingest.ts'
import { requestIdempotency } from './idempotency.ts'

const AgentParams = z.object({ agentId: z.string().min(1).max(256) })
const DryRunQuery = z.object({ dryRun: z.enum(['0', '1']).optional() })

// Contract §10 rules and §8 permissions. The team baseline is Score's record (domain/team-rules.ts); Hermes's
// per-profile approval settings are written only through the adapter's verified loop. Agents that Score runs itself have no
// settings elsewhere: the gate reads this record at each call, so a stored rule holds at once, with or without Hermes.
type RulesView = RulesResponse & {
  /** What the mode means for Score's own agents: they have no judge, so `smart` works like `manual`. */
  scoreMode: 'manual' | 'off'
}
export function registerRulesRoutes(
  app: FastifyInstance,
  port: EnginePort,
  ingest?: Ingest,
  db?: ScoreDb,
  clock = Date.now,
): void {
  const receipts = requestIdempotency(db, clock)
  const mutation = {
    preHandler: [humanGuard(app.pairing), receipts.preHandler],
    onSend: receipts.onSend,
  }
  function storage() {
    if (!db || !ingest)
      throw new HttpError(503, 'hermes_unavailable', 'Couldn’t read the rules from Hermes.')
    return { db, ingest }
  }
  // Team-level changes touch every profile: one at a time.
  let tail: Promise<unknown> = Promise.resolve()
  function serial<T>(work: () => Promise<T>): Promise<T> {
    const result = tail.then(work, work)
    tail = result.catch(() => undefined)
    return result
  }

  const isScores = (agentId: string) => getScoreAgent(storage().db.sqlite, agentId) !== null
  const isHermes = (agentId: string) =>
    isHermesRuntime(runtimeOfAgent(storage().db.sqlite, agentId))

  async function agentIds(): Promise<string[]> {
    return (await port.engines.listAgents()).map((agent) => agent.id)
  }
  /** The team as it was seen last when it can't be listed: a rule is stored, and holds, also while Hermes is down. */
  async function knownIds(): Promise<string[]> {
    try {
      return await agentIds()
    } catch {
      const { sqlite } = storage().db
      const ids = [...readAgentNames(sqlite), ...listScoreAgents(sqlite)].map((agent) => agent.id)
      return [...new Set(ids)]
    }
  }
  async function assertAgent(agentId: string): Promise<void> {
    if (isScores(agentId)) return
    if (!(await agentIds()).includes(agentId))
      throw new HttpError(404, 'not_found', 'Couldn’t find that agent.')
  }
  async function actual(agentId: string): Promise<ApprovalConfig | null> {
    return port.readApprovals(agentId).catch(() => null)
  }

  async function view(): Promise<RulesView> {
    const { db } = storage()
    const baseline = readBaseline(db.sqlite)
    const ids = (await knownIds()).filter(isHermes)
    const configs = await Promise.all(ids.map(async (id) => [id, await actual(id)] as const))
    const unknown = new Set<string>()
    for (const [, config] of configs)
      for (const key of config?.allowlist ?? []) if (!isKnownPatternKey(key)) unknown.add(key)
    const allowed = new Set(baseline.goAhead)
    return {
      mode: baseline.mode,
      scoreMode: baseline.mode === 'off' ? 'off' : 'manual',
      goAhead: [...baseline.goAhead, ...unknown].map(goAheadRule),
      askMe: KNOWN_PATTERN_KEYS.filter(
        (key) => !allowed.has(key) && !ALWAYS_BLOCKED_KEYS.includes(key),
      ).map(goAheadRule),
      never: baseline.never.map(neverRule),
      drift: configs.map(([agentId, config]) => ({
        agentId,
        // An unreadable profile cannot be shown to match.
        differs:
          config === null ||
          drifted(
            config,
            expectedConfig(config, baseline, readOverrides(db.sqlite, agentId), baseline.never),
          ),
      })),
    }
  }

  // Refreshes the stored detail of these agents (their permissions changed) and announces it.
  async function announce(ids: string[]): Promise<void> {
    const { db, ingest } = storage()
    const others = ids.filter((id) => !isScores(id))
    // Hermes down: its agents are shown as they were, and the next refresh of the team brings what changed.
    const details = others.length
      ? await port.engines.listAgentDetails().then(
          (list) => z.array(AgentDetailSchema).parse(list),
          () => [],
        )
      : []
    for (const id of ids.filter(isScores)) {
      const known = readAgent(db.sqlite, id)
      if (known) details.push({ ...known, permissions: ownPermissions(db.sqlite, id) })
    }
    await ingest.submit({
      source: 'agent-rules',
      identity: randomUUID(),
      apply({ sqlite }) {
        return ids.flatMap((id) => {
          const detail = details.findLast((agent) => agent.id === id)
          // Removed while the list was read: storing it would bring the agent back.
          if (!detail || isRemovedAgent(sqlite, id)) return []
          const stored: AgentDetail = AgentDetailSchema.parse({
            ...detail,
            style: readAgentStyle(sqlite, id) ?? detail.style,
          })
          storeAgent(sqlite, stored)
          return [{ type: 'agent.updated' as const, data: AgentSummarySchema.parse(stored) }]
        })
      },
    })
  }

  /** Before the push: a rule Hermes doesn't take then shows as a difference, and "Apply again" sends it once more. */
  async function record(
    agentId: string,
    kind: 'without_go_ahead' | 'extra_never',
    value: string,
  ): Promise<void> {
    // An agent of an engine that knows no rules gets none: the port refuses it with its sentence.
    if (!isScores(agentId) && !isHermes(agentId)) return
    await storage().ingest.submit({
      source: 'agent-rules',
      identity: randomUUID(),
      apply({ sqlite }) {
        addOverride(sqlite, agentId, kind, value)
        return []
      },
    })
  }

  async function applyBaseline(ids: string[], previousNever: string[]): Promise<string[]> {
    const { db } = storage()
    const baseline = readBaseline(db.sqlite)
    const failed: string[] = []
    for (const id of ids.filter(isHermes)) {
      const overrides = readOverrides(db.sqlite, id)
      try {
        await port.updateApprovals(id, (current) =>
          expectedConfig(current, baseline, overrides, previousNever),
        )
      } catch {
        failed.push(id)
      }
    }
    await announce(ids)
    return failed
  }

  function describe(mode: string, goAhead: string[], never: string[]): string {
    return [
      `mode: ${mode}`,
      ...[...goAhead].sort().map((key) => `go ahead: ${patternLabel(key)}`),
      ...[...never].sort().map((glob) => `never: ${glob}`),
    ].join('\n')
  }

  app.get('/api/settings/rules', async () => view())

  app.put('/api/settings/rules', mutation, async (request) => {
    const { dryRun } = DryRunQuery.parse(request.query)
    const body = PutRulesRequestSchema.parse(request.body)
    if (!body.goAhead.every(isKnownPatternKey))
      throw new HttpError(400, 'bad_request', 'Go ahead takes only the listed kinds of command.')
    if (body.goAhead.some((key) => ALWAYS_BLOCKED_KEYS.includes(key)))
      throw new HttpError(400, 'always_blocked', 'Hermes always blocks this kind of command.')
    const next: Baseline = {
      mode: body.mode,
      goAhead: [...new Set(body.goAhead)],
      never: [...new Set(body.never)],
    }
    const { db, ingest } = storage()
    if (dryRun === '1') {
      const before = readBaseline(db.sqlite)
      return {
        preview: unifiedDiff(
          describe(before.mode, before.goAhead, before.never) + '\n',
          describe(next.mode, next.goAhead, next.never) + '\n',
        ),
      }
    }
    return serial(async () => {
      const previous = readBaseline(db.sqlite)
      const at = new Date(clock()).toISOString()
      // Recorded first: a profile Hermes refuses then shows up as drift instead of being forgotten.
      await ingest.submit({
        source: 'team-rules',
        identity: randomUUID(),
        apply({ sqlite }) {
          writeBaseline(sqlite, next, at)
          return []
        },
      })
      const failed = await applyBaseline(await knownIds(), previous.never)
      return { ...(await view()), failed }
    })
  })

  app.post('/api/settings/rules/apply/:agentId', mutation, async (request) => {
    const { agentId } = AgentParams.parse(request.params)
    await assertAgent(agentId)
    const { db } = storage()
    return serial(async () => {
      const baseline = readBaseline(db.sqlite)
      const failed = await applyBaseline([agentId], baseline.never)
      if (failed.length > 0)
        throw new HttpError(409, 'conflict', 'Hermes didn’t accept the team rules.')
      return view()
    })
  })

  app.patch('/api/agents/:agentId/permissions/:permId', mutation, async (request) => {
    const { agentId, permId } = AgentParams.extend({
      permId: z.string().min(1).max(400),
    }).parse(request.params)
    const { level } = PatchPermissionRequestSchema.parse(request.body)
    await assertAgent(agentId)
    const { db } = storage()
    const notStricter = () =>
      new HttpError(400, 'not_stricter', 'A single agent can only be made stricter than the team.')
    return serial(async () => {
      let row: { id: string; label: string; level: typeof level; inherited: boolean }
      if (permId.startsWith(NEVER_PREFIX)) {
        const glob = NeverGlobSchema.parse(permId.slice(NEVER_PREFIX.length))
        if (level !== 'never') {
          // Removing a Never (or turning it into anything softer) loosens the agent.
          throw notStricter()
        }
        await record(agentId, 'extra_never', glob)
        if (!isScores(agentId))
          await port.updateApprovals(agentId, (current) => ({
            ...current,
            deny: [...new Set([...current.deny, glob])],
          }))
        row = { id: neverId(glob), label: glob, level, inherited: false }
      } else {
        if (!isKnownPatternKey(permId))
          throw new HttpError(400, 'bad_request', 'Couldn’t find that kind of command.')
        if (level === 'never')
          throw new HttpError(
            400,
            'bad_request',
            'Never takes a command pattern, not a kind of command. Add a Never rule instead.',
          )
        if (level === 'asks') await record(agentId, 'without_go_ahead', permId)
        if (isScores(agentId)) {
          const now = ownPermissions(db.sqlite, agentId)
          if (level === 'allowed' && !now.some((p) => p.id === permId)) throw notStricter()
        } else
          await port.updateApprovals(agentId, (current) => {
            const has = current.allowlist.includes(permId)
            if (level === 'allowed' && !has) throw notStricter()
            return level === 'asks'
              ? { ...current, allowlist: current.allowlist.filter((key) => key !== permId) }
              : current
          })
        row = { id: permId, label: patternLabel(permId), level, inherited: false }
      }
      await announce([agentId])
      const stored = readAgent(db.sqlite, agentId)?.permissions.find((p) => p.id === row.id)
      return stored ?? row
    })
  })

  // Takes back an agent's own stricter choice: the profile goes back to exactly what the team baseline asks for
  // (never looser). Only Score's recorded overrides can be removed; a team rule or a Hermes-owned entry cannot.
  app.delete('/api/agents/:agentId/permissions/:permId', mutation, async (request) => {
    const { agentId, permId } = AgentParams.extend({
      permId: z.string().min(1).max(400),
    }).parse(request.params)
    await assertAgent(agentId)
    const { db, ingest } = storage()
    return serial(async () => {
      const baseline = readBaseline(db.sqlite)
      const overrides = readOverrides(db.sqlite, agentId)
      let kind: 'without_go_ahead' | 'extra_never'
      let value: string
      if (permId.startsWith(NEVER_PREFIX)) {
        kind = 'extra_never'
        value = permId.slice(NEVER_PREFIX.length)
      } else {
        kind = 'without_go_ahead'
        value = permId
      }
      const recorded = kind === 'extra_never' ? overrides.extraNever : overrides.withoutGoAhead
      if (!recorded.includes(value)) {
        // A rule that belongs to the team is not this agent's to remove; anything else is simply unknown.
        if (baseline.never.includes(value) || baseline.goAhead.includes(value))
          throw new HttpError(
            400,
            'not_an_override',
            'That rule comes from the team, not this agent.',
          )
        throw new HttpError(404, 'not_found', 'This agent has no rule of its own like that.')
      }
      const remaining: AgentOverrides = {
        withoutGoAhead: overrides.withoutGoAhead.filter(
          (v) => kind !== 'without_go_ahead' || v !== value,
        ),
        extraNever: overrides.extraNever.filter((v) => kind !== 'extra_never' || v !== value),
      }
      try {
        // The removed glob counts as Score-managed, so it leaves `approvals.deny` unless the team has it too.
        if (!isScores(agentId))
          await port.updateApprovals(agentId, (current) =>
            expectedConfig(
              current,
              baseline,
              remaining,
              kind === 'extra_never' ? [...baseline.never, value] : baseline.never,
            ),
          )
      } catch {
        throw new HttpError(409, 'conflict', 'Hermes didn’t accept the change.')
      }
      // Forgotten only once Hermes holds the baseline-derived config, so a failed write leaves the override.
      await ingest.submit({
        source: 'agent-rules',
        identity: randomUUID(),
        apply({ sqlite }) {
          removeOverride(sqlite, agentId, kind, value)
          return []
        },
      })
      await announce([agentId])
      return AgentPermissionsResponseSchema.parse({
        items: readAgent(db.sqlite, agentId)?.permissions ?? [],
      })
    })
  })
}
