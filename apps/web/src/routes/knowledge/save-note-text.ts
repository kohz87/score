import { conflictOf, fetchNote, saveNote } from './knowledge-queries.ts'

/**
 * Saves the text of a note over `saved`, the text this editor last had from the server. When only the properties changed
 * meanwhile (a tag, by a person or an agent) the text is still the same, so nobody's words are lost: it is saved over the
 * note as it is now. Any other change stays a conflict for the person to decide.
 */
export async function saveNoteText({
  path,
  body,
  etag,
  saved,
}: {
  path: string
  body: string
  etag: string | null
  saved: string
}) {
  try {
    return await saveNote({ path, body, etag })
  } catch (error) {
    if (!conflictOf(error)?.etag) throw error
    const now = await fetchNote(path).catch(() => null)
    if (now?.body !== saved) throw error
    return saveNote({ path, body, etag: now.etag })
  }
}
