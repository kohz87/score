import fc from 'fast-check'
import { expect, test } from 'vitest'
import { namedFile } from './named-file.ts'

test('a file’s name is told from other words in code letters', () => {
  const files = {
    'jobs-this-week.html': 'jobs-this-week.html',
    './docs/notes.md': 'docs/notes.md',
    'api/events.py:14': 'api/events.py',
    'api/events.ts:14:7': 'api/events.ts',
    'src/a.ts:3-9': 'src/a.ts',
    'größe/テスト.md': 'größe/テスト.md',
    '/srv/app/feed.py': '/srv/app/feed.py',
  }
  for (const [text, path] of Object.entries(files)) expect(namedFile(text), text).toBe(path)
  for (const text of [
    ...['console.log', 'example.com', 'Node.js', 'pnpm test a.ts', 'https://example.com/a.html'],
    ...[
      '../secret.md',
      'a/../../b.md',
      '*.ts',
      '$HOME/a.md',
      'v2.4',
      '(created_at, id)',
      '',
      'docs/',
    ],
  ])
    expect(namedFile(text), text).toBeNull()
  // What a step read is a file, whatever it is called; a search or a sentence is still none.
  expect(namedFile('Makefile', true)).toBe('Makefile')
  expect(namedFile('two files, 214 lines', true)).toBeNull()
})

test('property: a name never leads out of the folder, and naming it again changes nothing', () => {
  const part = fc.constantFrom('..', '.', 'a', 'b.md', 'c d', '', '...', '.git')
  fc.assert(
    fc.property(fc.array(part, { minLength: 1, maxLength: 5 }), fc.boolean(), (parts, sure) => {
      const path = namedFile(parts.join('/'), sure)
      if (path === null) return
      expect(path.split('/')).not.toContain('..')
      expect(namedFile(path, sure)).toBe(path)
    }),
    { numRuns: 200 },
  )
})
