import { APP_SCRIPTS_MAX } from '@score/contract'
import { createHash } from 'node:crypto'
import { expect, test } from 'vitest'
import { OWN_SCRIPT } from '../../src/apps/own-script.ts'
import { appPage, GUARD } from '../../src/apps/page.ts'

/** Score's own script is the only one that runs. */
const OWN_ONLY = `script-src 'sha256-${createHash('sha256')
  .update(GUARD + OWN_SCRIPT)
  .digest('base64')}';`

const held = (html: string) =>
  appPage(html)
    .page.replace(/^.*srcdoc="/s, '')
    .replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&')
const left = (html: string) => appPage(html).left.map(({ kind, name }) => `${kind}: ${name}`)

test('the policy allows no address, no text as code, and names the two frames', () => {
  const { policy, page } = appPage('<script>x()</script>')
  const [first, second, ...more] = policy.split(', ')
  // A hash alone would let in a script from any address that names it in `integrity`, and the request says enough.
  expect([second, more]).toEqual(["script-src 'unsafe-inline'", []])
  expect(
    first!
      .replace(OWN_ONLY.slice(11, -1), 'OWN')
      .replace(/'sha256-[^']*'/, 'HASH')
      .split('; '),
  ).toEqual([
    'sandbox allow-scripts',
    "default-src 'none'",
    'script-src HASH OWN',
    "style-src 'unsafe-inline'",
    'img-src data: blob:',
    'font-src data:',
    'media-src data:',
    "connect-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "object-src 'none'",
    "form-action 'none'",
    'base-uri about:',
    "frame-ancestors 'self'",
  ])
  expect(page).toContain(
    '<iframe sandbox="allow-scripts" allow="" referrerpolicy="no-referrer" title="App" srcdoc="',
  )
})

test('what can’t work is taken out and named, once each', () => {
  expect(
    left(`<script src=" //a/b.js "></script><script src="//a/b.js"></script><script type="importmap">{}</script>
      <script type="speculationrules">{}</script><script type="module">import x from 'y'</script>
      <script type="module">export const a = 1</script><b onclick="x()" class="k">b</b><b ONCLICK=y()>b</b>
      <a href=" java&#x73;cript&colon;x()">a</a><form action="JavaScript:x()"></form>`),
  ).toEqual([
    'outside script: //a/b.js',
    'import map: ',
    'speculation rules: ',
    'import: ',
    'handler: onclick',
    'script address: href',
    'script address: action',
  ])
  expect(held('<b onclick="x()"class="k">b</b>')).toContain('<b class="k">b</b>')
  expect(held('<svg><path d="M0" onload=x() /></svg>')).toContain('<svg><path d="M0"  /></svg>')
  expect(held('<script src="//a"></script>end')).not.toContain('//a')
  expect(left('<p title="javascript: a language" data-on="1">import</p>')).toEqual([])
})

test('scripts keep their attributes and their strictness; data stays data', () => {
  expect(held('<script id="a" onload="x()">x()</script>')).toContain(`<script id="a">${GUARD}x()</script>`) // prettier-ignore
  for (const strict of [`'use strict'\nx()`, `/* a */ // b\n "use strict";x()`])
    expect(held(`<script>${strict}</script>`)).toContain(`<script>'use strict';${GUARD}${strict}</script>`) // prettier-ignore
  expect(held(`<script>x('use strict')</script>`)).toContain(`<script>${GUARD}x(`)
  const data = '<script type="application/json">{"a":1}</script>'
  expect(held(data)).toContain(data)
  expect(appPage(data).policy).toContain(OWN_ONLY)
  expect(left(`<script type="module">const a = 'an important import of data'</script>`)).toEqual([])
})

test('the policy stands in the page too, should a proxy drop the header', () => {
  const { policy, page } = appPage('<script>x()</script>')
  const metas = [...page.split('srcdoc=')[0]!.matchAll(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/g)] // prettier-ignore
  const words = (text: string) => text.split('; ').filter((one) => !/^(?:sandbox|frame-ancestors)/.test(one)) // prettier-ignore
  expect(metas.map(([, content]) => content!.split('; '))).toEqual(policy.split(', ').map(words))
  expect(page.indexOf('<meta http-equiv="Content-Security-Policy"')).toBeLessThan(page.indexOf('<style')) // prettier-ignore
})

test('a type is read as the browser reads it, and nothing with an address stays', () => {
  for (const [type, kind] of [
    ['&#109;odule', 'outside script'],
    ['&#x6D;odule', 'outside script'],
    ['&#0000000109odule', 'outside script'],
    ['text&sol;javascript', 'outside script'],
    ['text/plain', 'outside script'],
    ['import&#109;ap', 'import map'],
    ['speculation&#114;ules', 'speculation rules'],
  ]) {
    const html = `<script type="${type}" src="//a">{}</script>end`
    expect(
      appPage(html).left.map((one) => one.kind),
      type,
    ).toEqual([kind])
    expect(held(html)).not.toContain('//a')
  }
  expect(left('<a href="&#0000000106avascript:x()">a</a>')).toEqual(['script address: href'])
  expect(left('<a href="java&Tab;script&#58;x()">a</a>')).toEqual(['script address: href'])
  for (const html of [
    '<svg><script href="//a"></script></svg>end',
    '<svg><script xlink:href="//a"/></svg>end',
    '<svg><script href="//a"/><rect/></svg><script>y()</script>end',
  ]) {
    expect(left(html), html).toEqual(['outside script: //a'])
    expect(held(html)).not.toContain('//a')
    expect(held(html)).toContain('end')
  }
  expect(held('<svg><script href="//a"/><rect/></svg><script>y()</script>')).toContain(`<rect/></svg><script>${GUARD}y()`) // prettier-ignore
})

test('taking a script out never joins what stood around it', () => {
  for (const [html, whole] of [
    ['<<script src=x></script>link rel=preconnect href=//a>', '<link'],
    ['<<script src=x></script>iframe src=//a>', '<iframe'],
    ['<<script src=x></script>b onclick=x()>', '<b'],
  ])
    expect(held(html!).slice(held(html!).indexOf('</style>')), html).not.toContain(whole)
})

test('over the limit of scripts none runs, and the page around says it', () => {
  const page = (count: number) => Array.from({ length: count }, (_, n) => `<script>x(${n})</script>`).join('') // prettier-ignore
  const most = appPage(page(APP_SCRIPTS_MAX))
  expect(most.policy.match(/'sha256-/g)).toHaveLength(APP_SCRIPTS_MAX + 1) // Score's own.
  // What a proxy usually takes for all headers together.
  expect(most.policy.length).toBeLessThan(6_000)
  expect(most.left).toEqual([])
  expect(most.page).not.toContain('role="status"')
  const over = appPage(page(APP_SCRIPTS_MAX + 1))
  expect(over.policy).toContain(OWN_ONLY)
  expect(over.left).toEqual([{ kind: 'too many scripts', name: `${APP_SCRIPTS_MAX + 1}` }])
  expect(over.page).toContain(
    `<p role="status">This app has ${APP_SCRIPTS_MAX + 1} different scripts, and Score runs at most ${APP_SCRIPTS_MAX}. So none of them runs here. Ask for a page that has them in one script.</p><iframe`,
  )
  // The same script twice needs one hash.
  expect(appPage('<script>x()</script>'.repeat(500)).left).toEqual([])
})

test('Score’s own script stands before anything of the app, once, also in a page without scripts', () => {
  for (const html of [
    '',
    '<p>x</p>',
    '<script>x()</script>',
    '<!doctype html><script type="module">x()</script>',
  ]) {
    const [before, after, ...more] = held(html).split(`<script>${GUARD}${OWN_SCRIPT}</script>`)
    expect(more).toEqual([])
    expect(before).not.toContain('<script')
    expect(after!.length > 0).toBe(true)
  }
  // It could end itself or hide its own end.
  expect(OWN_SCRIPT).not.toMatch(/<\/?script|<!--/i)
})
