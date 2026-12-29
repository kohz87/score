import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { CodeFolderListSchema } from '@score/contract'
import { expect, test } from 'vitest'
import { gitOf, isClosed } from '../../src/code/folders.ts'
import { folderKey } from '../../src/workspace/agent-workspace.ts'
import { etagOf } from '../../src/workspace/workspace.ts'
import { parseRouteTree } from '../helpers/route-tree.ts'
import { AGENT, code, place, PROJECT, q, storeProject, TWIN, type Method } from './helpers.ts'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
/** The same content for each kind of folder. */
function fill(root: string, outside: string) {
  const put = (name: string, content: string | Buffer) =>
    fs.writeFileSync(path.join(root, name), content)
  fs.mkdirSync(path.join(root, 'src/deep'), { recursive: true })
  fs.mkdirSync(path.join(root, 'keys'))
  fs.mkdirSync(path.join(root, 'empty'))
  fs.mkdirSync(path.join(root, '.git/hooks'), { recursive: true })
  put('README.md', '# hi\n')
  put('page.html', '<p>hi</p>')
  put('photo.png', PNG)
  put('data.bin', Buffer.from([0, 1, 2]))
  put('big.txt', 'x'.repeat(1024 * 1024 + 1))
  put('src/a.ts', 'a\n')
  put('src/b.ts', 'b\n')
  put('.env', 'SECRET')
  put('keys/server.key', 'SECRET')
  put('.git/config', 'SECRET')
  fs.symlinkSync(outside, path.join(root, 'out'))
  fs.symlinkSync('src', path.join(root, 'in'))
  // Times are part of the tree.
  const at = new Date('2026-12-01T00:00:00Z')
  for (const name of fs.readdirSync(root)) fs.lutimesSync(path.join(root, name), at, at)
  for (const name of fs.readdirSync(path.join(root, 'src')))
    fs.lutimesSync(path.join(root, 'src', name), at, at)
}

const A = etagOf(Buffer.from('a\n'))
type Case = [name: string, method: Method, url: string, status: number, body?: object]
/** Each route, with each answer it has. They run one after the other: what one writes, the next one sees. */
const CASES: Case[] = [
  ['tree', 'GET', '/tree', 200],
  ['tree of a folder', 'GET', '/tree?path=src', 200],
  ['tree through a link inside', 'GET', '/tree?path=in', 200],
  ['tree through a link outside', 'GET', '/tree?path=out', 403],
  ['tree above', 'GET', `/tree?path=${q('../outside')}`, 400],
  ['tree of nothing', 'GET', '/tree?path=nothing', 404],
  ['tree of a file', 'GET', '/tree?path=README.md', 404],
  ['tree inside .git', 'GET', `/tree?path=${q('.git/hooks')}`, 403],
  ['text', 'GET', '/file?path=README.md', 200],
  ['page', 'GET', '/file?path=page.html&view=page&scripts=1', 200],
  ['picture', 'GET', '/file?path=photo.png', 200],
  ['binary', 'GET', '/file?path=data.bin', 200],
  ['too large', 'GET', '/file?path=big.txt', 200],
  ['download', 'GET', '/file?path=big.txt&download=1', 200],
  ['secret', 'GET', '/file?path=.env', 403],
  ['key', 'GET', `/file?path=${q('keys/server.key')}`, 403],
  ['Git’s settings', 'GET', `/file?path=${q('.git/config')}`, 403],
  ['file outside', 'GET', `/file?path=${q('out/secret.txt')}`, 403],
  ['absolute', 'GET', `/file?path=${q('/etc/hostname')}`, 400],
  ['folder as file', 'GET', '/file?path=src', 400],
  ['save', 'PUT', `/file?path=${q('src/a.ts')}`, 200, { content: 'a2\n', etag: A }],
  ['save an old one', 'PUT', `/file?path=${q('src/a.ts')}`, 412, { content: 'a3\n', etag: A }],
  ['save one that is gone', 'PUT', '/file?path=gone.ts', 412, { content: 'x', etag: A }],
  ['new, but there', 'PUT', `/file?path=${q('src/a.ts')}`, 409, { content: 'x', etag: null }],
  ['new', 'PUT', `/file?path=${q('new/deep/c.ts')}`, 200, { content: 'c\n', etag: null }],
  ['save a secret', 'PUT', '/file?path=.env.local', 403, { content: 'x', etag: null }],
  ['save a hook', 'PUT', `/file?path=${q('.git/hooks/x')}`, 403, { content: 'x', etag: null }],
  ['save outside', 'PUT', `/file?path=${q('out/x')}`, 403, { content: 'x', etag: '0' }],
  ['save too much', 'PUT', '/file?path=l', 413, { content: 'x'.repeat(1048577), etag: null }],
  ['save nonsense', 'PUT', '/file?path=l', 400, { text: 'x' }],
  ['make a file', 'POST', '/entries', 201, { path: 'made.ts', kind: 'file' }],
  ['make a folder', 'POST', '/entries', 201, { path: 'made', kind: 'dir' }],
  ['make it again', 'POST', '/entries', 409, { path: 'made', kind: 'dir' }],
  ['make a secret', 'POST', '/entries', 403, { path: 'id_rsa', kind: 'file' }],
  ['move', 'POST', '/move', 200, { from: 'made.ts', to: 'made/m.ts' }],
  ['move onto another', 'POST', '/move', 409, { from: 'made/m.ts', to: 'README.md' }],
  ['move nothing', 'POST', '/move', 404, { from: 'nothing', to: 'x' }],
  ['move a link', 'POST', '/move', 403, { from: 'out', to: 'x' }],
  ['delete a full folder', 'DELETE', '/entries?path=made', 409],
  ['delete all of it', 'DELETE', '/entries?path=made&recursive=1', 200],
  ['delete one with a key', 'DELETE', '/entries?path=keys&recursive=1', 409],
  ['delete a file', 'DELETE', `/entries?path=${q('src/b.ts')}`, 200],
  ['delete Git', 'DELETE', '/entries?path=.git&recursive=1', 403],
  ['delete outside', 'DELETE', `/entries?path=${q('out/secret.txt')}`, 403],
  ['another root', 'GET', '/tree?root=%2Felsewhere', 409],
]

