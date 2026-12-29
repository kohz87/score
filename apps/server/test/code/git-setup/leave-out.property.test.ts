import fs from 'node:fs'
import path from 'node:path'
import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import { lineFor, whyByName } from '../../../src/code/git-setup/leave-out.ts'
import { findSecrets } from '../../../src/code/git-setup/passwords.ts'
import { gitIn } from '../git/helpers.ts'
import { AGENT } from '../helpers.ts'
import { KEY, newFolder } from './helpers.ts'

// Decision 258: what stays out of a folder's first version.

vi.setConfig({ testTimeout: 120_000 })

/** Out by itself, or only named. */
const inText = async (name: string, text: Buffer) => {
  const { sure, maybe } = await findSecrets(name, text)
  return sure ?? (maybe === null ? null : 'maybe')
}
const VALUE = ['Tr0ub4dor', 'x9'].join('')

test.each([
  ['.env.production', 'key'],
  ['server.pem', 'key'],
  ['id_ed25519', 'key'],
  ['.git-credentials', 'key'],
  ['passwords.txt', 'password'],
  ['my-passwords.xlsx', 'password'],
  ['credentials.json', 'key'],
  ['api-keys.md', 'key'],
  ['client_secret.json', 'key'],
  ['password.ts', null],
  ['PasswordField.tsx', null],
  ['forgot-password.html', null],
  ['tokens.css', null],
  ['monkey.md', null],
  ['environment.md', null],
])('by its name: %s is %s', (name, why) => {
  expect(whyByName(name, false, new Set())).toBe(why)
})

test.each([
  ['config.ts', `const password = '${VALUE}'`, 'maybe'],
  ['config.py', `DB_PASSWORD = "${VALUE}"`, 'maybe'],
  ['a.json', `{ "adminPassword": "${VALUE}" }`, 'maybe'],
  ['notes.md', `The password is ${VALUE}`, 'maybe'],
  ['deploy.sh', `export API_TOKEN=${VALUE}Qq`, 'maybe'],
  ['app.yml', `secret_key: ${VALUE}Qq`, 'maybe'],
  ['db.ts', `connect('postgres://app:${VALUE}@db.internal.net/app')`, 'maybe'],
  ['anything.txt', KEY, 'shape'],
  ['src/login.test.ts', KEY, 'shape'],
  ['src/login.test.ts', `const password = '${VALUE}'`, 'maybe'],
  ['form.ts', 'interface Form { password: string; token?: string }', null],
  ['env.ts', 'const password = process.env.DB_PASSWORD', null],
  ['env.sh', 'PASSWORD=$DB_PASSWORD_1', null],
  ['env.sh', 'PASSWORD=${DB_PASSWORD_1}', null],
  ['readme.md', 'password: your-password-123', 'maybe'],
  ['package.json', '{ "js-tokens": "^4.0.0", "password-prompt": "1.1.3" }', null],
  [
    'pnpm-lock.yaml',
    'js-tokens@4.0.0:\n    resolution: {integrity: sha512-RdJUflcE3cUzKiMqQgsCu06FPu9UdIJO0beYbPhHN4k6apgJtifcoCtT9bcxOpYBtpD2kCM6Sbzg4CausW/PKQ==}',
    null,
  ],
  ['theme.ts', "const token = 'color-text-2'", null],
  ['page.tsx', '<input type="password" name="password1" />', null],
  ['db.md', 'postgres://user:password1@127.0.0.1/app', 'maybe'],
])('by its text: %s with %s is %s', async (name, text, why) => {
  expect(await inText(name, Buffer.from(text))).toBe(why)
})

const word = fc.constantFrom(
  'a',
  'B',
  'ä',
  ' ',
  '*',
  '?',
  '[',
  ']',
  '!',
  '#',
  '\\',
  '-',
  '\n',
  '\r',
  '"',
  '1',
  '.x',
)
const nameArb = fc
  .array(word, { minLength: 1, maxLength: 5 })
  .map((parts) => parts.join(''))
  .filter((name) => !/^\.+$/.test(name))

test('PROPERTY: the line for a path makes Git ignore that path', () => {
  const { root } = newFolder()
  gitIn(root, ['init', '-q'])
  fc.assert(
    fc.property(fc.array(nameArb, { minLength: 1, maxLength: 3 }), (parts) => {
      const name = parts.join('/')
      fs.writeFileSync(path.join(root, '.gitignore'), `${lineFor(name)}\n`)
      const out = gitIn(root, ['check-ignore', '--no-index', '-z', '--stdin'], `${name}\0`)
      expect(Buffer.from(out, 'latin1').toString()).toBe(`${name}\0`)
    }),
    { numRuns: 150 },
  )
})

