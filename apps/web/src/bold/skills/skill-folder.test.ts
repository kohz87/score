import * as fc from 'fast-check'
import { expect, test } from 'vitest'
import { parseSkill } from '../../../../server/src/domain/skills/parse.ts'
import { previewSkill, readPicked, sizeWords, type PickedFile } from './skill-folder.ts'

const bytes = (text: string) => new TextEncoder().encode(text)
const file = (path: string, text: string): PickedFile => ({ path, bytes: bytes(text) })
const main = (head: string, body = 'Read, then write.') =>
  file('notes/SKILL.md', `---\n${head}\n---\n${body}`)
const GOOD = 'name: notes\ndescription: Use it for release notes.'

test('a folder becomes a skill: its name, description and files, SKILL.md first', () => {
  const skill = previewSkill([file('notes/a/check.md', 'One'), main(GOOD)])
  expect(skill).toMatchObject({
    name: 'notes',
    description: 'Use it for release notes.',
    left: [],
    problem: null,
  })
  expect(skill.files.map(({ path }) => path)).toEqual(['SKILL.md', 'a/check.md'])
})

test('what can’t come along is named with the reason, and the rest stays', () => {
  const skill = previewSkill([
    main(GOOD),
    { path: 'notes/logo.png', bytes: new Uint8Array([0x89, 0x50, 0xff, 0x00]) },
    file('notes/.git/config', 'x'),
    file('notes/long.txt', 'x'.repeat(262_145)),
  ])
  expect(skill.left).toEqual([
    { path: 'logo.png', why: 'not text' },
    { path: '.git/config', why: 'hidden file' },
    { path: 'long.txt', why: 'larger than 256 KB' },
  ])
  expect(skill.files).toHaveLength(1)
  expect(skill.problem).toBeNull()
})

test('no SKILL.md, too many files, too much text and a name no skill can have are said', () => {
  expect(previewSkill([file('notes/README.md', 'x')]).problem).toMatch(/needs a file SKILL\.md/)
  const many = Array.from({ length: 64 }, (_, i) => file(`notes/${i}.md`, 'x'))
  expect(previewSkill([main(GOOD), ...many]).problem).toMatch(/at most 64 files/)
  const large = Array.from({ length: 5 }, (_, i) => file(`notes/${i}.md`, 'x'.repeat(250_000)))
  expect(previewSkill([main(GOOD), ...large]).problem).toMatch(/larger than 1 MB/)
  expect(previewSkill([main('name: My Notes\ndescription: x')]).problem).toMatch(/^“My Notes”/)
  // Without a name the folder's own is taken.
  expect(previewSkill([main('description: x')]).name).toBe('notes')
})

test('a file is read under its folder, and never further than one byte past the limit', async () => {
  const picked = new File(['x'.repeat(300_000)], 'big.md')
  Object.defineProperty(picked, 'webkitRelativePath', { value: 'notes/big.md' })
  const [read] = await readPicked([picked])
  expect([read!.path, read!.bytes.length]).toEqual(['notes/big.md', 262_145])
  expect([sizeWords(12), sizeWords(2048)]).toEqual(['12 B', '2 KB'])
})

test('for any folder: what the preview says of name, description and files is what the server makes of it', () => {
  const word = fc.stringMatching(/^[a-z][a-z0-9-]{0,8}$/)
  const value = fc.oneof(
    fc.stringMatching(/^[A-Za-z0-9 .:#"'>|*&{}[\]-]{1,24}$/),
    fc.constantFrom('Use it.', '"Use: it."', '>', '# none', 'true', '12', '~', 'null', '1.0'),
  )
  const head = fc.record({
    name: fc.oneof(word, value, fc.constant(null)),
    description: fc.oneof(value, fc.constant(null)),
  })
  const other = fc.record({
    path: fc.oneof(word, fc.constantFrom('.env', 'a//b', '../up', 'a/b.md', 'c:x', 'a\\b')),
    bytes: fc.oneof(
      fc.uint8Array({ maxLength: 6 }),
      fc.stringMatching(/^[a-z \n]{0,20}$/).map(bytes),
    ),
  })
  let taken = 0
  fc.assert(
    fc.property(head, fc.array(other, { maxLength: 4 }), ({ name, description }, others) => {
      const lines = [name && `name: ${name}`, description && `description: ${description}`]
      const picked = [
        main(lines.filter(Boolean).join('\n')),
        ...others.map((item) => ({ ...item, path: `notes/${item.path}` })),
      ]
      const skill = previewSkill(picked)
      expect(skill.files.length + skill.left.length).toBe(picked.length)
      const server = parseSkill(
        skill.files.map(({ path, text }) => ({ path, text })),
        'notes',
      )
      if (!server.ok) return
      taken += 1
      // It would be saved under the name the person saw, and nothing the server takes is held back here.
      expect(skill.problem).toBeNull()
      expect(skill.name).toBe(server.name)
      if (skill.description !== null) expect(skill.description).toBe(server.description)
    }),
    { numRuns: 500 },
  )
  expect(taken).toBeGreaterThan(20)
})