test('U4-2: each file route gives the same answers for an agent’s folder, a project and the Workspace page', async () => {
  const at = place()
  fs.writeFileSync(path.join(at.outside, 'secret.txt'), 'SECRET')
  const third = path.join(at.home, 'third')
  fs.mkdirSync(third)
  at.team.set('reviewer', { cwd: third, engine: 'score', asked: 0 })
  for (const root of [at.own, at.site, third]) fill(root, at.outside)
  const [agent, project, page] = [
    { base: code(AGENT), root: at.own },
    { base: code(PROJECT), root: at.site },
    { base: '/api/agents/reviewer/workspace', root: third },
  ]
  for (const [name, method, url, status, body] of CASES) {
    const answers: { headers: object; text: string }[] = []
    for (const { base, root } of [agent!, project!, page!]) {
      const answer = await at.send(method, base + url, body)
      expect(answer.statusCode, `${name}: ${answer.body.slice(0, 200)}`).toBe(status)
      const headers = { ...answer.headers, date: '' }
      const text = answer.rawPayload.toString('latin1').replaceAll(root, '<root>')
      expect(text, name).not.toContain('SECRET')
      answers.push({ headers: { ...headers, 'content-length': text.length }, text })
    }
    // Only what a changed root is told differs, and the times of what was just made.
    const same = (answer: (typeof answers)[number]) =>
      name === 'another root' ? { ...answer, text: '', headers: {} } : answer
    expect(same(answers[1]!), name).toEqual(same(answers[0]!))
    // Code says besides of every answer that no browser keeps it (U4-9b).
    const kept = { 'cache-control': 'no-store' }
    const alike = { ...answers[2]!, headers: { ...answers[2]!.headers, ...kept } }
    expect(same(alike), name).toEqual(same(answers[0]!))
  }
  expect(fs.readdirSync(at.outside)).toEqual(['secret.txt'])
  expect(at.errors).toEqual([])
})

test('HEAD on a picture says its version and size without its bytes', async () => {
  const at = place()
  fill(at.own, at.outside)
  const url = `${code(AGENT)}/file?path=photo.png`
  const [head, whole] = [await at.send('HEAD', url), await at.send('GET', url)]
  expect(head.statusCode).toBe(200)
  expect(head.rawPayload).toHaveLength(0)
  expect(head.headers.etag).toBe(whole.headers.etag)
  expect(Number(head.headers['content-length'])).toBe(whole.rawPayload.length)
  expect((await at.send('HEAD', `${code(AGENT)}/file?path=gone.png`)).statusCode).toBe(404)
})

