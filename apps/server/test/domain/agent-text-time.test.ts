import {
  drawnBlock,
  drawnTitle,
  fencedBlocks,
  heavySvg,
  namedPictures,
  namesOutside,
  ownWorkspaceName,
  pageNeedsFiles,
  pictureName,
} from '@score/contract'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { quiet } from '../../src/http/page-guard.ts'

// DR-h: what an agent wrote is read in time that grows with its length. One pattern with two runs of spaces side by side stopped
// the whole server for 7 seconds at 160 KB of them. So every pattern of these files meets every token that any of them knows.

const ROOT = join(import.meta.dirname, '../../../..')
/** What reads text of an agent before or while it is drawn. */
const READERS = [
  ...['drawn-blocks', 'markup', 'named-pictures', 'page-files', 'svg-css', 'svg-outside'],
  ...['svg-weight', 'typed-blocks'],
].map((name) => `packages/contract/src/${name}.ts`)
READERS.push(
  ...['http/page-guard', 'http/page-view', 'http/reply-picture', 'phone/api/drawn'].map(
    (name) => `apps/server/src/${name}.ts`,
  ),
  ...['phone/api/drawn-named', 'phone/api/views', 'domain/exchanges/typed-pages'].map(
    (name) => `apps/server/src/${name}.ts`,
  ),
  ...['markdown-pictures', 'typed-code'].map((name) => `apps/web/src/routes/chat/${name}.ts`),
)

const TOKENS = [
  ...' \t\n\r\v\xa0"\'`<>&#;()[]{}=/\\:,.-+*~!%@|_^$01aé',
  ...['url(', 'url("', 'url(#a)', '@import', '@import url(', 'image-set(', 'src(', '/*', '*/'],
  ...['<!--', '-->', '<![CDATA[', ']]>', '<?xml', '?>', '<!ENTITY', '<!"', '<!doctype svg'],
  ...['<svg', '<svg>', '</svg>', '<g>', '</', '<path', '<style>', '</style>', '<link', '<x:'],
  ...['<script', '<script type=module>', '</script', '<title', '<title>', '<h1', '<h1>', '</h1'],
  ...['id=', 'id="a"', 'd=', 'href="', 'href="#a"', "<a b='", '<a b="url(', '<iframe', '#a;'],
  ...['data:', 'data:image/png', 'data:image/svg+xml,', 'http://', '&#', '&#x', '&#35;', '&amp;'],
  ...['\\7', '\\72 ', '1.', '1e', 'import', 'from', 'title:', 'title ', 'accTitle:', 'pie '],
  ...['showData ', '---', '---\n', '```', '~~~', '![', '](', '![](', '![a](a', '.png', ' "a"'],
  ...['workspace://', '> ', '- ', '1. ', '# ', 'htm', '\r\n', '<a fill="url(#a)">', '<a d="0 0"/>'],
]
const MB = 1_000_000
const runOf = (token: string, length: number) =>
  token.repeat(Math.ceil(length / token.length)).slice(0, length)

type Read = (text: string) => unknown
/**
 * The work of a run in ms: the processor time of this thread alone, as in engine/command-check-time.test.ts. A clock also counts
 * the time that other programs had the processor.
 */
function workOf(read: Read, text: string): number {
  const from = process.threadCpuUsage()
  read(text)
  const { user, system } = process.threadCpuUsage(from)
  return (user + system) / 1000
}
/** Half a second for 1 MB, and as much less for less. The least of some tries. */
function isOver(read: Read, text: string): boolean {
  const most = (500 * text.length) / MB
  for (let n = 0; n < 4; n++) if (workOf(read, text) < most) return false
  return true
}
type Long = (length: number) => string
/**
 * Whether a text takes clearly more work than its quarter read four times: with a square it is four times as much. This is the same
 * on every computer. In turn, so that a busy moment meets both alike; more runs bring both nearer to their true least. Both are
 * of one size, because the processor time of a thread is only right to some milliseconds: a short text alone may seem to take none.
 */
function outgrows(read: Read, textOf: Long, length: number, runs: number): boolean {
  const fourTimes: Read = (text) => {
    for (let n = 0; n < 4; n++) read(text)
  }
  let parts = Infinity
  let whole = Infinity
  for (let run = 1; run <= runs; run++) {
    parts = Math.min(parts, workOf(fourTimes, textOf(length / 4)))
    whole = Math.min(whole, workOf(read, textOf(length)))
    // Small numbers are noise.
    if (run >= 3 && whole < parts * 2 + 5) return false
  }
  return true
}
/**
 * Slow is what is over the limit and outgrows its text: the limit alone is a matter of the computer. Each token is tried with a
 * run of each other at a short text, where a square is over the limit too. Some read only the beginning of a text and grow no
 * more behind it: so it is looked at again further on.
 */
