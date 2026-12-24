import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { KnowledgeNote, KnowledgeTree } from '@score/contract'
import { buildNoteIndex, linkedNote, parseWikilinks, resolveLink } from './links.ts'
import { withPlaceholders } from './note-images.ts'
import { foldPath, MEMORY } from './memory/places.ts'
import { readRights, type Rights } from './rights.ts'

// What somebody who may not see every note gets to see (contract §12): agents, and whoever reads without a paired browser.
// A hidden note is missing to them, also by name, and that includes the links other notes have to it.

const PLACEHOLDER = /\[\[hidden note (\d+)\]\]/g
const LOOKS_HIDDEN = /^hidden note \d+$/i

export interface HiddenNotes {
  /** Whether anything is hidden at all; without it every text stays as it is. */
  readonly any: boolean
  /** The folder of an agent, or `Memory` itself: an empty one would still say that it is there. */
  isMemoryFolder(rel: string): boolean
  isHidden(rel: string): boolean
  /** Whether this link, as written in the note at `from`, names a hidden note. */
  names(target: string, from: string): boolean
  /** The text with each link that names a hidden note as `[[hidden note 3]]`: the 3rd link of the text. */
  mask(text: string, from: string): string
}

/** `paths`: every note and file there is. */
export function hiddenNotes(paths: readonly string[], rights: Rights): HiddenNotes {
  const nameOf = (rel: string) => path.posix.basename(rel).toLowerCase()
  const isHidden = (rel: string) => rights.of(rel) === 'none'
  const names = new Set([...paths.filter(isHidden), ...rights.hidden].map(nameOf))
  // Made only when a link asks for it.
  let index: ReturnType<typeof buildNoteIndex> | undefined
  const namesHidden = (target: string, from: string): boolean => {
    const note = linkedNote(target)
    // The name decides, not where the link leads: one with an old folder, or that fits two notes, says it too.
    // Also after that note was forgotten: nothing is left of it that could say it was one.
    const inMemory = rights.memory.has(note.replace(/^\.?\/+/, ''))
    if (note === '' || !(inMemory || names.has(nameOf(note)) || names.has(`${nameOf(note)}.md`)))
      return false
    index ??= buildNoteIndex(paths)
    const found = resolveLink(target, from, index)
    return found === null || isHidden(found)
  }
  return {
    any: names.size > 0,
    isHidden,
    isMemoryFolder: (rel) => rights.memory.has(rel) || foldPath(rel) === foldPath(MEMORY),
    names: namesHidden,
    mask(text, from) {
      if (!text.includes('[[') || (names.size === 0 && !/hidden note \d|memory\//i.test(text)))
        return text
      let out = ''
      let at = 0
      for (const [place, link] of parseWikilinks(text).entries()) {
        // A link somebody wrote just like that is numbered too, so each number stands for one link when it comes back.
        if (!namesHidden(link.target, from) && !LOOKS_HIDDEN.test(link.target)) continue
        out += `${text.slice(at, link.start)}[[hidden note ${place + 1}]]`
        at = link.end
      }
      return out + text.slice(at)
    },
  }
}

const PathsSchema = z.array(z.object({ path: z.string() }))

/** What agents don't see, as it is now. */
export function readHidden(sqlite: DatabaseSync, agentId?: string): HiddenNotes {
  const rights = readRights(sqlite, agentId)
  const paths = PathsSchema.parse(
    sqlite
      .prepare('SELECT path FROM knowledge_notes UNION ALL SELECT path FROM knowledge_documents')
      .all(),
  ).map((row) => row.path)
  return hiddenNotes(paths, rights)
}

/** Puts the links back that `mask` took out of `shown`; a number that `shown` doesn't have stays as it is. */
export function restoreHidden(written: string, shown: string): string {
  if (!written.includes('[[hidden note ')) return written
  const links = parseWikilinks(shown)
  return written.replace(PLACEHOLDER, (placeholder, number: string) => {
    const link = links[Number(number) - 1]
    return link ? shown.slice(link.start, link.end) : placeholder
  })
}

/** The body as an agent reads it: images as placeholders, links to hidden notes without their names. */
export const agentBody = (
  note: Pick<KnowledgeNote, 'path' | 'body'>,
  hidden: HiddenNotes,
): string => hidden.mask(withPlaceholders(note.body), note.path)

/** The tree without what is hidden, and without the folders that hold nothing else. */
export function visibleTree(tree: KnowledgeTree, hidden: HiddenNotes): KnowledgeTree {
  const seen = (item: { path: string }) => !hidden.isHidden(item.path)
  const [used, shown] = [new Set<string>(), new Set<string>()]
  for (const item of [...tree.notes, ...tree.documents])
    for (let at = item.path.lastIndexOf('/'); at > 0; at = item.path.lastIndexOf('/', at - 1)) {
      used.add(item.path.slice(0, at))
      if (seen(item)) shown.add(item.path.slice(0, at))
    }
  return {
    memory: [],
    folders: tree.folders.filter((folder) =>
      used.has(folder) || hidden.isMemoryFolder(folder) ? shown.has(folder) : true,
    ),
    notes: tree.notes
      .filter(seen)
      .map((note) => ({ ...note, title: hidden.mask(note.title, note.path) })),
    documents: tree.documents.filter(seen),
  }
}

/** Every text in a value of the frontmatter, masked. */
function maskValue(value: unknown, mask: (text: string) => string): unknown {
  if (typeof value === 'string') return mask(value)
  if (Array.isArray(value)) return value.map((item) => maskValue(item, mask))
  if (typeof value === 'object' && value !== null)
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [mask(key), maskValue(item, mask)]),
    )
  return value
}

/** A note for a reader without a paired browser. */
export function visibleNote(note: KnowledgeNote, hidden: HiddenNotes): KnowledgeNote {
  const mask = (text: string) => hidden.mask(text, note.path)
  return {
    ...note,
    title: mask(note.title),
    body: mask(note.body),
    frontmatter: maskValue(note.frontmatter, mask) as Record<string, unknown>,
    links: note.links.filter((link) => !hidden.names(link.target, note.path)),
    backlinks: note.backlinks
      .filter((link) => !hidden.isHidden(link.path))
      .map((link) => ({ ...link, title: hidden.mask(link.title, link.path) })),
  }
}
