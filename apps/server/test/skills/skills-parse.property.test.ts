import fc from 'fast-check'
import { performance } from 'node:perf_hooks'
import { expect, test } from 'vitest'
import { parseSkill, skillBody, SKILL_LIMITS } from '../../src/domain/skills/parse.ts'
import { getSkill, skillFile } from '../../src/domain/skills/store.ts'
import { copyOf, engineSuite } from '../score/engine-helpers.ts'
import { main, parsed, refusalOf, save, skillFiles } from './skills-helpers.ts'

engineSuite()

/** What nobody sees on a page. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Co}\p{Default_Ignorable_Code_Point}]/gu
const part = fc.oneof(
  fc.constantFrom('a', 'b', 'SKILL.md', 'references', '..', '.', '', 'C:', 'a\\b', 'x\0y', 'é'),
  fc.string({ unit: 'binary', maxLength: 6 }),
)
const path = fc.oneof(
  fc.constantFrom(
    ...['../x', '/etc/x', 'a//b', 'C:\\', 'C:/x', 'skill.md', 'SKILL.MD', 'a/', './a', 'a/..'],
    ...['a\nb', '\u202Ea', '\ud800', Array(200).fill('d').join('/'), 'x'.repeat(201)],
  ),
  fc.array(part, { minLength: 1, maxLength: 4 }).map((parts) => parts.join('/')),
)
const text = fc
  .string({ unit: 'binary', maxLength: 60 })
  .map((value) => value.replace(HIDDEN, ''))
  .filter((value) => value.isWellFormed() && !value.includes('\uFFFD'))

test('only clean paths are taken, and any `file` gives a stored text or nothing', () => {
  const { db } = copyOf()
  let taken = 0
  fc.assert(
    fc.property(
      fc.array(fc.record({ path, text }), { maxLength: 4 }),
      fc.array(path, { maxLength: 5 }),
      (others, asked) => {
        const files = [...skillFiles('notes'), ...others]
        const skill = parseSkill(files)
        const paths = files.map((file) => file.path)
        const clean = paths.every(
          (one) =>
            one.length <= 200 &&
            !/^[A-Za-z]:|[\\\n\0\u202E\ud800]/.test(one) &&
            one.split('/').every((name) => !['', '.', '..'].includes(name)),
        )
        const folded = new Set(paths.map((one) => one.normalize('NFC').toLowerCase()))
        if (!clean || paths.some((one) => one.search(HIDDEN) >= 0) || folded.size < paths.length) {
          expect(skill.ok).toBe(false)
          return
        }
        if (!skill.ok) return
        taken += 1
        const base = getSkill(db.sqlite, 'notes')?.digest
        const saved = save(db, files, base)
        expect(saved.digest).toBe(skill.digest)
        // Byte for byte, and nothing of the skill that was there before.
        expect(saved.files.map((file) => file.path).sort()).toEqual([...paths].sort())
        for (const file of files) {
          expect(skillFile(db.sqlite, 'notes', file.path)).toEqual(file)
          const { bytes } = saved.files.find((one) => one.path === file.path)!
          expect(bytes).toBe(Buffer.byteLength(file.text))
        }
        for (const one of asked)
          expect(skillFile(db.sqlite, 'notes', one)).toEqual(
            files.find((file) => file.path === one) ?? null,
          )
      },
    ),
    { numRuns: 300 },
  )
  expect(taken).toBeGreaterThan(20)
})

test('the digest is the same in any order and another one for any other text, path or cut between them', () => {
  const files = fc.uniqueArray(fc.record({ path: fc.stringMatching(/^[a-z]{1,4}$/), text }), {
    selector: (file) => file.path,
    minLength: 1,
    maxLength: 5,
  })
  fc.assert(
    fc.property(
      files,
      fc.nat(),
      fc.string({ minLength: 1, unit: 'grapheme-ascii' }),
      (own, n, more) => {
        const all = [...skillFiles('notes'), ...own]
        const { digest } = parsed(all)
        expect(parsed(all.toReversed()).digest).toBe(digest)
        expect(parsed([...all.slice(n % all.length), ...all.slice(0, n % all.length)]).digest).toBe(
          digest,
        )
        const last = all.at(-1)!
        const changed = (file: typeof last) => parsed([...all.slice(0, -1), file]).digest
        expect(changed({ ...last, text: last.text + more })).not.toBe(digest)
        expect(changed({ ...last, path: `${last.path}/x` })).not.toBe(digest)
      },
    ),
    { numRuns: 100 },
  )
})

test('name and description come from the top, and every other field is ignored', () => {
  const block =
    'name: my-notes\nplatforms: [example]\ndescription: >\n  Use **bold** & *more*\n  here\n'
  const skill = parsed([{ path: 'SKILL.md', text: `---\n${block}---\n# Title\n---\nText` }])
  expect(skill).toMatchObject({ name: 'my-notes', description: 'Use **bold** & *more* here' })
  expect(skillBody(skill.files[0]!.text)).toBe('# Title\n---\nText')
  const nameless = [{ path: 'SKILL.md', text: '---\ndescription: Notes\n---\n' }]
  expect(parseSkill(nameless, 'my-folder')).toMatchObject({ ok: true, name: 'my-folder' })
  expect(refusalOf(nameless, 'My Folder')).toMatch(/small letters/)
  expect(refusalOf(nameless)).toMatch(/needs a name/)
  // C in the text of a skill is no YAML.
  const code = main('notes', 'Notes', 'int *p = &p;')
  expect(refusalOf([{ path: 'SKILL.md', text: code }])).toBeNull()
})

test('a top that is missing, a script, or made to grow is refused, and quickly', () => {
  const grows = ['a0: &a0 [x, x, x, x, x, x, x, x, x]']
  for (let n = 1; n < 12; n += 1)
    grows.push(
      `a${n}: &a${n} [${Array(9)
        .fill(`*a${n - 1}`)
        .join(', ')}]`,
    )
  const top = (block: string) => `---\nname: notes\ndescription: Notes\n${block}\n---\nText`
  const tight = 'a: &a [x,x]\nb: !<tag:yaml.org,2002:seq>&b [*a,*a]\nc: {"k":*b,"l":*b}'
  const cases: Record<string, [string, RegExp]> = {
    nothing: ['', /needs a name/],
    'no top': ['# Notes', /needs a name/],
    'never closed': [`---\nname: notes\n${'x\n'.repeat(100_000)}`, /needs a name/],
    script: ['---js\nmodule.exports = { name: "notes", description: "x" }\n---\n', /needs a name/],
    'script tag': [top('x: !!js/function "function () {}"'), /needs a name/],
    'growing anchors': [top(grows.join('\n')), /needs a name/],
    'tight anchors': [top(tight), /needs a name/],
    'deep lists': [top(`x: ${'['.repeat(16_000)}`), /needs a name/],
    'deep lists, closed': [top(`x: ${'['.repeat(8000)}${']'.repeat(8000)}`), /needs a name/],
    'many keys': [top(`x: {${'? '.repeat(8000)}}`), /needs a name/],
    'a long description': [main('notes', 'x'.repeat(200_000)), /needs a name/],
    '1 MB description': [main('notes', 'x'.repeat(1_048_576)), /larger than 256 KB/],
    '501 characters': [main('notes', '😀'.repeat(501)), /at most 500/],
    'a name with line breaks': [main('no\ntes'), /small letters/],
    'a name that ends in one': [main('notes\n'), /small letters/],
    'a name in capitals': [main('Notes'), /small letters/],
    'a number': ['---\nname: 12\ndescription: x\n---\n', /small letters/],
    'two lines': [main('notes', 'a\nb'), /one line/],
    'half a character': [main('notes', 'a\ud800'), /not text|one line/],
    'no description': ['---\nname: notes\n---\n', /needs a name/],
  }
  let longest = { ms: 0, name: '' }
  for (const [name, [value, why]] of Object.entries(cases)) {
    const from = performance.now()
    const refusal = refusalOf([{ path: 'SKILL.md', text: value }])
    const ms = performance.now() - from
    if (ms > longest.ms) longest = { ms, name }
    expect(refusal, name).toMatch(why)
  }
  console.info(`Longest refusal: ${longest.ms.toFixed(1)} ms (${longest.name})`)
  expect(longest.ms).toBeLessThan(2000)
  expect(refusalOf([{ path: 'SKILL.md', text: main('notes', '😀'.repeat(500)) }])).toBeNull()
})

test('files: SKILL.md at the top, text only, within the limits', () => {
  const [skill] = skillFiles('notes')
  const more = (...others: { path: string; text: string }[]) => refusalOf([skill!, ...others])
  expect(refusalOf([{ ...skill!, path: 'notes/SKILL.md' }])).toMatch(/at the top/)
  expect(refusalOf([{ ...skill!, path: 'skill.md' }])).toMatch(/at the top/)
  for (const bad of ['a\0b', 'a\uFFFDb', 'a\udc00'])
    expect(more({ path: 'logo.png', text: bad })).toBe(
      'Score skills hold text only. “logo.png” is not text.',
    )
  const files = (count: number, size: number) =>
    Array.from({ length: count }, (_, n) => ({ path: `f${n}`, text: 'é'.repeat(size / 2) }))
  expect(more(...files(63, 2))).toBeNull()
  expect(more(...files(64, 2))).toMatch(/at most 64/)
  expect(more(...files(1, SKILL_LIMITS.file))).toBeNull()
  expect(more(...files(1, SKILL_LIMITS.file + 2))).toMatch(/256 KB/)
  expect(more(...files(4, SKILL_LIMITS.file))).toMatch(/1 MB/)
})
