import { isDeepStrictEqual } from 'node:util'
import { knowledgeTag, rawTags, tagsOfFrontmatter, tagText } from '@score/contract'
import { HttpError } from '../errors.ts'
import { parseNote } from './note.ts'

// Changes `tags` in a note's frontmatter and nothing else: the other keys, their order, comments and the body keep every
// character. The block is edited as text, never written out anew, and the result is read again before it is used.

const unreadable = () =>
  new HttpError(
    409,
    'properties_unreadable',
    'Score can’t change the tags of this note, because the lines at its top are written in a way it can’t change safely. Change `tags` there yourself.',
  )

const KEY = /^(?:tags|"tags"|'tags')[ \t]*:(?=\s|$)/
/** A line that still belongs to the value of a key at the edge: indented, an item, or the end of a list. */
const BELONGS = /^(?:[ \t]+\S|-(?:\s|$)|[\]}])/
/** Read as something else than text by some reader of YAML. */
const WORDS = /^(?:null|true|false|yes|no|on|off|y|n)$/i

/** A new tag as a YAML value; plain only where every reader takes it as text. */
const written = (tag: string): string =>
  /^\p{L}[\p{L}\p{M}\p{N}_/-]*$/u.test(tag) && !WORDS.test(tag) ? tag : JSON.stringify(tag)

/** A value that stood in the list before; what is no plain tag gets quotes, a number stays a number. */
const kept = (value: unknown): string =>
  typeof value === 'string' ? written(tagText(value)!) : (JSON.stringify(value) ?? 'null')

/** `raw` (a whole note) with exactly these changes to its tags. Throws when the block can't be changed safely. */
export function changeTags(
  raw: string,
  { add, remove }: { add: readonly string[]; remove: readonly string[] },
): string {
  const { frontmatter, prefix, body } = parseNote(raw)
  const before = tagsOfFrontmatter(frontmatter)
  const going = new Set(remove)
  const wanted = before.filter((tag) => !going.has(tag))
  const fresh = [...new Set(add)].filter((tag) => !wanted.includes(tag))
  wanted.push(...fresh)
  if (isDeepStrictEqual(wanted, before)) return raw
  const newline = /\r?\n/.exec(raw)?.[0] ?? '\n'
  if (prefix === '') {
    // Lines that look like properties but can't be read: a second block over them would hide them for good.
    if (/^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.test(raw)) throw unreadable()
    const mark = raw.startsWith('\uFEFF') ? '\uFEFF' : ''
    const block = ['---', 'tags:', ...fresh.map((tag) => `  - ${written(tag)}`), '---', '']
    return checked(
      mark + block.join(newline) + raw.slice(mark.length),
      {},
      wanted,
      raw.slice(mark.length),
    )
  }
  const stays = (value: unknown): boolean => {
    const text = tagText(value)
    const tag = text === null ? null : knowledgeTag(text)
    // What is no tag at all is somebody else's; it stays.
    return tag === null || !going.has(tag)
  }
  const lines = prefix.split(/(?<=\n)/)
  const at = lines.findIndex((line) => KEY.test(line))
  if (at === -1) {
    if ('tags' in frontmatter) throw unreadable()
    const end = lines.findLastIndex((line) => /^---/.test(line))
    lines.splice(end, 0, `tags:${newline}`, ...fresh.map((tag) => `  - ${written(tag)}${newline}`))
  } else {
    let end = at + 1
    for (let index = at + 1; index < lines.length; index += 1)
      if (BELONGS.test(lines[index]!)) end = index + 1
      else if (/^\S/.test(lines[index]!) && !lines[index]!.startsWith('#')) break
    lines.splice(at, end - at, ...changedValue(lines.slice(at, end), frontmatter.tags))
  }
  return checked(lines.join('') + body, frontmatter, wanted, body)

  function changedValue(value: string[], current: unknown): string[] {
    const items = value.flatMap((line, index) =>
      /^[ \t]*-(?:[ \t]|\r?$)/.test(line) ? [index] : [],
    )
    const list = rawTags(current)
    // One item on each line: only the lines of the tags that go or come change.
    if (Array.isArray(current) && items.length === list.length && items.length > 0) {
      const gone = new Set(items.filter((_, index) => !stays(list[index])))
      if (items.length > gone.size || fresh.length > 0) {
        const lead = /^([ \t]*-[ \t]*)/.exec(value[items[0]!]!)![1]!.replace(/-$/, '- ')
        const last = items.at(-1)!
        return value.flatMap((line, index) => [
          ...(gone.has(index) ? [] : [line]),
          ...(index === last ? fresh.map((tag) => `${lead}${written(tag)}${newline}`) : []),
        ])
      }
    }
    const [, key, rest] = /^([^:]*:)(.*?)\r?\n?$/.exec(value[0]!)!
    const note = value.length === 1 ? (/^[^"']*?([ \t]#.*)$/.exec(rest!)?.[1] ?? '') : ''
    const all = [...list.filter(stays).map(kept), ...fresh.map(written)]
    return [`${key} [${all.join(', ')}]${note}${newline}`]
  }
}

/** The edited note, or a refusal when anything but the tags reads differently now. */
function checked(
  next: string,
  before: Record<string, unknown>,
  wanted: readonly string[],
  body: string,
): string {
  const after = parseNote(next)
  const rest = (all: Record<string, unknown>) =>
    Object.entries(all).filter(([key]) => key !== 'tags')
  if (
    after.prefix === '' ||
    after.body !== body ||
    !isDeepStrictEqual(rest(after.frontmatter), rest(before)) ||
    !isDeepStrictEqual(tagsOfFrontmatter(after.frontmatter), wanted)
  )
    throw unreadable()
  return next
}
