import { readFileSync, statSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { z } from 'zod'
import { realOf } from '../asks/files.ts'
import { digest, MAX_BYTES, watch } from './rules-watch.ts'

// Which checks of its own a folder has, as Claude Code finds them when it starts there (docs/runbooks/LW-1-real-check.md,
// point 2): its two files of settings, or for a linked worktree the shared one here and the main copy's local one. Nothing of
// a folder above. Names and digests leave this file, never what is in one.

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
  /** What a check may use that Score doesn't see, in words. */
  unseen: string[]
  /** A digest for each file, by its name: below the folder, or its full path. */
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

/** The main copy of a linked worktree; null: the folder is no such. */
export function mainOf(folder: string): string | null {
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

const INSTRUCTIONS = ['AGENTS.md', 'CLAUDE.md', 'CLAUDE.local.md', '.claude/CLAUDE.md']

/** `folder`: any way to it. The same files give the same answer. */
export function checksOf(given: string, env: Record<string, string>): FolderChecks {
  const folder = realOf(given)
  const inside = `${folder}/`
  const nameOf = (path: string) => (path.startsWith(inside) ? path.slice(inside.length) : path)
  const main = mainOf(folder)
  const settings = [
    join(folder, '.claude', 'settings.json'),
    join(main ?? folder, '.claude', 'settings.local.json'),
  ]
  const found: FolderChecks = {
    ...{ before: [], after: [], untried: [], unreadable: null, unseen: [], files: {} },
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
          // An argument is one word, whatever is in it.
          const line = hook.args
            ? words.map((word) => `"${word.replace(/["\\]/g, '\\$&')}"`)
            : words
          const seen = watch(line.join(' '), folder, env)
          // Of what runs it (`python3`) and what it is, the last is what a person knows it by.
          const own = seen.named.filter((one) => extname(one) !== '')
          const name = own.length > 0 ? nameOf(own.at(-1)!) : `a command in ${nameOf(path)}`
          for (const [file, made] of seen.files) found.files[nameOf(file)] = made
          if (event === 'PostToolUse') {
            found.after.push(name)
            continue
          }
          if (hook.type !== 'command' || !hook.command || hook.if !== undefined) {
            found.untried.push(name)
            continue
          }
          for (const why of seen.unseen) found.unseen.push(`${name}: ${why}`)
          found.before.push({
            ...{ name, command: hook.command, args: hook.args ?? null },
            timeoutMs: Math.min((hook.timeout ?? 60) * 1000, 20_000),
            blocks: hook.onFailure === 'block',
          })
        }
      }
    }
  }
  if (off) Object.assign(found, { before: [], after: [], untried: [], unseen: [] })
  found.after = [...new Set(found.after)]
  found.untried = [...new Set(found.untried)]
  return found
}

/** A digest of a big file or one of secrets, which isn't read: its place, size and times, never the same in two folders. */
const UNREAD = /^\d+:\d+:/
/**
 * What the checks of a copy have that those of its original hadn't, by name. What didn't come along (a list outside Git) isn't
 * another check: their answers tell.
 */
export function newInCopy(
  was: Record<string, string>,
  now: Record<string, string>,
  original: string,
): string[] {
  const own = (name: string) =>
    name.startsWith(`${original}/`) ? name.slice(original.length + 1) : name
  return Object.keys(now)
    .filter((name) => {
      const before = was[name] ?? was[own(name)]
      return before !== WRITTEN && before !== now[name] && !UNREAD.test(now[name]!)
    })
    .sort()
}

/** In place of a digest: the checks write this file themselves whenever they are asked. */
export const WRITTEN = 'written'
/** The names of the files that aren't as they were. */
export function changedFiles(was: Record<string, string>, now: Record<string, string>): string[] {
  const names = new Set([...Object.keys(was), ...Object.keys(now)])
  return [...names].filter((name) => was[name] !== WRITTEN && was[name] !== now[name]).sort()
}
