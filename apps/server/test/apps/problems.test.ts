import { APP_NAME_MAX, AppNameSchema } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { freeName, nameOfFile } from '../../src/apps/names.ts'
import { appPage } from '../../src/apps/page.ts'
import { findProblems, problemsIn } from '../../src/apps/problems.ts'

const said = (html: string, maker: string | null = 'Designer') => problemsIn(findProblems(html), maker) // prettier-ignore

test('each thing that won’t work is said in words, with how often and whom to ask', () => {
  expect(said('<button onclick="a()">1</button><script>a()</script>')).toEqual([
    'The page uses onclick (once), which doesn’t work in an app. Ask Designer to change it.',
  ])
  expect(said('<b onclick=a()></b><B ONCLICK=b()></B><i oninput=c()></i>', null)).toEqual([
    'The page uses onclick (2 times) and oninput (once), which don’t work in an app. Ask an agent to change it.',
  ])
  expect(said('<a href="javascript:a()">1</a>')).toEqual([
    'A link or a button has a script as its address, which doesn’t work in an app. Ask Designer to change it.',
  ])
  const outside = ['a', 'b', 'c', 'd', 'e'].map((name) => `<script src="${name}.js"></script>`)
  expect(said(outside.join(''))).toEqual([
    'The page takes scripts from a.js, b.js, c.js and 2 more, and an app can’t reach other files or the network. ' +
      'Ask Designer to put them into the page.',
  ])
  expect(said('<script type=module>import a from "./a.js"</script>')).toEqual([
    'The page imports scripts from other files, which an app can’t reach. Ask Designer to put everything into one script.',
  ])
  const many = Array.from({ length: 101 }, (_, count) => `<script>x(${count})</script>`).join('')
  expect(said(many)).toEqual([
    'This page has 101 different scripts, and Score runs at most 100, so none of them runs. ' +
      'Ask Designer for a page that has them in one script.',
  ])
  expect(said('<p>Fine</p><script>addEventListener("load", x)</script>')).toEqual([])
})

const piece = fc.oneof(
  fc.string({ maxLength: 8 }),
  fc.constantFrom('<b onclick=x()>', '<script src=//a>', '</script>', '<script onload=x()>', '<!--', '-->', '<a href="javascript:x">', '<script type=module>import a from "b"', '<script type=importmap>', '<script type=speculationrules>'), // prettier-ignore
)
test('something is said exactly when something was left out, and never more than six sentences', () => {
  fc.assert(
    fc.property(fc.array(piece, { maxLength: 12 }), (pieces) => {
      const html = pieces.join('')
      const sentences = said(html)
      expect(sentences.length > 0).toBe(appPage(html).left.length > 0)
      expect(sentences.length).toBeLessThanOrEqual(6)
      for (const one of sentences) expect(one).toMatch(/^[^\p{Cc}]{20,700}\.$/u)
    }),
    { numRuns: 300 },
  )
})

test('a name comes from the file, and one that is taken gets a number', () => {
  expect(nameOfFile('out/standup-timer.html')).toBe('standup timer')
  expect(nameOfFile('release_notes  2.4.HTM')).toBe('release notes 2.4')
  expect(nameOfFile('.html')).toBe('App')
  expect(freeName('timer', ['Timer', 'timer 2'])).toBe('timer 3')
  fc.assert(
    fc.property(
      fc.string({ unit: 'binary', maxLength: 100 }),
      fc.nat({ max: 12 }),
      (file, others) => {
        const taken: string[] = []
        for (let count = 0; count <= others; count++) {
          const name = freeName(nameOfFile(file), taken)
          expect(AppNameSchema.parse(name)).toBe(name)
          expect(name.length).toBeLessThanOrEqual(APP_NAME_MAX)
          expect(taken.map((one) => one.toLowerCase())).not.toContain(name.toLowerCase())
          taken.push(name)
        }
      },
    ),
    { numRuns: 200 },
  )
})
