import { createHash } from 'node:crypto'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { APP_HTML_MAX_BYTES } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { etagOf } from '../../src/workspace/workspace-content.ts'
import { dir } from '../db-helpers.ts'
import { desk, detailOf, FRAME, request, say, type Desk } from './helpers.ts'

// RT.U3-3: from which file an app may be made, and that it is the file as it was seen.

const save = (server: Desk, body: object) => server.send('POST', '/api/apps', body)
const refusal = async (server: Desk, body: object) => {
  const [saved, checked] = [await save(server, body), await server.send('POST', '/api/apps/check', body)] // prettier-ignore
  // Looking says what saving would.
  expect([checked.statusCode, checked.json()]).toEqual([saved.statusCode, saved.json()])
  expect(server.apps.list()).toEqual([])
  return [saved.statusCode, (saved.json() as { error: { code: string } }).error.code]
}
const stored = (server: Desk, id: string) =>
  server.db.sqlite.prepare('SELECT html, sha256 FROM app_versions WHERE app_id = ?').get(id)!

test('U3-3c: what is saved is byte for byte the file that was seen, or nothing', async () => {
  const server = desk()
  let [saved, refused] = [0, 0]
  await fc.assert(
    fc.asyncProperty(
      fc.oneof(
        fc.string({ unit: 'binary', minLength: 1 }).map((text) => Buffer.from(text)),
        fc.uint8Array({ minLength: 1 }).map((bytes) => Buffer.from(bytes)),
        fc.constantFrom('\uFEFF<p>Mark</p>', 'a\r\nb\rc\n', ' <p>\u2028é😀</p>\t').map((text) => Buffer.from(text)), // prettier-ignore
      ),
      async (bytes) => {
        const answer = await save(server, server.put('page.html', bytes))
        if (answer.statusCode !== 201) {
          expect(answer.statusCode).toBe(415)
          refused++
          return
        }
        saved++
        const { id } = detailOf(answer)
        const { html, sha256 } = stored(server, id)
        expect(Buffer.from(String(html)).equals(bytes)).toBe(true)
        expect(sha256).toBe(createHash('sha256').update(bytes).digest('hex'))
      },
    ),
    { numRuns: 200 },
  )
  expect(Math.min(saved, refused)).toBeGreaterThan(20)
})

test('a file that changed between looking and saving is refused, at the same path too', async () => {
  const server = desk()
  const seen = server.put('timer.html', '<p>1</p>')
  server.put('timer.html', '<p>2</p>')
  expect(await refusal(server, seen)).toEqual([412, 'precondition_failed'])
  // Nobody has said which one was seen.
  expect(await refusal(server, { ...seen, etag: null })).toEqual([412, 'precondition_failed'])
  const { id } = detailOf(await save(server, server.put('timer.html', '<p>2</p>')))
  // Replaced at the same path: a new version, not "nothing changed".
  const next = await server.send('POST', `/api/apps/${id}/versions`, server.put('timer.html', '<p>3</p>')) // prettier-ignore
  expect(next.json()).toMatchObject({ changed: true, app: { version: 2 } })
})

test('a way out of the folder, a secret and what is no page are refused', async () => {
  const server = desk()
  const folder = join(dir, 'designer')
  writeFileSync(join(dir, 'outside.html'), '<p>Outside</p>')
  symlinkSync(join(dir, 'outside.html'), join(folder, 'link.html'))
  mkdirSync(join(folder, 'folder.html'))
  const at = (path: string) => ({
    ...request('made', { kind: 'workspace', agentId: 'designer', path }),
    etag: etagOf(Buffer.from('<p>Outside</p>')),
  })
  for (const path of [
    'link.html',
    '../outside.html',
    'a/../../outside.html',
    join(dir, 'outside.html'),
    'folder.html',
    '.ssh/page.html',
    'gone.html',
  ]) {
    // prettier-ignore
    const [status] = await refusal(server, at(path))
    expect([400, 403, 404], path).toContain(status)
  }
  expect(await refusal(server, server.put('page.txt', '<p>Text</p>'))).toEqual([415, 'unsupported'])
  for (const drawing of [
    '<svg xmlns="http://www.w3.org/2000/svg"><script>x()</script></svg>',
    '\uFEFF<?xml version="1.0"?>\n<!-- drawn --><!DOCTYPE svg PUBLIC "a" "b" [<!ENTITY x "y">]>\n<SVG/>',
  ])
    expect(await refusal(server, server.put('drawing.html', drawing))).toEqual([415, 'unsupported'])
  expect(await refusal(server, server.put('none.html', ' \n'))).toEqual([415, 'unsupported'])
  const page = server.put('page.html', '<!doctype html><svg></svg><p>A page with a drawing</p>')
  expect((await save(server, page)).statusCode).toBe(201)
})

