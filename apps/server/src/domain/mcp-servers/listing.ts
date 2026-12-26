import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { ProgramTools } from '../../connector-programs/programs.ts'
import type { ScoreDb } from '../../db/index.ts'
import { isObject, listMcpTools, McpError } from '../../net/mcp-client.ts'
import { headerParams } from '../../net/mcp-headers.ts'
import type { PinnedDeps } from '../../net/pinned-client.ts'
import { isHeldBack } from '../connector-sign-in/google.ts'
import { typedKeys, type ConnectorKeys, type McpKey } from '../connector-sign-in/keys.ts'
import { signInStateOf } from '../connector-sign-in/store.ts'
import type { Clock } from '../../runtimes/score/types.ts'
import { isProgram, mcpServerRow, type McpSecrets, type McpServerRow } from './store.ts'
import {
  mcpToolsFor,
  saveMcpTools,
  usableTools,
  waitsForApproval,
  type McpToolForModel,
} from './tools.ts'
import { wayOf } from './ways.ts'

// Asking a server for its tools: when a person tests it, and at the start of a turn when the last listing is old. The gate
// compares what is stored, so a tool that changed at the server asks again only once it was listed again.

/** A turn is shown no tool of an older listing. */
export const LISTING_MAX_AGE_MS = 5 * 60_000
/** The most a turn waits for its servers, all of them together. A listing goes on after that, for the next turn. */
export const TURN_WAIT_MS = 3000
/** A server that failed is left alone this long, so that not every turn waits for it. */
export const RETRY_AFTER_MS = 60_000

/**
 * Lists the server and stores its tools. `stored` is false when it was changed or removed meanwhile: what was listed is
 * another server's then. Fails with a `McpError`.
 */
export async function listAndSave(
  { db, net, now }: { db: ScoreDb; net?: PinnedDeps | undefined; now: () => string },
  row: McpServerRow,
  { target, secret }: McpKey,
): Promise<{ stored: boolean; leftOut: number }> {
  const { stateless } = wayOf(db.sqlite, row)
  const listed = await listMcpTools(target, new AbortController().signal, net, stateless)
  return saveListed({ db, now }, row, listed, secret)
}

/** Stores what the server listed. */
export function saveListed(
  { db, now }: { db: Pick<ScoreDb, 'tx'>; now: () => string },
  row: McpServerRow,
  listed: readonly unknown[],
  secret: string | null,
): { stored: boolean; leftOut: number } {
  // A tool of Google's that sends mail isn't one of this connector's: it is neither stored nor counted.
  const offered = listed.filter(
    (tool) =>
      !(isObject(tool) && typeof tool['name'] === 'string' && isHeldBack(row.url, tool['name'])),
  )
  // One that names its headers in a way that isn't allowed can't be called over http (2026-07-28).
  const tools = usableTools(offered, secret).filter(
    ({ schema }) => headerParams(JSON.parse(schema)) !== null,
  )
  const stored = db.tx((sqlite) => {
    const current = mcpServerRow(sqlite, row.id)
    if (current?.url !== row.url || current.secretSealed !== row.secretSealed) return false
    saveMcpTools(sqlite, row.id, tools, now())
    return true
  })
  return { stored, leftOut: offered.length - tools.length }
}

/** The same with the connector's own key. A sign-in whose time was over is renewed on the way. */
export async function listWithKey(
  deps: Parameters<typeof listAndSave>[0] & { keys: Pick<ConnectorKeys, 'withKey'> },
  row: McpServerRow,
): Promise<{ stored: boolean; leftOut: number }> {
  const answer = await deps.keys.withKey(
    row,
    (key) =>
      listAndSave(deps, row, key).catch((error: unknown) => {
        if (key.signedIn && error instanceof McpError && error.code === 'token') return null
        throw error
      }),
    (said) => said === null,
  )
  // `withKey` never answers with a refusal.
  return answer!
}

export interface TurnToolsDeps {
  db: ScoreDb
  secrets: Pick<McpSecrets, 'open'>
  /** Left out: no connector is signed in to. */
  keys?: Pick<ConnectorKeys, 'withKey'> | undefined
  clock: Clock
  /** Told which server's tools a turn goes without, and why. No word of the server is in it. */
  leftOut(this: void, serverId: string, why: string): void
  /** Left out: the real network. */
  net?: PinnedDeps | undefined
  /** Those that are programs here. Left out: they are left out of every turn. */
  programs?: Pick<ProgramTools, 'learn'> | undefined
}

/** What this process knows of a server; the rows know the time of the last listing only while it had tools. */
interface Known {
  /** The listing that is under way. */
  busy: { since: number; done: Promise<void> } | null
  listedAt: number | null
  failed: { at: number; why: string } | null
}

