import {
  APP_NOTE_MAX,
  AppNoteBringBackRequestSchema,
  AppNoteBroughtBackSchema,
  AppNoteDeletedSchema,
  AppNoteDeleteRequestSchema,
  AppNoteMadeSchema,
  AppNoteMovedSchema,
  AppNoteMoveRequestSchema,
  AppNoteNewRequestSchema,
  AppNoteRestoredSchema,
  AppNoteRestoreRequestSchema,
  AppNoteSavedSchema,
  AppNoteSaveRequestSchema,
  AppNoteTaggedSchema,
  AppNoteTagRequestSchema,
  KNOWLEDGE_IMAGE_MAX_BYTES,
  KNOWLEDGE_IMAGE_TYPES,
  KNOWLEDGE_NOTE_MAX_BYTES,
  type AppNoteChange,
} from '@score/contract'
import type { FastifyRequest } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { setTimeout as wait } from 'node:timers/promises'
import { HttpError } from '../../errors.ts'
import { foldPath, isMemory, isUnderMemory } from '../../knowledge/memory/places.ts'
import { writtenImage } from '../../knowledge/note-images.ts'
import { parseNote, parseNotePath } from '../../knowledge/note.ts'
import { readRights } from '../../knowledge/rights.ts'
import { broughtFiles } from '../store.ts'
import { asked, phoneIn, stillAllowed, type AppApiDeps, type NotesForPhones, type Part } from './context.ts' // prettier-ignore
import { finish, notesOf, orChanged } from './notes-acts.ts'
import { whyReadOnly, type NoteFile } from './notes-view.ts'
import { assertNoProperties, shownText, withChanges, type TextChange } from './note-text.ts'
import { Sends, type Begun } from './sends.ts'

// Writing notes from a phone (decision 238), through the vault's own functions. Whether the phone is still linked, and the etag, are
// looked at under the vault's lock right before the file changes, so nothing can come between.

/** 64,000 signs as JSON, however they are written, with 500 changes around them. */
const BODY_MAX = 512 * 1024
const writerOf = (request: FastifyRequest) => ({ writer: `phone:${phoneIn(request).id}` })
const readOnly = (message: string) => new HttpError(409, 'read_only', message)
const READ_ONLY = {
  memory: 'An agent remembers this. Correct or forget it there.',
  coding: 'This file isn’t written in UTF-8, so a phone could spoil it. Change it on the web.',
  long: 'This note is too long to write in on a phone. Change it on the web.',
} as const