test('2 MB is taken, one byte more is not', async () => {
  const server = desk()
  const page = '<p>'.padEnd(APP_HTML_MAX_BYTES, 'ä'.repeat(9)).slice(0, APP_HTML_MAX_BYTES)
  const full = Buffer.from(page).subarray(0, APP_HTML_MAX_BYTES - 1)
  const bytes = Buffer.concat([full, Buffer.from('x')])
  expect(bytes).toHaveLength(APP_HTML_MAX_BYTES)
  const more = Buffer.concat([bytes, Buffer.from('x')])
  expect(await refusal(server, server.put('large.html', more))).toEqual([413, 'payload_too_large'])
  expect((await save(server, server.put('large.html', bytes))).statusCode).toBe(201)
})

test('an upload becomes an app, by the message that has it, and the chat’s agent is asked for changes', async () => {
  const server = desk()
  const upload = (text: string, name: string) => {
    const { mediaId, ...rest } = server.media.store(Buffer.from(text), 'text/html', name)
    return { kind: 'document' as const, mediaId, name, ...rest }
  }
  const part = upload('<p>Mine</p>', 'cost_dashboard.HTM')
  const { mediaId } = part
  for (const [id, roomId] of [
    ['alone', 'direct'],
    ['both', 'standup'],
  ] as const)
    // prettier-ignore
    say(server, { id, roomId, agentId: null, parts: [part] })
  const of = (messageId: string, roomId: string) => request(messageId, { kind: 'document', mediaId }, roomId) // prettier-ignore
  // Of another message, or of another chat.
  expect(await refusal(server, of('made', 'standup'))).toEqual([404, 'not_found'])
  expect(await refusal(server, of('alone', 'standup'))).toEqual([404, 'not_found'])
  const alone = detailOf(await save(server, of('alone', 'direct')))
  expect(alone).toMatchObject({ name: 'cost dashboard', madeBy: { id: 'designer' } })
  expect(stored(server, alone.id)['html']).toBe('<p>Mine</p>')
  // Nobody says which of two agents.
  const both = detailOf(await save(server, of('both', 'standup')))
  expect(both).toMatchObject({ name: 'cost dashboard 2', madeBy: null })
})

test('a page typed into the chat becomes an app by its number; a drawing or a text doesn’t', async () => {
  const server = desk()
  const text = [
    '```html\n<title>Standup – 15 min</title><p>1</p>\n```',
    '```svg\n<svg></svg>\n```',
    '```js\nx()\n```',
  ].join('\n\n')
  say(server, { id: 'typed', parts: [{ kind: 'text', text }] })
  say(server, { id: 'writing', parts: [{ kind: 'text', text }], streaming: true })
  const typed = (block: number, messageId = 'typed') => request(messageId, { kind: 'typed', messageId, block }) // prettier-ignore
  expect(await refusal(server, typed(2))).toEqual([415, 'unsupported'])
  expect(await refusal(server, typed(3))).toEqual([415, 'unsupported'])
  expect(await refusal(server, typed(9))).toEqual([404, 'not_found'])
  expect(await refusal(server, typed(1, 'writing'))).toEqual([409, 'conflict'])
  const made = detailOf(await save(server, typed(1)))
  expect(made).toMatchObject({ name: 'Standup – 15 min', madeBy: { id: 'designer' } })
  expect(made.from).toEqual({ roomId: 'standup', title: 'standup', file: typed(1).file })
  const shown = await server.send('GET', `/api/apps/${made.id}/versions/1/page`, undefined, FRAME)
  expect(shown.body).toContain('&lt;p>1&lt;/p>'.replaceAll('&lt;', '<'))
})

test('U3-9b: an agent’s file name, title and note can’t hide or turn letters, wherever the name comes from', async () => {
  const server = desk()
  const made = detailOf(
    await save(server, server.put('Score\u202Elmth\u2066_x\u200B.html', '<p>1</p>')),
  )
  expect(made.name).toBe('Scorelmth x')
  const text = '```html\n<title>Bank\u202E gpj\u200B\u3164</title><p>1</p>\n```'
  say(server, { id: 'typed', parts: [{ kind: 'text', text }] })
  const typed = detailOf(await save(server, request('typed', { kind: 'typed', messageId: 'typed', block: 1 }))) // prettier-ignore
  expect(typed.name).toBe('Bank gpj')
  say(server, { id: 'blank', parts: [{ kind: 'text', text: '```html\n<title>\u200B\u3164</title><p>1</p>\n```' }] }) // prettier-ignore
  const blank = detailOf(await save(server, request('blank', { kind: 'typed', messageId: 'blank', block: 1 }))) // prettier-ignore
  expect(blank.name).toBe('App')
  const nothing = detailOf(await save(server, server.put('\u200B\u2066.html', '<p>1</p>')))
  expect(nothing.name).toBe('App 2')
  await server.apps.propose(made.id, { html: '<p>2</p>', agentId: 'designer', runId: null, note: 'Safe\u202E.oN\n\u200Bmore' }) // prettier-ignore
  expect(server.apps.read(made.id).versions[0]!.note).toBe('Safe.oN more')
})

test('no request can bring the page itself, an author or a run', async () => {
  const server = desk()
  const body = server.put('timer.html', '<p>1</p>')
  for (const extra of [{ html: '<p>' }, { by: 'you' }, { runId: 'run' }, { madeBy: 'builder' }])
    expect((await save(server, { ...body, ...extra })).statusCode).toBe(400)
})
