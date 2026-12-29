import fs from 'node:fs'
import path from 'node:path'
import { expect, test, vi } from 'vitest'
import { AGENT } from '../helpers.ts'
import { KEY, newFolder } from './helpers.ts'

// Decision 258: only what is surely private stays out by itself. What merely looks like a password is saved and named, and the person
// decides about it (BUGS LW-g-13 and LW-g-14).

vi.setConfig({ testTimeout: 60_000 })

const WORD = ['cor', 'rect', 'horse'].join('')
const MIXED = ['Tr0ub4', 'dorx9'].join('')
const base64 = (text: string) => Buffer.from(text).toString('base64')

test.each([
  ['config/prod.env', `DB_PASSWORD=${WORD}\n`, 'key'],
  ['.htpasswd', 'x', 'key'],
  ['conf/htpasswd', 'x', 'key'],
  ['token.txt', MIXED, 'key'],
  ['sub/.npmrc', '//registry.example.org/:_auth=YWRtaW46Y29ycmVjdA==\n', 'key'],
  [
    '.docker/config.json',
    `{"auths":{"r.example.org":{"auth":"${base64(`user:${WORD}`)}"}}}`,
    'key',
  ],
  ['.kube/config', `users:\n- user:\n    token: ${MIXED}\n`, 'key'],
  ['cluster.yaml', `client-key-data: ${base64(`-----BEGIN RSA PRIVATE KEY-----\n${'Ab1'.repeat(40)}`)}\n`, 'shape'], // prettier-ignore
  ['src/a.test.ts', `const key = '${KEY}'\n`, 'shape'],
])('surely private, so it stays out by itself: %s', async (name, text, why) => {
  const { setup, put, press, saved } = newFolder()
  put(name, text)
  expect((await setup.look(AGENT)).out).toMatchObject([{ name, why, canSave: why !== 'shape' }])
  await press()
  expect(saved()).toEqual(['.gitignore'])
})

test.each([
  ['wp-config.php', `<?php define( 'DB_PASSWORD', '${WORD}' );\n`],
  ['old-config.php', `<?php define('DB_PASS', '${WORD}');\n`],
  ['mail.sh', `export SMTP_PASS=${WORD}\n`],
  ['conf.json', `{"db":{"user":"a","pass":"${WORD}"}}\n`],
  ['get.sh', `curl -s -u admin:${WORD} https://example.org\n`],
  ['docker-auth.json', `{"auths":{"r.example.org":{"auth":"${base64(`user:${MIXED}1`)}"}}}`],
  ['appsettings.json', `{ "Db": "Server=db;User Id=app;Password=${WORD};" }`],
  ['settings.xml', `<server><password>${WORD}</password></server>`],
  ['web.config', `<add key="AdminPassword" value="${WORD}" />`],
  ['wide.ini', Buffer.from(`\u{feff}password=${WORD}\r\n`, 'utf16le')],
  ['wide-big.ini', Buffer.from(`\u{feff}password=${WORD}\r\n`, 'utf16le').swap16()],
  ['wide-bare.ini', Buffer.from(`password=${WORD}\r\n`, 'utf16le')],
  ['app.yml', `password: ${WORD}\n`],
  ['stripe.yml', `STRIPE_KEY: ${MIXED}Qw\n`],
  ['numbers.yml', 'password: 73519846\n'],
  ['short.properties', 'db.password=abc\n'],
  ['db.ts', `export const password = '${WORD}'\n`],
  ['Dockerfile', `ENV DB_PASSWORD ${WORD}\n`],
  ['src/login.test.ts', `const password = '${WORD}'\n`],
  ['README.md', `Password: ${WORD}\n`],
  ['src/form.ts', "const words = { password: 'Your password' }\n"],
  ['compose.yml', 'url: postgres://app:hunter@localhost:5432/app\n'],
])(
  'what looks like a password is saved and named; with “Leave out” it isn’t: %s (BUG LW-g-14)',
  async (name, text) => {
    const { setup, put, press, saved, git } = newFolder()
    put(name, text)
    const look = await setup.look(AGENT)
    expect(look).toMatchObject({ out: [], maybe: [{ name, isOut: false }] })
    expect(look.names).toContain(name)
    expect(await press({ leave: [name] })).toEqual({ state: 'set', files: 1, out: 1, loose: [] })
    expect(saved()).toEqual(['.gitignore'])
    // No later save takes it either.
    expect(git('status', '--porcelain')).toBe('')
  },
)