test('U4-2: every route of Code wants a paired browser, before anything is read or done', async () => {
  const at = place()
  fs.writeFileSync(path.join(at.own, 'a.txt'), 'a')
  const routes: [Method, string, object?][] = [
    ['GET', '/api/code/folders'],
    ['GET', `${code(AGENT)}/tree`],
    ['GET', `${code(AGENT)}/file?path=a.txt`],
    ['PUT', `${code(AGENT)}/file?path=b.txt`, { content: 'x', etag: null }],
    ['POST', `${code(AGENT)}/entries`, { path: 'b', kind: 'dir' }],
    ['POST', `${code(AGENT)}/move`, { from: 'a.txt', to: 'b.txt' }],
    ['DELETE', `${code(AGENT)}/entries?path=a.txt`],
    ['GET', `${code(AGENT)}/files`],
    ['GET', `${code(AGENT)}/search?text=a`],
    ['GET', `${code('project:nothing')}/tree`],
  ]
  for (const [method, url, body] of routes)
    for (const cookie of ['', 'score_session=made-up']) {
      const answer = await at.send(method, url, body, { cookie })
      expect(answer.statusCode, `${method} ${url}`).toBe(401)
      expect(answer.json().error.code).toBe('not_paired')
    }
  // The list above is all of them.
  const there = parseRouteTree(at.app.printRoutes({ commonPrefix: false }))
    .filter((route) => route.path.startsWith('/api/code') && route.method !== 'HEAD')
    .map((route) => `${route.method} ${route.path}`)
  const asked = routes.map(
    ([method, url]) => `${method} ${url.split('?')[0]!.replace(/folders\/[^/]+/, 'folders/:ref')}`,
  )
  expect(there.sort()).toEqual([...new Set(asked)].sort())
  expect(at.team.get('builder')!.asked).toBe(0)
  expect(fs.readdirSync(at.own)).toEqual(['a.txt'])
})

test('the list: agents, then projects, each with Git, the box and whether it can be written', async () => {
  const at = place()
  fs.mkdirSync(path.join(at.own, '.git'))
  fs.writeFileSync(path.join(at.site, '.git'), 'gitdir: /elsewhere')
  at.team.set('reviewer', { cwd: null, engine: 'score', asked: 0 })
  at.team.set('odd\nname', { cwd: at.own, engine: 'score', asked: 0 })
  Object.assign(at.docker, { ready: false, reason: 'Docker isn’t running.' })
  const answer = await at.send('GET', '/api/code/folders')
  expect(answer.headers['cache-control']).toBe('no-store')
  const { folders } = CodeFolderListSchema.parse(answer.json())
  const box = { state: 'off', reason: 'Docker isn’t running.' }
  const ok = { state: 'ok', reason: null }
  const [linked, refused] = ['linked', 'refused'].map((state) => ({
    ...{ state, reason: expect.stringMatching(/\.$/) },
  }))
  expect(folders).toEqual([
    { ref: AGENT, name: 'Agent builder', root: at.own, git: ok, box, writable: true },
    {
      ref: 'agent:reviewer',
      name: 'Agent reviewer',
      root: null,
      git: refused,
      box,
      writable: false,
    },
    { ref: PROJECT, name: 'The site', root: at.site, git: linked, box, writable: true },
    { ref: TWIN, name: 'The twin', root: at.own, git: ok, box, writable: true },
  ])
  const opened = await at.folders.openFolder(TWIN)
  if (isClosed(opened)) throw new Error(opened.reason)
  expect(opened).toMatchObject({ root: at.own, name: 'The twin', git: ok, box })
  // One folder on the disk: one key.
  expect(await at.folders.openFiles(AGENT)).toMatchObject({ key: opened.key })
  expect(opened.key).toBe(folderKey(at.own))
  // Without Hermes the folder of another engine's agent opens all the same.
  at.off.hermes = true
  expect(await at.folders.openFolder(AGENT)).toMatchObject({ name: 'builder', root: at.own })
})

test('each kind of `.git`, by what it is', async () => {
  const at = place()
  const git = path.join(at.site, '.git')
  const states: [string, () => unknown, string][] = [
    ['nothing', () => undefined, 'none'],
    ['folder', () => fs.mkdirSync(git), 'ok'],
    ['file', () => fs.writeFileSync(git, 'gitdir: ../x'), 'linked'],
    ['link to a folder', () => fs.symlinkSync(at.own, git), 'linked'],
    ['link to nothing', () => fs.symlinkSync('/nowhere', git), 'linked'],
  ]
  for (const [name, make, state] of states) {
    make()
    const found = await gitOf(at.site)
    expect(found.state, name).toBe(state)
    expect(found.reason === null, name).toBe(state === 'ok')
    fs.rmSync(git, { recursive: true, force: true })
  }
  const server = net.createServer()
  await new Promise<void>((resolve) => server.listen(git, resolve))
  expect((await gitOf(at.site)).state).toBe('refused')
  await new Promise((resolve) => server.close(resolve))
  expect((await gitOf(path.join(at.site, 'a'.repeat(300)))).state).toBe('refused')
})

