import type { PressSuggestionRequest, SuggestedAction } from '@score/contract'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from '../../db/index.ts'
import { assertTakesTasks } from '../../engines/own-work.ts'
import { HttpError } from '../../errors.ts'
import type { postMessage } from '../../http/rooms/post-message.ts'
import type { Ingest } from '../../hub/ingest.ts'
import { etagOf, hashContent } from '../../knowledge/note.ts'
import type { KnowledgeVault } from '../../knowledge/vault.ts'
import { markStrangers, type StrangerWords } from '../connector-sign-in/strangers.ts'
import { homeChanged, mainAgent } from '../main-agent/main.ts'
import { createTask } from '../score-tasks/store.ts'
import { taskLink } from './links.ts'
import { beginNote, endSuggestion, needAction, needOpen } from './suggestions.ts'

// What a press on a suggestion does (RT.U5-1, step C): what the button says, with the text that was stored, once. It is the
// person's own act. Words from outside stay marked where it lands, so nobody there takes them for the person's.

export interface PressDeps {
  db: ScoreDb
  ingest: Pick<Ingest, 'submit'>
  /** Writes a message of the person in a chat, as its box does. */
  post(this: void, ...args: Parameters<typeof postMessage> extends [unknown, ...infer Rest] ? Rest : never): Promise<unknown> // prettier-ignore
  vault: Pick<KnowledgeVault, 'writeNote'> | undefined
  clock: () => number
}

const NAMES_MOST = 50

export function createPresses({ db, ingest, post, vault, clock }: PressDeps) {
  // Between a press and its end: a note and a message aren't written in one step with it.
  const pressed = new Set<string>()
  const me = (sqlite: DatabaseSync) => mainAgent(sqlite)?.agentId ?? null
  /** Read again in each write: anything may have ended meanwhile. */
  const need = (sqlite: DatabaseSync, id: string, seen: string | undefined, now: string) => {
    const row = needOpen(sqlite, me(sqlite), id, now)
    return { action: needAction(sqlite, row, seen), outside: row.outside, begun: row.link }
  }
  const mark = (sqlite: DatabaseSync, outside: boolean, into: StrangerWords) => {
    if (outside) markStrangers(sqlite, into)
  }
  const write = (
    apply: (
      sqlite: DatabaseSync,
      now: string,
    ) => Parameters<Ingest['submit']>[0] extends { apply(context: never): infer D } ? D : never,
  ) =>
    // prettier-ignore
    ingest.submit({
      source: 'looking',
      identity: randomUUID(),
      apply: ({ sqlite, now }) => apply(sqlite, now),
    })

  const task = async (id: string, seen: string | undefined): Promise<string> => {
    let link = ''
    await write((sqlite, now) => {
      const { action, outside } = need(sqlite, id, seen, now)
      if (action.do !== 'give' && action.do !== 'task')
        throw new Error('Another kind of suggestion')
      const assignee = action.do === 'give' ? action.agentId : undefined
      if (assignee !== undefined) assertTakesTasks(sqlite, assignee)
      const { task: made, drafts } = createTask(
        sqlite,
        {
          ...{ title: action.title, body: action.text, assignee },
          ...{ createdBy: 'you', origin: 'person', wanted: assignee !== undefined },
        },
        now,
      )
      mark(sqlite, outside, { kind: 'task', id: made.id })
      link = taskLink(made.id)
      endSuggestion(sqlite, id, 'done', link, now)
      return [...drafts, homeChanged(sqlite)]
    })
    return link
  }

  const note = async (id: string, seen: string | undefined): Promise<string> => {
    if (!vault) throw new HttpError(501, 'unsupported', 'Notes aren’t available here.')
    const wanted = db.read((sqlite) => need(sqlite, id, seen, new Date(clock()).toISOString()))
    if (wanted.action.do !== 'note') throw new Error('Another kind of suggestion')
    const { path: first, text } = wanted.action
    const there = (path: string) =>
      db.sqlite.prepare('SELECT 1 FROM knowledge_notes WHERE path = ?').get(path) !== undefined
    const still = () => db.read((sqlite) => need(sqlite, id, seen, new Date(clock()).toISOString()))
    const end = async (path: string) => {
      const link = `/b/knowledge?note=${encodeURIComponent(path)}`
      await write((sqlite, now) => {
        mark(sqlite, wanted.outside, { kind: 'note', id: path })
        endSuggestion(sqlite, id, 'done', link, now)
        return [homeChanged(sqlite)]
      })
      return link
    }
    // An earlier press was cut off after it wrote: with that very text under that name it is the same note.
    if (wanted.begun !== null) {
      try {
        await vault.writeNote(wanted.begun, { body: text, etag: etagOf(hashContent(text)) }, 'you', false, still) // prettier-ignore
        return await end(wanted.begun)
      } catch (error) {
        if (!(error instanceof HttpError) || error.code !== 'precondition_failed') throw error
      }
    }
    for (let n = 1; n <= NAMES_MOST; n += 1) {
      const path = n === 1 ? first : first.replace(/\.md$/, ` ${n}.md`)
      if (there(path)) continue
      // Before the note is there, so that nobody can read it without the mark.
      db.tx((sqlite) => {
        mark(sqlite, wanted.outside, { kind: 'note', id: path })
        beginNote(sqlite, id, path)
      })
      try {
        await vault.writeNote(path, { body: text, etag: null }, 'you', false, still)
      } catch (error) {
        // Refused before anything was written. After any other error the file may be there.
        if (error instanceof HttpError && !there(path))
          db.tx((sqlite) => {
            sqlite.prepare("DELETE FROM outside_words WHERE kind = 'note' AND id = ?").run(path)
            beginNote(sqlite, id, null)
          })
        if (error instanceof HttpError && error.code === 'exists') continue
        throw error
      }
      return end(path)
    }
    throw new HttpError(409, 'exists', 'There are many notes with that name. Move some first.')
  }

  const answer = async (
    id: string,
    seen: string | undefined,
    action: Extract<SuggestedAction, { do: 'answer' }>,
  ): Promise<string> => {
    // prettier-ignore
    const link = `/b?room=${encodeURIComponent(action.roomId)}`
    await post(
      action.roomId,
      { text: action.text },
      {
        // The main agent's words: the person only pressed.
        typed: null,
        also(sqlite, message, now) {
          const { outside } = need(sqlite, id, seen, now)
          if (outside && message.jobId) mark(sqlite, true, { kind: 'job', id: message.jobId })
          endSuggestion(sqlite, id, 'done', link, now)
        },
      },
    )
    await write((sqlite) => [homeChanged(sqlite)])
    return link
  }

  return async (id: string, request: PressSuggestionRequest) => {
    if (request.do === 'not_now') {
      await write((sqlite, now) => {
        needOpen(sqlite, me(sqlite), id, now)
        endSuggestion(sqlite, id, 'not_now', null, now)
        return [homeChanged(sqlite)]
      })
      return { id, link: null }
    }
    if (pressed.has(id)) throw new HttpError(409, 'conflict', 'This is being done already.')
    pressed.add(id)
    try {
      const { seen } = request
      const { action } = db.read((sqlite) =>
        need(sqlite, id, seen, new Date(clock()).toISOString()),
      )
      const link =
        action.do === 'note'
          ? await note(id, seen)
          : action.do === 'answer'
            ? await answer(id, seen, action)
            : await task(id, seen)
      return { id, link }
    } finally {
      pressed.delete(id)
    }
  }
}
