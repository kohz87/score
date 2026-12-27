import { createHash } from 'node:crypto'
import path from 'node:path'
import matter from 'gray-matter'
import { KNOWLEDGE_NOTE_MAX_BYTES, type KnowledgeAuthor } from '@score/contract'
import { HttpError } from '../errors.ts'
import { parseRelativePath } from '../workspace/policy.ts'
import { inRanges } from './code-ranges.ts'
import { codeRanges } from './links.ts'

export const MAX_NOTE_BYTES = KNOWLEDGE_NOTE_MAX_BYTES

// Path rules (contract §12, design 6.0 review item 1): POSIX, relative to the vault, no `..`, NUL or absolute
// paths, nothing under `.git`; notes end in `.md`; attachments live under `attachments/`.
export function parseVaultPath(input: string): string[] {
  let segments: string[]
  try {
    segments = parseRelativePath(input)
  } catch (error) {
    throw new HttpError(
      400,
      'bad_path',
      error instanceof Error ? error.message : 'The path is invalid.',
    )
  }
  if (segments.length === 0) throw new HttpError(400, 'bad_path', 'The path is empty.')
  if (segments.some((segment) => segment.toLowerCase() === '.git'))
    throw new HttpError(400, 'bad_path', 'That path isn’t available.')
  return segments
}

/** A note path, normalised (`a//b/./c.md` -> `a/b/c.md`). */
export function parseNotePath(input: string): string {
  const segments = parseVaultPath(input)
  if (!/\.md$/i.test(segments.at(-1)!) || segments.at(-1)!.toLowerCase() === '.md')
    throw new HttpError(400, 'not_a_note', 'Only Markdown notes (.md) can be used here.')
  if (segments.some((segment) => segment.startsWith('.')))
    throw new HttpError(400, 'bad_path', 'Hidden files and folders are not part of Knowledge.')
  return segments.join('/')
}

/** The date of a file. A disk may say any number, and one that no calendar has must not end a list. */
export const dateOf = (ms: number): string =>
  new Date(Math.min(Math.max(Math.trunc(ms) || 0, 0), Date.UTC(9999, 11, 31))).toISOString()

export function hashContent(raw: Buffer | string): string {
  return createHash('sha256').update(raw).digest('hex')
}

/** The etag is the content hash, so an outside edit changes it too. */
export function etagOf(hash: string): string {
  return hash.slice(0, 32)
}

const FRONTMATTER = /^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/

// A value of YAML can have a name (`&a`) and be repeated by it (`*a`). A few names inside one another write out to more than
// the memory holds, and `<<` copies all keys of each one it is given.

/** What following the names of a block may cost. Ordinary notes stay far below: 4 KB may repeat 500 times. */
const MAX_REPEAT_WORK = 1_000_000_000
/** How much larger than itself a block may write out to, and what a small one always may. */
const MAX_GROWTH = 8
const MIN_WRITTEN = 1_000_000

/** Before it is read. `<<: *list` of names costs names × names × keys, so the product of the three is the limit. */
function assertFewRepeats(block: string): void {
  if (!/&\S/.test(block)) return
  const repeats = block.match(/\*(?=\S)/g)?.length ?? 0
  if (repeats * repeats * block.length > MAX_REPEAT_WORK) throw new Error('Too many repeats')
}

/** After it was read, before it is copied: stops as soon as the copy would be too large. A circle is always too large. */
function assertBounded(value: unknown, blockLength: number): void {
  let left = Math.max(MIN_WRITTEN, blockLength * MAX_GROWTH)
  const walk = (one: unknown): void => {
    left -= typeof one === 'string' || one instanceof Uint8Array ? one.length + 1 : 1
    if (left < 0) throw new Error('The frontmatter repeats itself too often')
    if (typeof one !== 'object' || one === null || one instanceof Uint8Array) return
    if (Array.isArray(one)) for (const item of one) walk(item)
    else
      for (const [key, item] of Object.entries(one)) {
        left -= key.length
        walk(item)
      }
  }
  walk(value)
}

const { yaml } = (matter as unknown as { engines: { yaml: { parse(block: string): unknown } } })
  .engines

/**
 * What the lines between the fences say, by gray-matter's own YAML reader. Its `matter()` isn't asked: that looks for comments with a
 * pattern that takes the square of a run of empty lines. A block of comments alone says nothing.
 */
