import fc from 'fast-check'
import { expect, test } from 'vitest'
import { widthOf } from './bold-library-model.ts'
import { linkNames, snippetLinksTo } from './knowledge-used-in.ts'

test('three columns only where each half of a split note stays readable', () => {
  expect([389, 859, 860, 1215, 1216, 2300].map(widthOf)).toEqual([
    'narrow',
    'narrow',
    'mid',
    'mid',
    'wide',
    'wide',
  ])
})

const word = fc.constantFrom('how', 'we', 'write', 'Notes', 'guide', '2.3')
const name = fc.array(word, { minLength: 1, maxLength: 4 }).map((words) => words.join(' '))
/** What the message search does to a hit: the matched words get the same brackets a link has. */
const marked = (text: string) => text.replace(/[\w.]+/g, (hit) => `[[${hit}]]`)

test('Used in counts a written link and never the mere words (property-tested)', () => {
  fc.assert(
    fc.property(name, name, (target, other) => {
      expect(snippetLinksTo(`see [[${marked(target)}]] now`, target)).toBe(true)
      expect(snippetLinksTo(`see [[${marked(target)}|this]] now`, target)).toBe(true)
      expect(snippetLinksTo(`see ${marked(target)} now`, target)).toBe(false)
      if (other.toLowerCase() !== target.toLowerCase())
        expect(snippetLinksTo(`see [[${marked(other)}]] now`, target)).toBe(false)
    }),
  )
  // As the server answered for a full path (its marks join across the slash).
  expect(
    snippetLinksTo(
      'note [[[[Guides]]/[[How]] [[we]] [[write]] [[release]] [[notes]]]] before',
      'Guides/How we write release notes',
    ),
  ).toBe(true)
})

test('a name two notes share does not stand for either of them', () => {
  expect(linkNames('a/Plan.md', ['a/Plan.md', 'Home.md'])).toEqual(['a/Plan', 'Plan'])
  expect(linkNames('a/Plan.md', ['a/Plan.md', 'b/plan.md'])).toEqual(['a/Plan'])
  expect(linkNames('Home.md', ['Home.md'])).toEqual(['Home'])
})
