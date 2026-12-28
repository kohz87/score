import {
  CODE_LOG_MAX,
  GitChangeSchema,
  GitCommitIdSchema,
  type GitChange,
  type GitLogEntry,
  type GitRemote,
  type GitState,
} from '@score/contract'
import { redactKeys } from '../../redact-keys.ts'
import { plainOutput } from '../../runtimes/score/sandbox/clean-pieces.ts'
import type { RawState } from './git-run.ts'
import { isBranch } from './refs.ts'

// What Git printed about a folder, as the contract has it (RT.U4-4). Pure. Every name and text in it is an agent's.

const PATH_MAX = 4096
const TEXT_MAX = 500
const LAST_SECOND = Date.UTC(9999, 0) / 1000

/** The name these bytes are, or null when no text is exactly this name: then it can't be shown, nor sent back. */
export function nameOf(latin1: string): string | null {
  try {
    const name = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      Buffer.from(latin1, 'latin1'),
    )
    return name !== '' && name.length <= PATH_MAX ? name : null
  } catch {
    return null
  }
}

/** For reading: on one line, without control codes. */
export const wordsOf = (latin1: string, max = TEXT_MAX): string => {
  // Longer than what is kept, so that no sequence is halved at the end that is shown.
  const text = plainOutput(Buffer.from(latin1.slice(0, max * 8), 'latin1').toString('utf8'))
  return [...text.replace(/\s+/gu, ' ').trim()].slice(0, max).join('')
}

const KINDS: Readonly<Record<string, GitChange['kind']>> = {
  ...{ A: 'added', M: 'changed', D: 'removed', R: 'renamed', C: 'copied', T: 'type' },
}
/** Where the path begins, by the first letter of the line. */
const FIELDS: Readonly<Record<string, number>> = { '1': 8, '2': 9, u: 10, '?': 1 }

/** Null: its name can't be shown. */
export function changeOf(row: RawState['rows'][number]): GitChange | null {
  const kind = row.line[0] ?? ''
  const words = row.line.split(' ')
  const fields = FIELDS[kind]
  if (fields === undefined) return null
  const path = nameOf(words.slice(fields).join(' '))
  const from = row.from === null ? undefined : nameOf(row.from)
  if (path === null || from === null) return null
  const { entry, binary } = row
  const common = { path, entry, binary }
  if (kind === '?')
    return {
      ...common,
      ...{ kind: 'added', staged: false, unstaged: true, submodule: path.endsWith('/') },
    }
  const [x = '.', y = '.'] = words[1] ?? ''
  const submodule = words[2]?.startsWith('S') ?? false
  if (kind === 'u') return { ...common, kind: 'conflict', staged: false, unstaged: true, submodule }
  // Added and then changed is still new; and a name that moved says so, whatever happened to its text.
  const letter = 'RC'.includes(y) && y !== '' ? y : x === '.' ? y : x
  const change = GitChangeSchema.safeParse({
    ...{ ...common, submodule, staged: x !== '.', unstaged: y !== '.' },
    ...{ kind: KINDS[letter], ...(from !== undefined && { from }) },
  })
  return change.success ? change.data : null
}

function logOf(text: string): GitLogEntry[] {
  // The last piece is what comes after the last NUL: nothing, or half a commit.
  const parts = text.split('\0').slice(0, -1)
  return Array.from({ length: Math.floor(parts.length / 4) }, (_, n) => parts.slice(n * 4))
    .slice(0, CODE_LOG_MAX)
    .flatMap(([id = '', seconds = '', author = '', subject = '']) => {
      if (!GitCommitIdSchema.safeParse(id).success) return []
      const time = Math.min(Math.max(Number(seconds) || 0, 0), LAST_SECOND)
      const at = new Date(time * 1000).toISOString()
      return [{ id, at, author: wordsOf(author, 200), subject: wordsOf(subject) }]
    })
}

/** Without the password some write into an address. */
const addressOf = (latin1: string): string =>
  redactKeys(wordsOf(latin1, 2000).replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, '$1'))

