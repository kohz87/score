import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { basename, join } from 'node:path'
import { SKILL_FILE, SKILL_LIMITS } from '../../domain/skills/parse.ts'
import type { HermesSource } from '../../domain/hermes-copy/types.ts'
import { HttpError } from '../../errors.ts'
import { cleanSkill, hasFolder, textOf, type ReadBudget } from './copy-safe.ts'
import { readRegularFile } from './memory.ts'
import { declaredName } from './profiles.ts'

type Skill = Awaited<ReturnType<HermesSource['skills']>>[number]

/** Enough to say "too many"; a folder without end is never walked to its end. */
const MAX_SEEN = 5000
const MAX_DEPTH = 8
/**
 * Files that hold sign-ins, wherever they lie. Never opened; hidden ones aren't either. By name only, so rather one too many
 * (`tokens.css`): it is named as left behind. `tokenizer` is a word of its own.
 */
const SECRET_FILE = new RegExp(
  [
    ...['^auth\\.json$', '^state\\.db', '^id_', '^env(?:\\.|$)', 'credential', 'secret', 'cookie'],
    ...['token(?!i[sz])', 'service.?account', '\\.(?:env|pem|key|p12|pfx)(?:\\.|$)'],
  ].join('|'),
  'i',
)
const SECRET_FOLDER = /^(?:credentials?|secrets?)$/i
const LINK = 'It is a link. Score doesn’t follow links.'
const SECRET = 'It may hold a sign-in, so Score didn’t open it.'

const whyNot = (error: unknown) =>
  error instanceof HttpError ? error.message : 'It couldn’t be read.'

/** Name and hash of each skill that came with Hermes. Older files hold only names, which prove nothing. */
function broughtByHermes(root: string): Map<string, string> {
  try {
    const text = readRegularFile(join(root, '.bundled_manifest'))?.bytes.toString('utf8') ?? ''
    return new Map(
      text.split(/\r?\n/).flatMap((line): [string, string][] => {
        const at = line.lastIndexOf(':')
        return at > 0 ? [[line.slice(0, at).trim(), line.slice(at + 1).trim()]] : []
      }),
    )
  } catch {
    return new Map()
  }
}

/** Python's order of paths: folder by folder, not letter by letter. */
function byParts(a: string, b: string): number {
  const left = a.split('/')
  const right = b.split('/')
  for (let i = 0; i < Math.min(left.length, right.length); i++)
    if (left[i] !== right[i]) return left[i]! < right[i]! ? -1 : 1
  return left.length - right.length
}
/**
 * What `tools/skills_sync.py` writes down of a skill it brings: MD5 over the path and then the bytes of each file. UNVERIFIED:
 * never compared with an installed Hermes. If it is wrong nothing matches, and a skill counts as the person's own.
 */
export function bundledHash(files: { path: string; bytes: Buffer }[]): string {
  const hash = createHash('md5')
  for (const { path, bytes } of files.toSorted((a, b) => byParts(a.path, b.path)))
    hash.update(path).update(bytes)
  return hash.digest('hex')
}

/** The paths of a skill's files, and what in its folder is no file Score opens. */
function listFiles(folder: string, budget: ReadBudget) {
  const paths: string[] = []
  const left: Skill['left'] = []
  let seen = 0
  const walk = (inside: string) => {
    budget.check()
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(join(folder, inside), { withFileTypes: true })
    } catch {
      left.push({ path: inside || '.', why: 'This folder couldn’t be read.' })
      return
    }
    for (const entry of entries) {
      if (++seen > MAX_SEEN) return
      const path = inside ? `${inside}/${entry.name}` : entry.name
      const refuse = (why: string) => left.push({ path, why })
      if (entry.isSymbolicLink()) refuse(LINK)
      else if (entry.name.startsWith('.')) refuse('It is hidden, so Score didn’t open it.')
      else if (entry.isDirectory()) {
        if (SECRET_FOLDER.test(entry.name)) refuse(SECRET)
        else walk(path)
      } else if (!entry.isFile()) refuse('It is no regular file.')
      else if (SECRET_FILE.test(entry.name)) refuse(SECRET)
      else if (path.length > SKILL_LIMITS.path)
        refuse(`Its path is longer than ${SKILL_LIMITS.path} characters.`)
      else paths.push(path)
    }
  }
  walk('')
  if (seen > MAX_SEEN)
    left.push({ path: '.', why: `It has more than ${MAX_SEEN} files; the rest wasn’t looked at.` })
  // First, so that the limits never cost the file that makes it a skill.
  paths.sort((a, b) => Number(b === SKILL_FILE) - Number(a === SKILL_FILE) || byParts(a, b))
  return { paths, left }
}

