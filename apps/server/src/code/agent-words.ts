import type { Place } from './comment-place.ts'
import { escapeUnseen } from '../runtimes/score/tools/card.ts'

// What an agent is told of a comment or a review (RT.U4-6). Pure. Paths, names and lines were written by agents: they stand in
// quotes that they can't end themselves, with what can't be seen written out, so the person reads all that the agent reads.

const LINE_MAX = 1_000
const LIST_MAX_CHARS = 6_000

const longestTicks = (text: string): number =>
  (text.match(/`+/g) ?? []).reduce((most, run) => Math.max(most, run.length), 0)

/** On one line. */
export function codeSpan(text: string): string {
  const shown = escapeUnseen(text).replaceAll('\n', '\\u{a}').replaceAll('\t', '\\u{9}')
  const ticks = '`'.repeat(longestTicks(shown) + 1)
  // Beside a backtick of its own the quote would be a longer one.
  return shown.includes('`') ? `${ticks} ${shown} ${ticks}` : `${ticks}${shown}${ticks}`
}

function lineBlock(line: string): string {
  const cut = line.length > LINE_MAX ? `${line.slice(0, LINE_MAX).toWellFormed()}…` : line
  const shown = escapeUnseen(cut)
  const fence = '`'.repeat(Math.max(3, longestTicks(shown) + 1))
  return `${fence}\n${shown}\n${fence}`
}

/**
 * The person's words come last and as they are: a quote they leave open has nothing after it to take in. `folder`: when it isn't
 * the agent's own.
 */
export function commentWords(comment: {
  path: string
  lineText: string
  at: Place
  folder: string | null
  text: string
}): string {
  const { path, lineText, at, folder, text } = comment
  const where = folder === null ? '' : ` in the folder ${codeSpan(folder)}`
  const line =
    at.place === 'gone'
      ? `The line isn’t in the file any more. It was line ${at.line}:`
      : `The line:`
  return `Comment on ${codeSpan(path)}, line ${at.line}${where}. ${line}\n\n${lineBlock(lineText)}\n\n${text}`
}

export interface ReviewWords {
  branch: string
  base: string
  commitId: string
  folder: string
  /** All that was changed. */
  files: readonly string[]
  /** `whole`: every change is in the attached file. `part`: not those of `left`. `none`: there is no attached file. */
  attached: 'whole' | 'part' | 'none'
  left: readonly string[]
  /** How many of the changed files have a name that says they hold a secret. The names stay here. */
  secret: number
}

function listed(paths: readonly string[]): string {
  const lines: string[] = []
  let size = 0
  for (const path of paths) {
    const line = `- ${codeSpan(path)}`
    size += line.length + 1
    if (size > LIST_MAX_CHARS) break
    lines.push(line)
  }
  const more = paths.length - lines.length
  return [...lines, ...(more > 0 ? [`- and ${more} more`] : [])].join('\n')
}

export function reviewWords(review: ReviewWords): string {
  const { branch, base, commitId, folder, files, attached, left, secret } = review
  const changes = {
    whole: 'The changes are in the attached file.',
    part: `The changes are in the attached file, but not those of these files. Read them in the folder:\n${listed(left)}`,
    none: `The changes are too many to attach. Read them in the folder. These files were changed:\n${listed(files)}`,
  }[attached]
  return [
    `Please review the branch ${codeSpan(branch)} against ${codeSpan(base)}, at commit ${codeSpan(commitId)}, in the folder ${codeSpan(folder)}.`,
    changes,
    ...(secret > 0 ? [`Changed files not shown, because they may hold secrets: ${secret}.`] : []),
    'Write each finding on a line of its own, as `path:line: what you found`, with the path from the top of the folder and the line’s number in the new file. Score shows it at that line.',
  ].join('\n\n')
}

/** For the agent only: of a long attached file it is given the start. */
export const restWords = (paths: readonly string[]): string =>
  `\n\nYou are given only the start of the attached file. Read these changed files in the folder:\n${listed(paths)}`
