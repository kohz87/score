import {
  AppMemorySchema,
  AppNoteSchema,
  AppNoteSearchSchema,
  AppNotesDeletedSchema,
  AppNotesSchema,
  AppNoteVersionSchema,
  AppNoteVersionsSchema,
} from '@score/contract'
import fc from 'fast-check'
import { randomUUID } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { expect, test } from 'vitest'
import type { z } from 'zod'
import { gitOut, makeVault } from '../knowledge/helpers.ts'
import { rowsOf } from '../score/join-helpers.ts'
import { addWorker } from '../score/tools-join-helpers.ts'
import { ODD, filesIn, withNotes } from './note-helpers.ts'

// What holds for every request of Knowledge from a phone, whatever it asks and in whatever order (decision 238).

/** A shape that allows no field beside its own, at any depth. */
function strictly(schema: z.ZodType, value: unknown, place = ''): void {
  const def = schema.def as unknown as Record<string, unknown> & { type: string }
  if (def.type === 'nullable' || def.type === 'optional') {
    if (value !== null && value !== undefined) strictly(def['innerType'] as z.ZodType, value, place)
  } else if (def.type === 'array') {
    for (const [n, one] of (value as unknown[]).entries())
      strictly(def['element'] as z.ZodType, one, `${place}[${n}]`)
  } else if (def.type === 'object') {
    const shape = def['shape'] as Record<string, z.ZodType>
    const own = value as Record<string, unknown>
    expect(Object.keys(own).filter((name) => !(name in shape)), place).toEqual([]) // prettier-ignore
    for (const [name, one] of Object.entries(shape)) strictly(one, own[name], `${place}.${name}`)
  }
}

test('no field outside the shape leaves', async () => {
  const { score, phone, put, open } = await withNotes()
  const { id } = await addWorker(score)
  await score.api('POST', `/api/agents/${id}/memory-folder/facts`, { text: 'Mails are short' })
  for (const [n, { raw }] of ODD.entries()) put(`Odd/${n}.md`, raw)
  const { etag } = await open('Welcome.md')
  await phone.good('POST', '/notes/save', { path: 'Welcome.md', etag, changes: [{ from: 0, to: 0, insert: 'x' }] }) // prettier-ignore
  await phone.good('POST', '/notes/delete', { key: randomUUID(), path: 'Glossary.md', etag: (await open('Glossary.md')).etag }) // prettier-ignore
  const { items } = await phone.good('GET', '/notes/versions?path=Welcome.md')
  const asks: [z.ZodType, string][] = [
    [AppNotesSchema, '/notes'],
    ...ODD.map((_, n): [z.ZodType, string] => [AppNoteSchema, `/notes/one?path=Odd/${n}.md`]),
    [AppNoteSchema, '/notes/one?path=Projects/Roadmap.md'],
    [AppNoteSearchSchema, '/notes/search?q=the'],
    [AppNotesDeletedSchema, '/notes/deleted'],
    [AppNoteVersionsSchema, '/notes/versions?path=Welcome.md'],
    [AppNoteVersionSchema, `/notes/version?path=Welcome.md&commit=${items[0].commit}`],
    [AppMemorySchema, `/memory/${id}`],
    [AppMemorySchema, '/memory/lead'],
  ]
  for (const [schema, path] of asks) {
    const answer = await phone.good('GET', path)
    expect(schema.safeParse(answer).success, path).toBe(true)
    strictly(schema, answer, path)
  }
  // The test itself sees one more field.
  expect(() => strictly(AppNoteVersionSchema, { text: '', path: 'x' })).toThrow()
}, 60_000)

