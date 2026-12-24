import { unifiedDiff } from '../domain/line-diff.ts'
import { decodeText } from '../workspace/workspace-content.ts'
import { etagOf, MAX_TEXT_BYTES } from '../workspace/workspace.ts'
import type { OpenFiles } from './folders.ts'
import { mayHoldKey } from './remote/find-keys.ts'
import { called, copyWent, isText, isUndone, leftOf, noCopyOf, type Stand } from './run-files.ts'
import type { RunText, RunTexts } from './run-texts.ts'
import { textAfter, textBefore, type Text } from './undo-run.ts'

// What a run changed in one file, from the text before it to the one it left, whatever stands there now (RT.U4-13). The text
// that Score keeps for Undo may be compared here, for a person who may open that file now; it is never handed out by itself.
// Without it the recorded steps are shown, with the reason.

export interface Compared {
  /** One unified diff, or with a `why` those of the recorded steps. */
  diff: string
  why: string | null
}
type Bytes = Buffer | null

const ONLY_STEPS =
  'These are the steps as the agent told them. What was in the file before isn’t known.'
const NO_STEPS =
  'The agent changed this file and didn’t say which lines. What was in it before isn’t known.'

const cantOpen = (name: string) => `Score can’t open ${called(name)} as a text now.`

export async function compareRun(
  texts: Pick<RunTexts, 'text'>,
  folder: OpenFiles | null,
  file: { path: string; diffs: readonly string[]; stand: Stand | undefined },
): Promise<Compared> {
  // Not all space at the end: an empty line of the file is a space there, and the next head would be taken for it.
  const steps = file.diffs.map((one) => one.replace(/\n$/, '')).join('\n')
  const { stand } = file
  if (!stand) return { diff: steps, why: cantOpen(file.path) }
  if (stand.kept) {
    const found = await fromKept(texts, folder, { ...stand, kept: stand.kept })
    return 'why' in found ? { diff: steps, why: found.why } : { ...found, why: null }
  }
  const diff = fromSteps(stand)
  if (diff !== undefined) return { diff, why: null }
  return { diff: steps, why: linesOfDiff(steps) === null ? NO_STEPS : ONLY_STEPS }
}

async function fromKept(
  texts: Pick<RunTexts, 'text'>,
  folder: OpenFiles | null,
  one: Stand & { kept: RunText },
): Promise<{ diff: string } | { why: string }> {
  const { kept, now, path: name } = one
  if (!folder || kept.folder !== folder.key)
    return { why: `Score can’t open the folder that ${called(name)} was changed in.` }
  const noCopy = noCopyOf(kept)
  if (noCopy !== null) return { why: noCopy }
  // `now` was read as any file of Code is, so its name, its place, its kind and its size are allowed. A link is read there,
  // but it may lead to another file than the one that was changed.
  if (!isText(now) || (await folder.workspace.isBehindLink(name))) return { why: cantOpen(name) }
  const left = leftOf(one)
  const [before, after] = await Promise.all([
    textOf(kept.before_etag, () => texts.text(kept, 'before', kept.before_etag)),
    textOf(left, async () => (now.etag === left ? now.bytes : texts.text(kept, 'after', left))),
  ])
  if (before === undefined || after === undefined) return { why: copyWent(name) }
  if (![before, after].every(mayBeShown))
    return { why: `${called(name)} is too large to compare, or isn’t a text.` }
  return { diff: diffOf(before, after) }
}

/** `undefined`: it isn't kept any more. */
const textOf = async (etag: string | null, read: () => Promise<Bytes>) =>
  etag === null ? null : ((await read()) ?? undefined)
const mayBeShown = (bytes: Bytes): boolean =>
  bytes === null || (bytes.length <= MAX_TEXT_BYTES && decodeText(bytes) !== null)
// Not `decodeText`: that leaves the mark at the start of a file out.
const diffOf = (before: Bytes, after: Bytes): string =>
  unifiedDiff(before?.toString('utf8') ?? '', after?.toString('utf8') ?? '')

/** Of a coding program no text is kept; while the file is what it left, or was undone, its steps may say exactly the rest. */
function fromSteps(one: Stand): string | undefined {
  const { diffs, now, note } = one
  if (!note || !isText(now)) return
  const here = now.bytes?.toString('utf8') ?? null
  const isLeft = now.etag === note.left_etag
  if (!isLeft && !isUndone(one)) return
  const [before, after] = isLeft ? [textBefore(diffs, here), here] : [here, textAfter(diffs, here)]
  if (before === undefined || after === undefined) return
  const [from, to] = [bytesOf(before), bytesOf(after)]
  if ((to && etagOf(to)) !== note.left_etag) return
  // The steps were cleaned of keys; the lines around them would not be.
  return [from, to].some((bytes) => bytes !== null && mayHoldKey(bytes))
    ? undefined
    : diffOf(from, to)
}
const bytesOf = (text: Text): Bytes => (text === null ? null : Buffer.from(text))

const HUNK = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/
/** The lines of all hunks, each with its sign; null: there is no hunk, so nobody recorded any. */
export function linesOfDiff(diff: string): string[] | null {
  const lines: string[] = []
  let isAny = false
  let [old, next] = [0, 0]
  for (const line of diff.split('\n')) {
    if (old <= 0 && next <= 0) {
      const head = HUNK.exec(line)
      if (!head) continue
      isAny = true
      ;[old, next] = [Number(head[1] ?? 1), Number(head[2] ?? 1)]
      continue
    }
    // An empty line at the very end lost its space when it was stored.
    const sign = line[0] ?? ' '
    if (sign === '\\') continue
    if (!' +-'.includes(sign)) {
      ;[old, next] = [0, 0]
      continue
    }
    if (sign !== '+') old -= 1
    if (sign !== '-') next -= 1
    lines.push(line)
  }
  return isAny ? lines : null
}
