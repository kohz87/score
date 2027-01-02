import { z } from 'zod'
import { AgentIdSchema, type MessagePart } from './types.ts'

// The code blocks of a chat message (RT.U1-21). The web draws "Preview" on a block and the server serves it by its number,
// so both count with `typedBlocks` and nothing else. The web's Markdown reader is a different program: it offers a preview
// only for a block whose language and text are the same here, so a difference costs a button and never shows another page.

/** What a block can be shown as: a page in its sandbox, or a drawing as a picture. */
export type TypedBlockKind = 'page' | 'drawing'

export type TypedBlock = {
  /** From 1, over all texts of the message. */
  n: number
  /** The first word after the fence, as it was typed; null when there is none. */
  language: string | null
  code: string
}

/** Line ends and what is empty at the end don't count: readers differ there, and no page does. */
const plain = (code: string) => code.replace(/\r\n?/g, '\n').trimEnd()

/** The block that a piece of code on the screen is, told by its language and its whole text; null when there is none. */
export const typedBlockLike = (
  blocks: readonly TypedBlock[],
  { language, code }: Pick<TypedBlock, 'language' | 'code'>,
): TypedBlock | null =>
  blocks.find((block) => block.language === language && plain(block.code) === plain(code)) ?? null

const KINDS: Record<string, TypedBlockKind> = { html: 'page', htm: 'page', svg: 'drawing' }
export function typedBlockKind(language: string | null): TypedBlockKind | null {
  const word = language?.toLowerCase() ?? ''
  return Object.hasOwn(KINDS, word) ? KINDS[word]! : null
}

/** The blocks of a message, in the order they are read. A fence left open ends with its text, not in the next one. */
export function typedBlocks(parts: readonly MessagePart[]): TypedBlock[] {
  return parts
    .flatMap((part) => (part.kind === 'text' ? fencedBlocks(part.text) : []))
    .map((block, index) => ({ n: index + 1, ...block }))
}

/** A quote, or a list item whose text begins `indent` columns in. */
type Container =
  | 'quote'
  | { indent: number; /** Nothing stands in it yet: an empty line ends it. */ empty: boolean }
type Fence = {
  mark: string
  length: number
  indent: number
  language: string | null
  lines: string[]
}