/** The remote of a branch, as the folder has it: its name and address are whatever an agent wrote there. */
export function remoteIn(
  settings: ReadonlyMap<string, string>,
  branch: string | null,
): GitRemote | null {
  const names = [...settings.keys()].flatMap((key) => /^remote\.(.*)\.url$/s.exec(key)?.[1] ?? [])
  const wanted = [settings.get(`branch.${branch}.remote`), 'origin', ...names]
  const found = wanted.find((name) => name !== undefined && names.includes(name))
  return found === undefined
    ? null
    : { name: found, address: settings.get(`remote.${found}.url`) ?? '' }
}
/** Every remote, by its name; the address without a password, and one that no setting could hold is left out. */
export function remotesOf(settings: ReadonlyMap<string, string>): GitRemote[] {
  return [...settings].flatMap(([key, value]) => {
    const name = nameOf(/^remote\.(.*)\.url$/s.exec(key)?.[1] ?? '')
    // The name alone says who signs in with SSH, and is no secret.
    const address = redactKeys(
      wordsOf(value, 2000).replace(/^([a-z][a-z0-9+.-]*:\/\/)([^/@]*)@/i, (all, way, who) =>
        /ssh/i.test(String(way)) && !String(who).includes(':') ? String(all) : String(way),
      ),
    )
    const holds = name !== null && isBranch(name) && address !== '' && !address.startsWith('-')
    return holds ? [{ name, address }] : []
  })
}
function remoteOf(settings: ReadonlyMap<string, string>, branch: string | null): GitRemote | null {
  const found = remoteIn(settings, branch)
  if (found === null) return null
  const address = addressOf(found.address)
  const name = wordsOf(found.name, 200)
  return name === '' || address === '' ? null : { name, address }
}

export const settingsOf = (raw: string): ReadonlyMap<string, string> =>
  new Map(
    raw.split('\0').flatMap((one) => {
      const end = one.indexOf('\n')
      return end < 0 ? [] : [[one.slice(0, end), one.slice(end + 1)] as const]
    }),
  )

const HEADS = 'refs/heads/'
/** `raw`: scopes and names in turns. Settings of the call itself are Score's own. */
export function namesPrograms(raw: string | null): boolean {
  if (raw === null) return true
  const parts = raw.split('\0')
  return parts.some((part, n) => n % 2 === 0 && (part === 'local' || part === 'worktree'))
}

/** `hooks`: whether `.git/hooks` has some, which the box can't see. */
export function stateOf(raw: RawState, hooks: boolean): GitState {
  const head = (name: string) =>
    raw.heads.find((line) => line.startsWith(`# branch.${name} `))?.slice(10 + name.length)
  const oid = head('oid')
  const changes = raw.rows.map(changeOf)
  const shown = changes.filter((change) => change !== null)
  const settings = settingsOf(raw.settings)
  const branch = raw.ref?.startsWith(HEADS) ? raw.ref.slice(HEADS.length) : null
  const own = remoteIn(settings, branch)?.name
  const there = own !== undefined && raw.there?.remote === own ? raw.there : null
  const name = branch === null ? null : (nameOf(branch) ?? wordsOf(branch))
  const branches = raw.branches
    .split('\n')
    .slice(0, -1)
    .flatMap((ref) => nameOf(ref.slice(HEADS.length)) ?? [])
    .filter(isBranch)
  return {
    branch: name || null,
    branches,
    head: GitCommitIdSchema.safeParse(oid).data ?? null,
    ...{ ahead: there?.ahead ?? 0, behind: there?.behind ?? 0, atRemote: there !== null },
    remote: remoteOf(settings, branch),
    changes: shown,
    notShown: raw.more + changes.length - shown.length,
    hooks: hooks || Boolean(settings.get('core.hookspath')),
    programs: namesPrograms(raw.programs),
    log: logOf(raw.log),
  }
}

const written = (char: string) =>
  `<U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}>`
/** Not the line's end and the tab: control codes, and what turns the direction of a text or can't be seen. */
const HIDDEN = /[^\P{Cc}\n\t]|[\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/gu

/**
 * A diff for reading. What can't be seen is written out and not taken out, for this is where a person looks for it. The `\r` of
 * a line's end is left out, unless some of the lines have it and others don't.
 */
export function diffText(latin1: string): string {
  const text = Buffer.from(latin1, 'latin1').toString('utf8')
  const lines = text
    .split('\n')
    .filter((line) => /^[ +-]/.test(line) && !/^(?:\+\+\+|---) /.test(line))
  const mixed =
    lines.some((line) => line.endsWith('\r')) && lines.some((line) => !line.endsWith('\r'))
  return (mixed ? text : text.replaceAll('\r\n', '\n')).replace(HIDDEN, written)
}
