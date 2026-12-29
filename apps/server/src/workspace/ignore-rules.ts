// What a `.gitignore` says about a name (RT.U4-13), so that a search leaves out what Git does. Git itself isn't asked: it runs
// in the box only. The file is an agent's words, so no pattern becomes a regular expression: matching takes at most the
// length of the pattern times that of the name. Not covered: a slash inside brackets (`[a/b]`) or after a backslash.

/** Larger ones are cut: what follows is not a rule. */
export const IGNORE_MAX_BYTES = 32 * 1024

type Piece = { star: true } | { star: false; is: (byte: number) => boolean }
/** One part between slashes; null is `**`, any number of folders. */
type Part = Piece[] | null
export interface IgnoreRule {
  /** `!`: not ignored after all. */
  back: boolean
  folderOnly: boolean
  /** Null: the last name is compared, wherever it is. */
  parts: Part[] | null
  name: Piece[]
}

/** Git compares bytes. */
const bytesOf = (text: string): string => Buffer.from(text).toString('latin1')

const CLASSES: Record<string, RegExp> = {
  ...{ alnum: /[a-z0-9]/i, alpha: /[a-z]/i, blank: /[ \t]/, digit: /[0-9]/, lower: /[a-z]/ },
  ...{ upper: /[A-Z]/, space: /[ \t\n\r\f\v]/, xdigit: /[0-9a-f]/i, punct: /[!-/:-@[-`{-~]/ },
  ...{ cntrl: /[\0-\x1f\x7f]/, graph: /[!-~]/, print: /[ -~]/ }, // eslint-disable-line no-control-regex
}

/** `[a-z]` from the sign after its bracket; null when it isn't one, and then the pattern matches nothing. */
function setAt(glob: string, start: number): { is: (byte: number) => boolean; end: number } | null {
  let at = start
  const not = glob[at] === '!' || glob[at] === '^'
  if (not) at += 1
  const tests: ((byte: number) => boolean)[] = []
  let before = -1
  for (let first = true; ; first = false) {
    let sign = glob[at]
    if (sign === undefined) return null
    if (sign === ']' && !first) break
    if (sign === '[' && glob[at + 1] === ':') {
      const end = glob.indexOf(']', at + 2)
      if (end < 0) return null
      if (glob[end - 1] === ':' && end - 1 >= at + 2) {
        const known = CLASSES[glob.slice(at + 2, end - 1)]
        if (!known) return null
        tests.push((byte) => known.test(String.fromCharCode(byte)))
        at = end + 1
        before = -1
        continue
      }
    }
    if (sign === '-' && before >= 0 && glob[at + 1] !== undefined && glob[at + 1] !== ']') {
      at += 1
      sign = glob[at]!
      if (sign === '\\') {
        at += 1
        sign = glob[at]
        if (sign === undefined) return null
      }
      const [from, to] = [before, sign.charCodeAt(0)]
      tests.push((byte) => byte >= from && byte <= to)
      before = -1
    } else {
      if (sign === '\\') {
        at += 1
        sign = glob[at]
        if (sign === undefined) return null
      }
      const own = sign.charCodeAt(0)
      tests.push((byte) => byte === own)
      before = own
    }
    at += 1
  }
  return { is: (byte) => tests.some((test) => test(byte)) !== not, end: at + 1 }
}

function piecesOf(glob: string): Piece[] | null {
  const pieces: Piece[] = []
  for (let at = 0; at < glob.length;) {
    const sign = glob[at]!
    if (sign === '*') {
      if (pieces.at(-1)?.star !== true) pieces.push({ star: true })
      at += 1
    } else if (sign === '?') {
      pieces.push({ star: false, is: () => true })
      at += 1
    } else if (sign === '[') {
      const set = setAt(glob, at + 1)
      if (!set) return null
      pieces.push({ star: false, is: set.is })
      at = set.end
    } else {
      if (sign === '\\') at += 1
      if (at >= glob.length) return null
      const own = glob.charCodeAt(at)
      pieces.push({ star: false, is: (byte) => byte === own })
      at += 1
    }
  }
  return pieces
}

function ruleOf(line: string): IgnoreRule | null {
  let glob = line
  const back = glob.startsWith('!')
  if (back) glob = glob.slice(1)
  const folderOnly = glob.endsWith('/')
  if (folderOnly) glob = glob.slice(0, -1)
  if (glob === '') return null
  if (!glob.includes('/')) {
    const name = piecesOf(glob)
    return name && { back, folderOnly, parts: null, name }
  }
  const words = glob.replace(/^\//, '').split('/')
  const parts: Part[] = []
  for (const word of words) {
    const isAny = /^\*{2,}$/.test(word)
    const part = isAny ? null : piecesOf(word)
    if (part === null && !isAny) return null
    if (part !== null || parts.at(-1) !== null || parts.length === 0) parts.push(part)
  }
  // `a/**` is what lies in `a`, not `a` itself.
  if (parts.at(-1) === null) parts.push([{ star: true }])
  return { back, folderOnly, parts, name: [] }
}

/** A list that isn't UTF-8 has to be given as its bytes. */
export function ignoreRules(text: string | Buffer): IgnoreRule[] {
  return (typeof text === 'string' ? bytesOf(text) : text.toString('latin1'))
    .replace(/^\xEF\xBB\xBF/, '')
    .slice(0, IGNORE_MAX_BYTES)
    .split('\n')
    .flatMap((raw) => {
      let line = raw.replace(/\r$/, '')
      // Spaces at the end count only after a backslash.
      let end = line.length
      while (end > 0 && line[end - 1] === ' ' && !isEscaped(line, end - 1)) end -= 1
      line = line.slice(0, end)
      if (line === '' || line.startsWith('#')) return []
      return ruleOf(line) ?? []
    })
}
function isEscaped(line: string, at: number): boolean {
  let slashes = 0
  while (line[at - 1 - slashes] === '\\') slashes += 1
  return slashes % 2 === 1
}

/** The usual way with a star: remember the last one, and let it take one sign more when what follows doesn't fit. */
function fits<T, P>(
  all: readonly T[],
  pattern: readonly P[],
  isStar: (one: P) => boolean,
  is: (one: P, item: T) => boolean,
) {
  // prettier-ignore
  let at = 0
  let next = 0
  let star = -1
  let taken = 0
  while (at < all.length) {
    if (next < pattern.length && isStar(pattern[next]!)) {
      star = next
      taken = at
      next += 1
    } else if (next < pattern.length && is(pattern[next]!, all[at]!)) {
      at += 1
      next += 1
    } else if (star >= 0) {
      taken += 1
      at = taken
      next = star + 1
    } else return false
  }
  while (next < pattern.length && isStar(pattern[next]!)) next += 1
  return next === pattern.length
}
type Bytes = readonly number[]
const fitsName = (name: Bytes, pieces: readonly Piece[]) =>
  fits(
    name,
    pieces,
    (piece) => piece.star,
    (piece, byte) => !piece.star && piece.is(byte),
  )

/** The rules of a folder and of those above it, each with how many names of a path lie above its own folder. */
export type IgnoreChain = readonly { above: number; rules: readonly IgnoreRule[] }[]

/** Whether the last rule that speaks of this path ignores it. The folders above it are not looked at. */
export function isIgnored(
  chain: IgnoreChain,
  segments: readonly string[],
  isFolder: boolean,
): boolean {
  if (chain.length === 0) return false
  const names = segments.map((name) => [...Buffer.from(name)])
  const last = names.at(-1)!
  for (let one = chain.length - 1; one >= 0; one -= 1) {
    const { above, rules } = chain[one]!
    const below = names.slice(above)
    for (let at = rules.length - 1; at >= 0; at -= 1) {
      const { back, folderOnly, parts, name } = rules[at]!
      if (folderOnly && !isFolder) continue
      const hit = parts
        ? fits(below, parts, (part) => part === null, (part, bytes) => fitsName(bytes, part!)) // prettier-ignore
        : fitsName(last, name)
      if (hit) return !back
    }
  }
  return false
}
