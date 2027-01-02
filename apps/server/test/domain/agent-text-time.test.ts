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
/** The least of some tries: another program's work is no fault of this one. */
function took(read: Read, text: string, most: number): number {
  let least = Infinity
  for (let n = 0; n < 4 && least >= most; n++) {
    const from = performance.now()
    read(text)
    least = Math.min(least, performance.now() - from)
  }
  return least
}
/** Half a second for 1 MB, and as much less for less. */
const isSlow = (read: Read, text: string) => {
  const most = (500 * text.length) / MB
  return took(read, text, most) >= most
}
/**
 * What takes the square of its length is over that at a short text too: each token is tried with a run of each other in little
 * time. What looks slow there is tried with more and more, up to the whole: some read only so much of a text.
 */
const TRIED = [MB / 200, MB / 50, MB / 12, MB / 4, MB]
function slow(read: Read) {
  const found: string[] = []
  for (const one of TOKENS) {
    if (isSlow(read, runOf(one, MB))) found.push(JSON.stringify(one))
    for (const other of TOKENS) {
      if (found.length > 3) return found
      // Over at one length and not at the next: it has an end.
      let over = 0
      for (const length of TRIED) {
        if (!isSlow(read, one + runOf(other, length))) break
        over++
        // By now it would take many seconds at the whole.
        if (over === 3) break
      }
      if (over === 3) found.push(`${JSON.stringify(one)}, then many ${JSON.stringify(other)}`)
    }
  }
  return found
}
const asUsed =
  (pattern: RegExp): Read =>
  (text) => {
    pattern.lastIndex = 0
    return pattern.global ? text.replace(pattern, '') : pattern.exec(text)
  }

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
  'each pattern of %s reads 1 MB of anything in half a second',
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
  'a page, a drawing or a diagram with anything in %s is looked at in half a second',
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
  'a reply that begins with "%s" is looked through in half a second',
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