function readBlock(block: string): unknown {
  const inside = block.slice(block.indexOf('---') + 3)
  const end = inside.indexOf('\n---')
  const lines = end === -1 ? inside : inside.slice(0, end)
  const isEmpty = lines.split('\n').every((line) => /^(?:#[^]|$)/.test(line.trimStart()))
  return isEmpty ? {} : yaml.parse(lines)
}

export interface ParsedNote {
  frontmatter: Record<string, unknown>
  body: string
  /** The raw frontmatter block including its fences and trailing newline, or ''. */
  prefix: string
}

/** Splits a note into frontmatter and body. Unparseable frontmatter, and one that repeats itself without end, count as plain text. */
export function parseNote(raw: string): ParsedNote {
  const block = FRONTMATTER.exec(raw)
  if (!block) return { frontmatter: {}, body: raw, prefix: '' }
  try {
    assertFewRepeats(block[0])
    const read = readBlock(block[0])
    assertBounded(read, block[0].length)
    const data: unknown = JSON.parse(JSON.stringify(read))
    const frontmatter =
      typeof data === 'object' && data !== null && !Array.isArray(data)
        ? (data as Record<string, unknown>)
        : {}
    return { frontmatter, body: raw.slice(block[0].length), prefix: block[0] }
  } catch {
    return { frontmatter: {}, body: raw, prefix: '' }
  }
}

export function serialiseNote(body: string, frontmatter: Record<string, unknown>): string {
  if (Object.keys(frontmatter).length === 0) return body
  // gray-matter appends a newline to the body; the block alone ends with one, so use it as the prefix.
  return matter.stringify('', frontmatter).replace(/\n\n$/, '\n') + body
}

/** The text from `at` to the end of its line, without the `#` that may close a heading. Null: nothing stands there. */
function headingAt(body: string, at: number, isSpaced: boolean): string | null {
  const ends = /[\n\r\u2028\u2029]/g
  ends.lastIndex = at
  const line = body.slice(at, ends.exec(body)?.index ?? body.length)
  // Of blanks alone one is the text, when the mark can spare it.
  if (line === '') return isSpaced ? '' : null
  let end = line.trimEnd().length
  while (end > 0 && line[end - 1] === '#') end -= 1
  // Of signs alone the first one is the text.
  return line.slice(0, Math.max(1, line.slice(0, end).trimEnd().length)).trim()
}

/** Frontmatter `title`, else the first `# H1` outside code, else the file name. */
export function noteTitle(
  notePath: string,
  frontmatter: Record<string, unknown>,
  body: string,
): string {
  const fromFrontmatter = frontmatter.title
  if (typeof fromFrontmatter === 'string' && fromFrontmatter.trim() !== '')
    return fromFrontmatter.trim()
  const code = codeRanges(body)
  for (const { index, 0: mark } of body.matchAll(/^# +/gm)) {
    const heading = headingAt(body, index + mark.length, mark.length > 2)
    if (heading !== null && !inRanges(code, index)) return heading
  }
  return path.posix.basename(notePath).replace(/\.md$/i, '')
}

// ---- git author encoding ---------------------------------------------------------------------------------------

const safeId = (id: string) => id.replace(/[^A-Za-z0-9_.-]/g, '-').slice(0, 64) || 'agent'

export function gitIdentity(author: KnowledgeAuthor): { name: string; email: string } {
  if (author === 'you') return { name: 'You', email: 'you@score.local' }
  if (author === 'outside') return { name: 'Outside changes', email: 'outside@score.local' }
  const id = safeId(author.agentId)
  return { name: `${id} (agent)`, email: `${id}@score.local` }
}

export function authorFromGit(name: string, email: string): KnowledgeAuthor {
  if (email === 'you@score.local') return 'you'
  const agent = /^(.+) \(agent\)$/.exec(name)
  if (agent && email === `${agent[1]}@score.local`) return { agentId: agent[1]! }
  return 'outside'
}

export function authorToColumn(author: KnowledgeAuthor): string {
  return typeof author === 'string' ? author : `agent:${author.agentId}`
}

export function authorFromColumn(value: string | null): KnowledgeAuthor | null {
  if (value === 'you' || value === 'outside') return value
  if (value?.startsWith('agent:')) return { agentId: value.slice(6) }
  return null
}

export function sameAuthor(left: KnowledgeAuthor, right: KnowledgeAuthor): boolean {
  return authorToColumn(left) === authorToColumn(right)
}