test('no request of the phone gives a text to more agents than before', async () => {
  const { score, phone, open, root } = await withNotes()
  const names = ['A.md', 'B.md', 'Sub/C.md', 'Sub/D.md']
  const RIGHTS = ['none', 'read', 'edit'] as const
  /** By what a note says of itself, wherever it stands: who may read it. */
  const rightOf = async (path: string) =>
    (await score.api<{ access: string }>('GET', `/api/knowledge/notes/${path.split('/').map(encodeURIComponent).join('/')}`)).access // prettier-ignore
  const act = fc.record({
    way: fc.constantFrom('move', 'delete', 'replace', 'restore', 'tag', 'new', 'copy', 'change'),
    which: fc.nat(3),
    to: fc.nat(5),
  })
  /** The oldest version, whichever note it was of. */
  const first = async (path: string) =>
    (await phone.good('GET', `/notes/versions?path=${encodeURIComponent(path)}`)).items.at(-1).commit // prettier-ignore
  let round = 0
  await fc.assert(
    fc.asyncProperty(fc.array(fc.constantFrom(...RIGHTS), { minLength: 4, maxLength: 4 }), fc.array(act, { minLength: 1, maxLength: 6 }), async (rights, all) => {
      round += 1
      const folder = `R${round}`
      const at = names.map((name) => `${folder}/${name}`)
      for (const [n, path] of at.entries()) {
        // Each text says itself how it may be read; no request opens one on purpose.
        await score.api('PUT', `/api/knowledge/notes/${path}`, { body: `note ${n} ${rights[n]!}\n`, etag: null }) // prettier-ignore
        await score.api('PUT', '/api/knowledge/access', { path, access: rights[n] })
      }
      const others = () => rowsOf(score, "SELECT path, access FROM knowledge_rights WHERE path NOT LIKE ? ORDER BY path", `${folder}/%`) // prettier-ignore
      const before = others()
      for (const { way, which, to } of all) {
        const path = at[which]!
        const { etag } = await open(path)
        const sent = { key: randomUUID(), path, etag }
        if (way === 'move') {
          const { status } = await phone.ask('POST', '/notes/move', { ...sent, to: `${folder}/New ${to}.md` }) // prettier-ignore
          if (status === 200) at[which] = `${folder}/New ${to}.md`
        } else if (way === 'delete') {
          const { commit } = await phone.good('POST', '/notes/delete', sent)
          await phone.good('POST', '/notes/bring-back', { key: randomUUID(), path, commit })
        } else if (way === 'replace') {
          // Another note at its place meanwhile, which goes again; or stays, and the old text comes back to it.
          const { commit } = await phone.good('POST', '/notes/delete', sent)
          const title = path.slice(path.lastIndexOf('/') + 1, -3)
          const at = path.slice(0, path.lastIndexOf('/'))
          const { id } = await phone.good('POST', '/notes', { key: randomUUID(), folder: at, title, text: 'new' }) // prettier-ignore
          expect(id).toBe(path)
          const next = { key: randomUUID(), path, etag: (await open(path)).etag }
          if (to % 2 === 0) {
            await phone.good('POST', '/notes/delete', next)
            await phone.good('POST', '/notes/bring-back', { key: randomUUID(), path, commit })
          } else await phone.good('POST', '/notes/restore', { ...next, commit: await first(path) })
        } else if (way === 'copy') {
          const { text } = await open(path)
          await phone.good('POST', '/notes', { key: randomUUID(), folder, title: 'Copy', text, from: path }) // prettier-ignore
        } else if (way === 'restore') {
          await phone.good('POST', '/notes/restore', { ...sent, commit: await first(path) })
        } else if (way === 'tag') await phone.good('POST', '/notes/tag', { path, add: [`t${to}`] })
        else if (way === 'new') await phone.good('POST', '/notes', { key: randomUUID(), folder, title: 'A', text: 'new' }) // prettier-ignore
        else await phone.ask('PUT', '/notes/access', { path, access: 'edit' })
        for (const [path, text] of Object.entries(filesIn(join(root, folder)))) {
          const wanted = RIGHTS.findIndex((right) => text.includes(right))
          if (wanted === -1) continue
          const now = RIGHTS.indexOf((await rightOf(`${folder}/${path}`)) as 'none')
          expect(now, `${way} ${path}`).toBeLessThanOrEqual(wanted)
        }
      }
      expect(others()).toEqual(before)
    }), // prettier-ignore
    { numRuns: 8 },
  )
  expect(Object.keys(filesIn(root)).length).toBeGreaterThan(8)
}, 120_000)

