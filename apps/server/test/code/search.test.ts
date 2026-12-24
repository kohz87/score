import { once } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'
import { SESSION_COOKIE } from '../../src/auth/cookies.ts'
import { ignoreRules, isIgnored } from '../../src/workspace/ignore-rules.ts'
import { placesIn, SEARCH_LIMITS, WorkspaceSearch } from '../../src/workspace/workspace-search.ts'
import { Workspace } from '../../src/workspace/workspace.ts'
import { loopbackFetch } from '../helpers/loopback-fetch.ts'
import { AGENT, code, place, PROJECT, q, type Place } from './helpers.ts'

const open = (at: Place) => Workspace.open(at.site, { home: at.home, forbidden: [] })
const stay = () => new AbortController().signal
const wanted = { text: 'needle', matchCase: false, wholeWord: false }
const write = (at: Place, name: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(at.site, name)), { recursive: true })
  fs.writeFileSync(path.join(at.site, name), text)
}

test('U4-13c: each limit cuts the answer and says so in a sentence; at the limit nothing is cut', async () => {
  const at = place()
  for (const name of ['a.txt', 'b.txt', 'c/d.txt', 'c/e/f.txt']) write(at, name, 'needle needle\n')
  const { search } = await open(at)
  const found = async (limits: Partial<typeof SEARCH_LIMITS>) => {
    const { files, cut } = await search.search(wanted, stay(), { ...SEARCH_LIMITS, ...limits })
    return [files.flatMap(({ hits }) => hits).length, cut]
  }
  expect(await found({})).toEqual([8, null])
  expect(await found({ found: 8 })).toEqual([8, null])
  expect(await found({ found: 7 })).toEqual([7, expect.stringContaining('Only the first 7 places')])
  expect(await found({ depth: 2 })).toEqual([6, expect.stringContaining('lie very deep')])
  expect(await found({ entries: 3 })).toEqual([4, expect.stringContaining('very large')])
  expect(await found({ ms: 0 })).toEqual([0, expect.stringContaining('took too long')])
  const names = async (found: number) => {
    const { files, cut } = await search.names(stay(), { ...SEARCH_LIMITS, found })
    return [files.length, cut]
  }
  expect(await names(4)).toEqual([4, null])
  expect(await names(3)).toEqual([3, expect.stringContaining('Only 3 files')])
})

test('U4-13c: a search ends when nobody waits for it, on the server too', async () => {
  const at = place()
  for (let n = 0; n < 40; n += 1) write(at, `${n}/a.txt`, 'needle')
  const { search } = await open(at)
  const gone = new AbortController()
  const running = search.search(wanted, gone.signal)
  gone.abort()
  expect((await running).files).toEqual([])

  const real = WorkspaceSearch.prototype.search
  let told: AbortSignal | undefined
  WorkspaceSearch.prototype.search = async (_, signal) => {
    told = signal
    await once(signal, 'abort')
    return { files: [], cut: null }
  }
  try {
    const url = await at.app.listen({ port: 0, host: '127.0.0.1' })
    const headers = { cookie: `${SESSION_COOKIE}=${at.app.pairing.createSession()}` }
    const left = new AbortController()
    const address = `${url}${code(PROJECT)}/search?text=a`
    const asked = loopbackFetch(address, { signal: left.signal, headers }).catch(() => 'left')
    await expect.poll(() => told).toBeDefined()
    expect(told!.aborted).toBe(false)
    left.abort()
    expect(await asked).toBe('left')
    await expect.poll(() => told!.aborted).toBe(true)
  } finally {
    WorkspaceSearch.prototype.search = real
  }
})

test('the words are no expression, on one line, and not endless; another folder by now is refused', async () => {
  const at = place()
  write(at, 'a.txt', 'a.c abc [x]')
  const ask = (query: string) => at.send('GET', `${code(PROJECT)}/search?${query}`)
  expect((await ask(`text=${q('a.c')}`)).json().files[0].hits).toEqual([
    { line: 1, column: 1, before: '', match: 'a.c', after: ' abc [x]' },
  ])
  expect((await ask(`text=${q('[x]')}`)).json().files).toHaveLength(1)
  for (const bad of ['', 'text=', 'text=a%0Ab', `text=${'a'.repeat(201)}`])
    expect((await ask(bad)).statusCode, bad).toBe(400)
  expect((await ask(`text=a&root=${q(at.own)}`)).json().error.code).toBe('workspace_changed')
  expect((await at.send('GET', `${code('project:none')}/files`)).statusCode).toBe(404)
})

test('U4-13c: no words and no .gitignore keep the server busy for long', () => {
  // The worst for a search that begins anew at each sign, and for a pattern of many stars.
  const text = 'a'.repeat(1024 * 1024)
  const timed = (work: () => void) => {
    const began = performance.now()
    work()
    return performance.now() - began
  }
  const words = { text: `${'a'.repeat(199)}b`, matchCase: false, wholeWord: true }
  expect(timed(() => placesIn(text, words, 1000))).toBeLessThan(3_000)
  const rules = ignoreRules(`${'*a'.repeat(4000)}b\n`.repeat(4))
  const chain = [{ above: 0, rules }]
  expect(timed(() => isIgnored(chain, ['a'.repeat(255)], false))).toBeLessThan(1_000)
})

test('U4-13d: a file that can’t be saved here says so when it is opened', async () => {
  const at = place()
  write(at, 'a.txt', 'text')
  write(at, 'shut/b.txt', 'text')
  fs.symlinkSync('a.txt', path.join(at.site, 'link.txt'))
  fs.symlinkSync('shut', path.join(at.site, 'way'))
  fs.chmodSync(path.join(at.site, 'shut'), 0o555)
  const why = async (name: string) => {
    const url = `${code(PROJECT)}/file?path=${q(name)}`
    const answer = await at.send('GET', url)
    expect(answer.body).toBe('text')
    const etag: unknown = JSON.parse(String(answer.headers['etag']))
    const { statusCode } = await at.send('PUT', url, { content: 'text', etag })
    return [answer.headers['x-score-read-only'] ?? null, statusCode]
  }
  try {
    expect(await why('a.txt')).toEqual([null, 200])
    expect(await why('link.txt')).toEqual(['link', 403])
    expect(await why('way/b.txt')).toEqual(['link', 403])
    expect(await why('shut/b.txt')).toEqual(['rights', 403])
  } finally {
    fs.chmodSync(path.join(at.site, 'shut'), 0o755)
  }
})

test('NEW U4-13b: the mark at the start of a UTF-8 file stays when it is saved', async () => {
  const at = place()
  const file = path.join(at.own, 'a.cs')
  const url = `${code(AGENT)}/file?path=a.cs`
  fs.writeFileSync(file, '\uFEFFone')
  const etag = async () => JSON.parse(String((await at.send('GET', url)).headers['etag'])) as string
  const saved = await at.send('PUT', url, { content: 'two', etag: await etag() })
  expect(fs.readFileSync(file).toString('utf8')).toBe('\uFEFFtwo')
  expect(saved.json().etag).toBe(await etag())
  // One without it doesn't get one.
  fs.writeFileSync(file, 'one')
  await at.send('PUT', url, { content: 'two', etag: await etag() })
  expect(fs.readFileSync(file).toString('utf8')).toBe('two')
})
