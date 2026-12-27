import fs from 'node:fs'
import path from 'node:path'
import Fastify, { type FastifyInstance } from 'fastify'
import fc from 'fast-check'
import type { KnowledgeAccess } from '@score/contract'
import { afterEach, expect, test } from 'vitest'
import { HttpError, registerErrorHandlers } from '../../src/errors.ts'
import { registerKnowledgeRoutes } from '../../src/http/knowledge.ts'
import { KnowledgeAgentApi } from '../../src/knowledge/agent-api.ts'
import { makeVault, type Harness } from './helpers.ts'

// RT.U2-12: the right of agents to one note, tried by every way in there is: the agents' tools (which the bridge, MCP and
// Score's own runtime share) and Knowledge over HTTP without a paired browser.

let h: Harness | undefined
let app: FastifyInstance | undefined
const COOKIE = 'mine'

async function world(files: Record<string, string>) {
  h = await makeVault({ files })
  app = Fastify()
  registerErrorHandlers(app)
  app.decorate('pairing', { isPaired: (cookie?: string) => cookie === COOKIE } as never)
  registerKnowledgeRoutes(app, h.vault)
  let now = 0
  // An hour later each time, so the limit of writes never answers first.
  const api = new KnowledgeAgentApi(h.vault, h.db, () => (now += 3_700_000))
  return { h, app, api }
}
async function end() {
  await app?.close()
  await h?.cleanup()
  app = undefined
  h = undefined
}
afterEach(end)

const SECRET = /zsecret|quokka/i
const ROOMS = [
  'zsecret one.md',
  'Plans/zsecret two.md',
  'zsecret-room/zsecret three.md',
  'Plans/zsecret.csv',
]
const LINKS = [
  '[[zsecret one]]',
  '[[Zsecret Two|the plan]]',
  '![[Plans/zsecret two#quokka]]',
  '[[old/zsecret three]]',
  '[[zsecret.csv]]',
  '[[open]]',
  '[[hidden note 1]]',
  '[[hidden note 7]]',
  '[[nowhere]]',
]
const openText = fc
  .array(fc.oneof(fc.constantFrom(...LINKS), fc.constantFrom('word', '\n', '`[[code]]`', '- x')), {
    maxLength: 10,
  })
  .map((parts) => `# Open\n\n${parts.join(' ')}\n`)

const secretNote = (rel: string) =>
  rel.endsWith('.csv')
    ? 'quokka,1\n'
    : '---\ntags: [zsecret-tag, shared]\n---\n# Zsecret quokka\n\nquokka [[open]]\n'

type Answer = { status: number; body: unknown }
const settled = async (work: () => unknown): Promise<Answer> => {
  try {
    return { status: 200, body: await work() }
  } catch (error) {
    if (!(error instanceof HttpError)) throw error
    return {
      status: error.status,
      body: { code: error.code, message: error.message, details: error.details },
    }
  }
}

/** Every way for an agent to ask about `rel`; the answers as one list. */
async function askAbout(
  { api, app }: Awaited<ReturnType<typeof world>>,
  rel: string,
): Promise<Answer[]> {
  const get = async (url: string) => {
    const answer = await app.inject({ url })
    return { status: answer.statusCode, body: answer.body }
  }
  const at = rel.split('/').map(encodeURIComponent).join('/')
  return [
    await settled(() => api.read('builder', rel)),
    await settled(() => api.read('builder', `./${rel.replace('/', '//')}`)),
    await settled(() => api.write('builder', rel, 'mine now', 'a'.repeat(32))),
    await settled(() => api.tag('builder', rel, { add: ['x'], remove: [] })),
    await get(`/api/knowledge/notes/${at}`),
    await get(`/api/knowledge/notes/${at}?download=1`),
    await get(`/api/knowledge/notes/${at}/history`),
    await get(`/api/knowledge/documents/${at}`),
    await get(`/api/knowledge/files/${at}`),
  ]
}

