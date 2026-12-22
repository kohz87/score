import fc from 'fast-check'
import { expect, test } from 'vitest'
import { htmlText } from '../../src/runtimes/score/tools/html-text.ts'

const BASE = 'https://pages.example/dir/page'
const read = (html: string) => htmlText(html, BASE)

test.each([
  ['<title>One</title><h1>Two</h1><p>three\n  four</p>', 'One\n\nTwo\n\nthree four'],
  ['a <b>bold</b>, <i>slanted</i> word', 'a bold, slanted word'],
  ['<ul><li>one<li>two</ul>after', 'one\ntwo\n\nafter'],
  ['<table><tr><td>a</td><td>b</td></tr><tr><td>c</table>', 'a b\nc'],
  ['<pre>a\n  b &lt;c&gt;</pre>', 'a\n  b <c>'],
  ['<a href="x?a=1&amp;b=2">here</a>.', 'here (https://pages.example/dir/x?a=1&b=2).'],
  ["<a class=k HREF='//other.example/'>there</a>", 'there (https://other.example/)'],
  ['<a href="#top">up</a> <a href="javascript:go()">go</a> <a href="mailto:a@b.example">mail</a>', 'up go mail'],
  ['<a href=/one><img src=x></a><a href=/two>two', 'two (https://pages.example/two)'],
  ['&amp;lt; &copy; &#233;&#xe9; &#0; &#xD800; &nosuch; &constructor; a & b', '&lt; © éé � � &nosuch; &constructor; a & b'],
  ['1 < 2 <3', '1 < 2 <3'],
  ['a<!-- <b>no</b> -->b<!-->c<!doctype html>d<?php e?>f</>g', 'abcdfg'],
  ['a<style>p > a { }</STYLE >b<script>if (a</b) "</scripty>"</script\n>c', 'abc'],
  ['<p title="a > b" "><script>no</script>yes', 'yes'],
  ['<script><!--<script></script>no--></script>yes', 'yes'],
  ['<script><!--></script>yes', 'yes'],
  ['a<script>no', 'a'],
  ['a<p title="no', 'a'],
  ['a<', 'a<'],
  ['', ''],
])('%j', (html, text) => {
  expect(read(html)).toBe(text)
}) // prettier-ignore

const scrap = fc.oneof(
  fc.constantFrom(
    '<', '>', '</', '/>', '"', "'", '=', ' ', '\n', '&', '&#', ';', '<!--', '-->', '<!', '<?', '<a href=', '<a href="/x">', '</a>',
    '<p>', '<pre>', '</pre>', '<style>', '</style>', '<b title="', '<title>', '&amp;', '\u0000', '\ud800', 'İ', 'word',
  ),
  fc.string({ unit: 'binary', maxLength: 8 }),
) // prettier-ignore

test('it never throws, whatever the page is', () => {
  fc.assert(
    fc.property(fc.array(scrap, { maxLength: 60 }), (scraps) => {
      expect(typeof read(scraps.join(''))).toBe('string')
    }),
    { numRuns: 3000 },
  )
})

test('no word of a script, a style or a comment comes out, whatever stands around it', () => {
  const inside = fc
    .array(scrap, { maxLength: 6 })
    .map((scraps) => scraps.join('').replace(/<\/|-->|<!--/g, ''))
  const hidden = fc
    .tuple(fc.constantFrom('script', 'SCRIPT', 'style', 'comment'), inside, inside)
    .map(([name, before, after]) =>
      name === 'comment'
        ? `<!-- ${before}HIDDEN${after} -->`
        : `<${name} type="a>b">${before}HIDDEN${after}</${name}>`,
    )
  // Text between the hidden parts, without a tag or quote left open: those would hide or show other parts, as in a browser.
  const shown = fc.constantFrom(
    "<p title='\"'>",
    '<p ">',
    'word ',
    '< ',
    '&lt;script&gt;',
    '<a href="/x">',
    '</a>',
    '<b/x=">">',
  )
  fc.assert(
    fc.property(fc.array(fc.oneof(hidden, shown), { maxLength: 30 }), (parts) => {
      const text = read(`${parts.join('')}</a><p>END`)
      expect(text).not.toContain('HIDDEN')
      expect(text.endsWith('END')).toBe(true)
    }),
    { numRuns: 2000 },
  )
})

const HOSTILE = [
  '<', '</', '<!--', '<!', '<a ', '<a href=x>y', '<a href="', '<p "', '<p =', '<a href=http://[>y', '<script>', '<script><!--<script>',
  '</script>', '<style></', '<pre> ', '&', '&#', '&amp;', ' ', '\n', ' \n<p>', 'a', '"', '<x ', '<x\t', '<td>', '<script></script',
] // prettier-ignore

test('the time grows with the page, not with its square: 5 MB of any hostile piece', () => {
  read(HOSTILE.join('').repeat(500))
  const times: [string, number][] = []
  for (const piece of HOSTILE)
    for (const start of ['', '<script>', '<x ']) {
      const html = start + piece.repeat(Math.floor(5_000_000 / piece.length))
      const began = performance.now()
      const text = read(html)
      times.push([start + piece, performance.now() - began])
      // Short links on a page with a long address must not fill the memory.
      expect(text.length).toBeLessThan(20_000_000)
    }
  times.sort((a, b) => b[1] - a[1])
  console.info(
    'slowest of 5 MB:',
    times
      .slice(0, 5)
      .map(([piece, ms]) => `${JSON.stringify(piece)} ${ms.toFixed(0)} ms`)
      .join(', '),
  )
  // A square would take hours. The limit is wide because the machine is shared.
  expect(times[0]![1]).toBeLessThan(10_000)
})

test('short links on a page with a long address stay small', () => {
  const base = `https://pages.example/${'a'.repeat(1900)}/`
  const began = performance.now()
  expect(htmlText('<a href=x>y'.repeat(400_000), base).length).toBeLessThan(5_000_000)
  expect(performance.now() - began).toBeLessThan(10_000)
})
