import {
  AgentIdSchema,
  APP_FACTS_MAX,
  AppMemoryCorrectedSchema,
  AppMemoryCorrectRequestSchema,
  AppMemoryFactSchema,
  AppMemoryForgetRequestSchema,
  AppMemorySchema,
  type AppMemory,
  type AppMemoryFact,
  type AppNotes,
  type MemoryItem,
} from '@score/contract'
import type { FastifyRequest } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { readAgent } from '../../domain/agents.ts'
import { memoryKeptBy } from '../../engines/engine-of.ts'
import { HttpError } from '../../errors.ts'
import { factOf, factsOf, hashOfFact, withFact } from '../../knowledge/memory/lines.ts'
import { ABOUT, foldPath, folderOfAgent, readerOf, SUMMARIES } from '../../knowledge/memory/places.ts' // prettier-ignore
import { originsOf, type FactOrigin } from '../../knowledge/memory/versions.ts'
import { dateOf, parseNote, parseNotePath } from '../../knowledge/note.ts'
import { asked, phoneIn, stillAllowed, type AppApiDeps, type NotesForPhones, type Part } from './context.ts' // prettier-ignore
import { finish, notesOf, orChanged } from './notes-acts.ts'
import { fitting, type NoteFile } from './notes-view.ts'
import { Sends } from './sends.ts'
import { shownChat } from './shown-chats.ts'

// What an agent remembers, on a phone (decision 238): line by line, to read, correct and forget. How it is read in chats, what an agent
// suggests, and the summaries of chats stay on the web.

const FACT_MAX = 2000
const ParamsSchema = z.object({ agentId: AgentIdSchema.max(64) })
const noFact = () => new HttpError(404, 'not_found', 'Couldn’t find that in its memory.')

/** The agent's own notes in the order it reads them: about its work, about the person, then the rest. */
function notesOfMemory(notes: NotesForPhones, sqlite: DatabaseSync, agentId: string) {
  const look = notes.memoryOf(sqlite, agentId)
  if (look === null) return null
  const place = (name: string) => [ABOUT.work, ABOUT.person].indexOf(name as never) >>> 0
  return look.files
    .filter(({ name }) => !name.startsWith(`${SUMMARIES}/`))
    .sort((a, b) => place(a.name) - place(b.name) || a.path.localeCompare(b.path))
}

/** How much each agent remembers, for the page of all notes. One whose memory can't be read right now is left out. */
export async function memoryCounts(deps: AppApiDeps): Promise<AppNotes['memory']> {
  const agents = await deps.agents()
  const notes = notesOf(deps)
  const counts = await Promise.all(
    agents.map(async ({ id: agentId }) => {
      if (deps.db.read((sqlite) => memoryKeptBy(sqlite, agentId)) === 'outside') {
        const all = await deps.outsideMemory(agentId).catch(() => null)
        return all && { agentId, count: all.length }
      }
      const mine = deps.db.read((sqlite) => notesOfMemory(notes, sqlite, agentId))
      if (mine === null) return null
      const facts = mine.flatMap(({ body }) => [...new Set(factsOf(body))])
      return { agentId, count: Math.min(facts.length, APP_FACTS_MAX) }
    }),
  )
  return counts.filter((one) => one !== null)
}

const wordsOf = ({ author, roomId }: FactOrigin): string =>
  author === 'you'
    ? 'You wrote this'
    : author === 'outside'
      ? 'Written outside of Score'
      : roomId === null
        ? 'Learned while it worked'
        : 'Learned from a chat'

/** What Hermes keeps, to read only. */
export const outsideFact = ({ id, text, source, at }: MemoryItem): AppMemoryFact => ({
  ...{ path: source || 'Hermes', line: id.slice(0, 64), text, etag: id.slice(0, 64) },
  from: { words: 'Kept by Hermes', at, chatId: null },
})

function factsIn(sqlite: DatabaseSync, file: NoteFile, changed: string): AppMemoryFact[] {
  const origins = originsOf(sqlite, file.path)
  return [...new Set(factsOf(file.raw))].map((text) => {
    const line = hashOfFact(text)
    const origin = origins.get(line) ?? { at: changed, author: 'outside' as const, roomId: null }
    return {
      ...{ path: file.path, line, text, etag: file.etag },
      from: {
        ...{ words: wordsOf(origin), at: new Date(origin.at).toISOString() },
        chatId: shownChat(sqlite, origin.roomId),
      },
    }
  })
}