test('a project removed, moved or turned into a link while a tab is open: a sentence, and nothing is written', async () => {
  const at = place()
  fs.writeFileSync(path.join(at.outside, 'a.txt'), 'theirs')
  fs.writeFileSync(path.join(at.site, 'a.txt'), 'mine')
  const etag = etagOf(Buffer.from('mine'))
  const save = async (ref: string) => {
    const url = `${code(ref)}/file?path=a.txt&root=${q(at.site)}`
    const answer = await at.send('PUT', url, { content: 'new', etag })
    const { error } = answer.json()
    expect(error.message).toMatch(/^[A-Z].*\.$/)
    return `${answer.statusCode}:${error.code}`
  }
  const moved = path.join(at.home, 'moved')
  fs.renameSync(at.site, moved)
  expect(await save(PROJECT)).toBe('409:workspace_unavailable')
  // Whoever can write beside the project can't show the person, or the box, another folder in its name.
  fs.symlinkSync(at.outside, at.site)
  expect(await save(PROJECT)).toBe('409:workspace_unavailable')
  expect((await at.send('GET', `${code(PROJECT)}/tree`)).statusCode).toBe(409)
  at.db.tx((sqlite) => sqlite.prepare("DELETE FROM workspaces WHERE id = 'site'").run())
  expect(await save(PROJECT)).toBe('404:not_found')
  expect(await save('agent:nobody')).toBe('404:not_found')
  // An agent's folder that was changed meanwhile: the tab's root isn't it any more.
  expect(await save(AGENT)).toBe('409:workspace_changed')
  expect(fs.readFileSync(path.join(at.outside, 'a.txt'), 'utf8')).toBe('theirs')
  expect(fs.readFileSync(path.join(moved, 'a.txt'), 'utf8')).toBe('mine')
  expect(fs.readdirSync(at.own)).toEqual([])
})

test('a folder no workspace may be isn’t opened as a project either, whatever the database says', async () => {
  const at = place()
  for (const [id, name] of [
    ['keys', '.ssh'],
    ['score', '.score'],
    ['all', ''],
  ] as const) {
    const folder = path.join(at.home, name)
    fs.mkdirSync(folder, { recursive: true })
    storeProject(at.db, id, folder)
    expect(await at.folders.openFiles(`project:${id}`)).toMatchObject({
      ...{ status: 409, code: 'workspace_unavailable' },
    })
  }
})

test('a POST with the same key is done once', async () => {
  const at = place()
  const url = `${code(PROJECT)}/entries`
  const body = { path: 'made.ts', kind: 'file' }
  const headers = { 'idempotency-key': 'one' }
  expect((await at.send('POST', url, body, headers)).statusCode).toBe(201)
  expect((await at.send('POST', url, body, headers)).statusCode).toBe(201)
  expect((await at.send('POST', url, body)).statusCode).toBe(409)
  expect((await at.send('POST', url, { ...body, path: 'b' }, headers)).statusCode).toBe(409)
  const move = { from: 'made.ts', to: 'moved.ts' }
  const moving = `${code(PROJECT)}/move`
  const twice = [1, 2].map(() => at.send('POST', moving, move, headers))
  for (const answer of await Promise.all(twice)) expect(answer.statusCode).toBe(200)
  expect(fs.readdirSync(at.site)).toEqual(['moved.ts'])
})

test('a tree with 5,000 entries', async () => {
  const at = place()
  for (let n = 0; n < 5000; n += 1) fs.writeFileSync(path.join(at.site, `file-${n}.ts`), 'x')
  const times: number[] = []
  for (let n = 0; n < 5; n += 1) {
    const from = performance.now()
    const answer = await at.send('GET', `${code(PROJECT)}/tree`)
    times.push(performance.now() - from)
    expect(answer.json().entries).toHaveLength(5000)
  }
  console.info(`tree with 5,000 entries: ${times.map((ms) => ms.toFixed(0)).join(', ')} ms`)
})