test('an ordinary project is saved whole, so a copy of it can be built (BUG LW-g-13)', async () => {
  const { setup, put, press, saved } = newFolder()
  const files = {
    'package.json': '{"dependencies":{"generate-password":"^1.7.1","next":"15.0.0"}}',
    'package-lock.json': '{"packages":{"":{"dependencies":{"generate-password":"^1.7.1"}}}}',
    'pnpm-lock.yaml': 'dependencies:\n  generate-password:\n    specifier: ^1.7.1\n',
    'app/Models/User.php': "return ['password' => 'hashed'];",
    'config/auth.php': "'defaults' => ['guard' => 'web', 'passwords' => 'users'],",
    'locales/sv.json': '{"password":"L\u{f6}senord"}',
    'locales/ru.json': '{"password":"\u{41f}\u{430}\u{440}\u{43e}\u{43b}\u{44c}"}',
    'src/validate.ts': "if (!v.password) errors.password = 'Invalid'",
    'src/icons.ts': "const icons = { email: 'mail', password: 'lock' }",
    '.github/workflows/ci.yml': 'env:\n  POSTGRES_PASSWORD: postgres',
    'docker-compose.yml': 'POSTGRES_PASSWORD: postgres',
    '.npmrc': '//registry.example.org/:_authToken=${NPM_TOKEN}\nsave-exact=true\n',
    'certs.yaml': `certificate-authority-data: ${base64(`-----BEGIN CERTIFICATE-----\n${'Ab1'.repeat(40)}`)}\n`,
    'theme.json': '{"tokens":{"token.string":"#a31515","token-1":"#112233"}}',
  }
  for (const [name, text] of Object.entries(files)) put(name, text)
  expect((await setup.look(AGENT)).out).toEqual([])
  await press()
  expect(saved().sort()).toEqual([...Object.keys(files), '.gitignore'].sort())
})

test('in a folder that Score made nothing is left out in silence but by the sure rules (BUG LW-g-17)', async () => {
  const { setup, put, saved, root } = newFolder({ isMade: async () => true })
  put('package.json', '{"dependencies":{"generate-password":"^1.7.1"}}')
  put('src/set.ts', `setPassword('password', '${WORD}')`)
  put('config.php', `define('DB_PASS', '${WORD}');`)
  put('.env', 'A=1')
  put('src/key.ts', `const key = '${KEY}'`)
  expect(await setup.stateOf(AGENT)).toEqual({ state: 'made' })
  expect(saved()).toEqual(['.gitignore', 'config.php', 'package.json', 'src/set.ts'])
  expect(fs.readFileSync(path.join(root, '.gitignore'), 'utf8')).not.toMatch(/set\.ts|package/)
})

const TEMPLATES = ['.env.example', '.env.sample', 'sub/.env.template', '.env.local.example', 'example.env', '.env.dist'] // prettier-ignore
test.each([null, 'dist/\n', '.env\n!.env.example\n'])(
  'an example of an env file is saved and named, and no later one is ignored; with a list of %j (BUG LW-g-20)',
  async (list) => {
    const { setup, put, press, saved, git } = newFolder()
    if (list !== null) put('.gitignore', list)
    for (const name of TEMPLATES) put(name, 'A=\n')
    put('.env', 'A=1')
    put('real/.env.example', `TOKEN=${KEY}\n`)
    const look = await setup.look(AGENT)
    expect(look.maybe.map((one) => [one.name, one.why]).sort()).toEqual(TEMPLATES.map((name) => [name, 'password']).sort()) // prettier-ignore
    expect(look.out).toMatchObject([
      { name: 'real/.env.example', why: 'shape', canSave: false },
      { name: '.env', why: 'key', canSave: true },
    ])
    await press()
    expect(saved().sort()).toEqual([...TEMPLATES, '.gitignore'].sort())
    put('later/.env.example', 'A=\n')
    put('later/.env', 'A=1\n')
    expect(git('status', '--porcelain', '-uall')).toBe('?? later/.env.example\n')
  },
)
test('an example that the person’s own list ignores stays ignored (BUG LW-g-20)', async () => {
  const { setup, put, press, saved, git } = newFolder()
  put('.gitignore', '.env*\nexample.env\n')
  put('.env.example', 'A=\n')
  put('sub/example.env', 'A=\n')
  expect((await setup.look(AGENT)).out.map((one) => [one.name, one.why])).toEqual([['.env.example', 'ignored'], ['sub/example.env', 'ignored']]) // prettier-ignore
  await press()
  expect(saved()).toEqual(['.gitignore'])
  expect(git('status', '--porcelain')).toBe('')
})

