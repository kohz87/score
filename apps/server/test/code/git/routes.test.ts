import fs from 'node:fs'
import path from 'node:path'
import {
  CodeFolderListSchema,
  GitCommittedSchema,
  GitDiscardedSchema,
  GitStateSchema,
} from '@score/contract'
import { expect, test } from 'vitest'
import { createCodeGit } from '../../../src/code/git/code-git.ts'
import { createGitRows, GIT_ROWS_KEPT } from '../../../src/code/git/git-rows.ts'
import { createUndoStore } from '../../../src/code/git/undo-store.ts'
import { registerCodeGitRoutes } from '../../../src/http/code-git.ts'
import { createSandboxStore } from '../../../src/runtimes/score/sandbox/sandbox-store.ts'
import { parseRouteTree } from '../../helpers/route-tree.ts'
import { AGENT, code, place, PROJECT, q, TWIN, type Method } from '../helpers.ts'
import { AUTHOR, createBox, gitIn, seen, staged } from './helpers.ts'

function routes() {
  const at = place()
  const box = createBox(at.policy)
  const now = () => at.clock.now
  const git = createCodeGit({
    ...{ sandbox: box, rows: createGitRows(at.db, now), changed: at.changed },
    ...{ undo: createUndoStore(path.join(at.home, '.score'), now), sleep: async () => undefined },
  })
  registerCodeGitRoutes(at.app, { db: at.db, folders: at.folders, git })
  gitIn(at.own, ['init', '-q', '-b', 'main'])
  fs.writeFileSync(path.join(at.own, 'a.txt'), 'a\n')
  gitIn(at.own, ['add', '.'])
  gitIn(at.own, ['commit', '-qm', 'First'])
  const url = `${code(AGENT)}/git`
  const state = async () => GitStateSchema.parse((await at.send('GET', url)).json())
  return { ...at, box, url, state }
}

test('the whole way over the routes, and an event for each ref of the folder', async () => {
  const at = routes()
  fs.writeFileSync(path.join(at.own, 'a.txt'), 'mine\n')
  fs.writeFileSync(path.join(at.own, 'b.txt'), 'new\n')
  const post = (name: string, body: object, headers = {}) =>
    at.send('POST', `${at.url}/${name}`, body, headers)
  const answer = await at.send('GET', at.url)
  expect(answer.headers['cache-control']).toBe('no-store')
  let state = GitStateSchema.parse(answer.json())
  const diff = await at.send('GET', `${at.url}/diff?path=a.txt&staged=false`)
  expect(diff.json()).toMatchObject({ kind: 'text', path: 'a.txt', staged: false })
  state = GitStateSchema.parse((await post('stage', seen(state, 'a.txt', 'b.txt'))).json())
  state = GitStateSchema.parse((await post('unstage', seen(state, 'b.txt'))).json())

  const wanted = { ...staged(state), message: 'Mine' }
  const nobody = await post('commit', wanted)
  expect([nobody.statusCode, nobody.json().error.code]).toEqual([409, 'conflict'])
  expect((await at.send('GET', '/api/code/author')).json()).toEqual({ author: null })
  expect((await at.send('PUT', '/api/code/author', { name: 'x' })).statusCode).toBe(400)
  await at.send('PUT', '/api/code/author', AUTHOR)
  expect((await at.send('GET', '/api/code/author')).json()).toEqual({ author: AUTHOR })
  const committed = await post('commit', wanted)
  expect(committed.statusCode).toBe(201)
  const { id, git } = GitCommittedSchema.parse(committed.json())
  expect(gitIn(at.own, ['log', '-1', '--format=%H %an']).trim()).toBe(`${id} ${AUTHOR.name}`)

  const gone = GitDiscardedSchema.parse((await post('discard', seen(git, 'b.txt'))).json())
  expect(fs.existsSync(path.join(at.own, 'b.txt'))).toBe(false)
  expect((await post('undo', { id: gone.undo.id })).statusCode).toBe(200)
  expect(fs.readFileSync(path.join(at.own, 'b.txt'), 'utf8')).toBe('new\n')
  const { head } = await at.state()
  const made = await post('switch', { head, branch: 'feed', create: true })
  expect(GitStateSchema.parse(made.json()).branch).toBe('feed')
  await at.clock.pass(2000)
  expect(new Set(at.told.map(({ ref }) => ref))).toEqual(new Set([AGENT, TWIN]))
})

