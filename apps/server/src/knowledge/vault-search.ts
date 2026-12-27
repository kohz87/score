import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { knowledgeTag, type KnowledgeSearchHit } from '@score/contract'
import type { HiddenNotes } from './hidden-notes.ts'
import type { VaultRuntime } from './vault-runtime.ts'

const HitSchema = z.object({
  path: z.string(),
  title: z.string(),
  snippet: z.string(),
  rank: z.number(),
  folder: z.string(),
  tags: z.string(),
  body: z.string(),
})

const SELECT = `SELECT f.path, f.title, f.folder, f.tags,
  CASE WHEN instr(f.body, '[[') > 0 THEN f.body ELSE '' END AS body`

/** What somebody typed: words, and tags as `#tag`. */
export function parseQuery(query: string): { words: string[]; tags: string[] } {
  const tags: string[] = []
  const rest = query.replace(/(^|\s)#(\S+)/gu, (_, before: string, typed: string) => {
    const tag = knowledgeTag(typed)
    if (tag !== null) tags.push(tag)
    return before
  })
  return { words: (rest.match(/[\p{L}\p{N}_]+/gu) ?? []).slice(0, 12), tags: tags.slice(0, 12) }
}

/** Notes that have every tag, or one that starts like it (`#desi` while somebody types). */
const TAGGED =
  'EXISTS (SELECT 1 FROM knowledge_tags t WHERE t.path = f.path AND substr(t.tag, 1, length(?)) = ?)'

/** Stand around what was found, where the text itself may have `[[` in it. */
const HIT = { from: '\x02', to: '\x03' } as const

function* noteHits(
  sqlite: DatabaseSync,
  words: string[],
  tags: string[],
  marks: { from: string; to: string } = { from: '[[', to: ']]' },
) {
  const tagged = tags.map(() => TAGGED).join(' AND ')
  const given = tags.flatMap((tag) => [tag, tag])
  const rows =
    words.length === 0
      ? sqlite
          .prepare(
            `${SELECT}, '' AS snippet, 0 AS rank FROM knowledge_fts f WHERE ${tagged} ORDER BY f.path`,
          )
          .iterate(...given)
      : sqlite
          .prepare(
            `${SELECT}, snippet(knowledge_fts, -1, '${marks.from}', '${marks.to}', '…', 16) AS snippet,
                    bm25(knowledge_fts, 0.0, 8.0, 2.0, 4.0, 1.0) AS rank
             FROM knowledge_fts f WHERE knowledge_fts MATCH ?${tagged && ` AND ${tagged}`} ORDER BY rank`,
          )
          .iterate(matchOf(words), ...given)
  for (const row of rows) yield HitSchema.parse(row)
}

/** User text is never FTS syntax: only words survive, each quoted; the last word matches as a prefix. */
const matchOf = (words: string[]): string =>
  words.map((word, index) => `"${word}"${index === words.length - 1 ? '*' : ''}`).join(' ')

const plain = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()

/**
 * A note with links to hidden ones, found again in the text without their names: otherwise a search for a name would say
 * whether there is such a note. Null when it isn't found any more.
 */
function foundAgain(texts: string[], words: string[]): string | null {
  const all = texts.map((text) => [...text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)])
  // `a_b` is two words to the index.
  const wanted = words.flatMap((word, index) =>
    word
      .split('_')
      .flatMap((part, at, parts) =>
        part === ''
          ? []
          : { text: plain(part), start: index === words.length - 1 && at === parts.length - 1 },
      ),
  )
  const is = (found: string, word: (typeof wanted)[number]) =>
    word.start ? plain(found).startsWith(word.text) : plain(found) === word.text
  if (!wanted.every((word) => all.some((tokens) => tokens.some((token) => is(token[0], word)))))
    return null
  for (const [place, tokens] of all.entries()) {
    const text = texts[place]!
    const at = tokens.findIndex((token) => wanted.some((word) => is(token[0], word)))
    if (at === -1) continue
    const [first, hit, last] = [
      tokens[Math.max(0, at - 5)]!,
      tokens[at]!,
      tokens[Math.min(at + 10, tokens.length - 1)]!,
    ]
    const end = last.index + last[0].length
    return `${first.index > 0 ? '…' : ''}${text.slice(first.index, hit.index)}[[${hit[0]}]]${text.slice(hit.index + hit[0].length, end)}${end < text.length ? '…' : ''}`
  }
  return ''
}

