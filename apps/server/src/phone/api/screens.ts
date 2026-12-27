import {
  AgentIdSchema,
  APP_PICTURE_MAX,
  AppPictureQuerySchema,
  AppScreenDetailSchema,
  AppScreensSchema,
  type AppHome,
  type BotScreenStatus,
} from '@score/contract'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { isLive } from '../../domain/watch-read.ts'
import { HttpError } from '../../errors.ts'
import { asked, phoneIn, stillAllowed, type AppApiDeps, type Part } from './context.ts'
import { newestOf, screenDetail, screenRow, type Look } from './screens-view.ts'

// The screens of the agents, to look at only (decision 237). The shared browser is never asked for: it holds the person's own sign-ins.
// Score is asked without a viewer, so while a person has control there is no picture, whoever that is.

/** Pictures for one phone: so many at once, and so many in a second. */
const AT_ONCE = 2
const A_SECOND = 3
/** Who has control is known at once, or there is trouble. */
const HELD_WAITS_MS = 500
/** Home shows a card or none; it doesn't wait for a screen that is slow to answer. */
const HOME_WAITS_MS = 1000

const ParamsSchema = z.object({ agentId: AgentIdSchema.max(64) })
type Asks = Pick<AppApiDeps, 'db' | 'agents' | 'screens'>

/** One that the phone's list has, and that has a screen. */
export async function screenIn({ db, agents, screens }: Asks, request: FastifyRequest) {
  const { agentId } = asked(ParamsSchema, request.params)
  const isListed = (await agents()).some(({ id }) => id === agentId)
  if (!isListed || !db.read((sqlite) => screens.has(sqlite, agentId)))
    throw new HttpError(404, 'not_found', 'Couldn’t find that screen.')
  return agentId
}
/** One screen that doesn't answer is that screen's trouble alone. */
const statusOf = ({ screens }: Asks, agentId: string): Promise<BotScreenStatus | null> =>
  screens.status(agentId).catch(() => null)

async function inTime<T>(asked: Promise<T>, ms: number): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<null>((done) => {
    timer = setTimeout(() => done(null), ms)
  })
  try {
    return await Promise.race([asked.catch(() => null), late])
  } finally {
    clearTimeout(timer)
  }
}
/**
 * Asked after everything else, right before the answer is made: another screen can take seconds, and somebody may have taken over
 * this one meanwhile. What was read of it before that isn't told then (A8-b).
 */
async function looksNow(
  { screens }: Asks,
  ids: readonly string[],
  states: readonly Look['status'][],
): Promise<Look[]> {
  const [shared, ...held] = await Promise.all(
    [screens.sharedHeld(), ...ids.map((id) => screens.held(id))].map((one) => inTime(one, HELD_WAITS_MS)), // prettier-ignore
  )
  return held.map((one, n) => ({ status: states[n]!, held: one, sharedHeld: shared !== false }))
}
const lookNow = async (deps: Asks, id: string, status: Look['status']): Promise<Look> =>
  (await looksNow(deps, [id], [status]))[0]!

/** Of `GET /home`. */
export async function homeScreen(
  deps: Asks & Pick<AppApiDeps, 'clock'>,
): Promise<AppHome['screen']> {
  const { db, clock } = deps
  const agents = await deps.agents()
  const working = db.read((sqlite) =>
    agents.map(({ id }) => id).filter((id) => deps.screens.has(sqlite, id) && isLive(sqlite, id)),
  )
  if (working.length === 0) return null
  const states = await Promise.all(working.map((id) => inTime(statusOf(deps, id), HOME_WAITS_MS)))
  const looks = await looksNow(deps, working, states)
  return db.read((sqlite) => {
    const live = working
      .map((id, n) => ({
        ...screenRow(sqlite, id, looks[n]!, clock()).row,
        at: newestOf(sqlite, id),
      }))
      .filter(({ state }) => state === 'live')
      .sort((a, b) => b.at.localeCompare(a.at))
    const [first] = live
    return first
      ? { agentId: first.agentId, what: first.step ?? first.what, more: live.length - 1 }
      : null
  })
}