/** Everything an agent can ask without knowing a name. */
async function lookAround({ api, app }: Awaited<ReturnType<typeof world>>): Promise<string> {
  const out: unknown[] = [
    await settled(() => api.list('builder', undefined)),
    await settled(() => api.list('builder', 'Plans')),
  ]
  for (const url of ['/api/knowledge', '/api/knowledge/tree'])
    out.push((await app.inject({ url })).body)
  for (const query of [
    'quokka',
    'zsecret',
    'zsec',
    'one',
    'two plan',
    'open',
    'word',
    '#shared',
    '#zsecret',
    'csv',
  ]) {
    const { items } = api.search('builder', query, 20)
    const http = await app.inject({ url: `/api/knowledge/search?q=${encodeURIComponent(query)}` })
    expect(http.json<{ items: unknown[] }>().items).toEqual(items)
    out.push(items)
  }
  const { notes } = await api.list('builder', undefined)
  for (const note of notes) {
    out.push(await settled(() => api.read('builder', note.path)))
    out.push((await app.inject({ url: `/api/knowledge/notes/${encodeURI(note.path)}` })).body)
  }
  // The folder of the vault itself is on this machine and no secret of a note.
  return JSON.stringify(out)
}

const deed = fc.constantFrom('none', 'move', 'moveFolder', 'outside', 'delete', 'inbox', 'rebuild', 'restore') // prettier-ignore

test('a note agents may not see is missing to them in every answer, also by name, whatever happens to it', async () => {
  await fc.assert(
    fc.asyncProperty(openText, fc.array(deed, { maxLength: 3 }), async (open, deeds) => {
      const there = await world({
        'open.md': open,
        'Plans/open too.md': `[[open]] ${open}`,
        ...Object.fromEntries(ROOMS.map((rel) => [rel, secretNote(rel)])),
      })
      const { h, api } = there
      try {
        for (const rel of ROOMS) await h.vault.setAccess(rel, 'none')
        const hidden = new Set(ROOMS)
        const check = async () => {
          expect(await lookAround(there)).not.toMatch(SECRET)
          for (const rel of hidden) {
            const missing = rel.replace(/zsecret/gi, 'absent')
            const strip = (all: Answer[], name: string) =>
              JSON.stringify(all).replaceAll(name, '').replaceAll(encodeURIComponent(name), '')
            expect(strip(await askAbout(there, rel), rel), rel).toBe(
              strip(await askAbout(there, missing), missing),
            )
            // A new note under that name: refused, without a word about what is there.
            const made = await settled(() => api.write('builder', rel, 'x', null))
            if (rel.endsWith('.md'))
              expect(made).toMatchObject({ body: { code: 'name_unavailable', details: undefined } })
            expect(made.status).toBeGreaterThanOrEqual(400)
            expect((await settled(() => api.append('builder', rel, 'x'))).status).toBe(made.status)
          }
        }
        await check()
        for (const one of deeds) {
          const from = 'zsecret one.md'
          const to = `Else/zsecret ${hidden.size}.md`
          const exists = fs.existsSync(path.join(h.vaultDir, from))
          if (one === 'move' && exists) {
            await h.vault.moveNote(from, to, true)
            hidden.add(to)
          } else if (one === 'outside' && exists) {
            fs.mkdirSync(path.join(h.vaultDir, 'Else'), { recursive: true })
            fs.renameSync(path.join(h.vaultDir, from), path.join(h.vaultDir, to))
            // Asked before the scan has seen it.
            expect(JSON.stringify(await askAbout(there, to))).not.toMatch(/quokka/)
            hidden.add(to)
          } else if (one === 'delete' && exists) await h.vault.deleteNote(from)
          else if (one === 'rebuild') await h.vault.rebuild()
          else if (one === 'moveFolder')
            await settled(async () => {
              await h.vault.moveFolder('zsecret-room', `zsecret-${hidden.size}`, true)
              hidden.add(`zsecret-${hidden.size}/zsecret three.md`)
            })
          else if (one === 'inbox')
            await settled(async () => {
              for (const { to } of (await h.vault.folderToInbox('zsecret-room')).moved)
                hidden.add(to)
            })
          else if (one === 'restore') {
            const [commit] = await h.vault.history(from)
            if (commit) await settled(() => h.vault.restoreNote(from, commit.commit))
          }
          // Old places are empty names now, and may say so; what is there must not.
          for (const rel of [...hidden])
            if (!fs.existsSync(path.join(h.vaultDir, rel)) && h.vault.access(rel) !== 'none')
              hidden.delete(rel)
          await check()
        }
      } finally {
        await end()
      }
    }),
    { numRuns: 25 },
  )
}, 120_000)