/** The beginning of a key as programs write it in bytes; the rest is made up. */
const der = (inner: string) => {
  const body = Buffer.concat([Buffer.from(inner, 'hex'), Buffer.alloc(300, 7)])
  return Buffer.concat([Buffer.from([0x30, 0x82, body.length >> 8, body.length & 255]), body])
}
test.each<[string, string | Buffer, string]>([
  ['store.p12', 'x', 'key'],
  ['putty.ppk', 'x', 'key'],
  ['server.pem', 'x', 'key'],
  ['ID_RSA', 'x', 'key'],
  ['a.der', der('020100300d06092a864886f70d010101'), 'shape'],
  ['b.bin', der('0201000282010100'), 'shape'],
  ['c.bin', der('0201010420'), 'shape'],
  ['d.bin', der('301c06092a864886f70d01050d'), 'shape'],
  ['renamed', 'PuTTY-User-Key-File-3: ssh-ed25519\n', 'shape'],
  ['auth.json', JSON.stringify({ tokens: { access_token: MIXED.repeat(3) } }), 'shape'],
  ['.env', `TOKEN=${KEY}\n`, 'shape'],
])('a file of keys has no “Save it”: %s (BUG LW-g-21)', async (name, text, why) => {
  const { setup, put } = newFolder()
  put(name, text)
  const { out, names } = await setup.look(AGENT, { save: new Set([name]), leave: new Set() })
  expect(out).toMatchObject([{ name, why, canSave: false, isSaved: false }])
  expect((await setup.look(AGENT)).out).toMatchObject([{ name, why, canSave: false }])
  expect(names).toEqual(['.gitignore'])
})
test('a certificate in bytes, and words named “auth.json”, can be saved', async () => {
  const { setup, put } = newFolder()
  put('ca.der', der('3082010aa003020102'))
  put('locales/en/auth.json', '{"password":"Your password","token":"Code from the letter"}')
  expect(await setup.look(AGENT)).toMatchObject({
    names: ['.gitignore', 'ca.der'],
    out: [{ name: 'locales/en/auth.json', canSave: true }],
  })
})

test('“Save it”: a file by its name, one of the ignore list, a whole folder, a link; the row stays where it is', async () => {
  const { setup, put, press, saved, root, at, git } = newFolder()
  put('.gitignore', 'dist/\n*.log\n')
  put('.env', 'A=\n')
  put('dist/deep/out.js')
  put('dist/.env', 'A=1\n')
  put('a.log')
  fs.symlinkSync(at.outside, path.join(root, 'out'))
  const save = ['.env', 'dist', 'a.log', 'out']
  const rows = async (of: string[]) =>
    (await setup.look(AGENT, { save: new Set(of), leave: new Set() })).out
  const before = await rows([])
  expect(before.map((one) => [one.name, one.canSave, one.isSaved])).toEqual([
    ['.env', true, false],
    ['out', true, false],
    ['a.log', true, false],
    ['dist', true, false],
  ])
  const after = await rows(save)
  // In the folder each file is looked at like any other.
  expect(after.filter((one) => !one.isSaved).map((one) => one.name)).toEqual(['dist/.env'])
  expect(after.filter((one) => one.isSaved).map((one) => one.name)).toEqual(before.map((one) => one.name)) // prettier-ignore
  expect(await press({ save })).toMatchObject({ state: 'set', out: 1, loose: [] })
  expect(saved().sort()).toEqual(['.env', '.gitignore', 'a.log', 'dist/deep/out.js', 'out']) // prettier-ignore
  expect(git('status', '--porcelain')).toBe('')
})

test('no choice saves a real key, packages, a repository or what Git never takes', async () => {
  const { setup, put, press, saved } = newFolder()
  put('.env', `TOKEN=${KEY}\n`)
  put('src/config.ts', `const key = '${KEY}'\n`)
  put('node_modules/a/index.js')
  put('theirs/.git/HEAD', 'x')
  put('.GIT/x')
  const save = ['.env', 'src/config.ts', 'node_modules', 'theirs', '.GIT', '.GIT/x', '../x', 'none']
  const { out } = await setup.look(AGENT, { save: new Set(save), leave: new Set(['none']) })
  expect(out.every((one) => !one.isSaved && !one.canSave)).toBe(true)
  expect(out).toContainEqual(expect.objectContaining({ name: '.env', why: 'shape' }))
  await press({ save })
  expect(saved()).toEqual(['.gitignore'])
})

test('the press only counts for the choices that were shown with it, and for the texts of that moment', async () => {
  const { setup, put, saved, hasGit } = newFolder()
  put('app.yml', `password: ${WORD}\n`)
  const none = { save: new Set<string>(), leave: new Set<string>() }
  const leave = { ...none, leave: new Set(['app.yml']) }
  const { seen } = await setup.look(AGENT, leave)
  expect(await setup.setUp(AGENT, seen, none)).toMatchObject({ state: 'changed' })
  put('app.yml', `password: ${WORD}2\n`)
  // Left out, so another text of it changes nothing.
  expect((await setup.look(AGENT, leave)).seen).toBe(seen)
  put('app.yml', 'nothing\n')
  const again = await setup.setUp(AGENT, seen, leave)
  expect(again).toMatchObject({ state: 'changed', look: { maybe: [] } })
  expect(hasGit()).toBe(false)
  if (again.state === 'changed') await setup.setUp(AGENT, again.look.seen, leave)
  expect(saved()).toEqual(['.gitignore', 'app.yml'])
})
