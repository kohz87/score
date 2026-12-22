import {
  PutTeamSkillRequestSchema,
  TeamSkillFileQuerySchema,
  TeamSkillFileSchema,
  TeamSkillNameSchema,
  TeamSkillRemovedSchema,
  TeamSkillSchema,
  TeamSkillsResponseSchema,
} from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { ScoreDb } from '../db/index.ts'
import { reconcileAgents } from '../domain/agents.ts'
import { providerRef } from '../domain/model-provider-ref.ts'
import { scoreAgentDetails } from '../domain/score-agents/detail.ts'
import { parseSkill } from '../domain/skills/parse.ts'
import { getSkill, listSkills, putSkill, removeSkill, skillFile } from '../domain/skills/store.ts'
import { HttpError } from '../errors.ts'
import type { Ingest } from '../hub/ingest.ts'
import { requestIdempotency } from './idempotency.ts'

/** All files of a skill, 1 MB, with what JSON adds to them. */
const BODY_LIMIT = 1_572_864
const Params = z.object({ name: TeamSkillNameSchema })
/** The files alone, without their limits: a file that is too large is then named instead of "bad request". */
const Files = z.object({ files: z.array(z.object({ path: z.string(), text: z.string() })) })

const notFound = (what: string) => new HttpError(404, 'not_found', `Couldn’t find that ${what}.`)
const badSkill = (text: string) => new HttpError(422, 'bad_request', text)

export interface SkillRouteDeps {
  db: ScoreDb
  ingest: Ingest
  clock?: (() => number) | undefined
}

/** Tells the team that what these agents can load changed. It asks no other engine, so none can make it fail. */
export async function publishSkillsOf(
  { db, ingest }: Pick<SkillRouteDeps, 'db' | 'ingest'>,
  agentIds: readonly string[],
): Promise<void> {
  const details = scoreAgentDetails(
    db.sqlite,
    (id) => providerRef(db.sqlite, id)?.label ?? null,
  ).filter(({ id }) => agentIds.includes(id))
  if (details.length) await reconcileAgents(ingest, details)
}

/** The team's skills (contract section 25). No password: a skill gives no right. */
export function registerSkillRoutes(app: FastifyInstance, deps: SkillRouteDeps): void {
  const { db, clock = Date.now } = deps
  const receipts = requestIdempotency(db, clock)
  const preHandler = [humanGuard(app.pairing), receipts.preHandler]
  const { onSend } = receipts
  const mutation = { preHandler, onSend }
  const save = { preHandler, onSend, bodyLimit: BODY_LIMIT }

  app.get('/api/skills', async () =>
    db.read((sqlite) => TeamSkillsResponseSchema.parse({ items: listSkills(sqlite) })),
  )

  app.get('/api/skills/:name/files', async (request) => {
    const { name } = Params.parse(request.params)
    const { path } = TeamSkillFileQuerySchema.parse(request.query)
    const file = db.read((sqlite) => skillFile(sqlite, name, path))
    if (!file) throw notFound('file')
    return TeamSkillFileSchema.parse(file)
  })

  app.put('/api/skills/:name', save, async (request) => {
    const { name } = Params.parse(request.params)
    const files = Files.safeParse(request.body)
    const skill = files.success ? parseSkill(files.data.files, name) : null
    if (skill?.ok === false) throw badSkill(skill.text)
    const { baseDigest } = PutTeamSkillRequestSchema.parse(request.body)
    if (skill?.name !== name)
      throw badSkill(`SKILL.md gives the name “${skill?.name}”. Save the skill under that name.`)
    return db.tx((sqlite) =>
      TeamSkillSchema.parse(putSkill(sqlite, skill, baseDigest, new Date(clock()).toISOString())),
    )
  })

  app.delete('/api/skills/:name', mutation, async (request) => {
    const { name } = Params.parse(request.params)
    const had = db.tx((sqlite) => {
      const skill = getSkill(sqlite, name)
      if (!skill || !removeSkill(sqlite, name)) throw notFound('skill')
      return skill.agents
    })
    await publishSkillsOf(deps, had)
    return TeamSkillRemovedSchema.parse({ name })
  })
}
