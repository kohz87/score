import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { z } from 'zod'
import { realOf } from '../asks/files.ts'

// Which checks of its own a folder has, as Claude Code finds them when it starts there (docs/runbooks/LW-1-real-check.md,
// point 2): its two files of settings, or for a linked worktree the shared one here and the main copy's local one. Nothing of
// a folder above. Names and digests leave this file, never what is in one.

const MAX_BYTES = 1024 * 1024
/** Beside a check's file, others of the same kind that it may be made of. */
const MAX_BESIDE = 200

const Hook = z.looseObject({
  type: z.string(),
  command: z.string().optional(),
  args: z.array(z.string()).optional(),
  timeout: z.number().positive().optional(),
  onFailure: z.string().optional(),
  if: z.unknown().optional(),
})
const Group = z.looseObject({ matcher: z.string().optional(), hooks: z.array(Hook).default([]) })
const Settings = z.looseObject({
  disableAllHooks: z.boolean().optional(),
  hooks: z.record(z.string(), z.array(Group)).default({}),
})

export interface Check {
  /** Its file, as a person finds it. */
  name: string
  command: string
  args: string[] | null
  timeoutMs: number
  /** A check that fails itself refuses the command. */
  blocks: boolean
}
export interface FolderChecks {
  instructions: string[]
  /** Before a command; only those Score can try. */
  before: Check[]
  after: string[]
  /** Checks before a command that Score can't try, by name. */
  untried: string[]
  /** Something of it can't be read, so nobody knows what it does. */
  unreadable: string | null
  /** A digest for each file, by its name. */
  files: Record<string, string>
}

const read = (path: string): string | null | undefined => {
  try {
    const stat = statSync(path)
    return stat.isFile() && stat.size <= MAX_BYTES ? readFileSync(path, 'utf8') : null
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : null
  }
}

function digest(path: string): string {
  try {
    const stat = statSync(path)
    if (!stat.isFile()) return 'none'
    // A program such as Python itself: another one has another size or time.
    if (stat.size > MAX_BYTES) return `${stat.size}:${stat.mtimeMs}`
    return createHash('sha256').update(readFileSync(path)).digest('hex')
  } catch {
    return 'none'
  }
}

/** The main copy of a linked worktree; null: the folder is no such. */
function mainOf(folder: string): string | null {
  const link = read(join(folder, '.git'))
  const to = link ? /^gitdir: (.+)$/m.exec(link)?.[1]?.trim() : undefined
  if (!to) return null
  const at = /^(.*)\/\.git\/worktrees\/[^/]+$/.exec(resolve(folder, to))
  return at ? at[1]! : null
}

/** Whether the group is for commands. One that can't be read counts, and is then unreadable. */
function forCommands(matcher: string | undefined): boolean | null {
  if (matcher === undefined || matcher === '' || matcher === '*') return true
  try {
    return new RegExp(`^(?:${matcher})$`).test('Bash')
  } catch {
    return null
  }
}

/** The files a check names. */
function filesIn(words: string, folder: string): string[] {
  const said = words
    .replace(/\$\{?CLAUDE_PROJECT_DIR\}?/g, () => folder)
    .match(/"[^"]*"|'[^']*'|[^\s;|&<>()"']+/g)
  const paths = (said ?? []).map((one) => one.replace(/^["']|["']$/g, ''))
  const found = paths.flatMap((one) =>
    one.includes('/') || extname(one) ? [resolve(folder, one)] : [],
  )
  return [...new Set(found)].filter((path) => {
    try {
      return statSync(path).isFile()
    } catch {
      return false
    }
  })
}

function besides(path: string): string[] {
  const kind = extname(path)
  if (kind === '') return []
  try {
    return readdirSync(dirname(path))
      .filter((name) => extname(name) === kind)
      .sort()
      .slice(0, MAX_BESIDE)
      .map((name) => join(dirname(path), name))
  } catch {
    return []
  }
}

const INSTRUCTIONS = ['AGENTS.md', 'CLAUDE.md', 'CLAUDE.local.md', '.claude/CLAUDE.md']

/** `folder`: any way to it. The same files give the same answer. */
export function checksOf(given: string): FolderChecks {
  const folder = realOf(given)
  const inside = `${folder}/`
  const nameOf = (path: string) =>
    path.startsWith(inside)
      ? path.slice(inside.length)
      : `${basename(dirname(path))}/${basename(path)}`
  const main = mainOf(folder)
  const settings = [
    join(folder, '.claude', 'settings.json'),
    join(main ?? folder, '.claude', 'settings.local.json'),
  ]
  const found: FolderChecks = {
    ...{ before: [], after: [], untried: [], unreadable: null, files: {} },
    instructions: INSTRUCTIONS.filter((name) => typeof read(join(folder, name)) === 'string'),
  }
  let off = false
  for (const path of settings) {
    const text = read(path)
    if (text === undefined) continue
    found.files[nameOf(path)] = digest(path)
    let parsed
    try {
      parsed = Settings.safeParse(JSON.parse(text ?? ''))
    } catch {
      parsed = null
    }
    if (!parsed?.success) {
      found.unreadable = nameOf(path)
      continue
    }
    off ||= parsed.data.disableAllHooks === true
    for (const [event, groups] of Object.entries(parsed.data.hooks)) {
      if (event !== 'PreToolUse' && event !== 'PostToolUse') continue
      for (const { matcher, hooks } of groups) {
        const fits = event === 'PostToolUse' || forCommands(matcher)
        if (fits === null) found.unreadable = nameOf(path)
        if (!fits) continue
        for (const hook of hooks) {
          const words = [hook.command ?? '', ...(hook.args ?? [])]
          const files = filesIn(words.join(' '), folder)
          // Of what runs it (`python3`) and what it is, the last is what a person knows it by.
          const own = files.filter((one) => extname(one) !== '')
          const name = own.length > 0 ? nameOf(own.at(-1)!) : `a command in ${nameOf(path)}`
          for (const file of [...files, ...own.flatMap(besides)])
            found.files[nameOf(file)] = digest(file)
          if (event === 'PostToolUse') {
            found.after.push(name)
            continue
          }
          if (hook.type !== 'command' || !hook.command || hook.if !== undefined) {
            found.untried.push(name)
            continue
          }
          found.before.push({
            ...{ name, command: hook.command, args: hook.args ?? null },
            timeoutMs: Math.min((hook.timeout ?? 60) * 1000, 20_000),
            blocks: hook.onFailure === 'block',
          })
        }
      }
    }
  }
  if (off) Object.assign(found, { before: [], after: [], untried: [] })
  found.after = [...new Set(found.after)]
  found.untried = [...new Set(found.untried)]
  return found
}

/** The names of the files that aren't as they were. */
export function changedFiles(was: Record<string, string>, now: Record<string, string>): string[] {
  const names = new Set([...Object.keys(was), ...Object.keys(now)])
  return [...names].filter((name) => was[name] !== now[name]).sort()
}
