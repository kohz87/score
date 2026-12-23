import { expect, test } from 'vitest'
import { appPage, GUARD } from '../../src/apps/page.ts'

const held = (html: string) =>
  appPage(html)
    .page.replace(/^.*srcdoc="/s, '')
    .replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&')
const left = (html: string) => appPage(html).left.map(({ kind, name }) => `${kind}: ${name}`)

test('the policy allows no address, no text as code, and names the two frames', () => {
  const { policy, page } = appPage('<script>x()</script>')
  expect(policy.replace(/'sha256-[^']*'/, 'HASH').split('; ')).toEqual([
    'sandbox allow-scripts',
    "default-src 'none'",
    'script-src HASH',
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
  expect(appPage(data).policy).toContain("script-src 'none'")
  expect(left(`<script type="module">const a = 'an important import of data'</script>`)).toEqual([])
})
