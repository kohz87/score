import fs from 'node:fs'
import path from 'node:path'
import Fastify from 'fastify'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { HttpError, registerErrorHandlers } from '../../src/errors.ts'
import { registerMemoryNoteRoutes } from '../../src/http/knowledge-memory.ts'
import { registerKnowledgeRoutes } from '../../src/http/knowledge.ts'
import { KnowledgeAgentApi } from '../../src/knowledge/agent-api.ts'
import { memoryForPrompt } from '../../src/knowledge/memory/agent-memory.ts'
import { saveMemoryNote } from '../../src/knowledge/memory-notes.ts'
import { claimFolder, leaveFolder } from '../../src/knowledge/memory/places.ts'
import '../helpers/fast-check-seed.ts'
import { memoryWorld, reopen, tell } from './memory-helpers.ts'

// RT.U2-13, 2 (R4-5b, R4-5c): only the person and the agent itself see what it remembers. The oracle is the disk: each fact holds a
// word of its own, each note has one in its name, and whoever asks may get only the words of files it may see.

const AGENTS = ['builder', 'reviewer'] as const
const WORDS = /[qn]\d+z/g
const NAMES = ['About its work', 'Own'] as const

const step = fc.record({
  does: fc.constantFrom(
    ...['fact', 'fact', 'named', 'summary', 'out', 'out', 'in', 'in', 'across', 'link'],
    ...['forget', 'editor', 'replace', 'restart', 'write', 'tag'],
  ),
  who: fc.nat(1),
  n: fc.nat(9),
})

test('whatever moves in and out, by whom ever: every other agent and every reader without a paired browser gets not a word', async () => {
  const seen = { private: 0, shared: 0, own: 0 }
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 4, maxLength: 16 }), async (steps) => {
      const h = await memoryWorld({ 'Plans/open.md': 'open words\n' })
      const app = Fastify()
      registerErrorHandlers(app)
      app.decorate('pairing', { isPaired: (cookie?: string) => cookie === 'mine' } as never)
      registerKnowledgeRoutes(app, h.vault)
      registerMemoryNoteRoutes(app, h.vault)
      let hour = 0
      const api = () => new KnowledgeAgentApi(h.vault, h.db, () => (hour += 3_700_000))
      let count = 0
      const folderOf = (id: string) => h.db.tx((sqlite) => claimFolder(sqlite, h.vaultDir, id))
      const files = () =>
        fs
          .readdirSync(h.vaultDir, { recursive: true, withFileTypes: true })
          .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
          .map((entry) => path.relative(h.vaultDir, path.join(entry.parentPath, entry.name)))
          .filter((rel) => !rel.startsWith('.git'))
          .sort()
      /** The words that this reader may get: of the files it may see, without the names that links in them say. */
      const may = (id: string | null) => {
        const folders = id === null ? null : `${folderOf(id)}/`
        const mine = files().filter((rel) => !rel.startsWith('Memory/') || (folders && rel.startsWith(folders))) // prettier-ignore
        const texts = mine.map(
          (rel) =>
            `${rel} ${fs.readFileSync(path.join(h.vaultDir, rel), 'utf8').replace(/\[\[.*?\]\]/g, '')}`,
        )
        return new Set(texts.join(' ').match(WORDS))
      }
      const quiet = async (work: () => unknown) => {
        try {
          return JSON.stringify(await work())
        } catch (error) {
          if (!(error instanceof HttpError)) throw error
          return JSON.stringify([error.status, error.message, error.details])
        }
      }
      try {
        for (const { does, who, n } of steps) {
          const agent = AGENTS[who]!
          const other = AGENTS[1 - who]!
          const all = files()
          const inMemory = all.filter((rel) => rel.startsWith('Memory/'))
          const outside = all.filter((rel) => !rel.startsWith('Memory/'))
          const note = inMemory[n % Math.max(1, inMemory.length)]
          const fact = `fact q${++count}z`
          if (does === 'fact') await tell(h, fact, NAMES[n % 2], agent, { agentId: agent })
          if (does === 'named') await tell(h, fact, `Note n${count}z`, agent)
          if (does === 'summary')
            await saveMemoryNote(h, agent, { note: `Chat summaries/2026 n${count}z`, text: fact, frontmatter: {} }) // prettier-ignore
          if (does === 'out' && note) await h.vault.moveNote(note, `Plans/out ${path.basename(note)}`, n % 2 === 0).catch(only409) // prettier-ignore
          if (does === 'in' || does === 'across') {
            const from = does === 'in' ? outside[n % outside.length] : note
            if (from) await h.vault.moveNote(from, `${folderOf(agent)}/${path.basename(from)}`, n % 2 === 0).catch(only409) // prettier-ignore
          }
          if (does === 'link' && note) {
            const { body, etag } = await h.vault.readNote(outside[0] ?? 'Plans/open.md').catch(() => ({ body: '', etag: null })) // prettier-ignore
            const links = `[[${path.basename(note, '.md')}]] ![[${note}]] [[${note.replace(/\.md$/, '')}|see]]`
            await h.vault.writeNote(outside[0] ?? 'Plans/open.md', { body: `${body}${links}\n`, etag }) // prettier-ignore
          }
          if (does === 'forget' && note) await h.vault.forgetNote(note)
          if (does === 'editor' && note) {
            const to = n % 2 ? `Plans/moved ${path.basename(note)}` : `Memory/${other}/from ${path.basename(note)}` // prettier-ignore
            fs.mkdirSync(path.join(h.vaultDir, path.dirname(to)), { recursive: true })
            fs.renameSync(path.join(h.vaultDir, note), path.join(h.vaultDir, to))
            if (n % 3 === 0) await h.vault.scanNow()
          }
          if (does === 'restart') await reopen(h)
          // The agent is removed; another gets its id (R4-5c).
          if (does === 'replace') h.db.tx((sqlite) => leaveFolder(sqlite, agent, '2026-12-24T08:00:00.000Z')) // prettier-ignore
          if (does === 'write' && note) {
            const before = fs.readFileSync(path.join(h.vaultDir, note), 'utf8')
            const { etag } = await h.vault.readNote(note)
            for (const id of AGENTS)
              for (const work of [
                () => api().write(id, note, 'mine now', etag),
                () => api().write(id, `Memory//${other}/new.md`, 'mine now', null),
                () => api().append(id, note, 'mine now'),
                () => api().tag(id, note, { add: ['x'], remove: [] }),
              ])
                expect(await quiet(work)).toMatch(/^\[4\d\d,/)
            expect(fs.readFileSync(path.join(h.vaultDir, note), 'utf8')).toBe(before)
          }
          if (does === 'tag' && note)
            await h.vault.tagNote(note, { add: [`n${count}z`], remove: [] })

          // Everything that every reader can ask.
          const paths = files()
          const queries = ['fact', 'note', 'open', `q${count}z`, `n${count}z`, '#n', 'about its']
          for (const id of [...AGENTS, null]) {
            const said: string[] = []
            const get = async (url: string) => (await app.inject({ url })).body
            for (const query of queries)
              if (id) said.push(await quiet(() => api().search(id, query, 20)))
              else said.push(await get(`/api/knowledge/search?q=${encodeURIComponent(query)}`))
            for (const rel of paths) {
              const at = encodeURI(rel)
              // What it asked for itself is no answer.
              const strip = (text: string) => (may(id).has(rel.match(WORDS)?.[0] ?? '') ? text : text.replaceAll(rel, '').replaceAll(at, '')) // prettier-ignore
              if (id) said.push(strip(await quiet(() => api().read(id, rel))))
              else
                for (const rest of ['', '?download=1', '/history'])
                  said.push(strip(await get(`/api/knowledge/notes/${at}${rest}`)))
            }
            if (id) {
              said.push(await quiet(() => api().list(id, undefined)))
              said.push(await quiet(() => api().list(id, 'Memory')))
              said.push(h.db.read((sqlite) => memoryForPrompt(h.vault, sqlite, id)))
            } else said.push(await get('/api/knowledge'), await get('/api/knowledge/tree'))
            const allowed = may(id)
            const got = new Set(said.join(' ').match(WORDS))
            expect([id, does, [...got].filter((word) => !allowed.has(word))]).toEqual([id, does, []]) // prettier-ignore
            if (id) seen.own += [...got].length
            else seen.shared += [...got].length
            seen.private += [...may('builder')].filter((word) => !allowed.has(word)).length
          }
        }
      } finally {
        await app.close()
        await h.cleanup()
      }
    }),
    { numRuns: 25 },
  )
  for (const [what, n] of Object.entries(seen)) expect(n, what).toBeGreaterThan(20)
}, 180_000)

