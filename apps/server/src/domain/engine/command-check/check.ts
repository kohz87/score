import { GIT_ROWS } from './git-words.ts'
import { foldHomes, normalise } from './normalise.ts'
import { BLOCKED_ROWS } from './patterns-blocked.ts'
import { FILE_ROWS } from './patterns-files.ts'
import { SYSTEM_ROWS } from './patterns-system.ts'
import { VCS_ROWS } from './patterns-vcs.ts'
import { SCORE_ROWS, TOO_COMPLEX } from './score-patterns.ts'
import { split } from './split.ts'
import { CheckText, type PatternRow } from './text.ts'
import type { CommandCheck } from './types.ts'

// A help for the person, not a wall: the wall is the sandbox. So whatever Score isn't sure of is a match.

const MAX_BYTES = 32_768
/** More places than this are read as one text: a test for each would cost more than the text is long. */
const MAX_TEXTS = 32

/** Every category a match can name, beside `TOO_COMPLEX`. */
export const DANGEROUS_ROWS: readonly PatternRow[] = [
  ...FILE_ROWS,
  ...SYSTEM_ROWS,
  ...VCS_ROWS,
  ...GIT_ROWS,
  ...SCORE_ROWS,
]

function textsOf(sources: readonly string[], folded: boolean): CheckText[] {
  const joined = sources.length > MAX_TEXTS ? [sources.join('\n')] : sources
  const texts = new Set<string>()
  for (const source of joined) {
    texts.add(source)
    if (folded) texts.add(foldHomes(source))
  }
  return [...texts].map((text) => new CheckText(text))
}

const matches = (row: PatternRow, texts: readonly CheckText[]): boolean =>
  texts.some(
    (text) =>
      (row.needs.length === 0 || row.needs.some((need) => text.low.includes(need))) &&
      row.test(text),
  )

function judge(command: string): CommandCheck {
  const { parts, contexts, text, tooComplex, broken } = split(command)
  // A line break after a backslash starts no command, so it goes from the raw text too: `echo \⏎reboot` only prints.
  const whole = [text.replace(/\\\r?\n/g, ''), normalise(text)]
  const rewritten = contexts.flatMap(({ plain, direct }) => (direct ? [plain, direct] : [plain]))
  const all = textsOf([...whole, ...rewritten.map(normalise)], true)
  // Where the reading went wrong, what is quoted isn't known, so everything counts as unquoted.
  const bare = textsOf(
    [...contexts.map((context) => normalise(context.bare)), ...(broken ? whole : [])],
    false,
  )
  const hit = (row: PatternRow): boolean => matches(row, row.unquoted ? bare : all)

  const blocked = BLOCKED_ROWS.find(hit)
  if (blocked) return { kind: 'blocked', key: blocked.key }
  const tooLong = Buffer.byteLength(command) > MAX_BYTES
  const keys = new Set(tooLong ? [] : DANGEROUS_ROWS.filter(hit).map(({ key }) => key))
  if (tooComplex || tooLong) keys.add(TOO_COMPLEX)
  if (keys.size === 0) return { kind: 'clear', parts }
  return { kind: 'match', keys: [...keys].sort(), parts, ...(broken ? { partial: true } : {}) }
}

/** Names what is dangerous in a shell command. It runs nothing, never throws, and ends in time linear to the command. */
export function checkCommand(command: string): CommandCheck {
  try {
    return judge(command)
  } catch {
    return { kind: 'match', keys: [TOO_COMPLEX], parts: [command], partial: true }
  }
}