/** Counts the questions of each phone. */
class Turns {
  readonly #of = new Map<string, { under: number; at: number[] }>()
  constructor(private readonly clock: () => number) {}
  begin(phoneId: string, reply: FastifyReply): void {
    const now = this.clock()
    const mine = this.#of.get(phoneId) ?? { under: 0, at: [] }
    this.#of.set(phoneId, mine)
    mine.at = mine.at.filter((at) => at > now - 1000 && at <= now)
    if (mine.under >= AT_ONCE || mine.at.length >= A_SECOND)
      throw new HttpError(429, 'busy', 'That was too much at once. Try again in a moment.')
    mine.under += 1
    mine.at.push(now)
    reply.raw.once('close', () => (mine.under -= 1))
  }
}

export const screenRoutes: Part = (app, deps) => {
  const { db, clock, screens } = deps
  const turns = new Turns(clock)

  app.get('/screens', async () => {
    const agents = (await deps.agents()).map(({ id }) => id)
    const ids = db.read((sqlite) => agents.filter((id) => screens.has(sqlite, id)))
    const states = await Promise.all(ids.map((id) => statusOf(deps, id)))
    const looks = await looksNow(deps, ids, states)
    return db.read((sqlite) => {
      const rows = ids.map((id, n) => ({
        row: screenRow(sqlite, id, looks[n]!, clock()).row,
        at: newestOf(sqlite, id),
      }))
      const newest = rows.sort((a, b) => b.at.localeCompare(a.at)).map(({ row }) => row)
      return AppScreensSchema.parse({
        live: newest.filter(({ state }) => state !== 'off'),
        rest: newest.filter(({ state }) => state === 'off'),
      })
    })
  })

  app.get('/screens/:agentId', async (request) => {
    const agentId = await screenIn(deps, request)
    const look = await lookNow(deps, agentId, await statusOf(deps, agentId))
    if (look.held === null)
      throw new HttpError(503, 'not_known', 'Score can’t say who has control of this screen right now. Try again in a moment.') // prettier-ignore
    // In the same step in which the answer came: nothing of the time in which somebody has taken over is read.
    return db.read((sqlite) =>
      AppScreenDetailSchema.parse(screenDetail(sqlite, agentId, look, clock())),
    )
  })

  app.get(
    '/screens/:agentId/picture',
    { onRequest: async (request, reply) => turns.begin(phoneIn(request).id, reply) },
    async (request, reply) => {
      const { size, after } = asked(AppPictureQuerySchema, request.query)
      const agentId = await screenIn(deps, request)
      const stateOf = async (status: BotScreenStatus | null) => {
        const look = await lookNow(deps, agentId, status)
        return db.read((sqlite) => screenRow(sqlite, agentId, look, clock()).row.state)
      }
      const notShown = (state: string) =>
        reply.code(409).send({
          error: { code: 'not_shown', message: 'There is no picture of this screen right now.' },
          state,
        })
      const status = await statusOf(deps, agentId)
      const state = await stateOf(status)
      if (state !== 'live' || !status) return notShown(state)
      if (after !== undefined && after === status.frameSeq)
        return reply.code(204).header('etag', `"${after}"`).send()
      const frame = await screens.frame(agentId, size)
      if (!('png' in frame)) return notShown(await stateOf(frame))
      if (frame.png.length > APP_PICTURE_MAX)
        throw new HttpError(413, 'payload_too_large', 'This picture is too large for a phone. Look at it on the web.') // prettier-ignore
      // The phone may have been removed while the picture was made.
      db.read(stillAllowed(request))
      return reply.type('image/png').header('etag', `"${frame.seq}"`).send(frame.png)
    },
  )
}