test('U4-2c: one place in all of Code opens a folder, with one policy, and nothing there touches files another way', () => {
  const src = path.join(import.meta.dirname, '../../src')
  const files = [
    ...fs.readdirSync(path.join(src, 'code'), { recursive: true, encoding: 'utf8' }).map((name) => `code/${name}`), // prettier-ignore
    ...fs.readdirSync(path.join(src, 'http')).flatMap((name) => /^code-.*\.ts$/.test(name) ? [`http/${name}`] : []), // prettier-ignore
  ].filter((name) => name.endsWith('.ts'))
  const texts = files.map((name) => ({ name, text: fs.readFileSync(path.join(src, name), 'utf8') }))
  const opening = texts.flatMap(({ name, text }) =>
    [...text.matchAll(/Workspace\.open\(.*|agents\.open\b.*|createAgentWorkspaces.*/g)].map(
      ([found]) => `${name}: ${found}`,
    ),
  )
  expect(opening).toEqual([expect.stringMatching(/^code\/folders\.ts: Workspace\.open\(place\.root, policy,/)]) // prettier-ignore
  // `folders.ts` looks at `.git`, at the names of its hooks and at whether the folder can be written; it reads and writes nothing.
  // `undo-store.ts` keeps copies in Score's own folder and is never told where the person's is, and so does all of `remote/`.
  // `transfer-file.ts` opens one folder below `.git`, follows no link, and its own test says so.
  const reach = texts.flatMap(
    ({ name, text }) =>
    [...text.matchAll(/import (.*) from 'node:fs(?:\/promises)?'/g)].map(([, what]) => `${name}: ${what}`), // prettier-ignore
  )
  expect(reach.sort()).toEqual([
    // A project's copies (decision 239): held to Score's place by copies/static.test.ts and copies.property.test.ts.
    // Instruction files above the project: their names, no link followed (above.test.ts).
    'code/copies/above.ts: { lstat, readdir }',
    // The person's ticked files, into a goal's copy: no link, no place above, nothing written over but what Score brought
    // there before (goal-place.test.ts, goal-trouble.test.ts).
    'code/copies/bring-along.ts: { constants as C }',
    'code/copies/bring-along.ts: { lstat, open, unlink, type FileHandle }',
    'code/copies/copy-git.ts: { mkdir, rm }',
    'code/copies/copy-loss.ts: { lstat }',
    'code/copies/copy-place.ts: { chmod, lstat, mkdir, open, readdir, realpath, rmdir, unlink }',
    'code/copies/copy-place.ts: { constants as C }',
    // Into Score's own data folder, on another disk (decision 259; removed.test.ts).
    'code/copies/copy-tree.ts: { chmod, copyFile, lstat, mkdir, open, readdir, readlink, symlink, type FileHandle }',
    'code/copies/copy-tree.ts: { constants as C, type Dirent, type Stats }',
    'code/copies/left-out.ts: { lstat, readdir }',
    // The installed packages, read without following a link and written into the copy (decision 253; packages.test.ts).
    'code/copies/packages.ts: { chmod, copyFile, lstat, mkdir, open, readdir, readlink, rename, symlink, writeFile }',
    'code/copies/packages.ts: { constants as C }',
    // Score's own data folder, and what it moves there from Score's place for copies.
    'code/copies/removed-copies.ts: { chmod, lstat, mkdir, readdir, readFile, realpath, rename, rmdir, unlink, writeFile }',
    'code/folders.ts: { access, lstat, readdir }',
    'code/folders.ts: { constants }',
    // A folder without a first version (decision 258): looked at by `WorkspaceAccess`, and no link followed (git-setup/).
    // The person's own settings of Git, outside the folder: only which ignore list they name, and that list.
    ...[
      'code/git-setup/global-list.ts: { constants as C }',
      'code/git-setup/global-list.ts: { open }',
    ],
    'code/git-setup/look-folder.ts: { lstat, readdir, readlink }',
    // In Score's own data folder; in the person's only what its record names (own-work.test.ts), and the last step, which
    // writes nothing over (moments.test.ts).
    'code/git-setup/own-work.ts: { lstat, mkdir, readdir, readFile, rename, rm, rmdir, unlink, writeFile }',
    'code/git-setup/put-in-place.ts: { constants as C }',
    'code/git-setup/put-in-place.ts: { cp, lstat, mkdir, open, rename, rmdir, writeFile }',
    'code/git-setup/repository-of.ts: { constants as C }',
    'code/git-setup/repository-of.ts: { lstat, open, readdir }',
    'code/git/transfer-file.ts: { constants as C }',
    'code/git/transfer-file.ts: { mkdir, open, readdir, rmdir, unlink, type FileHandle }',
    'code/git/undo-store.ts: { readdir, readFile, writeFile }',
    'code/kept-copies.ts: { mkdir, open, readdir, readFile, rm }',
    'code/remote/bundle-file.ts: { open }',
    'code/remote/clean-copy.ts: { chmod, lstat, mkdir, readdir, readFile, rename, rm, writeFile }',
    'code/remote/old-copies.ts: { rm }',
    'code/remote/push-pull.ts: { mkdir, rm, stat }',
    'code/remote/remote-git.ts: { chmod, mkdir, rename, writeFile }',
    'code/run-texts.ts: { realpath }',
  ])
})
