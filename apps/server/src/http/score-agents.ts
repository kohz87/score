import {
  AgentProfileSchema,
  CHAT_EFFORT_LEVELS,
  MakeAgentFolderRequestSchema,
  PROFILE_TEXT_MAX_BYTES,
  PatchAgentProfileRequestSchema,
  ProfileSectionSchema,
  ProfileTextSchema,
  PutProfileTextRequestSchema,
  NewScoreAgentSchema,
  ScoreAgentCreateSchema,
  type AgentProfile,
  type ModelChoice,
} from '@score/contract'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { SecurityPassword } from '../auth/security-password.ts'
import type { ScoreDb } from '../db/index.ts'
import { lifecycleOf } from '../domain/agent-lifecycle.ts'
import { readAgent, reconcileAgents, writeAgentStyle } from '../domain/agents.ts'
import { closeAgentApprovals, closeBrowserApprovals } from '../domain/approval-runs.ts'
import { oneScreen } from '../domain/one-screen.ts'
import { providerRef } from '../domain/model-provider-ref.ts'
import { scoreAgentDetails } from '../domain/score-agents/detail.ts'
import { noSuchAgent, removeAgent } from '../domain/score-agents/lifecycle.ts'
import {
  getScoreAgent,
  insertScoreAgent,
  patchScoreAgent,
  profileTexts,
  saveProfileText,
  type ScoreAgentPatch,
  type ScoreAgentRow,
} from '../domain/score-agents/store.ts'
import { isIdTaken, isRemovedProfile, runtimeOfAgent } from '../engines/engine-of.ts'
import { engineLabel } from '../engines/labels.ts'
import type { EnginePort } from '../engines/registry.ts'
import { HttpError } from '../errors.ts'
import type { Ingest } from '../hub/ingest.ts'
import { withKeyedLock } from '../keyed-lock.ts'
import type { LocalOffer } from '../runtimes/score/sandbox/local-unit.ts'
import { makeAgentWorkspace } from '../workspace/base.ts'
import {
  dropPlannedFolder,
  madeFolderOf,
  noteMadeFolder,
  planMadeFolder,
} from '../workspace/made-folders.ts'
import { checkRoot, type RootPolicy } from '../workspace/policy.ts'
import { requestIdempotency } from './idempotency.ts'
import type { PauseGuard } from './pause-guard.ts'
import { textsOutsideReceipts } from './score-agent-receipts.ts'
import { sessionKey } from './session.ts'

const Params = z.object({ agentId: z.string().min(1).max(64) })
const SectionParams = Params.extend({ section: ProfileSectionSchema })
/** One character can take six in JSON (`\u0001`), so the longest allowed text always gets through to its own check. */
const TEXT_BODY_LIMIT = 6 * PROFILE_TEXT_MAX_BYTES + 1024

const badRequest = (message: string, status = 400) => new HttpError(status, 'bad_request', message)
const idExists = () => new HttpError(409, 'conflict', 'An agent with this ID already exists.')
const noFolder = (reason: string) => new HttpError(422, 'workspace_unavailable', reason)
const folderNeedsPassword = () =>
  badRequest(
    'This agent’s commands run on this computer, so another folder needs the security password.',
  )
const textTooLong = () => new HttpError(413, 'too_large', 'This text is longer than 256 KB.')

/** Name and role are shown in one line. SQLite would keep half a surrogate pair as another character. */
function oneLine(field: string, value: string): string {
  const text = value.trim()
  if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(text)) throw badRequest(`The ${field} has to be one line.`)
  if (!text.isWellFormed())
    throw badRequest(`The ${field} has a character Score can’t store. Remove it and try again.`)
  return text
}
function nameOf(value: string): string {
  const name = oneLine('name', value)
  if (!name) throw badRequest('Give the agent a name.')
  return name
}
function assertEffort(effort: string | null | undefined): void {
  if (effort && !(CHAT_EFFORT_LEVELS as readonly string[]).includes(effort))
    throw badRequest(`Effort must be one of: ${CHAT_EFFORT_LEVELS.join(', ')}.`)
}
function assertProviders(sqlite: DatabaseSync, choices: readonly ModelChoice[]): void {
  if (choices.some((choice) => providerRef(sqlite, choice.providerId) === null))
    throw new HttpError(422, 'provider_missing', 'Choose one of your providers.')
}
function assertChain(chain: readonly ModelChoice[]): void {
  const names = chain.map((choice) => JSON.stringify([choice.providerId, choice.model]))
  if (new Set(names).size !== names.length)
    throw badRequest('The same model is in the list twice. Choose each one once.', 422)
}

/** The profile as every answer gives it. The name is the one the team shows, also after the older rename route. */
function profileOf(sqlite: DatabaseSync, agent: ScoreAgentRow): AgentProfile {
  return AgentProfileSchema.parse({
    ...agent,
    name: lifecycleOf(sqlite, agent.id)?.display_name ?? agent.name,
    ...profileTexts(sqlite, agent.id),
  })
}

