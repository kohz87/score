import { randomUUID } from 'node:crypto'
import {
  HomeResponseSchema,
  HomeRulesResponseSchema,
  needsPassword,
  PutHomeRuleRequestSchema,
  PutMainAgentRequestSchema,
  PutStartAnywayRequestSchema,
} from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { humanGuard } from '../auth/human.ts'
import type { SecurityPassword } from '../auth/security-password.ts'
import type { ScoreDb } from '../db/index.ts'
import { outsideSince } from '../domain/connector-sign-in/strangers.ts'
import { candidates, chooseMain, mainAgent, newMainChat } from '../domain/main-agent/main.ts'
import { passedIn } from '../domain/main-agent/passed.ts'
import { homeRules, setRule } from '../domain/main-agent/rules.ts'
import { anywayChoices, setAnyway } from '../domain/main-agent/start-anyway.ts'
import { sentFromHome } from '../domain/main-agent/sent.ts'
import { HttpError } from '../errors.ts'
import type { Ingest } from '../hub/ingest.ts'
import { snapshot } from '../hub/snapshot.ts'
import { sessionKey } from './session.ts'

/** Home (RT.U5-1): who the main agent is, what it gave to others, and what the person wrote to others from there. */
export function registerHomeRoutes(
  app: FastifyInstance,
  {
    db,
    ingest,
    security,
  }: {
    db: ScoreDb
    ingest: Pick<Ingest, 'submit'>
    /** Without it no rule can be set to “Do it” for what needs the password. */
    security?(this: void): Pick<SecurityPassword, 'verify'> | undefined
  },
): void {
  const home = () => {
    const { asOfSeq, data } = snapshot(db, (sqlite) => {
      const main = mainAgent(sqlite)
      return {
        main,
        outside: main ? outsideSince(sqlite, main.jobId) : null,
        candidates: candidates(sqlite),
        passed: main ? passedIn(sqlite, main.jobId) : [],
        sent: main ? sentFromHome(sqlite) : [],
      }
    })
    return HomeResponseSchema.parse({ asOfSeq, ...data })
  }
  app.get('/api/home', () => home())
  app.put('/api/home/main', { preHandler: [humanGuard(app.pairing)] }, async (request) => {
    const { agentId } = PutMainAgentRequestSchema.parse(request.body)
    await ingest.submit({
      source: 'main-agent',
      identity: randomUUID(),
      apply: ({ sqlite, now }) => chooseMain(sqlite, agentId, now),
    })
    return home()
  })
  const rules = () => {
    const { asOfSeq, data } = snapshot(db, (sqlite) => {
      const main = homeRules(sqlite)
      return main && { ...main, startAnyway: anywayChoices(sqlite) }
    })
    return HomeRulesResponseSchema.parse({ asOfSeq, main: data })
  }
  app.get('/api/home/rules', () => rules())
  app.post('/api/home/new-chat', { preHandler: [humanGuard(app.pairing)] }, async () => {
    await ingest.submit({
      source: 'main-agent',
      identity: randomUUID(),
      apply: ({ sqlite, now }) => newMainChat(sqlite, now),
    })
    return home()
  })
  const passwordOf = async (password: string | undefined, cookie: string | undefined) => {
    if (password === undefined) return false
    const door = security?.()
    if (!door) throw new HttpError(501, 'unsupported', 'This can’t be changed here.')
    await door.verify(password, sessionKey(cookie))
    return true
  }
  app.put('/api/home/start-anyway', { preHandler: [humanGuard(app.pairing)] }, async (request) => {
    const { password, ...wanted } = PutStartAnywayRequestSchema.parse(request.body)
    const verified = wanted.on && (await passwordOf(password, request.headers.cookie))
    await ingest.submit({
      source: 'main-agent',
      identity: randomUUID(),
      apply: ({ sqlite, now }) => setAnyway(sqlite, { ...wanted, verified }, now),
    })
    return rules()
  })
  app.put('/api/home/rules', { preHandler: [humanGuard(app.pairing)] }, async (request) => {
    const { agentId, kind, rule, password } = PutHomeRuleRequestSchema.parse(request.body)
    const verified =
      needsPassword(kind, rule) && (await passwordOf(password, request.headers.cookie))
    await ingest.submit({
      source: 'main-agent',
      identity: randomUUID(),
      apply: ({ sqlite, now }) => setRule(sqlite, { agentId, kind, rule, verified }, now),
    })
    return rules()
  })
}