const Listed = z.object({
  id: z.string(),
  url: z.string(),
  updated_at: z.string(),
  listed_at: z.string().nullable(),
})

/**
 * The tools an agent is shown in a turn, asked for at its start (RT.R3-9). A server whose last listing is older than five
 * minutes, or older than its settings, is listed first; one that doesn't answer in time is left out and never fails the turn.
 */
export function createTurnTools(deps: TurnToolsDeps) {
  const { db, secrets, keys = typedKeys(secrets), clock, leftOut, net, programs } = deps
  const servers = new Map<string, Known>()
  const knownOf = (id: string): Known => {
    const known = servers.get(id) ?? { busy: null, listedAt: null, failed: null }
    servers.set(id, known)
    return known
  }

  /** The agent's servers, and whether each was listed lately. */
  const serversOf = (sqlite: DatabaseSync, agentId: string): { id: string; fresh: boolean }[] =>
    sqlite
      .prepare(
        `SELECT s.id, s.url, s.updated_at,
                (SELECT max(max(t.seen_at, coalesce(t.gone_at, ''))) FROM mcp_server_tools t WHERE t.server_id = s.id) AS listed_at
         FROM mcp_server_agents a JOIN mcp_servers s ON s.id = a.server_id
         WHERE a.agent_id = ? AND s.removed_at IS NULL ORDER BY s.id`,
      )
      .all(agentId)
      .map((value) => {
        const row = Listed.parse(value)
        const stored = row.listed_at === null ? -Infinity : Date.parse(row.listed_at)
        const at = Math.max(stored, knownOf(row.id).listedAt ?? -Infinity)
        const age = clock.now() - at
        // A time that is still to come says that the computer's clock was changed.
        // Nobody can ask it for its tools now. They stay in sight, and a call says that a person has to sign in again.
        const waits = !['signed_in', null].includes(signInStateOf(sqlite, row.id))
        // A program is only what was approved, and it is asked at each of its starts: not started here just to ask again.
        const maxAge = isProgram(row) ? Infinity : LISTING_MAX_AGE_MS
        const fresh =
          waits ||
          waitsForApproval(sqlite, row) ||
          (age >= 0 && age < maxAge && at >= Date.parse(row.updated_at))
        return { id: row.id, fresh }
      })

  const list = async (id: string, known: Known): Promise<void> => {
    // The time it was asked: what changed while it answered may not be in the answer.
    const at = clock.now()
    try {
      const row = mcpServerRow(db.sqlite, id)
      if (!row) return
      const now = () => new Date(at).toISOString()
      if (isProgram(row)) {
        if (!programs) throw new McpError('program', false)
        await programs.learn(id)
        Object.assign(known, { listedAt: at, failed: null })
        return
      }
      const { stored } = await listWithKey({ db, net, now, keys }, row)
      if (stored) known.listedAt = at
      known.failed = null
    } catch (error) {
      const why = error instanceof McpError ? error.message : 'Its tools could not be listed.'
      known.failed = { at: clock.now(), why }
    } finally {
      known.busy = null
    }
  }

  /** Resolves when the listing ended or the turn has waited long enough, whichever is first. */
  const refresh = async (id: string, signal: AbortSignal): Promise<void> => {
    const known = knownOf(id)
    let { busy } = known
    if (!busy) {
      const { failed } = known
      if (failed && clock.now() - failed.at < RETRY_AFTER_MS) return
      busy = { since: clock.now(), done: Promise.resolve() }
      // In this order: a listing can end before it waits for anything.
      known.busy = busy
      busy.done = list(id, known)
    }
    // Counted from its start: a turn that comes later doesn't wait for a slow server all over again.
    const left = busy.since + TURN_WAIT_MS - clock.now()
    if (left <= 0) return
    const over = new AbortController()
    const either = AbortSignal.any([signal, over.signal])
    await Promise.race([busy.done, clock.sleep(left, either).catch(() => {})])
    over.abort()
  }

  return async (agentId: string, signal: AbortSignal): Promise<McpToolForModel[]> => {
    const old = db.read((sqlite) => serversOf(sqlite, agentId)).filter(({ fresh }) => !fresh)
    await Promise.all(old.map(({ id }) => refresh(id, signal)))
    signal.throwIfAborted()
    return db.read((sqlite) => {
      const fresh = new Set<string>()
      for (const server of serversOf(sqlite, agentId))
        if (server.fresh) fresh.add(server.id)
        else leftOut(server.id, knownOf(server.id).failed?.why ?? 'It did not answer in time.')
      return mcpToolsFor(sqlite, agentId).filter(({ serverId }) => fresh.has(serverId))
    })
  }
}