export interface ScoreAgentRouteDeps {
  db: ScoreDb
  ingest: Ingest
  port: EnginePort
  clock?: (() => number) | undefined
  /** Told after an agent is gone, with the goals that ended with it, so its engine can let go of what it holds for it. */
  onRemoved?: ((agentId: string, goals: string[]) => void) | undefined
  /** Told after an agent lost its screen, or was removed: its desk is stopped. Told again, it does nothing. */
  endScreen: (agentId: string) => void
  /** Asked when a request comes: the server makes it after these routes. */
  security: () => Pick<SecurityPassword, 'verify'> | undefined
  /** Which folders an agent may work in, and where a new one is made. */
  policy: RootPolicy
  workspaceBase: () => string
  /** Whether commands can be confined on this computer, by the last test. */
  localOffer: (network: boolean) => LocalOffer
  /** Why no Linux desktop can start here, as a sentence; null: one can. */
  noDesktop: () => string | null
}

/** A change of the model from elsewhere than the page (decision 235). `guard` is asked in the transaction that writes. */
export type ChangeModel = (
  agentId: string,
  model: ModelChoice,
  guard: PauseGuard,
) => Promise<AgentProfile>

/** Score agents and their profiles (contract section 23). No turn is run here. */
export function registerScoreAgentRoutes(
  app: FastifyInstance,
  deps: ScoreAgentRouteDeps,
): ChangeModel {
  const { db, ingest, port } = deps
  const clock = deps.clock ?? Date.now
  const now = () => new Date(clock()).toISOString()
  const receipts = requestIdempotency(db, clock)
  const preHandler = [humanGuard(app.pairing), receipts.preHandler]
  const mutation = { preHandler, onSend: receipts.onSend }
  // Its body can hold the password, a mistyped one too: no receipt may confirm a guess at it.
  const patchReceipts = requestIdempotency(db, clock, undefined, { secretBody: true })
  const profileMutation = {
    preHandler: [humanGuard(app.pairing), patchReceipts.preHandler],
    onSend: textsOutsideReceipts(
      patchReceipts.onSend,
      ({ persona, instructions, ...rest }) => (persona && instructions ? rest : null),
      (request, body) => ({
        ...body,
        ...profileTexts(db.sqlite, Params.parse(request.params).agentId),
      }),
    ),
  }

  /** The live Score agent, or the refusal: another engine's agent has no profile here. */
  function scoreAgent(sqlite: DatabaseSync, agentId: string): ScoreAgentRow {
    const agent = getScoreAgent(sqlite, agentId)
    if (agent) return agent
    if (isRemovedProfile(sqlite, agentId) || !readAgent(sqlite, agentId)) throw noSuchAgent()
    const engine = engineLabel(runtimeOfAgent(sqlite, agentId))
    throw new HttpError(
      409,
      'unsupported',
      `${engine} agents don’t have this: it’s a Score feature.`,
    )
  }

  async function publish(agentId: string): Promise<void> {
    const details = scoreAgentDetails(
      db.sqlite,
      (id) => providerRef(db.sqlite, id)?.label ?? null,
    ).filter((detail) => detail.id === agentId)
    if (details.length) await reconcileAgents(ingest, details)
  }

  app.post('/api/score-agents', mutation, async (request, reply) => {
    const body = ScoreAgentCreateSchema.parse(request.body)
    const agent = {
      id: body.id,
      name: nameOf(body.name),
      role: oneLine('role', body.role),
      model: body.model,
      effort: body.effort ?? null,
      fallbacks: [],
    }
    assertEffort(agent.effort)
    // Checked before the agent is there: a wrong choice of the person's makes nothing.
    const chosen = typeof body.workspace === 'string' ? await folderAt(body.workspace) : null
    const taken = (sqlite: DatabaseSync) =>
      isIdTaken(sqlite, body.id) || lifecycleOf(sqlite, body.id) !== null
    if (
      body.id === 'default' ||
      taken(db.sqlite) ||
      (await port.engines.listAgents()).some((other) => other.id === body.id)
    )
      throw idExists()
    const profile = db.tx((sqlite) => {
      // Another engine may have taken the id while the list was read.
      if (taken(sqlite)) throw idExists()
      assertProviders(sqlite, [body.model])
      insertScoreAgent(sqlite, agent, now())
      writeAgentStyle(sqlite, body.id, body.style, now())
      return profileOf(sqlite, getScoreAgent(sqlite, body.id)!)
    })
    await publish(body.id)
    if (body.workspace === null) return reply.code(201).send(created(profile))
    // The agent is made whatever becomes of its folder.
    try {
      const workspace = chosen ?? (await ownFolder(body.id, false))
      const changed = await change(body.id, { workspace }, false)
      app.code?.git.begin(`agent:${body.id}`)
      return reply.code(201).send(created(changed))
    } catch (error) {
      if (!(error instanceof HttpError)) request.log.error({ err: error }, 'agent folder')
      const why = error instanceof HttpError ? error.message : 'Score can’t make a folder for it.'
      return reply.code(201).send(created(profile, why))
    }
  })

  app.delete('/api/score-agents/:agentId', mutation, async (request, reply) => {
    const { agentId } = Params.parse(request.params)
    // Looking around is nobody's work: it never keeps an agent.
    await app.looking?.release(agentId)
    const goals = await removeAgent(ingest, agentId)
    deps.endScreen(agentId)
    deps.onRemoved?.(agentId, goals)
    return reply.code(204).send()
  })

  // It holds the agent's texts and its folder.
  app.get(
    '/api/agents/:agentId/profile',
    { preHandler: humanGuard(app.pairing) },
    async (request) => {
      const { agentId } = Params.parse(request.params)
      return db.read((sqlite) => profileOf(sqlite, scoreAgent(sqlite, agentId)))
    },
  )

  const created = (profile: AgentProfile, folderProblem: string | null = null) =>
    NewScoreAgentSchema.parse({ ...profile, folderProblem })

  async function folderAt(path: string): Promise<string> {
    const checked = await checkRoot(path, deps.policy)
    if (!checked.ok) throw noFolder(checked.reason)
    return checked.real
  }

  /** A new folder that only its owner can open, or the one Score made for this agent before. Refused before anything is made. */
  const ownFolder = (agentId: string, withPassword: boolean): Promise<string> =>
    // One at a time: the record of the folder is written in two steps.
    withKeyedLock(`agent-folder:${agentId}`, () => makeOwnFolder(agentId, withPassword))
  async function makeOwnFolder(agentId: string, withPassword: boolean): Promise<string> {
    const agent = db.read((sqlite) => scoreAgent(sqlite, agentId))
    if (agent.sandbox === 'local' && !withPassword) throw folderNeedsPassword()
    const made = await madeFolderOf(db, agentId)
    const own = [agent.workspace, made].filter((folder) => folder !== null)
    const folder = await makeAgentWorkspace(deps.workspaceBase(), agentId, deps.policy, {
      mode: 0o700,
      onlyNew: { own, plan: (planned) => planMadeFolder(db, agentId, planned, now()) },
    }).catch((error: unknown) => {
      dropPlannedFolder(db, agentId)
      throw error
    })
    if (!own.includes(folder)) await noteMadeFolder(db, agentId, folder, now())
    return folder
  }

  /** Whether the person gave the security password; a wrong one throws. */
  async function confirmed(request: FastifyRequest, password: string | undefined) {
    if (password === undefined) return false
    const security = deps.security()
    if (!security) throw new HttpError(501, 'unsupported', 'This can’t be changed here.')
    await security.verify(password, sessionKey(request.headers.cookie))
    return true
  }

  /**
   * Changes the agent in one write. When it now works elsewhere, what waits for the person is closed with it. `withPassword`
   * is asked for here, beside the settings of this moment: another request may have made the agent `local` meanwhile.
   */
  async function change(
    agentId: string,
    patch: ScoreAgentPatch,
    withPassword: boolean,
    guard?: PauseGuard,
  ): Promise<AgentProfile> {
    let profile: AgentProfile | undefined
    let switched = false
    await ingest.submit({
      source: 'score-agents',
      identity: `profile:${randomUUID()}`,
      apply({ sqlite }) {
        guard?.still(sqlite)
        const current = scoreAgent(sqlite, agentId)
        // Judged at the write: what operates it may have been removed since the press (LD-21).
        const reason = patch.desktop && !current.desktop ? deps.noDesktop() : null
        if (reason !== null) throw new HttpError(422, 'not_ready', reason)
        assertProviders(sqlite, [...(patch.model ? [patch.model] : []), ...(patch.fallbacks ?? [])])
        if (patch.model || patch.fallbacks)
          assertChain([patch.model ?? current.model, ...(patch.fallbacks ?? current.fallbacks)])
        const next = { ...current, ...patch, ...oneScreen('screen', patch) }
        switched = (current.screen && !next.screen) || (current.desktop && !next.desktop)
        const moved = (['sandbox', 'network', 'workspace'] as const).some(
          (field) => next[field] !== current[field],
        )
        if (next.sandbox === 'local') {
          const otherFolder = next.workspace !== null && next.workspace !== current.workspace
          if (otherFolder && !withPassword) throw folderNeedsPassword()
          // Only what gives more needs a sandbox that works: rights can be taken away whatever the last test said.
          if (current.sandbox !== 'local' || (next.network && !current.network)) {
            const offer = deps.localOffer(next.network)
            if (!offer.ready) throw new HttpError(422, 'sandbox_unavailable', offer.reason)
          }
        }
        patchScoreAgent(sqlite, agentId, patch, now())
        // A name given through PATCH /api/agents/:id is shown before the profile's; the newest name has to win.
        if (patch.name !== undefined)
          sqlite
            .prepare('UPDATE agent_lifecycle SET display_name = NULL WHERE agent_id = ?')
            .run(agentId)
        profile = profileOf(sqlite, getScoreAgent(sqlite, agentId)!)
        guard?.done(sqlite, now())
        if (moved) return closeAgentApprovals(sqlite, agentId, now())
        return next.screen ? [] : closeBrowserApprovals(sqlite, agentId, now())
      },
    })
    const turnedOff = patch.screen === false || patch.desktop === false
    if (turnedOff || switched) deps.endScreen(agentId)
    await publish(agentId)
    return profile!
  }

  app.patch('/api/agents/:agentId/profile', profileMutation, async (request) => {
    const { agentId } = Params.parse(request.params)
    const body = PatchAgentProfileRequestSchema.parse(request.body)
    const patch: ScoreAgentPatch = {
      ...(body.name === undefined ? {} : { name: nameOf(body.name) }),
      ...(body.role === undefined ? {} : { role: oneLine('role', body.role) }),
      ...(body.model === undefined ? {} : { model: body.model }),
      ...(body.effort === undefined ? {} : { effort: body.effort }),
      ...(body.fallbacks === undefined ? {} : { fallbacks: body.fallbacks }),
      ...(body.sandbox === undefined ? {} : { sandbox: body.sandbox }),
      ...(body.network === undefined ? {} : { network: body.network }),
      ...(body.workspace === null ? { workspace: null } : {}),
      ...(body.screen === undefined ? {} : { screen: body.screen }),
      ...(body.desktop === undefined ? {} : { desktop: body.desktop }),
      ...(body.webSearch === undefined ? {} : { webSearch: body.webSearch }),
    }
    assertEffort(body.effort)
    if (typeof body.workspace === 'string') patch.workspace = await folderAt(body.workspace)
    // The contract refuses `local` and the network without it.
    return change(agentId, patch, await confirmed(request, body.password))
  })

  // "Make a folder", for an agent that has none: only when the person asks.
  app.post('/api/agents/:agentId/profile/workspace', profileMutation, async (request) => {
    const { agentId } = Params.parse(request.params)
    const { password } = MakeAgentFolderRequestSchema.parse(request.body ?? {})
    db.read((sqlite) => scoreAgent(sqlite, agentId))
    const withPassword = await confirmed(request, password)
    const workspace = await ownFolder(agentId, withPassword)
    const profile = await change(agentId, { workspace }, withPassword)
    app.code?.git.begin(`agent:${agentId}`)
    return profile
  })

  app.put(
    '/api/agents/:agentId/profile/:section',
    {
      bodyLimit: TEXT_BODY_LIMIT,
      // A text too long for the body limit gets the same answer as one just over 256 KB.
      errorHandler(error) {
        throw error.statusCode === 413 ? textTooLong() : error
      },
      preHandler,
      onSend: textsOutsideReceipts(
        receipts.onSend,
        (body) => {
          if (typeof body['text'] === 'string') return { revision: body['revision'] }
          const error = body['error'] as { details?: unknown } | undefined
          return error?.details ? { error: { ...error, details: undefined } } : null
        },
        (request, body) => {
          // The receipt matched this body, so its text is the one that was saved.
          if (!body['error']) return { text: (request.body as { text: string }).text, ...body }
          const { agentId, section } = SectionParams.parse(request.params)
          return {
            error: {
              ...(body['error'] as object),
              details: profileTexts(db.sqlite, agentId)[section],
            },
          }
        },
      ),
    },
    async (request) => {
      const { agentId, section } = SectionParams.parse(request.params)
      const raw = z.object({ text: z.string() }).safeParse(request.body)
      if (raw.success && Buffer.byteLength(raw.data.text) > PROFILE_TEXT_MAX_BYTES)
        throw textTooLong()
      const { text, baseRevision } = PutProfileTextRequestSchema.parse(request.body)
      // SQLite would keep neither as sent: a NUL can end the text, half a surrogate pair becomes another character.
      if (text.includes('\0') || !text.isWellFormed())
        throw badRequest('This text has a character Score can’t store. Remove it and try again.')
      const revision = db.tx((sqlite) => {
        scoreAgent(sqlite, agentId)
        return saveProfileText(sqlite, agentId, section, text, baseRevision, now())
      })
      await publish(agentId)
      return ProfileTextSchema.parse({ text, revision })
    },
  )
  return (agentId, model, guard) => change(agentId, { model }, false, guard)
}
