import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { saveNoteText } from './save-note-text.ts'

afterEach(() => vi.unstubAllGlobals())

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** One note on a server that takes a text only over the etag it was read with. */
function server(note: { text: string; tag: string }) {
  const etag = () => JSON.stringify(note)
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    if ((init?.method ?? 'GET') === 'GET')
      return json({
        path: 'a.md',
        title: 'a',
        frontmatter: {},
        body: note.text,
        etag: etag(),
        mtime: '2026-01-01T00:00:00Z',
        links: [],
        backlinks: [],
        lastAuthor: 'you',
        versioned: true,
        history: 'unchanged',
        tags: [],
        access: 'edit',
      })
    const write = JSON.parse(String(init!.body)) as { body: string; etag: string }
    if (write.etag !== etag())
      return json(
        { error: { code: 'precondition_failed', message: '', details: { etag: etag() } } },
        412,
      )
    note.text = write.body
    return json({
      path: 'a.md',
      etag: etag(),
      versioned: true,
      historyUpdated: true,
      history: 'committed',
    })
  })
  return etag
}

test('a save goes over changed tags, and never over changed text (property-tested)', async () => {
  const text = fc.constantFrom('one', 'two', '')
  const tag = fc.constantFrom('x', 'y')
  await fc.assert(
    fc.asyncProperty(text, text, text, tag, tag, async (saved, now, mine, before, after) => {
      const note = { text: saved, tag: before }
      const etag = server(note)()
      Object.assign(note, { text: now, tag: after })
      const done = await saveNoteText({ path: 'a.md', body: mine, etag, saved }).then(
        () => true,
        () => false,
      )
      expect(done).toBe(now === saved)
      expect(note).toEqual({ text: done ? mine : now, tag: after })
    }),
  )
})
