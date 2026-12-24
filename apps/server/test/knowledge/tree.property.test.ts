import fs from 'node:fs'
import path from 'node:path'
import fc from 'fast-check'
import { afterEach, expect, test } from 'vitest'
import { HttpError } from '../../src/errors.ts'
import { KnowledgeAgentApi } from '../../src/knowledge/agent-api.ts'
import { parseNote } from '../../src/knowledge/note.ts'
import { makeVault, type Harness } from './helpers.ts'

// RT.U2-12: whatever people and agents do to the tree in whatever order, no note is lost, links lead where they led,
// and the frontmatter of a note keeps everything but the tags somebody changed.

let h: Harness | undefined
afterEach(async () => {
  await h?.cleanup()
  h = undefined
})

const FILES: Record<string, string> = {
  'README.md': note(0, '[[plan]] and [[Guides/design|the design]]'),
  'Guides/design.md': note(1, '[[README]] [[plan#Next]]'),
  'Guides/Deep/plan.md': note(2, '[[design]]'),
  'Projects/notes.md': note(3, '[[Guides/Deep/plan]] [[Projects/notes]]'),
  'Projects/Old/design 2.md': note(4, '[[notes]] `[[plan]]`'),
  'Inbox/loose.md': note(5, 'no link'),
}
/** Where the links of each note lead, by the number in the note. */
const LEADS: Record<number, number[]> = { 0: [2, 1], 1: [0, 2], 2: [1], 3: [2, 3], 4: [3], 5: [] }

function note(id: number, text: string): string {
  return `---\nzeta: ${id} # keep\ntags: [start, n${id}]\nalpha:\n  - deep: {b: 1, a: 2}\n---\n# Note ${id}\n\nid-${id} ${text}\n`
}

const folder = fc.constantFrom('Guides', 'Guides/Deep', 'Projects', 'Projects/Old', 'Inbox', 'New')
const name = fc.constantFrom('design', 'plan', 'notes', 'README', 'x y')
const tag = fc.constantFrom('design', 'start', '設計', 'a/b')
const by = fc.constantFrom('you' as const, 'builder' as const)
const step = fc.oneof(
  fc.record({ do: fc.constant('move' as const), at: fc.nat(), folder: fc.option(folder) }),
  fc.record({ do: fc.constant('rename' as const), at: fc.nat(), name }),
  fc.record({ do: fc.constant('moveFolder' as const), from: folder, to: folder, name }),
  fc.record({ do: fc.constant('deleteFolder' as const), folder }),
  fc.record({ do: fc.constant('newFolder' as const), folder }),
  fc.record({ do: fc.constant('tag' as const), at: fc.nat(), add: tag, remove: tag, by }),
  fc.record({ do: fc.constant('write' as const), at: fc.nat(), by }),
)
type Step = typeof step extends fc.Arbitrary<infer T> ? T : never

function readAll(root: string): Map<number, { path: string; raw: string }> {
  const found = new Map<number, { path: string; raw: string }>()
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      if (entry.name === '.git') continue
      const rel = dir === '' ? entry.name : `${dir}/${entry.name}`
      if (entry.isDirectory()) walk(rel)
      else {
        const raw = fs.readFileSync(path.join(root, rel), 'utf8')
        const id = Number(/^id-(\d+)/m.exec(raw)![1])
        expect(found.has(id), `note ${id} twice`).toBe(false)
        found.set(id, { path: rel, raw })
      }
    }
  }
  walk('')
  return found
}

const paths = (vaultDir: string) => [...readAll(vaultDir).values()].map((one) => one.path).sort()

async function perform(h: Harness, api: KnowledgeAgentApi, one: Step): Promise<void> {
  const all = paths(h.vaultDir)
  const at = 'at' in one ? all[one.at % all.length]! : ''
  switch (one.do) {
    case 'move':
      return void (await h.vault.moveNote(
        at,
        one.folder ? `${one.folder}/${path.basename(at)}` : path.basename(at),
        true,
      ))
    case 'rename':
      return void (await h.vault.moveNote(at, path.join(path.dirname(at), `${one.name}.md`), true))
    case 'moveFolder':
      return void (await h.vault.moveFolder(one.from, `${one.to}/${one.name}`, true))
    case 'deleteFolder':
      return void (await h.vault.folderToInbox(one.folder))
    case 'newFolder':
      return void (await h.vault.createFolder(one.folder))
    case 'tag': {
      const change = { add: [one.add], remove: [one.remove].filter((tag) => tag !== one.add) }
      const done =
        one.by === 'you' ? await h.vault.tagNote(at, change) : await api.tag(one.by, at, change)
      expect(done.tags).toContain(one.add)
      return
    }
    case 'write': {
      const now = await h.vault.readNote(at)
      const body = `${now.body}more\n`
      if (one.by === 'you') await h.vault.writeNote(at, { body, etag: now.etag })
      else await api.write(one.by, at, body, now.etag)
    }
  }
}

test('no note is lost, links lead where they led, and the frontmatter is kept, in any order', async () => {
  let refused = 0
  let done = 0
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 7 }), async (steps) => {
      h = await makeVault({ files: FILES })
      const api = new KnowledgeAgentApi(h.vault, h.db)
      try {
        for (const one of steps) {
          try {
            await perform(h, api, one)
            done += 1
          } catch (error) {
            // A name that is taken, a folder that isn't there, a folder into itself: nothing happens then.
            if (!(error instanceof HttpError) || error.status >= 500) throw error
            refused += 1
          }
          const all = readAll(h.vaultDir)
          expect([...all.keys()].sort()).toEqual([0, 1, 2, 3, 4, 5])
          const tree = await h.vault.tree()
          expect(tree.notes.map((item) => item.path).sort()).toEqual(paths(h.vaultDir))
          for (const [id, { path: rel, raw }] of all) {
            const read = await h.vault.readNote(rel)
            expect(
              read.links.map((link) => link.path),
              `links of note ${id} at ${rel}: ${read.links.map((link) => link.target).join()}`,
            ).toEqual([...new Set(LEADS[id])].map((to) => all.get(to)!.path))
            expect(raw).toContain(`zeta: ${id} # keep\n`)
            expect(raw).toContain('alpha:\n  - deep: {b: 1, a: 2}\n')
            const { zeta, alpha } = parseNote(raw).frontmatter
            expect({ zeta, alpha }).toEqual({ zeta: id, alpha: [{ deep: { b: 1, a: 2 } }] })
            expect(read.tags).toContain(`n${id}`)
            expect(tree.notes.find((item) => item.path === rel)!.tags).toEqual(read.tags)
          }
        }
      } finally {
        await h.cleanup()
        h = undefined
      }
    }),
    { numRuns: 25 },
  )
  expect(done).toBeGreaterThan(refused / 2)
}, 120_000)
