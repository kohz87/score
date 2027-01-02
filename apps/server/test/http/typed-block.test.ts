import { ChatResultsSchema, TypedBlockAnswerSchema, type MessagePart } from '@score/contract'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import { createJob } from '../../src/domain/exchanges/store.ts'
import { JOB_PAGES, LOOKED_AT, READ } from '../../src/domain/exchanges/typed-pages.ts'
import { sendPage } from '../../src/http/page-view.ts'
import { setup } from '../helpers/test-db.ts'
import type { EnginePort } from '../../src/engines/registry.ts'
import { scoreTeam } from '../helpers/score-team.ts'

// RT.U1-21: a page that stands in a message, by its number, with the walls of a file's page.
let dir: string
let app: ReturnType<typeof buildApp>
let port: EnginePort
let env: ReturnType<typeof setup>
let job: string

const at = '2026-12-23T08:00:00.000Z'
beforeEach(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'score-typed-')))
  env = setup()
  port = scoreTeam({ db: env.db, ingest: env.ingest }).port
  const config = loadConfig({ SCORE_MODE: 'fake', SCORE_HOME: path.join(dir, 'home') })
  app = buildApp({ config, logger: false, port, db: env.db, ingest: env.ingest })
  app.get('/walls', (request, reply) =>
    sendPage(reply, PAGE, 'scripts' in (request.query as object)),
  )
  await app.ready()
  env.db.sqlite
    .prepare(
      `INSERT INTO rooms (id, name, kind, routing, members, created_at, updated_at) VALUES ('one', 'one', 'room', 'exchanges', '["builder"]', ?, ?)`,
    )
    .run(at, at)
  job = createJob(env.db.sqlite, 'one', 'Notes', at, {}, { allowBusy: true }).job.id
})
afterEach(async () => {
  await app.close()
  await env.ingest.close()
  env.db.close()
  fs.rmSync(env.home, { recursive: true, force: true })
  fs.rmSync(dir, { recursive: true, force: true })
})

const PAGE = '<title>Pricing</title><h1>Pricing</h1><script>document.title</script>'
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"></svg>'
const fence = (language: string, code: string) => `\`\`\`${language}\n${code}\n\`\`\``
function say(
  id: string,
  text: string | MessagePart[],
  { by = 'agent', streaming = 0, when = at, jobId = job as string | null } = {},
) {
  const parts = typeof text === 'string' ? [{ kind: 'text', text }] : text
  env.db.sqlite
    .prepare(
      `INSERT INTO messages (id, room_id, job_id, author_kind, author_agent_id, "to", parts, refs, streaming, created_at, updated_at)
       VALUES (?, 'one', ?, ?, ?, '[]', ?, '[]', ?, ?, ?)`,
    )
    .run(
      id,
      jobId,
      by,
      by === 'agent' ? 'builder' : null,
      JSON.stringify(parts),
      streaming,
      when,
      when,
    )
}
const get = (url: string, headers: Record<string, string> = {}) =>
  app.inject({ method: 'GET', url, headers })
const block = (id: string, n: number | string, more = '') =>
  get(`/api/messages/${id}/blocks/${n}${more}`)

test('a block is found by its number over all texts of the message', async () => {
  say('m', [
    { kind: 'text', text: `Here:\n\n${fence('js', 'one()')}\n\n${fence('html', PAGE)}` },
    { kind: 'text', text: fence('svg', SVG) },
  ])
  const page = await block('m', 2)
  expect(TypedBlockAnswerSchema.parse(page.json())).toEqual({
    ...{ messageId: 'm', block: 2, agentId: 'builder', kind: 'page' },
    ...{ title: 'Pricing', code: PAGE },
  })
  expect((await block('m', 3)).json()).toMatchObject({ kind: 'drawing', code: SVG })
})

test('decision 284: a diagram is given as text only, and a whole drawing is one in any markup', async () => {
  say(
    'm',
    [fence('mermaid', 'pie title Costs\n "a" : 1'), fence('xml', SVG), fence('html', SVG)].join(
      '\n\n',
    ),
  )
  expect((await block('m', 1)).json()).toMatchObject({ kind: 'diagram', title: 'Costs' })
  expect((await block('m', 1, '?view=page')).statusCode).toBe(415)
  for (const n of [2, 3]) {
    expect((await block('m', n)).json()).toMatchObject({ kind: 'drawing' })
    expect((await block('m', n, '?view=page')).statusCode).toBe(415)
  }
})