test('a POST with the same key is done once, however large the state is, and gets the state of now', async () => {
  const at = routes()
  fs.writeFileSync(path.join(at.own, 'a.txt'), 'mine\n')
  await at.send('PUT', '/api/code/author', AUTHOR)
  const key = (name: string) => ({ 'idempotency-key': name })
  let state = await at.state()
  const stage = seen(state, 'a.txt')
  const post = (name: string, body: object, headers: Record<string, string>) =>
    at.send('POST', `${at.url}/${name}`, body, headers)
  state = GitStateSchema.parse((await post('stage', stage, key('s'))).json())
  const body = { ...staged(state), message: 'Once' }
  // More than a receipt may hold.
  for (let n = 0; n < 1500; n += 1) fs.writeFileSync(path.join(at.own, `file-${n}`), String(n))
  const [first, second] = [
    await post('commit', body, key('c')),
    await post('commit', body, key('c')),
  ]
  expect([first.statusCode, second.statusCode]).toEqual([201, 201])
  expect(first.payload.length).toBeGreaterThan(200_000)
  expect(second.json()).toEqual(first.json())
  expect(gitIn(at.own, ['rev-list', '--count', 'HEAD']).trim()).toBe('2')
  // The repeated answer to the older one: what is true now.
  const again = GitStateSchema.parse((await post('stage', stage, key('s'))).json())
  expect(again.head).toBe(first.json().id)
  expect((await post('commit', { ...body, message: 'Other' }, key('c'))).statusCode).toBe(409)
  // A refusal is repeated as it was.
  const refused = [1, 2].map(() => post('stage', stage, key('r')))
  for (const answer of await Promise.all(refused)) expect(answer.statusCode).toBe(409)
})

test('each route wants a paired browser, a repository, the box and the folder that was shown', async () => {
  const at = routes()
  const { head } = await at.state()
  const files = { head, files: [{ path: 'a.txt', entry: 'x' }] }
  const all: [Method, string, object?][] = [
    ['GET', ''],
    ['GET', '/diff?path=a.txt'],
    ['GET', '/discarded'],
    ['POST', '/stage', files],
    ['POST', '/unstage', files],
    ['POST', '/discard', files],
    ['POST', '/undo', { id: 'x' }],
    ['POST', '/commit', { ...files, message: 'x' }],
    ['POST', '/switch', { head, branch: 'x', create: true }],
  ]
  const there = parseRouteTree(at.app.printRoutes({ commonPrefix: false }))
    .filter((route) => route.path.includes('/:ref/git') && route.method !== 'HEAD')
    .map((route) => `${route.method} ${route.path.split('/git')[1]}`)
  expect(there.sort()).toEqual(all.map(([method, url]) => `${method} ${url.split('?')[0]}`).sort())
  const starts = at.box.requests.length
  const expectAll = async (base: string, status: number, code: string, headers = {}) => {
    for (const [method, url, body] of all) {
      const query = base.split('?')[1]
      const full = `${base.split('?')[0]}/git${url}${query ? `${url.includes('?') ? '&' : '?'}${query}` : ''}`
      const answer = await at.send(method, full, body, headers)
      expect([answer.statusCode, answer.json().error.code], `${method} ${full}`).toEqual([
        status,
        code,
      ])
      expect(answer.json().error.message).toMatch(/^[A-Z].*\.$/)
    }
  }
  await expectAll(code(AGENT), 401, 'not_paired', { cookie: '' })
  for (const [method, body] of [['GET'], ['PUT', AUTHOR]] as [Method, object?][])
    expect((await at.send(method, '/api/code/author', body, { cookie: '' })).statusCode).toBe(401)
  await expectAll(code(PROJECT), 409, 'conflict')
  await expectAll(code('project:nothing'), 404, 'not_found')
  await expectAll(`${code(AGENT)}?root=${q('/elsewhere')}`, 409, 'workspace_changed')
  Object.assign(at.docker, { ready: false, reason: 'Docker isn’t running.' })
  await expectAll(code(AGENT), 409, 'conflict')
  expect(at.box.requests).toHaveLength(starts)
  Object.assign(at.docker, { ready: true, reason: null })
  // The root of the list is the one to send back.
  const { folders } = CodeFolderListSchema.parse((await at.send('GET', '/api/code/folders')).json())
  const root = folders.find(({ ref }) => ref === AGENT)!.root!
  expect((await at.send('GET', `${at.url}?root=${q(root)}`)).statusCode).toBe(200)
})

test('each start of the box has its row, which is running then; old rows go, but not one whose box may be there', async () => {
  const at = routes()
  const boxes = createSandboxStore(at.db, () => at.clock.now)
  const row = (id: string) =>
    at.db.sqlite.prepare('SELECT * FROM code_commands WHERE id = ?').get(id)
  const run = at.box.run
  const ids: string[] = []
  at.box.run = async (request) => {
    const id = request.for.codeCommandId!
    expect(row(id)).toMatchObject({ kind: 'git', state: 'running', ref: AGENT })
    boxes.made({ id: `box-${id}`, codeCommandId: id, containerId: 'a'.repeat(64) })
    ids.push(id)
    const end = await run(request)
    if (ids.length !== 2) boxes.gone(`box-${id}`)
    return end
  }
  for (let n = 0; n < GIT_ROWS_KEPT + 5; n += 1) {
    at.clock.now += 1000
    await at.state()
  }
  const left = at.db.sqlite
    .prepare('SELECT id, state, output FROM code_commands ORDER BY created_at')
    .all()
  expect(left.map(({ id }) => id)).toEqual([ids[1], ...ids.slice(-GIT_ROWS_KEPT)])
  expect(left.every(({ state, output }) => state === 'ended' && output === '')).toBe(true)
  expect(boxes.open()).toHaveLength(1)
  at.box.run = async () => {
    throw new Error('gone wrong')
  }
  expect((await at.send('GET', at.url)).statusCode).toBe(500)
  expect(at.db.sqlite.prepare("SELECT 1 FROM code_commands WHERE state = 'running'").all()).toEqual(
    [],
  )
})