test('what an agent writes back keeps the links it could not see, at their places', async () => {
  const files = Object.fromEntries(ROOMS.map((rel) => [rel, secretNote(rel)]))
  const { h, api } = await world({ 'open.md': '', ...files })
  for (const rel of ROOMS) await h.vault.setAccess(rel, 'none')
  await fc.assert(
    fc.asyncProperty(openText, async (open) => {
      const now = await h.vault.readNote('open.md')
      await h.vault.writeNote('open.md', { body: open, etag: now.etag })
      const read = await api.read('builder', 'open.md')
      expect(read.body).not.toMatch(SECRET)
      await api.write('builder', 'open.md', `${read.body}more\n`, read.etag)
      expect((await h.vault.readNote('open.md')).body).toBe(`${open}more\n`)
    }),
    { numRuns: 40 },
  )
}, 60_000)

test('only read: every read answers, and no write by any tool changes a character', async () => {
  const { h, api } = await world({ 'a.md': '# A\n\ntext\n' })
  await h.vault.setAccess('a.md', 'read')
  const read = await api.read('builder', 'a.md')
  expect(read).toMatchObject({ body: '# A\n\ntext\n', mayEdit: false })
  const before = fs.readFileSync(path.join(h.vaultDir, 'a.md'), 'utf8')
  for (const work of [
    () => api.write('builder', 'a.md', 'x', read.etag),
    () => api.write('builder', './a.md', 'x', null),
    () => api.append('builder', 'a.md', 'x'),
    () => api.tag('builder', 'a.md', { add: ['x'], remove: [] }),
  ])
    expect(await settled(work)).toMatchObject({ status: 403, body: { code: 'read_only' } })
  expect(fs.readFileSync(path.join(h.vaultDir, 'a.md'), 'utf8')).toBe(before)
  expect(api.usageToday()).toEqual([])
})

test('a right that changes while a write waits stops the write', async () => {
  for (const access of ['read', 'none'] as KnowledgeAccess[]) {
    const { h, api } = await world({ 'a.md': 'text\n' })
    const { etag } = await api.read('builder', 'a.md')
    let free = () => {}
    // Somebody else holds the vault; the person changes the right meanwhile.
    const held = h.vault.runLocked(() => new Promise<void>((resolve) => (free = resolve)))
    const work = [
      settled(() => api.write('builder', 'a.md', 'x', etag)),
      settled(() => api.append('builder', 'a.md', 'x')),
      settled(() => api.tag('builder', 'a.md', { add: ['x'], remove: [] })),
    ]
    await new Promise((resolve) => setTimeout(resolve, 20))
    h.db.tx((sqlite) =>
      sqlite.prepare("INSERT INTO knowledge_rights VALUES ('a.md', 'a.md', ?)").run(access),
    )
    free()
    await held
    for (const answer of await Promise.all(work)) expect(answer.status).toBeGreaterThanOrEqual(400)
    expect(fs.readFileSync(path.join(h.vaultDir, 'a.md'), 'utf8')).toBe('text\n')
    await end()
  }
})

test('a new note is as the switch says; under the name of one that was hidden it is hidden until the person opens it', async () => {
  const { h, api } = await world({ 'a.md': 'old\n' })
  expect((await h.vault.readNote('a.md')).access).toBe('edit')
  await h.vault.setAccess('a.md', 'none')
  const [commit] = await h.vault.history('a.md')
  await h.vault.deleteNote('a.md')
  await h.vault.restoreNote('a.md', commit!.commit)
  expect((await h.vault.readNote('a.md')).access).toBe('none')
  await h.vault.deleteNote('a.md')
  await h.vault.writeNote('a.md', { body: 'new\n', etag: null })
  await expect(api.read('builder', 'a.md')).rejects.toMatchObject({ status: 404 })
  await h.vault.setAccess('a.md', 'edit')
  expect(await api.read('builder', 'a.md')).toMatchObject({ body: 'new\n', mayEdit: true })
  await h.vault.writeNote('b.md', { body: 'new\n', etag: null })
  expect(await api.read('builder', 'b.md')).toMatchObject({ body: 'new\n', mayEdit: true })
})

test('with Knowledge off for agents, nobody without a paired browser reads a note', async () => {
  const { h, app } = await world({ 'a.md': 'text\n' })
  h.vault.setAgentAccess(false)
  for (const url of [
    'tree',
    'search?q=text',
    'notes/a.md',
    'notes/a.md?download=1',
    'notes/a.md/history',
  ]) {
    expect((await app.inject({ url: `/api/knowledge/${url}` })).statusCode, url).toBe(401)
    const mine = await app.inject({ url: `/api/knowledge/${url}`, headers: { cookie: COOKIE } })
    expect(mine.statusCode, url).toBe(200)
  }
})
