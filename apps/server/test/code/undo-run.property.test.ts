import fc from 'fast-check'
import { expect, test } from 'vitest'
import { textAfter, textBefore } from '../../src/code/undo-run.ts'
import { unifiedDiff } from '../../src/domain/line-diff.ts'
import { editorFramesFromTool } from '../../src/domain/watch-diff.ts'
import { diffOf } from '../../src/hermes/fake/samples/code/repo.ts'

// U4-9a, the text: what comes out is exactly what was there before the run, or nothing at all. The diffs are made by the code
// that records them; the words are few, so that the same lines stand at many places.

const word = fc.constantFrom('a', 'b', 'ab', '', '}', '  a', '@@ -1 +1 @@', '--- a', '\\ x')
const text = fc
  .tuple(fc.array(word, { maxLength: 12 }), fc.boolean())
  .map(([lines, ends]) => lines.join('\n') + (ends && lines.length > 0 ? '\n' : ''))

type Edit =
  | { how: 'placed' | 'git'; to: string }
  | { how: 'piece'; from: number; length: number; into: string }
  | { how: 'whole'; to: string }
const edit: fc.Arbitrary<Edit> = fc.oneof(
  { weight: 3, arbitrary: fc.record({ how: fc.constantFrom('placed', 'git'), to: text }) },
  {
    weight: 4,
    arbitrary: fc.record({
      how: fc.constant('piece'),
      ...{ from: fc.nat(20), length: fc.integer({ min: 1, max: 15 }), into: text },
    }),
  },
  { weight: 1, arbitrary: fc.record({ how: fc.constant('whole'), to: text }) },
) as fc.Arbitrary<Edit>

/** What a step makes of the text, and what Score records of it. Null: the tool refuses. */
function made(now: string, one: Edit): { now: string; diff: string } | null {
  if (one.how === 'piece') {
    const old = now.slice(one.from, one.from + one.length)
    // As every edit tool: only a text that stands there once.
    if (old === '' || old === one.into || now.indexOf(old) !== now.lastIndexOf(old)) return null
    const args = { path: 'a.ts', old_string: old, new_string: one.into }
    const [frame] = editorFramesFromTool('patch', args, {})
    return frame ? { now: now.replace(old, () => one.into), diff: frame.diff } : null
  }
  if (one.to === now) return null
  if (one.how === 'git') return { now: one.to, diff: diffOf('a.ts', now, one.to) }
  const frame =
    one.how === 'whole'
      ? editorFramesFromTool('write_file', { path: 'a.ts', content: one.to }, {})[0]
      : { diff: unifiedDiff(now, one.to).replace('--- current\n+++ proposed', '--- a.ts\n+++ a.ts') } // prettier-ignore
  return frame ? { now: one.to, diff: frame.diff } : null
}

test('U4-9a: from any run’s recorded changes comes the text before it, or nothing', () => {
  const met = { found: 0, unknown: 0, pieces: 0 }
  fc.assert(
    fc.property(text, fc.array(edit, { minLength: 1, maxLength: 4 }), (before, edits) => {
      let now = before
      const diffs: string[] = []
      for (const one of edits) {
        const step = made(now, one)
        if (!step) continue
        now = step.now
        diffs.push(step.diff)
      }
      const found = textBefore(diffs, now)
      if (found === undefined) return void (met.unknown += 1)
      expect(found).toBe(before)
      expect(textAfter(diffs, before)).toBe(now)
      met.found += 1
      if (diffs.some((diff) => diff.includes('fragment'))) met.pieces += 1
    }),
    { numRuns: 1500 },
  )
  expect(Math.min(met.found, met.unknown)).toBeGreaterThan(200)
  expect(met.pieces).toBeGreaterThan(50)
})

test('U4-9a: a line changed by somebody else inside what the run changed gives nothing', () => {
  const lines = fc.array(fc.constantFrom<string>('a', 'b', 'c'), { minLength: 3, maxLength: 8 })
  fc.assert(
    fc.property(lines, fc.nat(), fc.nat(), (all, at, other) => {
      const place = at % all.length
      const next = all.with(place, 'new')
      const [before, left] = [all, next].map((one) => `${one.join('\n')}\n`)
      const diff = diffOf('a.ts', before, left)
      expect(textBefore([diff], left!)).toBe(before)
      const theirs = next.with(place, `new${other}`)
      expect(textBefore([diff], `${theirs.join('\n')}\n`)).toBeUndefined()
    }),
  )
})

test('a new file goes, a removed one comes back; what isn’t recorded whole gives nothing', () => {
  const diff = diffOf('a.ts', undefined, 'one\ntwo')
  expect(textBefore([diff], 'one\ntwo')).toBeNull()
  expect(textAfter([diff], null)).toBe('one\ntwo')
  expect(textBefore([diff], 'one\ntwo\n')).toBeUndefined()
  const gone = diffOf('a.ts', 'one\n', undefined)
  expect(textBefore([gone], null)).toBe('one\n')
  expect(textAfter([gone], 'one\n')).toBeNull()

  const ok = '--- a.ts\n+++ a.ts\n@@ -1 +1 @@\n-one\n+two\n'
  expect(textBefore([ok], 'two\n')).toBe('one\n')
  for (const bad of [
    ...['', 'Edited a.ts', '[contents hidden: credential file]', `${ok}… 3 more lines\n`],
    // The key that stood there is gone from the record: these letters must never be written into the file.
    '--- a.ts\n+++ a.ts\n@@ -1 +1 @@\n-key = [redacted]\n+two\n',
    'diff --git a.ts b.ts\nsimilarity index 100%\nrename from a.ts\nrename to b.ts\n',
    '--- a.ts\n+++ /dev/null\n# Previous content unavailable\n',
    // Written whole: what was there before isn't told.
    '--- a.ts\n+++ a.ts\n@@ -0,0 +1 @@\n+two\n',
    // Cut in the middle, or with places that don't fit together.
    '--- a.ts\n+++ a.ts\n@@ -1,2 +1,2 @@\n-one\n+two\n',
    '--- a.ts\n+++ a.ts\n@@ -1 +1 @@\n-one\n+two\n@@ -9 +2 @@\n-x\n+two\n',
    // Nothing says where the piece was taken from.
    '--- a.ts\n+++ a.ts\n@@ -1 +0,0 @@ fragment (file position unknown)\n-one\n',
  ])
    expect(textBefore([bad], 'two\n'), bad).toBeUndefined()
  expect(textBefore([], 'two\n')).toBeUndefined()
  // Diffs know no \r, so nobody can say which lines had one.
  expect(textBefore([ok], 'two\nx\r\n')).toBeUndefined()
  // Twice in the file: one of them may be the person's.
  const piece = '--- a.ts\n+++ a.ts\n@@ -1 +1 @@ fragment (file position unknown)\n-one\n+two\n'
  expect(textBefore([piece], 'x\ntwo\n')).toBe('x\none\n')
  expect(textBefore([piece], 'two\ntwo\n')).toBeUndefined()
})
