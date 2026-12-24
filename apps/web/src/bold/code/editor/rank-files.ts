import { nameOf, parentOf } from '../code-words.ts'

// "Go to a file": which files fit what is typed, the nearest first (RT.U4-13). Pure.

export interface Ranked {
  path: string
  /** The letters of the path that were typed. */
  marks: ReadonlySet<number>
}
export const SHOWN_MAX = 50

/** "feed.ts:12" is a file and a line in it. */
export function askedFor(typed: string): { words: string; line: number | null } {
  const [, words = typed, line] = /^(.*?):(\d*)$/.exec(typed.trim()) ?? []
  return { words, line: line ? Number(line) : null }
}

const run = (from: number, length: number) => Array.from({ length }, (_, at) => from + at)
/** How well one word fits, 0 the best; null when it doesn't. */
function fit(path: string, word: string): { cost: number; marks: number[] } | null {
  const all = path.toLowerCase()
  const start = all.length - nameOf(all).length
  const inName = all.indexOf(word, start)
  if (inName >= 0) {
    const cost = inName === start ? (all.length === start + word.length ? 0 : 1) : 2
    return { cost, marks: run(inName, word.length) }
  }
  const inPath = all.lastIndexOf(word)
  if (inPath >= 0) return { cost: 3, marks: run(inPath, word.length) }
  // The letters one after the other, in the name or else anywhere.
  for (const [cost, from] of [
    [4, start],
    [5, 0],
  ] as const) {
    const marks: number[] = []
    let at = from
    for (const letter of word) {
      at = all.indexOf(letter, at)
      if (at < 0) break
      marks.push(at)
      at += letter.length
    }
    if (at >= 0) return { cost, marks }
  }
  return null
}

/** How many folders lie between two files. */
export function stepsBetween(a: string, b: string): number {
  const [one, two] = [a, b].map((path) => parentOf(path).split('/').filter(Boolean))
  let same = 0
  while (same < one!.length && one![same] === two![same]) same += 1
  return one!.length + two!.length - 2 * same
}

/** `open`: the files of the tabs, the one that is shown first; they lead while nothing is typed. */
export function rankFiles(
  files: readonly string[],
  words: string,
  open: readonly string[],
): { shown: Ranked[]; count: number } {
  const parts = words.toLowerCase().split(/\s+/).filter(Boolean)
  const here = open[0] ?? ''
  const found = files.flatMap((path) => {
    const fits = parts.map((part) => fit(path, part))
    if (fits.some((one) => one === null)) return []
    const isOpen = parts.length === 0 && open.indexOf(path) > 0
    const cost = fits.reduce((sum, one) => sum + one!.cost, 0) - (isOpen ? 1 : 0)
    return [{ path, cost, steps: stepsBetween(path, here), fits }]
  })
  found.sort(
    (a, b) =>
      a.cost - b.cost ||
      a.steps - b.steps ||
      a.path.length - b.path.length ||
      (a.path < b.path ? -1 : 1),
  )
  const shown = found
    .slice(0, SHOWN_MAX)
    .map(({ path, fits }) => ({ path, marks: new Set(fits.flatMap((one) => one!.marks)) }))
  return { shown, count: found.length }
}