/** A piece of a note, cut where something was found. */
type FoundPiece = { text: string; hit: boolean }
interface FoundNote {
  path: string
  title: string
  mtimeMs: number
  line: FoundPiece[]
}
const piecesOf = (snippet: string): FoundPiece[] =>
  snippet
    .split(HIT.from)
    .flatMap((part, n) => {
      const [hit, ...rest] = n === 0 ? ['', part] : part.split(HIT.to)
      return [
        { text: hit!, hit: true },
        { text: rest.join(''), hit: false },
      ]
    })
    .filter(({ text }) => text !== '')

const CountRow = z.object({ count: z.int() })

export const searchMethods = {
  /** The notes a person finds, without files, and how many there are in all. */
  searchNotes(
    this: VaultRuntime,
    query: string,
    limit: number,
  ): { items: FoundNote[]; count: number } {
    const { words, tags } = parseQuery(query)
    if (words.length === 0 && tags.length === 0) return { items: [], count: 0 }
    return this.options.db.read((sqlite) => {
      const items: FoundNote[] = []
      for (const { path, title, snippet } of noteHits(sqlite, words, tags, HIT)) {
        if (items.length === limit) break
        const mtimeMs = this.noteRow(sqlite, path)?.mtime_ms ?? 0
        items.push({ path, title, mtimeMs, line: piecesOf(snippet) })
      }
      const all = [
        ...(words.length > 0 ? ['knowledge_fts MATCH ?'] : []),
        ...tags.map(() => TAGGED),
      ]
      const given = [...(words.length > 0 ? [matchOf(words)] : []), ...tags.flatMap((tag) => [tag, tag])] // prettier-ignore
      const row = sqlite
        .prepare(`SELECT count(*) AS count FROM knowledge_fts f WHERE ${all.join(' AND ')}`)
        .get(...given)
      return { items, count: CountRow.parse(row).count }
    })
  },

  /** Title, text, folder and tags; `#tag` finds tags only. With `hidden`, as somebody sees it who may not see all. */
  search(
    this: VaultRuntime,
    query: string,
    limit: number,
    hidden?: HiddenNotes,
  ): KnowledgeSearchHit[] {
    const { words, tags } = parseQuery(query)
    if (words.length === 0 && tags.length === 0) return []
    const max = Math.min(Math.max(limit, 1), 50)
    const seen = (rel: string) => !hidden?.isHidden(rel)
    try {
      const notes = this.options.db.read((sqlite) => {
        const found: { path: string; title: string; snippet: string; rank: number }[] = []
        for (const hit of noteHits(sqlite, words, tags)) {
          if (found.length >= max) break
          if (!seen(hit.path)) continue
          if (hidden?.any) {
            const body = hidden.mask(hit.body, hit.path)
            const title = hidden.mask(hit.title, hit.path)
            if (body !== hit.body || title !== hit.title) {
              const snippet = foundAgain([body, title, hit.tags, hit.folder], words)
              if (snippet === null) continue
              Object.assign(hit, { title, snippet })
            }
          }
          found.push(hit)
        }
        return found
      })
      // Only notes have tags.
      const documents = tags.length > 0 ? [] : this.docs.search(matchOf(words), max, seen)
      // bm25 is lower for better matches in both indexes; the two scales are close enough to interleave.
      return [
        ...notes.map((hit) => ({ ...hit, kind: 'note' as const, type: null })),
        ...documents.map((hit) => ({ ...hit, kind: 'document' as const })),
      ]
        .sort((a, b) => a.rank - b.rank)
        .slice(0, max)
        .map(({ path, title, snippet, kind, type }) => ({ path, title, snippet, kind, type }))
    } catch {
      return []
    }
  },
}

export type SearchMethods = typeof searchMethods