const content = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom('text\n', '', 'const a = 1\r\n', 'ä') },
  { weight: 1, arbitrary: fc.constantFrom(KEY, `password = "${VALUE}"`) },
)
const fileName = fc.oneof(
  { weight: 5, arbitrary: nameArb },
  { weight: 2, arbitrary: fc.constantFrom('.env', '.env.example', 'example.env', 'node_modules', '.next', 'a.pem', 'passwords.txt', '.GIT', 'git~1') }, // prettier-ignore
)
const rules = fc
  .array(
    fc.constantFrom(
      '!.env',
      '!.env*',
      '!a',
      'a',
      '/a',
      'B/',
      '!B/',
      '*.x',
      '!*.x',
      'a/**',
      '!a.pem',
      '# b',
      '!*env',
      '**/a',
      '!passwords.txt',
      '!/a/',
    ),
    { maxLength: 4 },
  ) // prettier-ignore
  .map((all) => all.map((one) => `${one}\n`).join(''))
const LISTS = { minLength: 0, maxLength: 3 }

test('PROPERTY: for any folder, any lists and any choices, the window shows exactly what the first version then has, and nothing left out is in it', async () => {
  const { setup, put, root, saved, clear, at } = newFolder()
  const global = path.join(at.home, '.config/git/ignore')
  fs.mkdirSync(path.dirname(global), { recursive: true })
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.tuple(fc.array(fileName, { minLength: 1, maxLength: 3 }), content), { maxLength: 12 }), // prettier-ignore
      fc.array(fc.tuple(fc.constantFrom('', 'a/', 'B/', 'a/a/', 'ä/'), rules), LISTS),
      ...[rules, fc.option(rules), fc.infiniteStream(fc.boolean())],
      async (wanted, lists, all, exclude, presses) => {
        clear()
        fs.writeFileSync(global, all)
        if (exclude !== null) {
          gitIn(root, ['init', '-q', '-b', 'main'])
          fs.writeFileSync(path.join(root, '.git/info/exclude'), exclude)
        }
        for (const [name, text] of [
          ...lists.map(([folder, text]) => [`${folder}.gitignore`, text] as const),
          ...wanted.map(([parts, text]) => [parts.join('/'), text] as const),
        ])
          try {
            put(name, text)
          } catch {
            // A file where a folder should be.
          }
        const onDisk = fs
          .readdirSync(root, { recursive: true, withFileTypes: true })
          .filter((entry) => entry.isFile())
          .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)))
          .filter((name) => !name.startsWith('.git/'))
        const first = await setup.look(AGENT)
        const pressed = <T>(rows: T[]) => rows.filter(() => presses.next().value === true)
        const choices = {
          save: new Set(pressed(first.out.filter((one) => one.canSave)).map((one) => one.name)),
          leave: new Set(pressed(first.maybe).map((one) => one.name)),
        }
        const look = await setup.look(AGENT, choices)
        const done = await setup.setUp(AGENT, look.seen, choices)
        // Git's own word is what the window had said.
        expect(done).toMatchObject({ state: 'set', loose: [] })
        const names = saved().map((name) => Buffer.from(name, 'latin1').toString())
        expect(names.sort()).toEqual(look.names)
        const kept = new Set(names)
        for (const name of onDisk) {
          const { sure } = await findSecrets(name, fs.readFileSync(path.join(root, name)))
          if (kept.has(name)) expect([name, sure]).toEqual([name, null])
        }
        for (const { name, isOut } of look.maybe)
          expect([name, kept.has(name)]).toEqual([name, !isOut])
        const isFile = (name: string) => !fs.lstatSync(path.join(root, name)).isDirectory()
        for (const { name, count, isSaved } of look.out)
          if (count === 1 && (!isSaved || isFile(name))) expect([name, kept.has(name)]).toEqual([name, isSaved]) // prettier-ignore
        // Only what the window called loose would be taken by a later save.
        const loose = [...look.out, ...look.maybe]
          .filter((one) => one.isLoose)
          .map((one) => one.name)
        const open = gitIn(root, ['ls-files', '-z', '--others', '--exclude-standard'])
        for (const name of Buffer.from(open, 'latin1').toString().split('\0').filter(Boolean))
          expect(
            loose.some((one) => name === one || name.startsWith(`${one}/`)),
            name,
          ).toBe(true)
      },
    ),
    { numRuns: 150 },
  )
})
