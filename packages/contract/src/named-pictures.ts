import { fenceReader } from './typed-blocks.ts'

// The pictures that a reply names, as `![words](chart.svg)`, and where they stand in its text (decisions 273, 284). The web's
// Markdown reader finds its own; this is for the phone's app, which gets the places from the server and never looks itself.

export type NamedKind = 'picture' | 'drawing' | 'page'
export type NamedPicture = {
  /** Its place in the text, in UTF-16 units. */
  from: number
  to: number
  words: string
  /** What is named, as it was written. */
  written: string
}

/** What a reply can show by its name. */
export const SHOWN_ENDINGS = 'png|jpe?g|gif|webp|svg|html?'
const WHOLE_NAME = new RegExp(String.raw`^(.+\.(?:${SHOWN_ENDINGS}))[?#]`, 'i')

/** The file that is meant: `shot#1.png` is a name; what stands behind a whole name isn't. */
export function pictureName(written: string): string {
  const name = WHOLE_NAME.exec(written)?.[1] ?? written
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}
/** By its ending alone; what isn't known is asked for as a picture, and refused then. */
export const namedKind = (name: string): NamedKind =>
  /\.html?$/i.test(name) ? 'page' : /\.svg$/i.test(name) ? 'drawing' : 'picture'

export const isWorkspaceName = (written: string): boolean => /^workspace:\/\//i.test(written)
/** The path of `workspace://chart.svg` in the folder of the agent that wrote it, also with that agent's own name in front; '' when it can't be read. */
export function ownWorkspaceName(written: string, agentId: string): string {
  const [rest = ''] = written.replace(/^workspace:\/\/\/*/i, '').split(/[?#]/)
  try {
    const path = decodeURIComponent(rest)
    return path.startsWith(`${agentId}/`) ? path.slice(agentId.length + 1) : path
  } catch {
    return ''
  }
}

const TITLE = String.raw`(?:[ \t]+(?:"[^"\n]{0,300}"|'[^'\n]{0,300}'))?[ \t]*\)`
const WORDS = /!\[((?:\\[^\n]|[^[\]\\\n]|\[[^[\]\n]{0,300}\]){0,300})\]\([ \t]*/y
const TARGETS = [
  new RegExp(String.raw`<([^<>\n]{1,1000})>` + TITLE, 'y'),
  // Without spaces, and brackets in it in pairs.
  new RegExp(String.raw`((?:[^\s()<>\\]|\\[^\n]|\([^\s()<>]{0,300}\)){1,1000})` + TITLE, 'y'),
  // Models write a name with spaces as it is.
  new RegExp(String.raw`((?:(?!\]\()[^\n<>]){1,300}?\.(?:${SHOWN_ENDINGS}))` + TITLE, 'iy'),
]
const unescaped = (text: string) => text.replace(/\\([^\w\s])/g, '$1')

/** What is named behind the words, and where that ends. */
function targetAt(text: string, at: number): { written: string; to: number } | null {
  for (const one of TARGETS) {
    one.lastIndex = at
    const is = one.exec(text)
    if (is) return { written: unescaped(is[1]!), to: one.lastIndex }
  }
  return null
}

/** Behind the next run of exactly so many marks; -1: there is none. */
function closing(text: string, from: number, end: number, length: number): number {
  const marks = /`+/g
  marks.lastIndex = from
  for (let run = marks.exec(text); run && run.index < end; run = marks.exec(text))
    if (run[0].length === length) return marks.lastIndex
  return -1
}

/** Of one paragraph, which stands between `start` and `end` of the text. */
function inWords(text: string, start: number, end: number, found: NamedPicture[], most: number) {
  /** Marks for code that nothing closes: looked for once. */
  const alone = new Set<number>()
  let at = start
  while (at < end && found.length < most) {
    const sign = text[at]
    if (sign === '\\') at += 2
    else if (sign === '`') {
      const marks = /`+/y
      marks.lastIndex = at
      const { length } = marks.exec(text)![0]
      at += length
      const close = alone.has(length) ? -1 : closing(text, at, end, length)
      if (close < 0) alone.add(length)
      else at = close
    } else {
      WORDS.lastIndex = at
      const words = sign === '!' ? WORDS.exec(text) : null
      const target = words && targetAt(text, WORDS.lastIndex)
      if (words && target) {
        const { written, to } = target
        found.push({ from: at, to, words: unescaped(words[1]!), written })
        at = to
      } else at += 1
    }
  }
}

/** A list item, a quote, a heading or a row of a table: code that is open in the line before doesn't go on here. */
const BEGINS = /^\s*(?:>|(?:[-+*]|\d{1,9}[.)])(?:\s|$)|#{1,6}(?:\s|$)|\|)/
const HEADING = /^(?:[\s>]|[-+*]\s|\d{1,9}[.)]\s)*#{1,6}(?:\s|$)/

/** At most `most` of them, in the order of the text. None in code. */
export function namedPictures(text: string, most = 50): NamedPicture[] {
  const found: NamedPicture[] = []
  if (!text.includes('![')) return found
  const reader = fenceReader()
  /** The paragraph that is open begins here; -1: none is. */
  let from = -1
  let at = 0
  let before = 0
  const flush = () => {
    if (from >= 0) inWords(text, from, before, found, most)
    from = -1
  }
  for (const line of text.split('\n')) {
    const isCode = reader.read(line.replace(/\r$/, '')) || reader.indented()
    const isEmpty = isCode || line.trim() === ''
    if (isEmpty || BEGINS.test(line)) flush()
    if (!isEmpty && from < 0) from = at
    before = at + line.length
    if (HEADING.test(line)) flush()
    at = before + 1
  }
  flush()
  return found
}
