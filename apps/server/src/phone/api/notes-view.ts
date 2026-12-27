import {
  APP_NOTES_FOUND,
  APP_NOTES_MAX,
  AppNoteQuerySchema,
  AppNoteSchema,
  AppNoteSearchSchema,
  AppNotesSchema,
  AppNoteVersionsSchema,
  type AppNote,
  type AppNotes,
  type AppNoteSearch,
  type AppNoteVersions,
  type KnowledgeAuthor,
  type KnowledgeCommit,
  type KnowledgeNote,
  type KnowledgeTree,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import type { z } from 'zod'
import { mainAgent } from '../../domain/main-agent/main.ts'
import { nameOf } from '../../domain/plain-names.ts'
import { foldPath, MEMORY, memoryFolders } from '../../knowledge/memory/places.ts'
import { dateOf, noteTitle } from '../../knowledge/note.ts'
import { readAgentAccess, readRights } from '../../knowledge/rights.ts'
import type { NotesForPhones } from './context.ts'
import { cutText, picturesOf, shownText } from './note-text.ts'

// How notes look on a phone (decision 238): each field is named here, and nothing else of a note leaves.

export type NoteFile = Awaited<ReturnType<NotesForPhones['noteFile']>>
type LinkedFrom = Awaited<ReturnType<NotesForPhones['linkedFrom']>>[number]

/** What this shape allows. One odd row, a path of 2,000 signs say, is left out, and never ends the answer. */
export const fitting = <T>(schema: z.ZodType<T>, rows: readonly unknown[]): T[] =>
  rows.flatMap((row) => {
    const read = schema.safeParse(row)
    return read.success ? [read.data] : []
  })

/** `memory`: how much each agent remembers. What an agent of now remembers isn't among the notes; of one that is gone it is. */
export function notesView(
  sqlite: DatabaseSync,
  tree: KnowledgeTree,
  memory: AppNotes['memory'],
): AppNotes {
  const folders = memoryFolders(sqlite)
  const isShown = ({ path }: { path: string }) => folders.readerOf(path) === null
  const notes = tree.notes
    .filter(isShown)
    .sort((a, b) => b.mtime.localeCompare(a.mtime) || a.path.localeCompare(b.path))
  const files = tree.documents
    .filter(isShown)
    .sort((a, b) => b.mtime.localeCompare(a.mtime) || a.path.localeCompare(b.path))
  const counts = new Map<string, number>()
  for (const tag of notes.flatMap(({ tags }) => tags)) counts.set(tag, (counts.get(tag) ?? 0) + 1)
  const own = tree.folders.filter((path) => isShown({ path }))
  const isUsed = (path: string) =>
    foldPath(path) !== foldPath(MEMORY) ||
    [...own, ...notes.map((note) => note.path)].some((one) => one.startsWith(`${path}/`))
  const { notes: note, folders: folder, files: other } = AppNotesSchema.shape
  const rows = fitting(
    note.element,
    notes.map(({ path, title, mtime, tags, access }) => ({
      ...{ path, title, changed: mtime, tags },
      hidden: access === 'none',
    })),
  )
  return AppNotesSchema.parse({
    folders: fitting(folder.element, own.filter(isUsed)),
    notes: rows.slice(0, APP_NOTES_MAX),
    tags: [...counts]
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)),
    memory,
    more: rows.length > APP_NOTES_MAX || rows.length < notes.length,
    files: fitting(other.element, files.map(({ path, mtime }) => ({ path, changed: mtime }))).slice(0, APP_NOTES_MAX), // prettier-ignore
  })
}

export const searchView = (found: ReturnType<NotesForPhones['searchNotes']>): AppNoteSearch =>
  AppNoteSearchSchema.parse({
    items: fitting(
      AppNoteSearchSchema.shape.items.element,
      found.items.slice(0, APP_NOTES_FOUND).map(({ path, title, mtimeMs, line }) => ({
        ...{ path, title, changed: dateOf(mtimeMs) },
        line: line.map(({ text, hit }) => ({ text, hit })),
      })),
    ),
    count: found.count,
  })

function titleFrom({ frontmatter, body }: KnowledgeNote): AppNote['titleFrom'] {
  if (typeof frontmatter['title'] === 'string' && frontmatter['title'].trim() !== '')
    return 'properties'
  // No heading can be a line end.
  return noteTitle('\n', {}, body) === '\n' ? 'name' : 'heading'
}

/** Why a phone can't write in it; null: it can. */
export function whyReadOnly(
  sqlite: DatabaseSync,
  { path, clean }: Pick<NoteFile, 'path' | 'clean'>,
  length: number,
  longest: number,
): AppNote['readOnly'] {
  if (memoryFolders(sqlite).has(path)) return 'memory'
  if (!clean) return 'coding'
  return length > longest ? 'long' : null
}

export function noteView(
  sqlite: DatabaseSync,
  note: KnowledgeNote,
  file: NoteFile,
  linkedFrom: readonly LinkedFrom[],
  longest: number,
): AppNote {
  const { path, title, etag, tags, access, links, frontmatter } = note
  const shown = shownText(note.body)
  const text = cutText(shown.text)
  const main = mainAgent(sqlite)
  return AppNoteSchema.parse({
    ...{ path, title, titleFrom: titleFrom(note), etag, text, tags },
    pictures: picturesOf(shown, text.length),
    properties: Object.keys(frontmatter).filter((name) => name !== 'tags').length,
    // One that can't be opened here leads nowhere here.
    links: links.map(({ target, path: to }) => ({
      ...{ target, path: AppNoteQuerySchema.safeParse({ path: to }).success ? to : null },
    })),
    linkedFrom: fitting(
      AppNoteSchema.shape.linkedFrom.element,
      linkedFrom.map(({ path: from, title: name, line, mtimeMs }) => ({
        ...{ path: from, title: name, line, changed: dateOf(mtimeMs) },
      })),
    ),
    readOnly: whyReadOnly(sqlite, file, shown.text.length, longest),
    hidden: access === 'none' && memoryFolders(sqlite).readerOf(path) === null,
    mainAgentReads:
      main !== null &&
      readAgentAccess(sqlite) &&
      readRights(sqlite, main.agentId).of(path) !== 'none',
  })
}

const byWhom = (sqlite: DatabaseSync, author: KnowledgeAuthor): string =>
  author === 'you' ? 'You' : author === 'outside' ? 'Outside Score' : nameOf(sqlite, author.agentId)

/** What Score called a change in Git, in plain words. Anything else was written by somebody and stays. */
const WORDS: readonly [RegExp, string][] = [
  [/^Create \S/, 'Written'],
  [/^Update \S/, 'Changed'],
  [/^Move \S.* to \S/, 'Moved or renamed'],
  [/^Restore \S.* to [0-9a-f]{7}$/, 'Brought back'],
  [/^Delete \S/, 'Deleted'],
  [/^Outside changes$/, 'Changed outside of Score'],
]
const wordsOf = (message: string): string =>
  WORDS.find(([is]) => is.test(message))?.[1] ?? (message.trim().slice(0, 200) || 'Changed')

export const versionsView = (
  sqlite: DatabaseSync,
  items: readonly KnowledgeCommit[],
): AppNoteVersions =>
  AppNoteVersionsSchema.parse({
    items: fitting(
      AppNoteVersionsSchema.shape.items.element,
      items.slice(0, 100).map(({ commit, at, author, message }) => ({
        ...{ commit, at: dateOf(Date.parse(at)) },
        ...{ by: byWhom(sqlite, author), words: wordsOf(message) },
      })),
    ),
  })
