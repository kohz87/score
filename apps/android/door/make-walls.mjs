// Writes core/src/main/resources/walls.json: the page that Score puts around a page of an agent, as the server's own code makes it
// (page-view.ts, page-guard.ts), with a hole where the agent's page goes; and core/src/test/resources/wall-vectors.json, which shows
// what the server makes of odd pages, for the app to make the same. `node apps/android/door/make-walls.mjs`; `--check` only compares.
// The SHA-256 of both sources stands in it: WallsTest fails when the server's walls changed and this wasn't run.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pageAround, sendPage } from '../../server/src/http/page-view.ts'
import { quiet } from '../../server/src/http/page-guard.ts'

const root = join(import.meta.dirname, '../../..')
const sources = ['apps/server/src/http/page-view.ts', 'apps/server/src/http/page-guard.ts']
const HOLE = 'HERE-GOES-THE-PAGE'

const served = (scripts) => {
  const head = {}
  const reply = {
    header: (name, value) => ((head[name] = value), reply),
    send: (page) => ((reply.page = page), reply),
  }
  sendPage(reply, HOLE, scripts)
  const [before, after, ...more] = reply.page.split(HOLE)
  if (after === undefined || more.length > 0) throw new Error('not one hole')
  return { head, before, after }
}

let seed = 20270102
const next = (n) => (seed = (seed * 48271) % 2147483647) % n
const bits = [
  ...[
    '<',
    '</',
    '>',
    '/',
    ' ',
    '\n',
    ':',
    '"',
    '&',
    "'",
    '$1',
    '$&',
    'x',
    'svg:',
    'a b:',
    '\u{a0}',
    '\u{2028}',
    '<!--',
    '-->',
  ],
  ...[
    'link',
    'LINK',
    'Link',
    'iframe',
    'FRAME',
    'frame',
    'fencedframe',
    'portal',
    'links',
    'frameset',
    'object',
    '\u{17f}',
    'l\u{131}nk',
  ],
  ...[
    '<!ENTITY',
    '<!entity',
    '<link ',
    '<iframe>',
    '</x:link>',
    '<x:IFRAME/',
    '<script>',
    'é',
    '😀',
  ],
]
const odd = Array.from({ length: 400 }, () =>
  Array.from({ length: 1 + next(14) }, () => bits[next(bits.length)]).join(''),
)

const made = {
  'core/src/main/resources/walls.json': {
    sources: Object.fromEntries(
      sources.map((one) => [
        one,
        createHash('sha256')
          .update(readFileSync(join(root, one)))
          .digest('hex'),
      ]),
    ),
    page: served(true),
    still: served(false),
  },
  'core/src/test/resources/wall-vectors.json': {
    quiet: odd.map((page) => [page, quiet(page)]),
    pages: odd.slice(0, 20).map((page) => [page, pageAround(page, false)]),
  },
}
for (const [file, content] of Object.entries(made)) {
  const path = join(root, 'apps/android', file)
  const text = `${JSON.stringify(content, null, 1)}\n`
  if (!process.argv.includes('--check')) writeFileSync(path, text)
  else if (readFileSync(path, 'utf8') !== text)
    throw new Error(`${file} is old: node apps/android/door/make-walls.mjs`)
}
