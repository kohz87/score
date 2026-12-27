import { APP_NOTE_MAX, APP_PICTURE_SIGN, type AppNote, type AppNoteChange } from '@score/contract'
import { HttpError } from '../../errors.ts'
import { allNoteImages, type AnyImage } from '../../knowledge/note-images.ts'
import { parseNote } from '../../knowledge/note.ts'

// The text of a note as a phone has it (decision 238): without the properties, and with one sign for each embedded picture. What the
// phone sends are changes of that text. Here they become changes of the file, and nothing beside them is written anew.

export interface ShownText {
  text: string
  images: readonly (AnyImage & { at: number })[]
}
export function shownText(body: string): ShownText {
  let text = ''
  let from = 0
  const images = allNoteImages(body).map((image) => {
    text += body.slice(from, image.start)
    const at = text.length
    text += APP_PICTURE_SIGN
    from = image.end
    return { ...image, at }
  })
  return { text: text + body.slice(from), images }
}

/** The beginning of a text that is too long, never half of a sign. */
export const cutText = (text: string): string =>
  text.length <= APP_NOTE_MAX ? text : text.slice(0, APP_NOTE_MAX).replace(/[\uD800-\uDBFF]$/, '')

export const picturesOf = (shown: ShownText, length: number): AppNote['pictures'] =>
  shown.images.flatMap(({ at, alt, type, bytes }, n) =>
    at < length ? [{ at, n, alt, type, bytes }] : [],
  )

const cannot = (message: string) => new HttpError(422, 'not_possible', message)
export const LIKE_PROPERTIES =
  'Score would read the lines between the --- at the start as this note’s properties. Write something above them.'

/** A new text that nobody takes for properties. */
export function assertNoProperties(text: string): void {
  if (parseNote(text).prefix !== '') throw cannot(LIKE_PROPERTIES)
}

export type TextChange = Pick<AppNoteChange, 'from' | 'to' | 'insert'> & {
  /** The picture in Markdown that comes with it. */
  image?: string | undefined
}

/**
 * The body after these changes, which stand in order and don't overlap. All of it that they don't name keeps every byte. Refused: what
 * the next reader would take for something else than the phone showed, a picture or the properties.
 */
export function withChanges(raw: string, changes: readonly TextChange[]): string {
  const { prefix, body } = parseNote(raw)
  const { text, images } = shownText(body)
  let [next, wanted, from, rawFrom, passed] = ['', '', 0, 0, 0]
  const ats: number[] = []
  /** Where a place of the shown text is in the body: behind a picture only when it is behind its sign. */
  const rawAt = (place: number): number => {
    while (passed < images.length && images[passed]!.at < place) passed += 1
    const last = images[passed - 1]
    return last ? last.end + (place - last.at - 1) : place
  }
  const keep = (to: number) => {
    const first = passed
    const rawTo = rawAt(to)
    for (const { at } of images.slice(first, passed)) ats.push(wanted.length + at - from)
    next += body.slice(rawFrom, rawTo)
    wanted += text.slice(from, to)
  }
  for (const { from: start, to, insert, image } of changes) {
    if (start < from || to < start || to > text.length)
      throw new HttpError(400, 'bad_request', 'Score couldn’t read that.')
    keep(start)
    const parts = image === undefined ? [insert] : [...insert.split(APP_PICTURE_SIGN), '']
    next += parts[0]!
    wanted += parts[0]!
    if (image !== undefined) {
      ats.push(wanted.length)
      next += image + parts[1]!
      wanted += APP_PICTURE_SIGN + parts[1]!
    }
    from = to
    rawFrom = rawAt(to)
  }
  keep(text.length)
  if (!wanted.isWellFormed()) throw new HttpError(400, 'bad_request', 'Score couldn’t read that.')
  if (wanted.length > APP_NOTE_MAX)
    throw new HttpError(413, 'too_long', 'This note would get too long for a phone. Write the rest on the web, or in another note.') // prettier-ignore
  // Properties that end with the file, and now something stands below them.
  const isApart = prefix === '' || prefix.endsWith('\n') || next === ''
  const gap = isApart ? '' : prefix.includes('\r\n') ? '\r\n' : '\n'
  const read = parseNote(prefix + gap + next)
  if (read.body !== next) throw cannot(LIKE_PROPERTIES)
  const shown = shownText(read.body)
  const isAsShown =
    shown.text === wanted &&
    shown.images.length === ats.length &&
    shown.images.every(({ at }, n) => at === ats[n])
  if (!isAsShown)
    throw cannot('Score would read this text as a picture, or as a part of the one behind it. Put pictures in with the photo button.') // prettier-ignore
  return gap + next
}
