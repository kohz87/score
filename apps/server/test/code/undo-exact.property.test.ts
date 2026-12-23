import fc from 'fast-check'
import { expect, test } from 'vitest'
import { textBefore } from '../../src/code/undo-run.ts'
import { editorFramesFromTool } from '../../src/domain/watch-diff.ts'

// U4-12b, U4-12c: a recorded edit is only taken back when it says exactly what it took out. Two things aren't in it: line ends
// with `\r`, and which quotes stood in the file, for Claude Code finds “a” when its model asks for "a".

const word = fc.constantFrom('a', 'b', 'it', '“a”', '‘b’', '"a"', "'b'", '', '\r')
const text = fc.array(word, { minLength: 1, maxLength: 8 }).map((lines) => lines.join('\n'))
const plain = (one: string) => one.replace(/[“”]/g, '"').replace(/[‘’]/g, "'")
/** As the program does it: what it writes gets the quotes that it found. */
function like(found: string, asked: string, into: string): string {
  if (found === asked) return into
  let next = into
  if (/[“”]/.test(found)) next = next.replace(/"(?=[^"]*")/g, '“').replace(/"/g, '”')
  if (/[‘’]/.test(found)) next = next.replace(/'(?=[^']*')/g, '‘').replace(/'/g, '’')
  return next
}

test('U4-12b, U4-12c: what comes out of a Claude Code edit is the file before it byte for byte, or nothing', () => {
  const met = { found: 0, unknown: 0, quotes: 0, ends: 0 }
  const piece = fc.record({ from: fc.nat(20), length: fc.integer({ min: 1, max: 20 }), into: text })
  fc.assert(
    fc.property(text, fc.array(piece, { minLength: 1, maxLength: 3 }), (before, pieces) => {
      let now = before
      const diffs: string[] = []
      for (const { from, length, into } of pieces) {
        const found = now.slice(from, from + length)
        const old = plain(found)
        const all = plain(now)
        const [next, there] = [plain(into), all.indexOf(old)]
        if (old === '' || old === next || there !== all.lastIndexOf(old)) continue
        const [frame] = editorFramesFromTool('patch', { path: 'a.md', old_string: old, new_string: next }, {}) // prettier-ignore
        now = now.slice(0, there) + like(found, old, next) + now.slice(there + old.length)
        diffs.push(frame?.diff ?? '')
        if (found !== old) met.quotes += 1
        if (found.includes('\r')) met.ends += 1
      }
      if (diffs.length === 0) return
      const back = textBefore(diffs, now)
      if (back === undefined) return void (met.unknown += 1)
      expect(back).toBe(before)
      met.found += 1
    }),
    { numRuns: 20_000 },
  )
  expect(Math.min(met.found, met.unknown, met.quotes, met.ends)).toBeGreaterThan(500)
})

test('U4-12b: line ends that went with an edit are told as not shown, also in a diff of a tool', () => {
  const ends = 'fragment (file position unknown) (line ends not shown)'
  const edit = (old: string, into: string) =>
    editorFramesFromTool('patch', { path: 'a', old_string: old, new_string: into }, {})[0]!.diff
  expect(edit('a\r\nb\r\n', 'a\nc\n')).toContain(ends)
  expect(textBefore([edit('a\r\nb\r\n', 'a\nc\n')], 'a\nc\n')).toBeUndefined()
  // With them on both sides the file still has some, and that is enough to refuse.
  expect(edit('a\r\n', 'b\r\n')).not.toContain('not shown')
  const diff = '--- a\n+++ a\n@@ -1,2 +1,2 @@\n-a\r\n-b\r\n+a\n+c\n'
  const [frame] = editorFramesFromTool(
    'patch',
    { path: 'a', old_string: 'a', new_string: 'c' },
    { diff },
  )
  expect(textBefore([frame!.diff], 'a\nc\n')).toBeUndefined()
})
