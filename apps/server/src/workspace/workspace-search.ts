import type { CodeFileNames, CodeSearch, CodeSearchHit } from '@score/contract'
import { walkFiles, type WalkCut, type WalkLimits } from './folder-walk.ts'
import type { WorkspaceAccess } from './workspace-access.ts'
import { decodeText } from './workspace-content.ts'
import { readBytes } from './workspace-fs.ts'
import { MAX_TEXT_BYTES } from './workspace-types.ts'

export interface SearchLimits extends WalkLimits {
  /** Files listed, or places found. */
  found: number
}
export const NAMES_LIMITS: SearchLimits = { entries: 60_000, depth: 32, ms: 3_000, found: 20_000 }
export const SEARCH_LIMITS: SearchLimits = { entries: 60_000, depth: 32, ms: 5_000, found: 1_000 }

export interface SearchFor {
  text: string
  /** Large and small letters are different ones. */
  matchCase: boolean
  wholeWord: boolean
}

/** Read together. */
const TOGETHER = 16
const BEFORE = 60
const AFTER = 160
const { format: count } = new Intl.NumberFormat('en-US')

export class WorkspaceSearch {
  constructor(private readonly access: WorkspaceAccess) {}

  /** The paths of all files, those at the top first. */
  async names(signal: AbortSignal, limits = NAMES_LIMITS): Promise<CodeFileNames> {
    const files: string[] = []
    let full = false
    const { cut } = await walkFiles(this.access, limits, signal, async (_, folder, names) => {
      for (const name of names) {
        full = files.length === limits.found
        if (full) return false
        files.push(pathOf(folder, name))
      }
      return true
    })
    const reason = full
      ? `Only ${count(limits.found)} files are listed. This folder has more.`
      : cut && WHY_NAMES[cut]
    return { files, cut: reason }
  }

  /** Where the words stand, in every file that opens as text here. */
  async search(
    wanted: SearchFor,
    signal: AbortSignal,
    limits = SEARCH_LIMITS,
  ): Promise<CodeSearch> {
    const files: CodeSearch['files'] = []
    const until = performance.now() + limits.ms
    let room = limits.found
    let full = false
    let late = false
    const { cut } = await walkFiles(this.access, limits, signal, async (dir, folder, names) => {
      for (let at = 0; at < names.length; at += TOGETHER) {
        const some = names.slice(at, at + TOGETHER)
        const texts = await Promise.all(
          some.map((name) =>
            readBytes(`${dir.base}/${name}`, MAX_TEXT_BYTES).then(decodeText, () => null),
          ),
        )
        for (const [index, text] of texts.entries()) {
          if (signal.aborted) return false
          late = performance.now() > until
          if (late) return false
          if (text === null) continue
          // One more than there is room for says that there are more.
          const hits = placesIn(text, wanted, room + 1)
          full = hits.length > room
          if (full) hits.pop()
          room -= hits.length
          if (hits.length > 0) files.push({ path: pathOf(folder, some[index]!), hits })
          if (full) return false
          // Other requests have their turn between two files.
          if (text.length > 64 * 1024) await new Promise((resolve) => setImmediate(resolve))
        }
      }
      return true
    })
    const reason = full
      ? `Only the first ${count(limits.found)} places are shown. Type more to find fewer.`
      : late
        ? WHY_SEARCH.time
        : cut && WHY_SEARCH[cut]
    return { files, cut: reason }
  }
}

const WHY_NAMES: Record<WalkCut, string> = {
  entries: 'This folder is very large, so some files are missing here.',
  depth: 'Some folders lie very deep, so their files are missing here.',
  time: 'Looking through this folder took too long, so some files are missing here.',
}
const WHY_SEARCH: Record<WalkCut, string> = {
  entries: 'This folder is very large, so not every file was searched.',
  depth: 'Some folders lie very deep, so not every file was searched.',
  time: 'This took too long, so not every file was searched.',
}

const pathOf = (folder: string, name: string) => (folder === '' ? name : `${folder}/${name}`)
const WORD = /[\p{Alphabetic}\p{Number}_]/u
const firstSign = (text: string) => String.fromCodePoint(text.codePointAt(0)!)
const lastSign = (text: string) => {
  const two = text.slice(-2)
  return two.length === 2 && two.codePointAt(0)! > 0xffff ? two : text.slice(-1)
}
const isWord = (sign: string) => sign !== '' && WORD.test(sign)

/** At most `most` places. The words are looked for as they are: nothing in them is an expression. */
export function placesIn(
  text: string,
  { text: words, matchCase, wholeWord }: SearchFor,
  most: number,
): CodeSearchHit[] {
  // prettier-ignore
  const finder = new RegExp(
    words.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&'),
    matchCase ? 'gu' : 'giu',
  )
  const hits: CodeSearchHit[] = []
  let line = 1
  let start = 0
  const ends = /\r\n?|\n/g
  let end = ends.exec(text)
  while (hits.length < most) {
    const found = finder.exec(text)
    if (!found) break
    const { 0: match, index } = found
    const after = index + match.length
    if (wholeWord) {
      const left = index === 0 ? '' : lastSign(text.slice(Math.max(0, index - 2), index))
      const right = after === text.length ? '' : firstSign(text.slice(after, after + 2))
      if (
        (isWord(left) && isWord(firstSign(match))) ||
        (isWord(right) && isWord(lastSign(match)))
      ) {
        // The next one may begin inside this one.
        finder.lastIndex = index + firstSign(match).length
        continue
      }
    }
    while (end && end.index < index) {
      line += 1
      start = end.index + end[0].length
      end = ends.exec(text)
    }
    hits.push({
      ...{ line, column: index - start + 1, match },
      before: whole(text.slice(Math.max(start, index - BEFORE), index)),
      after: whole(text.slice(after, Math.min(end?.index ?? text.length, after + AFTER))),
    })
  }
  return hits
}
/** Half a sign at a cut is left out. */
const whole = (piece: string) => piece.replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, '')