function readSkill(folder: string, brought: Map<string, string>, budget: ReadBudget): Skill {
  const { paths, left } = listFiles(folder, budget)
  const files: Skill['files'] = []
  const read: { path: string; bytes: Buffer }[] = []
  let total = 0
  let whole = left.length === 0
  const refuse = (path: string, why: string) => {
    whole = false
    left.push({ path, why })
  }
  for (const path of paths.slice(0, SKILL_LIMITS.files)) {
    let bytes: Buffer
    try {
      const file = readRegularFile(join(folder, path), SKILL_LIMITS.file)
      if (!file) throw new HttpError(409, 'conflict', 'It was gone when Score read it.')
      bytes = file.bytes
    } catch (error) {
      refuse(path, whyNot(error))
      continue
    }
    budget.spend(bytes.length)
    if (total + bytes.length > SKILL_LIMITS.total) {
      refuse(path, 'With it the skill would be larger than 1 MB.')
      continue
    }
    total += bytes.length
    read.push({ path, bytes })
    const text = textOf(bytes)
    if (text === null) left.push({ path, why: 'It isn’t text.' })
    else files.push({ path, text })
  }
  const more = paths.length - SKILL_LIMITS.files
  if (more > 0) refuse('.', `${more} more files: a skill has at most ${SKILL_LIMITS.files}.`)
  const main = files.find(({ path }) => path === SKILL_FILE)?.text ?? ''
  const name = declaredName(main, basename(folder))
  const builtin = whole && brought.get(name) === bundledHash(read)
  return cleanSkill({ name, builtin, files, left })
}

/** Each skill below `skills/`, at any depth. A folder that can't be looked into is named like a skill without files. */
export function readSkills(home: string, budget: ReadBudget): Skill[] {
  const root = join(home, 'skills')
  if (!hasFolder(root, 'skills')) return []
  const brought = broughtByHermes(root)
  const found: Skill[] = []
  const walk = (folder: string, depth: number) => {
    budget.check()
    const unopened = (name: string, why: string) =>
      found.push(cleanSkill({ name, builtin: false, files: [], left: [{ path: '.', why }] }))
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(folder, { withFileTypes: true })
    } catch (error) {
      if (depth === 0) throw error
      unopened(basename(folder), 'This folder couldn’t be read.')
      return
    }
    // A link in the place of SKILL.md too: the skill is then shown with the reason.
    if (depth > 0 && entries.some((entry) => entry.name === SKILL_FILE && !entry.isDirectory())) {
      found.push(readSkill(folder, brought, budget))
      return
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : 1))
    for (const entry of entries) {
      // Hidden: Hermes' own lists and the skills it put away.
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
      if (entry.isSymbolicLink()) unopened(entry.name, LINK)
      else if (!entry.isDirectory()) continue
      else if (SECRET_FOLDER.test(entry.name)) unopened(entry.name, SECRET)
      else if (depth >= MAX_DEPTH) unopened(entry.name, 'It lies too many folders deep.')
      else walk(join(folder, entry.name), depth + 1)
    }
  }
  walk(root, 0)
  return found
}
