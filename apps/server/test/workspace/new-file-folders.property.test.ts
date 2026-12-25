import fc from 'fast-check'
import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import { base, code, events, open, outside, root, setupWorkspace } from './workspace-fixtures.ts'
import { scoreTeam, setFolder } from '../helpers/score-team.ts'
import { setup } from '../helpers/test-db.ts'

// RT.U1-24c: a new file whose name has folders in it, on a real disk and through the real route.

setupWorkspace()

const KINDS = ['nothing', 'folder', 'file', 'link out', 'link in', 'loose link'] as const
type Kind = (typeof KINDS)[number]
function put(at: string, kind: Kind) {
  if (kind === 'folder') fs.mkdirSync(at)
  else if (kind === 'file') fs.writeFileSync(at, `mine ${at}`)
  else if (kind === 'link out') fs.symlinkSync(outside, at)
  else if (kind === 'link in') fs.symlinkSync(root, at)
  else if (kind === 'loose link') fs.symlinkSync(path.join(root, 'nowhere'), at)
}
/** Everything under a folder: what it is and what it holds. */
function all(folder: string): Map<string, string> {
  const found = new Map<string, string>()
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const at = path.join(folder, entry.name)
    if (entry.isSymbolicLink()) found.set(at, `link ${fs.readlinkSync(at)}`)
    else if (entry.isFile()) found.set(at, `file ${fs.readFileSync(at, 'utf8')}`)
    else {
      found.set(at, 'folder')
      for (const [below, what] of all(at)) found.set(below, what)
    }
  }
  return found
}

test('U24-c: the missing folders are made and the file is new, or nothing that stands there is touched', async () => {
  const seen = new Set<string>()
  const name = fc.constantFrom('a', 'b', '.x', 'é f')
  await fc.assert(
    fc.asyncProperty(
      fc.array(name, { minLength: 1, maxLength: 4 }),
      fc.nat({ max: 4 }),
      fc.constantFrom(...KINDS),
      async (names, folders, kind) => {
        for (const old of fs.readdirSync(root))
          fs.rmSync(path.join(root, old), { recursive: true, force: true })
        // So many folders of the name are there, and one more thing in the last of them.
        const there = names.slice(0, Math.min(folders, names.length - 1))
        fs.mkdirSync(path.join(root, ...there), { recursive: true })
        put(path.join(root, ...names.slice(0, there.length + 1)), kind)
        const [before, beyond] = [all(root), all(outside)]
        const ws = await open()
        const result = await code(ws.write(names.join('/'), 'new', null, { folders: true }))
        const isName = there.length === names.length - 1
        const wanted = isName
          ? { nothing: 'ok', folder: '400:not_a_file', file: '409:exists' }[kind as 'file']
          : { nothing: 'ok', folder: 'ok' }[kind as 'folder']
        expect(result).toBe(wanted ?? (isName ? '403:symlink' : '400:bad_path'))
        seen.add(result)
        const after = all(root)
        for (const [at, what] of before) expect(after.get(at)).toBe(what)
        expect(all(outside)).toEqual(beyond)
        if (result === 'ok') expect(after.get(path.join(root, ...names))).toBe('file new')
        else expect(after.size).toBe(before.size)
      },
    ),
    { numRuns: 300 },
  )
  expect(seen.size).toBe(5)
})

test('a name that is refused makes no folder, and each one that is made is written down', async () => {
  const ws = await open()
  for (const [name, wanted] of [
    ['new/.env', '403:blocked'],
    ['.git/new/a.md', '403:blocked'],
    ['new/id_rsa/a.md', '403:blocked'],
    ['new/../../a.md', '400:bad_path'],
    ['/new/a.md', '400:bad_path'],
  ] as const)
    expect(await code(ws.write(name, 'x', null, { folders: true })), name).toBe(wanted)
  expect(await code(ws.write('new/a.md', 'a\0', null, { folders: true }))).toBe('400:bad_content')
  // An older file that is gone is no new one.
  expect(await code(ws.write('new/a.md', 'x', 'etag', { folders: true }))).toBe('404:not_found')
  expect(fs.readdirSync(root)).toEqual([])
  await ws.write('new/deep/a.md', 'x', null, { folders: true })
  expect(events.map(({ op, path }) => `${op} ${path}`)).toEqual([
    ...['mkdir new', 'mkdir new/deep', 'create new/deep/a.md'],
  ])
})

test('many files saved at once into the same new folder are all there', async () => {
  const ws = await open()
  const names = Array.from({ length: 12 }, (_, index) => `site/pages/${index % 6}.html`)
  const results = await Promise.all(
    names.map((name) => code(ws.write(name, name, null, { folders: true }))),
  )
  expect(results.filter((result) => result === 'ok')).toHaveLength(6)
  expect(results.filter((result) => result === '409:exists')).toHaveLength(6)
  expect(fs.readdirSync(path.join(root, 'site/pages'))).toHaveLength(6)
})

test('through the route: a page is saved in a folder that isn’t there; a link is said at once', async () => {
  const { home, db, ingest } = setup()
  const { port } = scoreTeam({ db, ingest })
  setFolder(db, 'builder', root)
  const app = buildApp({
    config: loadConfig({ SCORE_MODE: 'fake', SCORE_HOME: path.join(base, 'score-home') }),
    ...{ logger: false, port, db, ingest },
  })
  try {
    const web = { 'x-score-client': 'web' }
    const payload = { token: app.pairing.createToken() }
    const paired = await app.inject({ method: 'POST', url: '/api/session/pair', headers: web, payload }) // prettier-ignore
    const cookie = String(paired.headers['set-cookie']).split(';')[0]!
    const save = (name: string) =>
      app.inject({
        method: 'PUT',
        url: `/api/agents/builder/workspace/file?path=${encodeURIComponent(name)}`,
        headers: { ...web, cookie },
        payload: { content: '<p>', etag: null },
      })
    expect((await save('site/index.html')).statusCode).toBe(200)
    expect(fs.readFileSync(path.join(root, 'site/index.html'), 'utf8')).toBe('<p>')
    expect((await save('site/index.html')).json()).toMatchObject({ error: { code: 'exists' } })
    fs.symlinkSync(outside, path.join(root, 'link'))
    const refused = await save('link/page.html')
    expect([refused.statusCode, refused.json()]).toMatchObject([
      400,
      {
        error: {
          code: 'bad_path',
          message: '“link” is a link, and Score doesn’t save through links. Choose another folder.',
        },
      },
    ])
  } finally {
    await app.close()
    await ingest.close()
    db.close()
    fs.rmSync(home, { recursive: true, force: true })
  }
})
