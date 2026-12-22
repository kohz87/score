import { TeamSkillNameSchema, type TeamSkillFile } from '@score/contract'
import { createHash } from 'node:crypto'
import { parseNote } from '../../knowledge/note.ts'
import { redactKeys } from '../../redact-keys.ts'
import { hidesText } from '../../visible-text.ts'

// A skill as a person gives it: a `SKILL.md` with a name and a description at the top, and other text files beside it. All of
// it stays text: no link, include, template or variable in it is ever resolved, and no path in it is ever opened. What an agent
// would get is what the person sees, so a text that hides something is refused; so is one with a key, because all of it is
// stored as it is.

/** Bytes, but `path`: characters. */
export const SKILL_LIMITS = { files: 64, file: 262_144, total: 1_048_576, path: 200 } as const
export const SKILL_FILE = 'SKILL.md'

export type SkillFile = TeamSkillFile
export interface ParsedSkill {
  name: string
  description: string
  files: SkillFile[]
  digest: string
}

/** Room for a description and for the fields of other programs, which are ignored. */
const HEAD_MAX = 16_384
const DESCRIPTION_MAX = 500
/** The block `parseNote` looks for, found here first so that only this much of a file gets to the YAML reader. */
const BLOCK = /^\uFEFF?---[ \t]*\r?\n[^]*?\r?\n---[ \t]*(?:\r?\n|$)/
/** A name that YAML repeats a value by. A few of them, one inside the other, write out to more than the memory holds. */
const ALIAS = /(?<=[\s[{,:?])\*([^ \t\r\n,[\]{}]+)/g

const NEEDS = 'SKILL.md needs a name and a description at the top.'
const BAD_NAME =
  'The name of a skill has small letters, digits and hyphens only, starts with a letter or digit and is at most 64 long.'

const KEY = 'Take the key or password out first: Score would keep it as readable text.'

const refused = (text: string) => ({ ok: false as const, text })
const byteLength = (text: string) => Buffer.byteLength(text)

function blockOf(text: string): string | null {
  const block = BLOCK.exec(text.slice(0, HEAD_MAX))?.[0]
  // At the very end of what was looked at, the last line may go on.
  if (block === undefined || (block.length === HEAD_MAX && text.length > HEAD_MAX)) return null
  const repeats = new Set([...block.matchAll(ALIAS)].map(([, name]) => `&${name!}`))
  return [...repeats].some((anchor) => block.includes(anchor)) ? null : block
}

/** The text of `SKILL.md` without the block at its top. */
export const skillBody = (text: string): string => text.slice(blockOf(text)?.length ?? 0)

/** Relative, in one spelling, on one line. A drive letter or a backslash means a place on some computers. */
function isCleanPath(path: string): boolean {
  if (path.length > SKILL_LIMITS.path || /^[A-Za-z]:|\\/.test(path)) return false
  if (/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(path) || hidesText(path)) return false
  return path.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
}
/** What some computers take for the same file. */
const sameFile = (path: string) => path.normalize('NFC').toLowerCase()

/** Bytes that are no text arrive as half a character or as the sign that stands for a broken one. */
const isText = (text: string) => text.isWellFormed() && !/[\0\uFFFD]/.test(text)

const hasKey = (text: string) => redactKeys(text) !== text

const byPath = (a: SkillFile, b: SkillFile) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)

/** `folder`: the name of the folder, for a `SKILL.md` that gives none. */
export function parseSkill(
  given: readonly SkillFile[],
  folder?: string,
): ({ ok: true } & ParsedSkill) | { ok: false; text: string } {
  if (given.length > SKILL_LIMITS.files)
    return refused(`A skill has at most ${SKILL_LIMITS.files} files.`)
  const seen = new Set<string>()
  let total = 0
  for (const { path, text } of given) {
    // Not named: the name is what holds the key.
    if (hasKey(path)) return refused(`The name of a file looks like a key or password. ${KEY}`)
    if (!isCleanPath(path)) return refused('A file of this skill has a path Score can’t use.')
    if (seen.has(sameFile(path))) return refused(`“${path}” is in this skill twice.`)
    seen.add(sameFile(path))
    if (!isText(text)) return refused(`Score skills hold text only. “${path}” is not text.`)
    const size = byteLength(text)
    if (size > SKILL_LIMITS.file) return refused(`“${path}” is larger than 256 KB.`)
    total += size
  }
  if (total > SKILL_LIMITS.total) return refused('This skill is larger than 1 MB.')
  for (const { path, text } of given) {
    // The mark at the very start of a file only says how it is written.
    if (hidesText(text.replace(/^\uFEFF/, '')))
      return refused(`“${path}” has characters that can’t be seen. Remove them first.`)
    if (hasKey(text)) return refused(`“${path}” holds what looks like a key or password. ${KEY}`)
  }

  const main = given.find(({ path }) => path === SKILL_FILE)
  if (!main) return refused('A skill needs a file SKILL.md at the top of its folder.')
  const block = blockOf(main.text)
  if (block === null) return refused(NEEDS)
  const { name = folder, description } = parseNote(block).frontmatter
  if (name === undefined || typeof description !== 'string' || description.trim() === '')
    return refused(NEEDS)
  const checked = TeamSkillNameSchema.safeParse(name)
  if (!checked.success) return refused(BAD_NAME)
  const line = description.trim()
  if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(line) || !line.isWellFormed())
    return refused('The description of a skill has to be one line of text.')
  // Its own look: the YAML of the block can spell a character without showing it.
  if (hidesText(line))
    return refused('The description of this skill has characters that can’t be seen.')
  if (hasKey(line) || hasKey(checked.data))
    return refused(`SKILL.md holds what looks like a key or password. ${KEY}`)
  if (Array.from(line).length > DESCRIPTION_MAX)
    return refused(`The description of a skill is at most ${DESCRIPTION_MAX} characters long.`)

  const files = given.map(({ path, text }) => ({ path, text })).sort(byPath)
  const digest = createHash('sha256')
    .update(JSON.stringify(files.map(({ path, text }) => [path, text])))
    .digest('hex')
  return { ok: true, name: checked.data, description: line, files, digest }
}