export const memoryRoutes: Part = (app, deps) => {
  const { db } = deps
  const sends = new Sends(db)

  const agentIn = (request: FastifyRequest): string => {
    const { agentId } = asked(ParamsSchema, request.params)
    const isKnown = db.read(
      (sqlite) => readAgent(sqlite, agentId) !== null || folderOfAgent(sqlite, agentId) !== null,
    )
    if (!isKnown) throw new HttpError(404, 'not_found', 'Couldn’t find that agent.')
    return agentId
  }
  /** The note is this agent's, now and in the moment of the change. */
  const guardOf = (request: FastifyRequest, agentId: string, asWritten: string) => {
    const still = stillAllowed(request)
    const look = (sqlite: DatabaseSync) => {
      still(sqlite)
      if (memoryKeptBy(sqlite, agentId) === 'outside')
        throw new HttpError(409, 'only_in_score', 'Hermes keeps what this agent remembers. Change it on the web.') // prettier-ignore
      const path = parseNotePath(asWritten)
      if (readerOf(sqlite, path) !== agentId) throw noFact()
      if (foldPath(path.split('/')[2]!) === foldPath(SUMMARIES))
        throw new HttpError(409, 'read_only', 'The summaries of chats are changed on the web.')
    }
    return () => db.read(look)
  }

  app.get('/memory/:agentId', async (request) => {
    const agentId = agentIn(request)
    const kept = db.read((sqlite) => memoryKeptBy(sqlite, agentId))
    const answer = (rest: Omit<AppMemory, 'kept'>) =>
      AppMemorySchema.parse({ kept, ...rest, facts: fitting(AppMemoryFactSchema, rest.facts).slice(0, APP_FACTS_MAX) }) // prettier-ignore
    if (kept === 'outside') {
      const items = await deps.outsideMemory(agentId).catch(() => null)
      if (items === null) return answer({ state: 'away', facts: [], git: 'no' })
      return answer({ state: 'ready', facts: items.map(outsideFact), git: 'no' })
    }
    const notes = deps.notes
    const mine = notes && db.read((sqlite) => notesOfMemory(notes, sqlite, agentId))
    if (!notes || !mine) return answer({ state: 'away', facts: [], git: 'maybe' })
    const files: { file: NoteFile; changed: string }[] = []
    for (const { path, mtimeMs } of mine) {
      // One that is forgotten this very moment is left out.
      const file = await notes.noteFile(path).catch(() => null)
      if (file) files.push({ file, changed: dateOf(mtimeMs) })
    }
    const git = await notes.memoryInGit(files.map(({ file }) => file))
    return db.read((sqlite) =>
      answer({
        state: 'ready',
        facts: files.flatMap(({ file, changed }) => factsIn(sqlite, file, changed)),
        git,
      }),
    )
  })

  app.post('/memory/:agentId/correct', async (request, reply) => {
    const { key, path, line, etag, text } = asked(AppMemoryCorrectRequestSchema, request.body)
    const agentId = agentIn(request)
    const assertStill = guardOf(request, agentId, path)
    assertStill()
    const words = factOf(text)
    if (words === '') throw new HttpError(400, 'bad_request', 'A memory needs a text.')
    if (Array.from(words).length > FACT_MAX)
      throw new HttpError(400, 'bad_request', `One memory can have at most ${FACT_MAX} signs.`)
    const body = { agentId, path, line, etag, text }
    return orChanged(reply, async () => {
      const sent = await sends.once(
        { phoneId: phoneIn(request).id, key, body },
        async (_id, keep) => {
          const notes = notesOf(deps)
          const file = await notes.noteFile(path)
          if (file.etag !== etag)
            throw new HttpError(412, 'precondition_failed', '', { etag: file.etag })
          const next = corrected(file, line, words)
          const writer = { writer: `phone:${phoneIn(request).id}` }
          const saved = await notes.writeNote(
            path,
            { body: next, etag },
            'you',
            false,
            assertStill,
            writer,
          )
          finish(deps, request, { act: 'fact_correct', agent: agentId }, (sqlite, now) =>
            keep(sqlite, saved.etag, now),
          )
          return { id: saved.etag }
        },
      )
      return AppMemoryCorrectedSchema.parse({ etag: sent.id })
    })
  })

  app.post('/memory/:agentId/forget', async (request, reply) => {
    const { key, path, line } = asked(AppMemoryForgetRequestSchema, request.body)
    const agentId = agentIn(request)
    const assertStill = guardOf(request, agentId, path)
    assertStill()
    const body = { agentId, path, line }
    await sends.once({ phoneId: phoneIn(request).id, key, body }, async (_id, keep) => {
      const wasThere = await notesOf(deps)
        .forgetFact(path, line, { assertStill })
        .catch((error: unknown) => {
          // The whole note is gone, and this with it.
          if (error instanceof HttpError && error.status === 404) return false
          throw error
        })
      finish(
        ...[deps, request, wasThere ? { act: 'fact_forget' as const, agent: agentId } : null],
        (sqlite, now) => keep(sqlite, 'forgotten', now),
      )
      return { id: 'forgotten' }
    })
    return reply.code(204).send()
  })
}

/** The body of the note with other words in this one line. */
function corrected(file: NoteFile, line: string, words: string): string {
  const before = factsOf(file.raw)
  if (!before.some((fact) => hashOfFact(fact) === line)) throw noFact()
  const next = withFact(file.raw, line, words)
  const wanted = before.map((fact) => (hashOfFact(fact) === line ? words : fact))
  const { prefix, body } = parseNote(next)
  const isOneLine =
    file.clean &&
    prefix === parseNote(file.raw).prefix &&
    JSON.stringify(factsOf(next)) === JSON.stringify(wanted)
  if (!isOneLine)
    throw new HttpError(422, 'not_possible', 'This can’t be corrected on a phone. Do it on the web.') // prettier-ignore
  return body
}