test('a page goes out with exactly the walls of a file’s page', async () => {
  say('m', fence('html', PAGE))
  for (const scripts of ['', '&scripts=1']) {
    const typed = await block('m', 1, `?view=page${scripts}`)
    const file = await get(`/walls${scripts && '?scripts'}`)
    expect(typed.statusCode).toBe(200)
    expect(typed.body).toBe(file.body)
    const walls = ({ headers }: typeof typed) =>
      Object.entries(headers).filter(([name]) => name !== 'date' && name !== 'x-request-id')
    expect(walls(typed)).toEqual(walls(file))
    // Said in full here: compared with a file's page alone, both could lose a wall together.
    expect(typed.headers).toMatchObject({
      ...{ 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff' },
      ...{ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' },
      ...{ 'connection-allowlist': '()', 'x-dns-prefetch-control': 'off' },
    })
    const said = String(typed.headers['content-security-policy']).split('; ')
    expect(said).toEqual([
      scripts ? 'sandbox allow-scripts' : 'sandbox',
      "default-src 'none'",
      ...(scripts
        ? [
            "script-src 'unsafe-inline'",
            'trusted-types default',
            "require-trusted-types-for 'script'",
          ]
        : []),
      ...["style-src 'unsafe-inline'", 'img-src data:', 'font-src data:', "connect-src 'none'"],
      ...["worker-src 'none'", "frame-src 'none'", "form-action 'none'", 'base-uri about:'],
      "frame-ancestors 'self'",
    ])
    expect(typed.body).toContain(`<iframe sandbox${scripts ? '="allow-scripts"' : ''} title=`)
  }
  // Opened as a page of its own, a browser says so: no script runs there.
  const alone = await get('/api/messages/m/blocks/1?view=page&scripts=1', {
    'sec-fetch-dest': 'document',
  })
  expect(alone.headers['content-security-policy']).not.toMatch(/allow-scripts/)
})

test('what isn’t a page or a drawing, is too large or isn’t whole yet is refused', async () => {
  say('m', `${fence('js', 'one()')}\n\n${fence('svg', SVG)}`)
  say('large', fence('html', 'é'.repeat(600_000)))
  say('writing', fence('html', PAGE), { streaming: 1 })
  expect((await block('m', 1)).statusCode).toBe(415)
  expect((await block('m', 2, '?view=page')).statusCode).toBe(415)
  expect((await block('m', 3)).statusCode).toBe(404)
  for (const wrong of ['0', '-1', '1.5', 'x'])
    expect((await block('m', wrong)).statusCode).toBe(400)
  for (const more of ['', '?view=page', '?download=1']) {
    expect((await block('large', 1, more)).statusCode).toBe(413)
    expect((await block('writing', 1, more)).statusCode).toBe(409)
  }
})

test('a message that is gone has no page, also when its job was deleted', async () => {
  say('m', fence('html', PAGE))
  say('loose', fence('html', PAGE), { jobId: null })
  expect((await block('none', 1)).statusCode).toBe(404)
  const { sqlite } = env.db
  sqlite.prepare('UPDATE jobs SET deleted_at = ? WHERE id = ?').run(at, job)
  expect((await block('m', 1, '?view=page')).statusCode).toBe(404)
  expect((await block('loose', 1)).statusCode).toBe(200)
  sqlite.prepare("UPDATE messages SET deleted_at = ? WHERE id = 'loose'").run(at)
  expect((await block('loose', 1, '?view=page')).statusCode).toBe(404)
})

test('a download is saved, never shown', async () => {
  say('m', fence('html', PAGE))
  const file = await block('m', 1, '?download=1')
  expect(file.body).toBe(PAGE)
  expect(file.headers).toMatchObject({
    ...{ 'content-type': 'application/octet-stream', 'content-disposition': 'attachment' },
    'x-content-type-options': 'nosniff',
  })
})

test('Results list the pages that agents typed into the chat, newest first (RT.U1-21d)', async () => {
  say('old', `${fence('html', '<h1>One</h1>')}\n\n${fence('htm', '<p>')}`)
  say('new', fence('HTML', PAGE), { when: '2026-12-23T09:00:00.000Z' })
  say('mine', fence('html', PAGE), { by: 'you' })
  say('writing', fence('html', PAGE), { streaming: 1 })
  say('code', fence('js', '"<html>"'))
  const { jobs } = ChatResultsSchema.parse((await get('/api/rooms/one/results')).json())
  expect(jobs).toHaveLength(1)
  expect(jobs[0]).toMatchObject({ jobId: job, files: [], outside: 0 })
  expect(jobs[0]!.pages.map((page) => [page.messageId, page.block, page.title])).toEqual([
    ['new', 1, 'Pricing'],
    ['old', 2, 'Page'],
    ['old', 1, 'One'],
  ])
  env.db.sqlite.exec("UPDATE messages SET deleted_at = created_at WHERE id = 'new'")
  const after = ChatResultsSchema.parse((await get('/api/rooms/one/results')).json())
  expect(after.jobs[0]!.pages.map((page) => page.messageId)).toEqual(['old', 'old'])
})

test('a page in an earlier version of the chat can be looked at like the version itself (RT.U1-24d)', async () => {
  say('mine', 'Make a page', { by: 'you' })
  say('theirs', fence('html', PAGE), { when: '2026-12-23T08:01:00.000Z' })
  say('deleted', fence('html', PAGE))
  env.db.sqlite.exec(`
    INSERT INTO room_versions (id, room_id, anchor_id, mode, hidden_count, rewound, skipped, replaced_by, created_at)
      VALUES ('v1', 'one', 'mine', 'edit', 2, '[]', '[]', NULL, '${at}');
    UPDATE messages SET deleted_at = '${at}', version_id = 'v1' WHERE id IN ('mine', 'theirs');
    UPDATE messages SET deleted_at = '${at}' WHERE id = 'deleted'`)
  const version = await get('/api/rooms/one/versions/mine')
  expect(version.json().items.map(({ id }: { id: string }) => id)).toEqual(['mine', 'theirs'])
  expect((await block('theirs', 1)).json()).toMatchObject({ code: PAGE, title: 'Pricing' })
  expect((await block('theirs', 1, '?view=page')).statusCode).toBe(200)
  // Results are the chat's as it is now, and what was deleted stays gone.
  expect((await get('/api/rooms/one/results')).json().jobs).toEqual([])
  expect((await block('deleted', 1)).statusCode).toBe(404)
  // A version that isn't of this chat opens nothing.
  env.db.sqlite.exec("UPDATE messages SET version_id = 'none' WHERE id = 'theirs'")
  expect((await block('theirs', 1)).statusCode).toBe(404)
  env.db.sqlite.exec("UPDATE messages SET version_id = 'v1' WHERE id = 'theirs'")
  env.db.sqlite.prepare('UPDATE jobs SET deleted_at = ? WHERE id = ?').run(at, job)
  expect((await block('theirs', 1)).statusCode).toBe(404)
})

/** So many messages, each a minute newer than the one before. */
function sayMany(count: number, text: string, from: number) {
  env.db.sqlite.exec('BEGIN')
  for (let n = from; n < from + count; n++)
    say(`m${n}`, text, { when: new Date(Date.parse(at) + n * 60_000).toISOString() })
  env.db.sqlite.exec('COMMIT')
}
const resultsNow = async () =>
  ChatResultsSchema.parse((await get('/api/rooms/one/results')).json()).jobs[0]!

test('messages that only name a page push none out of Results, and a limit is said (RT.U1-24f)', async () => {
  say('page', fence('html', PAGE))
  say('odd', `~~~~ \t HTM\n${PAGE}\n~~~~`)
  sayMany(READ + 50, `See index.html\n\n${fence('js', 'one()')}`, 1)
  const job = await resultsNow()
  expect(job.pages.map(({ messageId }) => messageId)).toEqual(['page', 'odd'])
  expect(job.morePages).toBe(false)
  // Further back than Score looks: not found, but said, also when no page is listed at all.
  sayMany(LOOKED_AT, `See index.html\n\n${fence('js', 'one()')}`, READ + 51)
  expect(await resultsNow()).toMatchObject({ pages: [], morePages: true })
})

test('at most a hundred pages are listed, the newest, and only then there are more', async () => {
  sayMany(JOB_PAGES, fence('html', PAGE), 1)
  expect(await resultsNow()).toMatchObject({ morePages: false })
  sayMany(1, fence('html', PAGE), JOB_PAGES + 1)
  const job = await resultsNow()
  expect(job.pages).toHaveLength(JOB_PAGES)
  expect(job.pages.at(0)!.messageId).toBe(`m${JOB_PAGES + 1}`)
  expect(job.pages.at(-1)!.messageId).toBe('m2')
  expect(job.morePages).toBe(true)
})

test('of messages with an HTML block that is no page to list, a bounded number is read whole', async () => {
  say('page', fence('html', PAGE))
  // The words of a fence, but in the middle of a line.
  sayMany(READ, 'Write ```html to begin a page.', 1)
  expect(await resultsNow()).toMatchObject({ pages: [], morePages: true })
})
