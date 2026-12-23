// Where a comment on a line stands when the file is another one by now (RT.U4-6). Pure. The comment keeps the text of its line
// with two lines before and after; the file itself keeps nothing of it.

/** As the editor counts them. */
export const linesOf = (text: string): string[] => text.split(/\r\n?|\n/)

export interface Anchor {
  /** From 1, when the comment was written, like the texts. */
  line: number
  lineText: string
  /** Each line with a line end, so that one empty line isn't none. */
  before: string
  after: string
}
export interface Place {
  place: 'here' | 'moved' | 'gone'
  line: number
}

const AROUND = 2
/** Of a line beside it. Its own line is kept whole. */
const BESIDE_MAX = 1_000

const beside = (line: string): string => line.slice(0, BESIDE_MAX).toWellFormed()
const packed = (lines: string[]): string => lines.map((line) => `${beside(line)}\n`).join('')
const unpacked = (text: string): string[] => text.split('\n').slice(0, -1)

/** Null: the file has no such line. */
export function anchorAt(lines: readonly string[], line: number): Anchor | null {
  const lineText = lines[line - 1]
  if (lineText === undefined) return null
  return {
    ...{ line, lineText },
    before: packed(lines.slice(Math.max(0, line - 1 - AROUND), line - 1)),
    after: packed(lines.slice(line, line + AROUND)),
  }
}

/**
 * `here` and `moved` are always a line with the same text. Of several, the one whose neighbours are the most like the old ones
 * wins, then the nearest: two equal braces are told apart by what stands around them. `lines`: null when the file can't be read.
 */
export function placeOf(anchor: Anchor, lines: readonly string[] | null): Place {
  const before = unpacked(anchor.before).reverse()
  const after = unpacked(anchor.after)
  let best: { line: number; alike: number; far: number } | undefined
  for (const [at, text] of (lines ?? []).entries()) {
    if (text !== anchor.lineText) continue
    let alike = 0
    for (let n = 0; n < AROUND; n += 1) {
      // Nothing on both sides is alike too: the file begins or ends there.
      const [above, below] = [lines![at - 1 - n], lines![at + 1 + n]]
      if ((above === undefined ? undefined : beside(above)) === before[n]) alike += 1
      if ((below === undefined ? undefined : beside(below)) === after[n]) alike += 1
    }
    const line = at + 1
    const far = Math.abs(line - anchor.line)
    if (!best || alike > best.alike || (alike === best.alike && far < best.far))
      best = { line, alike, far }
  }
  if (!best) return { place: 'gone', line: anchor.line }
  return { place: best.line === anchor.line ? 'here' : 'moved', line: best.line }
}