test('a phone removed in between writes nothing', async () => {
  const { score, phone, open, root } = await withNotes()
  const { sqlite } = score.server.db
  const row = sqlite.prepare('SELECT * FROM phones').get()!
  const names = Object.keys(row)
  const seen = { refused: 0, done: 0 }
  // The walk (app-walk.test.ts) removes it at every step of the database; here it is any moment of the clock.
  await fc.assert(
    fc.asyncProperty(fc.constantFrom('save', 'new', 'tag', 'move', 'delete'), fc.nat(60), async (way, after) => {
      const title = `Note ${randomUUID()}`
      const { id: path } = await phone.good('POST', '/notes', { key: randomUUID(), folder: '', title, text: 'x' }) // prettier-ignore
      const sent = { key: randomUUID(), path, etag: (await open(path)).etag }
      const before = filesIn(root)
      const asks = {
        save: ['/notes/save', { path, etag: sent.etag, changes: [{ from: 0, to: 0, insert: 'y' }] }],
        new: ['/notes', { key: sent.key, folder: '', title: `${title} b`, text: 'z' }],
        tag: ['/notes/tag', { path, add: ['late'] }],
        move: ['/notes/move', { ...sent, to: `Moved/${title}.md` }],
        delete: ['/notes/delete', sent],
      } as const
      // Before it is let in the door hangs up; later it hears 401.
      const answer = phone.ask('POST', asks[way][0], asks[way][1]).catch(() => ({ status: 401 }))
      await wait(after)
      sqlite.exec('DELETE FROM phones')
      const { status } = await answer
      const then = filesIn(root)
      if (status === 401) {
        seen.refused += 1
        expect(then).toEqual(before)
      } else {
        seen.done += 1
        expect(status).toBe(200)
        expect(then).not.toEqual(before)
      }
      await wait(20)
      expect(filesIn(root)).toEqual(then)
      sqlite.prepare(`INSERT INTO phones (${names.join()}) VALUES (${names.map(() => '?').join()})`).run(...Object.values(row)) // prettier-ignore
    }), // prettier-ignore
    { numRuns: 40 },
  )
  expect(seen.refused).toBeGreaterThan(0)
  expect(seen.done).toBeGreaterThan(0)
}, 120_000)

test('deleted only when Git has this text', async () => {
  const h = await makeVault({ files: { 'Seed.md': 'seed\n' } })
  try {
    let n = 0
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...ODD.map(({ raw }) => raw)),
        fc.constantFrom('kept', 'ignored', 'skipped', 'renormalised', 'no git'),
        async (raw, way) => {
          const path = `${way === 'ignored' ? 'Loose' : 'Kept'}/${(n += 1)}.md`
          writeFileSync(join(h.vaultDir, '.gitignore'), 'Loose/\n')
          // Git keeps another text than the file has.
          writeFileSync(join(h.vaultDir, '.gitattributes'), way === 'renormalised' ? '*.md text eol=lf\n' : '') // prettier-ignore
          await h.vault.writeNote(path, { body: raw, etag: null })
          if (way === 'skipped') {
            gitOut(h.vaultDir, 'update-index', '--assume-unchanged', path)
            writeFileSync(join(h.vaultDir, path), `${raw} and more`)
          }
          h.vault.git.available = way !== 'no git'
          const { etag, raw: now } = await h.vault.noteFile(path)
          const commit = await h.vault
            .deleteNote(path, 'you', { etag, mustBeKept: true })
            .catch((error: unknown) => {
              expect(error).toMatchObject({ code: 'no_version' })
              return null
            })
          h.vault.git.available = true
          expect(existsSync(join(h.vaultDir, path)), way).toBe(commit === null)
          if (way === 'kept') expect(commit).not.toBeNull()
          if (way === 'ignored' || way === 'skipped' || way === 'no git') expect(commit).toBeNull()
          if (commit === null) return
          expect(gitOut(h.vaultDir, 'show', `${commit}:${path}`)).toBe(now)
          await h.vault.bringBack(path, commit, 'you', {})
          expect((await h.vault.noteFile(path)).raw).toBe(now)
        },
      ),
      { numRuns: 60 },
    )
  } finally {
    await h.cleanup()
  }
}, 120_000)