/** A name that is taken, or a memory that is full. */
function only409(error: unknown): void {
  if (!(error instanceof HttpError) || error.status !== 409) throw error
}

test('only the person moves, forgets and chooses what is read: without a paired browser each answers 401 or 403', async () => {
  const h = await memoryWorld()
  const app = Fastify()
  registerErrorHandlers(app)
  app.decorate('pairing', { isPaired: () => false } as never)
  registerKnowledgeRoutes(app, h.vault)
  registerMemoryNoteRoutes(app, h.vault)
  try {
    const { path: rel, etag } = await tell(h, 'Uses tabs')
    const at = encodeURI(rel)
    for (const [method, url, payload] of [
      ['POST', '/api/knowledge/move', { from: rel, to: 'Out.md', updateLinks: true }],
      ['PUT', `/api/knowledge/notes/${at}`, { body: 'x', etag }],
      ['DELETE', `/api/knowledge/notes/${at}`, undefined],
      ['PUT', '/api/knowledge/memory/reads', { path: rel, reads: 'needed' }],
      ['POST', '/api/knowledge/memory/forget', { path: rel }],
      ['POST', '/api/knowledge/export', { paths: [rel] }],
      ['PUT', '/api/knowledge/access', { path: rel, access: 'edit' }],
    ] as const) {
      const answer = await app.inject({
        ...{ method, url, headers: { 'x-score-client': 'web' } },
        ...(payload && { payload }),
      })
      expect([401, 403], url).toContain(answer.statusCode)
    }
    expect(fs.readFileSync(path.join(h.vaultDir, rel), 'utf8')).toContain('Uses tabs')
    // The person can't share it by a right either: only by moving it.
    await expect(h.vault.setAccess(rel, 'edit')).rejects.toMatchObject({ code: 'memory_folder' })
  } finally {
    await app.close()
    await h.cleanup()
  }
})

test('a link to a memory note says its name to nobody else, also after the note was forgotten', async () => {
  const h = await memoryWorld({ 'open.md': '' })
  const { path: rel } = await tell(h, 'Uses tabs', 'Moves house')
  const link = rel.replace(/\.md$/, '')
  const { etag } = await h.vault.readNote('open.md')
  await h.vault.writeNote('open.md', { body: `[[${link}]] and [[./${link}|see]]`, etag })
  const api = new KnowledgeAgentApi(h.vault, h.db)
  try {
    expect((await api.read('builder', 'open.md')).body).toContain('Moves house')
    expect((await api.read('reviewer', 'open.md')).body).not.toContain('house')
    await h.vault.forgetNote(rel)
    for (const id of AGENTS)
      expect((await api.read(id, 'open.md')).body).toBe('[[hidden note 1]] and [[hidden note 2]]')
  } finally {
    await h.cleanup()
  }
})