const QUOTE = /^ {0,3}>/
const ITEM = /^( {0,3})([-+*]|(\d{1,9})[.)])(?:[ \t]|$)/
const OPEN = /^( {0,3})(`{3,}|~{3,})(.*)$/
const RULE = /^ {0,3}(?:(?:\* *){3,}|(?:- *){3,}|(?:_ *){3,})$/
const HEADING = /^ {0,3}#{1,6}(?: |$)/

/** What is left of a line, and the column of the line it begins at, which a tab's width depends on. */
type Rest = { text: string; column: number }

/** How wide the space before the text is; a tab goes to the next stop of four columns. */
function widthOf({ text, column }: Rest): number {
  let to = column
  for (const letter of text) {
    if (letter === ' ') to++
    else if (letter === '\t') to += 4 - (to % 4)
    else break
  }
  return to - column
}
/** The same with spaces for the tabs before the text: for looking at, as code keeps its tabs. */
const spaced = (rest: Rest) => ' '.repeat(widthOf(rest)) + rest.text.trimStart()

/** Takes so many columns of space off; of a tab that is wider, what is left of it stays as spaces. */
function without({ text, column }: Rest, width: number): Rest {
  let to = column
  let at = 0
  while (to - column < width) to += text[at++] === '\t' ? 4 - (to % 4) : 1
  const over = to - column - width
  return { text: ' '.repeat(over) + text.slice(at), column: column + width }
}
/** Takes `letters` off after the space before them, and the one space after them that belongs to them. */
function past(rest: Rest, letters: number, space = true): Rest {
  const { text, column } = without(rest, widthOf(rest))
  const next = { text: text.slice(letters), column: column + letters }
  return space && widthOf(next) > 0 ? without(next, 1) : next
}

/** Takes the beginnings of the containers off a line. `matched`: how many of them go on in it. */
function within(line: string, containers: readonly Container[]) {
  let rest: Rest = { text: line, column: 0 }
  let matched = 0
  for (const container of containers) {
    if (container === 'quote') {
      if (!QUOTE.test(spaced(rest))) break
      rest = past(rest, 1)
    } else if (rest.text.trim() === '' && container.empty) break
    else if (rest.text.trim() === '')
      rest = without(rest, Math.min(widthOf(rest), container.indent))
    else if (widthOf(rest) >= container.indent) rest = without(rest, container.indent)
    else break
    if (container !== 'quote') container.empty = false
    matched++
  }
  return { rest, matched }
}

/**
 * Lists and quotes inside each other that are followed; what is deeper counts as words. Each one costs a look at the rest of
 * the line, so without an end one long line of bullets would hold up the server (RT.U1-24e).
 */
export const NESTED_MAX = 32

/** Reads a Markdown text line by line, without the line ends, and finds its fenced code blocks as CommonMark does. */
export function fenceReader() {
  const found: Fence[] = []
  let containers: Container[] = []
  let fence: Fence | null = null
  /** What the line before is, when not everything may interrupt it: a paragraph, or code by its indent. */
  let open: 'words' | 'indented' | null = null
  /** Whether this line, read next, would stand in the open fence: as its code, or as its end. */
  const inside = (line: string): boolean =>
    fence !== null && within(line, containers).matched === containers.length
  /** Takes the next line. True when it belongs to a fence: its beginning, its code or its end. */
  const read = (line: string): boolean => {
    const start = within(line, containers)
    const { matched } = start
    let { rest } = start
    if (fence) {
      if (matched === containers.length) {
        const end = OPEN.exec(spaced(rest))
        const closes = end && end[2]![0] === fence.mark && end[2]!.length >= fence.length
        if (closes && end[3]!.trim() === '') fence = null
        else fence.lines.push(without(rest, Math.min(widthOf(rest), fence.indent)).text)
        return true
      }
      fence = null
    }
    const before = { containers, open }
    containers = containers.slice(0, matched)
    // Outside the list or quote it stands in a new list may begin with any number.
    let nested = open !== null && matched === before.containers.length
    while (containers.length < NESTED_MAX) {
      const shown = spaced(rest)
      const item = RULE.test(shown) ? null : ITEM.exec(shown)
      if (QUOTE.test(shown)) {
        containers.push('quote')
        rest = past(rest, 1)
      } else if (item) {
        const [, lead, marker, number] = item
        const next = past(rest, marker!.length, false)
        const empty = next.text.trim() === ''
        // Inside it a list begins only with a bullet or 1, and with words.
        if (nested && (empty || (number !== undefined && Number(number) !== 1))) break
        const gap = widthOf(next)
        const wide = !empty && gap <= 4 ? gap : 1
        containers.push({ indent: lead!.length + marker!.length + wide, empty })
        rest = empty ? { ...next, text: '' } : without(next, wide)
      } else break
      open = null
      nested = false
    }
    const shown = spaced(rest)
    const opens = OPEN.exec(shown)
    // With backticks after it, a line that begins with backticks is code in a line of text.
    if (opens && !(opens[2]![0] === '`' && opens[3]!.includes('`'))) {
      const language = /^[\w+#.-]+/.exec(opens[3]!.trim())?.[0] ?? null
      const [, lead, marks] = opens
      fence = { mark: marks![0]!, length: marks!.length, indent: lead!.length, language, lines: [] }
      found.push(fence)
      open = null
      return true
    }
    if (shown.trim() === '' || RULE.test(shown) || HEADING.test(shown)) {
      if (shown.trim() !== '' || open === 'words') open = null
    }
    // Words right after a paragraph go on with it, also without the marks of its list or quote.
    else if (before.open === 'words' && open) containers = before.containers
    else open = widthOf(rest) < 4 ? 'words' : 'indented'
    return false
  }
  /** Whether the line read last is code by its indent. */
  const indented = () => open === 'indented'
  return { inside, read, indented, found: found as readonly Fence[] }
}

/** The fenced code blocks of a Markdown text, in lists and quotes too. */
export function fencedBlocks(text: string): Omit<TypedBlock, 'n'>[] {
  const lines = text.split(/\r\n|\n|\r/)
  if (lines.at(-1) === '') lines.pop()
  const { read, found } = fenceReader()
  lines.forEach(read)
  return found.map(({ language, lines: code }) => ({ language, code: code.join('\n') }))
}

const TITLE_MAX = 80
const HEADING_WORDS = /<h([1-6])(?:\s[^<>]*)?>/gi

/** One line without tags, or ''. */
export function plainLine(html: string): string {
  const line = html
    .replace(/<[^<>]*>/g, ' ')
    .replace(/&(amp|lt|gt|quot|#39);/g, (_, name: string) => ENTITIES[name]!)
    .replace(/[\p{C}\p{Z}\s]+/gu, ' ')
    .trim()
  return [...line].slice(0, TITLE_MAX).join('').trim()
}

/** Only A to Z: `toLowerCase` makes some letters longer ("İ"), and every place after one would be off. */
const sameLengthLower = (text: string) => text.replace(/[A-Z]/g, (letter) => letter.toLowerCase())

/** Text without what isn't shown: each of these begins and ends with its own words. */
function withoutHidden(html: string): string {
  let shown = html
  for (const [begin, end] of [
    ['<!--', '-->'],
    ['<script', '</script'],
    ['<style', '</style'],
  ] as const) {
    const [lower, parts] = [sameLengthLower(shown), [] as string[]]
    let at = 0
    for (;;) {
      const from = lower.indexOf(begin, at)
      parts.push(shown.slice(at, from < 0 ? undefined : from))
      const to = from < 0 ? -1 : lower.indexOf(end, from)
      if (to < 0) break
      at = to + end.length
    }
    shown = parts.join(' ')
  }
  return shown
}

/** The words of the first heading that has any. */
function firstHeading(page: string): string {
  const shown = withoutHidden(page)
  const lower = sameLengthLower(shown)
  for (const found of shown.matchAll(HEADING_WORDS)) {
    const from = found.index + found[0].length
    const to = lower.indexOf(`</h${found[1]}`, from)
    if (to < 0) return ''
    const words = plainLine(shown.slice(from, Math.min(to, from + 2000)))
    if (words !== '') return words
  }
  return ''
}

/**
 * What a page or a drawing calls itself, in one line: its title, a page's first heading (RT.U1-22), else "Page" or "Drawing".
 */
export function typedBlockTitle(kind: TypedBlockKind, code: string): string {
  // Both stand near the beginning of a page.
  const start = code.slice(0, 20_000)
  // A drawing's shapes may have titles too, which aren't its own.
  const own = kind === 'drawing' ? start.replace(SHAPES, '') : start
  const [, words = ''] = /<title(?:\s[^<>]*)?>([^<]{1,400})/i.exec(own) ?? []
  const title = plainLine(words)
  if (title !== '' || kind === 'drawing') return title || 'Drawing'
  return firstHeading(start) || 'Page'
}
/** From the first shape on. */
const SHAPES =
  /<(?:g|a|path|rect|circle|ellipse|line|polyline|polygon|text|image|use|symbol|defs)[\s/>][\s\S]*$/i
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }

/** `GET /api/messages/:messageId/blocks/:block`: a page or a drawing that stands in a message. */
export const TypedBlockAnswerSchema = z.object({
  messageId: z.string().min(1),
  block: z.int().positive(),
  /** Null: the person's own message. */
  agentId: AgentIdSchema.nullable(),
  kind: z.enum(['page', 'drawing', 'diagram']),
  title: z.string().min(1),
  code: z.string(),
})
export type TypedBlockAnswer = z.infer<typeof TypedBlockAnswerSchema>
