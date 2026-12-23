// What a run's recorded changes say about the text before it (RT.U4-9). They are diffs that were made for reading: some have no
// place in the file, some are cut, and keys are taken out. Whatever isn't certain gives no answer, for it would be written into
// the person's file.

/** A file's text; null: there is no file. */
export type Text = string | null

interface Hunk {
  /** A piece that was changed at a place nobody recorded. */
  fragment: boolean
  oldStart: number
  newStart: number
  /** With their line ends; the last line of a text may have none. */
  old: string[]
  new: string[]
}
interface Change {
  creates: boolean
  /** Whoever recorded it knew that there was no file. `/dev/null` alone is what many tools write for every "Add". */
  wasAbsent: boolean
  removes: boolean
  hunks: Hunk[]
}

const HEAD = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/
const NO_END = '\\ No newline at end of file'
/** What Git writes before the names, and what doesn't change a text. */
const PREAMBLE = /^(?:diff --git |index |(?:new|deleted) file mode )/
const linesOf = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+/g) ?? []

/** Null: it doesn't say all of what was changed. */
export function parseChange(diff: string): Change | null {
  // A key that was taken out would be written into the file as these letters.
  if (diff.includes('[redacted]')) return null
  const lines = diff.split('\n')
  if (lines.at(-1) === '') lines.pop()
  let at = 0
  while (PREAMBLE.test(lines[at] ?? '')) at += 1
  const wasAbsent = lines.slice(0, at).some((line) => line.startsWith('new file mode '))
  const [from, to] = [lines[at], lines[at + 1]]
  if (!from?.startsWith('--- ') || !to?.startsWith('+++ ')) return null
  const change: Change = {
    ...{ creates: from === '--- /dev/null', wasAbsent },
    removes: to === '+++ /dev/null',
    hunks: [],
  }
  at += 2
  while (at < lines.length) {
    const head = HEAD.exec(lines[at++]!)
    if (!head || head[5]!.includes('line ends not shown')) return null
    const hunk: Hunk = {
      ...{ fragment: head[5]!.includes('fragment'), old: [], new: [] },
      ...{ oldStart: Number(head[1]), newStart: Number(head[3]) },
    }
    const left = { old: Number(head[2] ?? 1), new: Number(head[4] ?? 1) }
    let last = ''
    while (left.old > 0 || left.new > 0 || lines[at] === NO_END) {
      const line = lines[at++]
      if (line === undefined) return null
      if (line === NO_END) {
        if (last === '') return null
        if (last !== '+') hunk.old.push(hunk.old.pop()!.slice(0, -1))
        if (last !== '-') hunk.new.push(hunk.new.pop()!.slice(0, -1))
        last = ''
        continue
      }
      last = line[0] ?? ''
      if (!' +-'.includes(last) || last === '') return null
      if (last !== '+' && (left.old -= 1) >= 0) hunk.old.push(`${line.slice(1)}\n`)
      if (last !== '-' && (left.new -= 1) >= 0) hunk.new.push(`${line.slice(1)}\n`)
      if (left.old < 0 || left.new < 0) return null
    }
    change.hunks.push(hunk)
  }
  return isWhole(change) ? change : null
}

function isWhole({ creates, removes, hunks }: Change): boolean {
  if (creates && removes) return false
  if (creates || removes)
    return hunks.length <= 1 && hunks.every((one) => one[creates ? 'old' : 'new'].length === 0)
  if (hunks.length === 0) return false
  if (hunks.some(({ fragment }) => fragment))
    return hunks.every((one) => one.fragment && !lostQuotes(one))
  // A file that was written whole looks like this: what was there before isn't in it.
  if (hunks.some(({ old, oldStart }) => old.length === 0 && oldStart === 0)) return false
  // Two diffs of two states, one after the other, would give places that don't belong together.
  let shift = 0
  let end = 0
  for (const one of hunks) {
    const [from, to] = placesOf(one)
    if (from < end || to - from !== shift) return false
    end = from + one.old.length
    shift += one.new.length - one.old.length
  }
  return true
}

/**
 * Claude Code finds “a” when its model asks for "a", and gives what it writes the same quotes. So a piece that is found with its
 * plain quotes stood there with plain ones; with no such quote left in it nobody can say.
 */