/** A save wakes the search index, so each phone has one a second: the next one waits its turn, and more than two are too many. */
const SAVE_EVERY_MS = 1000
export class Pace {
  readonly #next = new Map<string, number>()
  constructor(
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<unknown> = wait,
  ) {}
  async turn(phoneId: string): Promise<void> {
    const now = this.now()
    const at = Math.max(now, Math.min(this.#next.get(phoneId) ?? 0, now + 3 * SAVE_EVERY_MS))
    if (at - now > 2 * SAVE_EVERY_MS)
      throw new HttpError(429, 'busy', 'That was too much at once. Try again in a moment.')
    this.#next.set(phoneId, at + SAVE_EVERY_MS)
    if (at > now) await this.sleep(at - now)
  }
}

/** The title as the name of a file, without what a file system or a link would take for something else. */
export function fileNameFor(title: string): string {
  const clean = title
    .toWellFormed()
    .normalize('NFC')
    .replace(/[\\/:*?"<>|#^[\]\p{Cc}\u2028\u2029]/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+/, '')
  const signs = Array.from(clean).slice(0, 100)
  while (Buffer.byteLength(signs.join('')) > 200) signs.pop()
  return (
    signs
      .join('')
      .replace(/(?:\.md)+$/i, '')
      .replace(/[. ]+$/, '') || 'Untitled'
  )
}

/** The pictures of these changes, as the web's editor would write them down. */
function withPictures(
  { db, media }: AppApiDeps,
  phoneId: string,
  changes: readonly AppNoteChange[],
): TextChange[] {
  return changes.map(({ from, to, insert, picture }) => {
    if (picture === undefined) return { from, to, insert }
    const [brought] = db.read((sqlite) => broughtFiles(sqlite, phoneId, [picture]))
    const kept = media.read(picture)
    if (!kept) throw new HttpError(400, 'bad_request', 'Couldn’t find that file.')
    const { bytes, contentType } = kept
    if (!(KNOWLEDGE_IMAGE_TYPES as readonly string[]).includes(contentType))
      throw new HttpError(415, 'unsupported_type', 'Only PNG, JPEG, GIF and WebP pictures can stand in a note.') // prettier-ignore
    if (bytes.length > KNOWLEDGE_IMAGE_MAX_BYTES)
      throw new HttpError(413, 'payload_too_large', 'That picture is too large to keep in a note (1.5 MB at most).') // prettier-ignore
    return { from, to, insert, image: writtenImage(brought!.name, contentType, bytes) }
  })
}

/** An answer that says beside its value whether agents can't read the note any more: kept as one text, for the same key again. */
const kept = (value: string, nowHidden: boolean) => `${nowHidden ? 'hidden' : 'as-it-was'} ${value}`
const readKept = (text: string) => {
  const at = text.indexOf(' ')
  return { value: text.slice(at + 1), nowHidden: text.slice(0, at) === 'hidden' }
}

const isThere = (notes: NotesForPhones, path: string): Promise<boolean> =>
  notes.noteFile(path).then(
    () => true,
    () => false,
  )

export const noteWriteRoutes: Part = (app, deps) => {
  const { db } = deps
  const sends = new Sends(db)
  const pace = new Pace()

  /** Asked at the start, and by the vault right before it writes. What agents remember has its own page. */
  const guardOf = (request: FastifyRequest, ...paths: string[]) => {
    const still = stillAllowed(request)
    const look = (sqlite: DatabaseSync) => {
      still(sqlite)
      if (paths.some((path) => isMemory(sqlite, path))) throw readOnly(READ_ONLY.memory)
    }
    return () => db.read(look)
  }
  const assertWritable = (file: NoteFile, length = 0) => {
    const why = db.read((sqlite) => whyReadOnly(sqlite, file, length, APP_NOTE_MAX))
    if (why !== null) throw readOnly(READ_ONLY[why])
  }
  const isOpen = (path: string) => db.read((sqlite) => readRights(sqlite).of(path)) !== 'none'
  /** What stands in `phone_begun`: the place, and whether agents could read the text before. After a stop only that knows it. */
  const placeOf = (path: string, wasOpen: boolean) => `${wasOpen ? 'open' : 'closed'} ${path}`
  const readPlace = ({ place, at }: NonNullable<Begun['before']>) => {
    const path = place.slice(place.indexOf(' ') + 1)
    return { path, at, nowHidden: place.startsWith('open ') && !isOpen(path) }
  }
  /** Sent again with the same key it has the same answer. */
  const once = (
    request: FastifyRequest,
    { key, ...body }: { key: string },
    make: Parameters<Sends['once']>[1],
  ) => sends.once({ phoneId: phoneIn(request).id, key, body: [request.url, body] }, make)

  app.post('/notes/save', { bodyLimit: BODY_MAX }, async (request, reply) => {
    const { etag, changes, ...at } = asked(AppNoteSaveRequestSchema, request.body)
    const path = parseNotePath(at.path)
    const assertStill = guardOf(request, path)
    assertStill()
    await pace.turn(phoneIn(request).id)
    return orChanged(reply, async () => {
      const notes = notesOf(deps)
      const file = await notes.noteFile(path)
      if (file.etag !== etag)
        throw new HttpError(412, 'precondition_failed', '', { etag: file.etag })
      assertWritable(file, shownText(parseNote(file.raw).body).text.length)
      const body = withChanges(file.raw, withPictures(deps, phoneIn(request).id, changes))
      if (Buffer.byteLength(body) > KNOWLEDGE_NOTE_MAX_BYTES)
        throw new HttpError(413, 'payload_too_large', 'Adding this would make the note larger than 8 MB. Remove a picture first.') // prettier-ignore
      const saved = await notes.writeNote(path, { body, etag }, 'you', false, assertStill, writerOf(request)) // prettier-ignore
      if (saved.etag !== etag) finish(deps, request, { act: 'note_save', path })
      return AppNoteSavedSchema.parse({ etag: saved.etag, history: saved.history })
    })
  })

  app.post('/notes', { bodyLimit: BODY_MAX }, async (request) => {
    const all = asked(AppNoteNewRequestSchema, request.body)
    const { folder, title, text, from } = all
    const name = fileNameFor(title)
    const pathOf = (n: number) =>
      parseNotePath(`${folder === '' ? '' : `${folder}/`}${name}${n === 1 ? '' : ` ${n}`}.md`)
    if (isUnderMemory(pathOf(1))) throw readOnly('Score keeps this folder for what agents remember. Choose another one.') // prettier-ignore
    if (!text.isWellFormed()) throw new HttpError(400, 'bad_request', 'Score couldn’t read that.')
    assertNoProperties(text)
    const assertStill = guardOf(request, pathOf(1))
    assertStill()
    const { id } = await once(request, all, async (_id, keep, begun) => {
      const notes = notesOf(deps)
      const made = (path: string, nowHidden: boolean) => {
        const id = kept(path, nowHidden)
        finish(deps, request, { act: 'note_new', path }, (sqlite, now) => keep(sqlite, id, now))
        return { id }
      }
      // Score stopped after the file: it is the note of this key, also when somebody changed it since.
      const before = begun.before && readPlace(begun.before)
      if (before && (await notes.wasWritten(before.path, text, before.at)))
        return made(before.path, before.nowHidden)
      const wasOpen = from === undefined || isOpen(from)
      const { notes: there } = await notes.tree()
      const taken = new Set(there.map(({ path }) => foldPath(path)))
      const by = { ...writerOf(request), textFrom: from }
      for (let n = 1; ; n += 1) {
        const path = pathOf(n)
        if (taken.has(foldPath(path))) continue
        begun.begin(placeOf(path, wasOpen))
        let nowHidden
        try {
          ;({ nowHidden } = await notes.writeNote(path, { body: text, etag: null }, 'you', false, assertStill, by)) // prettier-ignore
        } catch (error) {
          // Somebody made one of this name a moment ago.
          if (error instanceof HttpError && error.code === 'exists' && n < 1000) continue
          throw error
        }
        return made(path, nowHidden)
      }
    })
    const { value, nowHidden } = readKept(id)
    return AppNoteMadeSchema.parse({ id: value, nowHidden })
  })

  app.post('/notes/tag', async (request, reply) => {
    const { add, remove, ...at } = asked(AppNoteTagRequestSchema, request.body)
    const path = parseNotePath(at.path)
    const assertStill = guardOf(request, path)
    assertStill()
    return orChanged(reply, async () => {
      const notes = notesOf(deps)
      const before = await notes.noteFile(path)
      assertWritable(before)
      const { etag, tags } = await notes.tagNote(path, { add, remove }, 'you', assertStill, writerOf(request)) // prettier-ignore
      if (etag !== before.etag) finish(deps, request, { act: 'note_tag', path })
      return AppNoteTaggedSchema.parse({ etag, tags })
    })
  })

  app.post('/notes/move', async (request, reply) => {
    const all = asked(AppNoteMoveRequestSchema, request.body)
    const [path, to] = [parseNotePath(all.path), parseNotePath(all.to)]
    const { etag } = all
    if (isUnderMemory(to) && !isUnderMemory(path))
      throw readOnly('Score keeps this folder for what agents remember. Choose another one.')
    const assertStill = guardOf(request, path, to)
    assertStill()
    return orChanged(reply, async () => {
      const { id } = await once(request, all, async (_id, keep, begun) => {
        const notes = notesOf(deps)
        // Score stopped after the file moved.
        const before = begun.before && readPlace(begun.before)
        let done = before && (await notes.wasMoved([path, to], etag, before.at)) ? before : null
        if (!done) {
          begun.begin(placeOf(to, isOpen(path)))
          done = { ...(await notes.moveNote(path, to, true, 'you', { etag, assertStill })), at: '' }
        }
        // Links in it to itself were written anew.
        const id = kept((await notes.noteFile(to)).etag, done.nowHidden)
        finish(deps, request, { act: 'note_move', path: to }, (sqlite, at) => keep(sqlite, id, at))
        return { id }
      })
      const { value, nowHidden } = readKept(id)
      return AppNoteMovedSchema.parse({ path: to, etag: value, nowHidden })
    })
  })

  app.post('/notes/delete', async (request, reply) => {
    const all = asked(AppNoteDeleteRequestSchema, request.body)
    const path = parseNotePath(all.path)
    const assertStill = guardOf(request, path)
    assertStill()
    return orChanged(reply, async () => {
      const { id } = await once(request, all, async (_id, keep, begun) => {
        const notes = notesOf(deps)
        const guard = { etag: all.etag, assertStill, mustBeKept: true }
        // Score stopped after the file was gone: Git says where it is.
        const { before } = begun
        const gone = before === null || (await isThere(notes, path)) ? [] : await notes.deletedNotes() // prettier-ignore
        // Not one that went from there earlier. Git's times are whole seconds.
        const isIt = (note: { path: string; at: string }) =>
          note.path === path && Date.parse(note.at) >= Math.floor(Date.parse(before!.at) / 1000) * 1000 // prettier-ignore
        begun.begin(path)
        const commit = gone.find(isIt)?.commit ?? (await notes.deleteNote(path, 'you', guard))!
        finish(deps, request, { act: 'note_delete', path }, (sqlite, now) =>
          keep(sqlite, commit, now),
        )
        return { id: commit }
      })
      return AppNoteDeletedSchema.parse({ commit: id })
    })
  })

  app.post('/notes/bring-back', async (request) => {
    const all = asked(AppNoteBringBackRequestSchema, request.body)
    const path = parseNotePath(all.path)
    const assertStill = guardOf(request, path)
    assertStill()
    const { id } = await once(request, all, async (_id, keep, begun) => {
      const notes = notesOf(deps)
      const before = begun.before && readPlace(begun.before)
      const isDone =
        before !== null &&
        (await isThere(notes, path)) &&
        (await notes.wasBroughtBack(path, all.commit, before.at))
      if (!isDone) begun.begin(placeOf(path, isOpen(path)))
      const { etag, nowHidden } = isDone
        ? { etag: (await notes.noteFile(path)).etag, nowHidden: before.nowHidden }
        : await notes.bringBack(path, all.commit, 'you', { assertStill })
      const id = kept(etag, nowHidden)
      finish(deps, request, { act: 'note_back', path }, (sqlite, now) => keep(sqlite, id, now))
      return { id }
    })
    const { value, nowHidden } = readKept(id)
    return AppNoteBroughtBackSchema.parse({ path, etag: value, nowHidden })
  })

  app.post('/notes/restore', async (request, reply) => {
    const all = asked(AppNoteRestoreRequestSchema, request.body)
    const path = parseNotePath(all.path)
    const { commit, etag } = all
    const assertStill = guardOf(request, path)
    assertStill()
    return orChanged(reply, async () => {
      const { id } = await once(request, all, async (_id, keep) => {
        const notes = notesOf(deps)
        assertWritable(await notes.noteFile(path))
        const back = await notes.restoreNote(path, commit, 'you', { etag, assertStill })
        const id = kept(back.etag, back.nowHidden)
        finish(deps, request, { act: 'note_restore', path }, (sqlite, at) => keep(sqlite, id, at))
        return { id }
      })
      const { value, nowHidden } = readKept(id)
      return AppNoteRestoredSchema.parse({ etag: value, nowHidden })
    })
  })
}
