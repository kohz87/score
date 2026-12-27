import {
  APP_NOTE_MAX,
  APP_NOTES_FOUND,
  AppNotePictureQuerySchema,
  AppNoteQuerySchema,
  AppNoteSearchQuerySchema,
  AppNotesDeletedSchema,
  AppNoteVersionQuerySchema,
  AppNoteVersionSchema,
} from '@score/contract'
import { HttpError } from '../../errors.ts'
import { allNoteImages, imageBytes } from '../../knowledge/note-images.ts'
import { parseNote } from '../../knowledge/note.ts'
import { asked, stillAllowed, type NotesForPhones, type Part } from './context.ts'
import { memoryCounts } from './memory.ts'
import { notesOf, sendChanged } from './notes-acts.ts'
import { cutText, shownText } from './note-text.ts'
import {
  fitting,
  notesView,
  noteView,
  searchView,
  versionsView,
  type NoteFile,
} from './notes-view.ts'

// Knowledge on a phone, to read (decision 238). It sees what the person sees on the web, also what no agent may read.

/** Somebody may write between the two looks. */
const LOOKS = 4
async function readBoth(notes: NotesForPhones, path: string) {
  for (let n = 0; n < LOOKS; n += 1) {
    const file = await notes.noteFile(path)
    const note = await notes.readNote(path)
    if (file.etag === note.etag) return { file, note }
  }
  throw new HttpError(503, 'busy', 'This note is being written right now. Try again in a moment.')
}

/** A picture is asked for by its place, and only of the very text that the phone has. */
const pictureOf = (file: NoteFile, n: number): { bytes: Buffer; type: string } => {
  const image = allNoteImages(parseNote(file.raw).body)[n]
  const bytes = image && imageBytes(image)
  if (!bytes) throw new HttpError(404, 'not_found', 'Couldn’t find that picture.')
  return { bytes, type: image.type }
}

export const noteRoutes: Part = (app, deps) => {
  const { db } = deps

  app.get('/notes', async () => {
    const tree = await notesOf(deps).tree()
    const memory = await memoryCounts(deps)
    return db.read((sqlite) => notesView(sqlite, tree, memory))
  })

  app.get('/notes/search', async (request) => {
    const { q } = asked(AppNoteSearchQuerySchema, request.query)
    return searchView(notesOf(deps).searchNotes(q, APP_NOTES_FOUND))
  })

  app.get('/notes/one', async (request) => {
    const { path } = asked(AppNoteQuerySchema, request.query)
    const notes = notesOf(deps)
    const { file, note } = await readBoth(notes, path)
    const linkedFrom = await notes.linkedFrom(path)
    return db.read((sqlite) => noteView(sqlite, note, file, linkedFrom, APP_NOTE_MAX))
  })

  app.get('/notes/picture', async (request, reply) => {
    const { path, etag, n } = asked(AppNotePictureQuerySchema, request.query)
    const file = await notesOf(deps).noteFile(path)
    if (file.etag !== etag) return sendChanged(reply, file.etag)
    const { bytes, type } = pictureOf(file, n)
    // The phone may have been removed while the note was read.
    db.read(stillAllowed(request))
    return reply
      .header('content-type', type)
      .header('content-disposition', `attachment; filename="picture.${type.slice(6)}"`)
      .send(bytes)
  })

  app.get('/notes/deleted', async () =>
    AppNotesDeletedSchema.parse({
      items: fitting(
        AppNotesDeletedSchema.shape.items.element,
        (await notesOf(deps).deletedNotes()).map(({ path, title, at, commit }) => ({
          ...{ path, title, at, commit },
        })),
      ),
    }),
  )

  app.get('/notes/versions', async (request) => {
    const { path } = asked(AppNoteQuerySchema, request.query)
    const notes = notesOf(deps)
    await notes.noteFile(path)
    const items = await notes.history(path)
    return db.read((sqlite) => versionsView(sqlite, items))
  })

  app.get('/notes/version', async (request) => {
    const { path, commit } = asked(AppNoteVersionQuerySchema, request.query)
    const { body } = await notesOf(deps).version(path, commit)
    return AppNoteVersionSchema.parse({ text: cutText(shownText(body).text) })
  })
}
