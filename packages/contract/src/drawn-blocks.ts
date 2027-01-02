import { z } from 'zod'
import { heavySvg } from './svg-weight.ts'
import { plainLine, typedBlockTitle, type TypedBlock } from './typed-blocks.ts'

// Which code blocks of a reply are drawn at once (decision 284): a whole page, a whole SVG, a Mermaid diagram. The web, the
// server and the phone's app (docs/APP-API.md, in its own words) go by this rule; `drawn.json` has examples for all of them.

export type DrawnKind = 'page' | 'drawing' | 'diagram'

/** What a page or a drawing may have, in bytes: as much as a text of a folder that Score reads. */
export const DRAWN_MAX_BYTES = 1024 * 1024
/** What a diagram may have, in signs. */
export const DIAGRAM_MAX = 20_000

const MARKUP: ReadonlySet<string> = new Set(['', 'html', 'htm', 'xml', 'svg'])
const DIAGRAM: ReadonlySet<string> = new Set(['mermaid', 'mmd'])
const PAGE = /^(?:<!doctype html|<html)(?=[\s>])/i
const DRAWING = /^<svg(?=[\s>])/i
const DRAWING_TYPE = /^<!doctype svg[^<>[\]]*>/i

/** Where the first sign stands that says what it is: behind a byte order mark, spaces, comments and the line of an XML file. */
function beginning(code: string): number {
  const space = /\s*/y
  let at = 0
  for (;;) {
    space.lastIndex = at
    space.exec(code)
    at = space.lastIndex
    const end = code.startsWith('<!--', at) ? '-->' : code.startsWith('<?xml', at) ? '?>' : null
    if (end === null) return at
    const to = code.indexOf(end, at)
    if (to < 0) return code.length
    at = to + end.length
  }
}

type Piece = Pick<TypedBlock, 'language' | 'code'>

/** What a block is going to be by how it begins, while the rest may still be written; null: code. */
export function drawnBeginning({ language, code }: Piece): DrawnKind | null {
  const word = language?.toLowerCase() ?? ''
  if (DIAGRAM.has(word)) return 'diagram'
  if (!MARKUP.has(word)) return null
  let rest = code.slice(beginning(code))
  if (PAGE.test(rest)) return 'page'
  const type = DRAWING_TYPE.exec(rest)?.[0]
  if (type) rest = rest.slice(type.length)
  return DRAWING.test(rest.slice(beginning(rest))) ? 'drawing' : null
}

const tooLarge = (code: string) =>
  code.length > DRAWN_MAX_BYTES ||
  (code.length * 3 > DRAWN_MAX_BYTES && new TextEncoder().encode(code).length > DRAWN_MAX_BYTES)

/** What a finished block is drawn as; null: it stays code. */
export function drawnBlock(block: Piece): DrawnKind | null {
  const kind = drawnBeginning(block)
  const { code } = block
  if (kind === 'diagram') return code.trim() !== '' && code.length <= DIAGRAM_MAX ? kind : null
  if (kind === null || tooLarge(code)) return null
  return kind === 'page' || (/<\/svg\s*>$/i.test(code.trimEnd().slice(-100)) && !heavySvg(code))
    ? kind
    : null
}

/** `"Costs"` and `'Costs'` are called Costs. */
const unquoted = (words: string) => /^\s*(["'])(.*)\1\s*$/.exec(words)?.[2] ?? words

function diagramTitle(code: string): string {
  const start = code.slice(0, DIAGRAM_MAX).trimStart()
  const front = /^---[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*---/.exec(start)
  const body = front ? start.slice(front[0].length) : start
  const [, title = ''] =
    /^title:[ \t]*(\S.*)$/m.exec(front?.[1] ?? '') ??
    /^[ \t]*accTitle[ \t]*:[ \t]*(\S.*)$/m.exec(body) ??
    /^[ \t]*(?:pie[ \t]+(?:showData[ \t]+)?)?title[ \t]+(\S.*)$/m.exec(body) ??
    []
  return plainLine(unquoted(title))
}

/** What stands above it, in one line. */
export const drawnTitle = (kind: DrawnKind, code: string): string =>
  kind === 'diagram' ? diagramTitle(code) || 'Diagram' : typedBlockTitle(kind, code)

/** `GET /api/agents/:id/workspace/picture` for the name of a page, without `view=page`: what it is called. */
export const ReplyPageSchema = z.object({
  kind: z.literal('page'),
  title: z.string().min(1),
  /** It has scripts in other files, which don't come (`pageNeedsFiles`). */
  needsFiles: z.boolean(),
})