function slow(read: Read): string[] {
  const isSlow = (textOf: Long) =>
    isOver(read, textOf(MB / 200)) &&
    outgrows(read, textOf, MB / 50, 10) &&
    outgrows(read, textOf, MB / 12, 3)
  for (const one of TOKENS) {
    for (const other of TOKENS)
      if (isSlow((length) => one + runOf(other, length)))
        return [`${JSON.stringify(one)}, then many ${JSON.stringify(other)}`]
    const whole: Long = (length) => runOf(one, length)
    if (isOver(read, whole(MB)) && outgrows(read, whole, MB, 7)) return [JSON.stringify(one)]
  }
  return []
}
const asUsed =
  (pattern: RegExp): Read =>
  (text) => {
    pattern.lastIndex = 0
    return pattern.global ? text.replace(pattern, '') : pattern.exec(text)
  }

// Those that were wrong, and one that only takes long: 300 signs at each place.
test.each([
  [/@import(?!\s*(?:url\(\s*)?["']?\s*https?:\/\/)/i, true],
  [/\bfrom\s*["'](?!data:)|\bimport\s*\(?\s*["'](?!data:)/i, true],
  [/!\[([^\]\n]{0,300})\]\(/gi, false],
])(
  'the measure tells a square from what is only long: %s',
  (pattern, isSquare) => expect(slow(asUsed(pattern)).length > 0).toBe(isSquare),
  120_000,
)

/** Every pattern that is written in a file, and how many are put together there. */
function patternsOf(path: string) {
  const written: RegExp[] = []
  let made = 0
  const walk = (node: ts.Node) => {
    if (ts.isRegularExpressionLiteral(node)) {
      const [, source = '', flags] = /^\/([^]*)\/(\w*)$/.exec(node.text)!
      written.push(new RegExp(source, flags))
    }
    if (ts.isNewExpression(node) && node.expression.getText() === 'RegExp') made++
    ts.forEachChild(node, walk)
  }
  walk(ts.createSourceFile(path, readFileSync(join(ROOT, path), 'utf8'), 99, true))
  return { written, made }
}

/** Those that are put together, heard while the files are read anew. */
const built = new Map<string, RegExp[]>()
const Usual = RegExp
beforeAll(async () => {
  vi.resetModules()
  for (const path of READERS.filter((one) => patternsOf(one).made > 0)) {
    const heard: RegExp[] = []
    globalThis.RegExp = new Proxy(Usual, {
      construct(target, args: [string, string?]) {
        const pattern = new target(...args)
        heard.push(pattern)
        return pattern
      },
    })
    const file = (await import(/* @vite-ignore */ join(ROOT, path))) as {
      quiet?: typeof quiet
      svgCss?: (text: string) => unknown
    }
    // Some are put together only when they are needed.
    file.quiet?.('')
    file.svgCss?.('url(')
    globalThis.RegExp = Usual
    built.set(path, heard)
  }
}, 60_000)
afterAll(() => void (globalThis.RegExp = Usual))

test.each(READERS)(
  'each pattern of %s reads anything in time that grows with it',
  (path) => {
    const { written, made } = patternsOf(path)
    const heard = built.get(path) ?? []
    expect(heard.length).toBeGreaterThanOrEqual(made)
    for (const pattern of [...written, ...heard])
      expect(slow(asUsed(pattern)), String(pattern)).toEqual([])
  },
  120_000,
)

const inAttribute = (name: string, tag: string) => (text: string) =>
  `<svg><${tag} ${name}='${text.replaceAll("'", '"')}'/></svg>`
/** Where such words can stand, for what reads a whole page or drawing. */
const PLACES: Record<string, (text: string) => string> = {
  alone: (text) => text,
  'a style': (text) => `<svg><style>${text}</style></svg>`,
  'an attribute': inAttribute('style', 'path'),
  'a shape': inAttribute('d', 'path'),
  'an address': inAttribute('href', 'use'),
  'an animation': inAttribute('values', 'set'),
  'a tag': (text) => `<svg><path ${text}/></svg>`,
  'a page': (text) => `<!doctype html>${text}`,
  'a module': (text) => `<html><script type=module>${text}</script>`,
  'a diagram': (text) => `---\n${text}\n---\n${text}`,
}
test.each(Object.keys(PLACES))(
  'a page, a drawing or a diagram with anything in %s is looked at in time that grows with it',
  (place) => {
    const reads: Record<string, Read> = {
      drawnBlock: (code) => drawnBlock({ language: null, code }),
      heavySvg,
      namesOutside,
      pageNeedsFiles,
      titles: (code) =>
        (['page', 'drawing', 'diagram'] as const).map((one) => drawnTitle(one, code)),
    }
    for (const [name, read] of Object.entries(reads))
      expect(
        slow((text) => read(PLACES[place]!(text))),
        name,
      ).toEqual([])
  },
  120_000,
)

test.each(['', '![', '![a](', '![a](a.png) '])(
  'a reply that begins with "%s" is looked through in time that grows with it',
  (begins) => {
    const reads: Record<string, Read> = {
      namedPictures,
      fencedBlocks,
      pictureName,
      ownWorkspaceName: (text) => ownWorkspaceName(text, 'ada'),
      quiet,
    }
    for (const [name, read] of Object.entries(reads))
      expect(
        slow((text) => read(begins + text)),
        name,
      ).toEqual([])
  },
  120_000,
)