const lostQuotes = ({ old, new: now }: Hunk): boolean =>
  ['"', "'"].some((quote) => old.join('').includes(quote) && !now.join('').includes(quote))

const plain = (text: string) => text.replace(/[“”]/g, '"').replace(/[‘’]/g, "'")

/** From 0. A side without lines is counted from the line before it. */
const placesOf = ({ old, new: now, oldStart, newStart }: Hunk): [number, number] => [
  old.length === 0 ? oldStart : oldStart - 1,
  now.length === 0 ? newStart : newStart - 1,
]

/** Puts `into` in the place of `from`, where the hunk says it is or, for a fragment, at the one place where it stands. */
function put(text: string, hunk: Hunk, place: number, from: string[], into: string[]): Text {
  if (hunk.fragment) {
    const [old, next] = [from.join(''), into.join('')]
    const found = old === '' ? -1 : text.indexOf(old)
    // Once, whichever quotes: the other one could be what the edit made.
    if (found < 0 || plain(text).indexOf(plain(old)) !== found) return null
    if (plain(text).includes(plain(old), found + 1)) return null
    return text.slice(0, found) + next + text.slice(found + old.length)
  }
  const lines = linesOf(text)
  if (place < 0 || place > lines.length || from.some((line, n) => lines[place + n] !== line))
    return null
  lines.splice(place, from.length, ...into)
  // Only the last line may have no end.
  return lines.slice(0, -1).every((line) => line.endsWith('\n')) ? lines.join('') : null
}

/** `undefined`: it can't be known. */
type Known = Text | undefined

function step(change: Change, text: Text, back: boolean): Known {
  const [starts, ends] = back ? [change.removes, change.creates] : [change.creates, change.removes]
  const [fromSide, toSide] = back ? (['new', 'old'] as const) : (['old', 'new'] as const)
  if (starts) return text === null ? (change.hunks[0]?.[toSide].join('') ?? '') : undefined
  if (text === null) return undefined
  if (ends) return text === (change.hunks[0]?.[fromSide].join('') ?? '') ? null : undefined
  let now: Text = text
  // From the last to the first, so that the places of those before it stay what they were; a fragment has none, and those of
  // one step were made one after the other.
  const fragments = change.hunks[0]!.fragment
  const order = back || !fragments ? change.hunks.toReversed() : change.hunks
  for (const hunk of order) {
    if (now === null) return undefined
    now = put(now, hunk, placesOf(hunk)[back ? 1 : 0], hunk[fromSide], hunk[toSide])
  }
  return now ?? undefined
}

function through(changes: readonly Change[], text: Text, back: boolean): Known {
  let now: Known = text
  for (const change of back ? changes.toReversed() : changes) {
    // Half-way through a run the file may have had a `\r` too.
    if (now === undefined || !isPlain(now)) return undefined
    now = step(change, now, back)
  }
  return now
}

const parsed = (diffs: readonly string[]): Change[] | null => {
  const changes = diffs.map(parseChange)
  return changes.length > 0 && changes.every((one) => one !== null) ? changes : null
}
/** Diffs know no `\r`: with one in the text nobody can say which lines had it. */
const isPlain = (text: Text) => text === null || !text.includes('\r')

/**
 * The file's text before the run, from what the run left and its changes to this file in their order. Only when the same changes
 * lead from there to exactly what it left; so "Redo" always works too.
 */
export function textBefore(diffs: readonly string[], left: Text): Known {
  const changes = parsed(diffs)
  if (!changes || !isPlain(left)) return undefined
  // Taking a file away needs a proof that the run made it: known then, or the same run had just removed it.
  if (changes.some((one, n) => one.creates && !one.wasAbsent && !changes[n - 1]?.removes))
    return undefined
  const before = through(changes, left, true)
  return before !== undefined && through(changes, before, false) === left ? before : undefined
}

/** Forward again. Whoever writes it compares it with what the run left. */
export function textAfter(diffs: readonly string[], before: Text): Known {
  const changes = parsed(diffs)
  return changes && isPlain(before) ? through(changes, before, false) : undefined
}
