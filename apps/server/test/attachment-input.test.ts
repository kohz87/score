import fc from 'fast-check'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs' // prettier-ignore
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import {
  INLINE_FILE_BYTES,
  INLINE_MESSAGE_BYTES,
  attachmentNote,
  pictureName,
  safeFileName,
  toldAnew,
  type AttachedDocument,
  type AttachmentWorkspace,
} from '../src/domain/attachment-input.ts'
import { defaultRootPolicy, WorkspaceError } from '../src/workspace/policy.ts'
import { Workspace } from '../src/workspace/workspace.ts'

const doc = (name: string, contentType: string, bytes: Buffer): AttachedDocument => ({
  mediaId: `id-${name}`,
  name,
  contentType,
  size: bytes.length,
  load: () => bytes,
})
function memoryWorkspace() {
  const files = new Map<string, Buffer>()
  const workspace: AttachmentWorkspace = {
    async create(path) {
      if (path.includes('exists')) throw new WorkspaceError(409, 'exists', 'exists')
    },
    async upload(path, bytes) {
      if (files.has(path)) throw new WorkspaceError(409, 'exists', 'exists')
      files.set(path, bytes)
    },
    async remove() {},
    isInRepository: async () => false,
    async read(path) {
      const bytes = files.get(path)
      return bytes ? { kind: 'download', bytes } : { kind: 'missing' }
    },
  }
  return { files, workspace }
}
const run = (documents: AttachedDocument[], workspace: () => Promise<AttachmentWorkspace>) =>
  attachmentNote({ agentId: 'builder', documents, references: [], day: '2026-10-09', workspace })

test('file names lose directories, control characters and leading dots', () => {
  expect(safeFileName('../../etc/passwd')).toBe('passwd')
  expect(safeFileName('C:\\temp\\a.pdf')).toBe('a.pdf')
  expect(safeFileName('..hidden\u0000.pdf')).toBe('hidden.pdf')
  expect(safeFileName('a<b>|c?.pdf')).toBe('a_b__c_.pdf')
  expect(safeFileName('   ')).toBe('file')
  expect(safeFileName('x'.repeat(300)).length).toBe(100)
  expect(safeFileName('Übersicht Q3.xlsx')).toBe('Übersicht Q3.xlsx')
})

test('text is fenced, longer fences protect content that has fences, and secrets are redacted', async () => {
  const { note } = await run(
    [doc('a.md', 'text/markdown', Buffer.from('```js\nlet token = "sk-abcdefghijklmnop"\n```'))],
    async () => memoryWorkspace().workspace,
  )
  expect(note).toContain('Attached file: a.md (text/markdown, 43 B)\n````markdown\n')
  expect(note).toContain('\n````')
  expect(note).not.toContain('sk-abcdefghijklmnop')
})

test('one file is cut at 64 KB and a message at 200 KB, with a note, on character boundaries', async () => {
  const big = Buffer.from('é'.repeat(INLINE_FILE_BYTES))
  const one = await run(
    [doc('big.txt', 'text/plain', big)],
    async () => memoryWorkspace().workspace,
  )
  expect(one.note).toContain('(truncated: only the first 64 KB are shown)')
  expect(one.note).not.toContain('\uFFFD')
  const files = Array.from({ length: 5 }, (_, i) =>
    doc(`f${i}.txt`, 'text/plain', Buffer.from('x'.repeat(INLINE_FILE_BYTES - 1))),
  )
  const many = await run(files, async () => memoryWorkspace().workspace)
  expect(Buffer.byteLength(many.note)).toBeLessThan(INLINE_MESSAGE_BYTES + 2048)
  expect(many.note).toContain('f3.txt')
  expect(many.note).toMatch(/f4\.txt[^]*not included/)
})

test('binary documents are saved under attachments/<day>/ and reuse identical bytes', async () => {
  const { files, workspace } = memoryWorkspace()
  const bytes = Buffer.from('%PDF-1.7 one')
  const first = await run([doc('r.pdf', 'application/pdf', bytes)], async () => workspace)
  expect(first.note).toBe('\n\nAttached: attachments/2026-10-09/r.pdf')
  expect(first.saved).toEqual([{ mediaId: 'id-r.pdf', path: 'attachments/2026-10-09/r.pdf' }])
  const same = await run([doc('r.pdf', 'application/pdf', bytes)], async () => workspace)
  expect(same.note).toContain('attachments/2026-10-09/r.pdf')
  const other = await run(
    [doc('r.pdf', 'application/pdf', Buffer.from('%PDF-1.7 two'))],
    async () => workspace,
  )
  expect(other.note).toContain('attachments/2026-10-09/r-2.pdf')
  expect([...files.keys()].sort()).toEqual([
    'attachments/2026-10-09/r-2.pdf',
    'attachments/2026-10-09/r.pdf',
  ])
})

test('NEW RF-9: when the list for Git can’t be written, no file is saved and the new folder goes again', async () => {
  const { files, workspace } = memoryWorkspace()
  const removed: string[] = []
  const { saved, notices } = await run(
    [doc('r.pdf', 'application/pdf', Buffer.from('%PDF-'))],
    async () => ({
      ...workspace,
      isInRepository: async () => true,
      remove: async (path) => void removed.push(path),
      upload: async (path, bytes) => {
        if (path.endsWith('.gitignore')) throw new Error('The disk is full')
        return workspace.upload(path, bytes)
      },
    }),
  )
  expect(saved).toEqual([])
  expect(notices[0]).toContain('The disk is full')
  expect(files.size).toBe(0)
  expect(removed).toEqual(['attachments/2026-10-09'])
})

test('an unavailable workspace, or a refused write, sends only the name and a notice', async () => {
  const down = await run([doc('r.pdf', 'application/pdf', Buffer.from('%PDF-'))], async () => {
    throw new Error('No working folder is set for this agent')
  })
  expect(down.note).toBe('\n\nAttached (could not be saved to your workspace): r.pdf')
  expect(down.notices).toEqual([
    'r.pdf was not saved for @builder: No working folder is set for this agent',
  ])
  const refused = await run([doc('r.pdf', 'application/pdf', Buffer.from('%PDF-'))], async () => ({
    ...memoryWorkspace().workspace,
    upload: async () => {
      throw new WorkspaceError(403, 'blocked', 'That path is not available')
    },
  }))
  expect(refused.notices[0]).toContain('That path is not available')
})

const shot = (text: string, name = 'image.png'): AttachedDocument => ({
  ...doc(name, 'image/png', Buffer.from(text)),
  mediaId: text,
  picture: true,
})

test('AP-4: a day holds any number of pictures of one name; the same one again is the same file', async () => {
  const { files, workspace } = memoryWorkspace()
  const save = async (n: number) => (await run([shot(`s${n}`)], async () => workspace)).saved[0]!
  const first: string[] = []
  for (let n = 0; n < 200; n++) first.push((await save(n)).path)
  expect(new Set(first).size).toBe(200)
  for (let n = 0; n < 200; n++) expect((await save(n)).path).toBe(first[n])
  expect(files.size).toBe(200)
})

test('AP-4: a name is cut by bytes, never in a sign, and keeps its ending, with room for what is added', () => {
  const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' })
  const split = (text: string) => [...segmenter.segment(text)].map(({ segment }) => segment)
  const sign = fc.constantFrom('a', 'ü', '図', '\u{20BB7}', '각', ' ')
  fc.assert(
    fc.property(fc.array(sign, { minLength: 1, maxLength: 300 }), (made) => {
      const stem = `x${made.join('')}x`
      for (const name of [
        safeFileName(`${stem}.docx`),
        pictureName(`${stem}.jpeg`, 'image/png', 1),
      ]) {
        expect(Buffer.byteLength(name)).toBeLessThanOrEqual(255 - 33)
        expect(name).toMatch(/\.(?:docx|png)$/)
        const kept = split(name.replace(/\.[a-z]+$/, ''))
        expect(kept).toEqual(split(stem).slice(0, kept.length))
      }
    }),
  )
  expect(safeFileName(`${'図'.repeat(200)}.pdf`)).toBe(`${'図'.repeat(58)}.pdf`)
})

test('AP-i2: whatever links lie in the way, nothing outside the folder is written', async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'score-links-')))
  const met = { saved: 0, missed: 0 }
  let n = 0
  try {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('', 'attachments', 'attachments/2026-10-09'),
        fc.subarray(['image.png', 'image-2.png', '.gitignore']),
        fc.boolean(),
        async (dirLink, fileLinks, exists) => {
          const [folder, outside] = [join(base, `f${++n}`), join(base, `o${n}`)]
          const day = join(folder, 'attachments', '2026-10-09')
          mkdirSync(folder)
          mkdirSync(outside)
          writeFileSync(join(outside, 'there'), 'theirs')
          if (dirLink) {
            mkdirSync(join(folder, dirLink, '..'), { recursive: true })
            symlinkSync(outside, join(folder, dirLink))
          } else if (fileLinks.length > 0) {
            mkdirSync(day, { recursive: true })
            for (const name of fileLinks)
              symlinkSync(join(outside, exists ? 'there' : 'new'), join(day, name))
          }
          const made = await run([shot('mine')], () => Workspace.open(folder, defaultRootPolicy()))
          expect(readdirSync(outside)).toEqual(['there'])
          expect(readFileSync(join(outside, 'there'), 'utf8')).toBe('theirs')
          expect(made.saved.length + made.missed.length).toBe(1)
          for (const { path } of made.saved)
            expect(realpathSync(join(folder, path))).toBe(join(folder, path))
          met[made.saved.length > 0 ? 'saved' : 'missed']++
        },
      ),
      { numRuns: 60 },
    )
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
  expect(met.saved).toBeGreaterThan(0)
  expect(met.missed).toBeGreaterThan(0)
})

test('AP-6: what was told is told the same again when nothing changed, and else anew where it stood', async () => {
  const file = fc.record({ picture: fc.boolean(), lost: fc.boolean() })
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.array(file, { maxLength: 3 }), { maxLength: 3 }),
      async (messages) => {
        const { workspace } = memoryWorkspace()
        const files: Parameters<typeof toldAnew>[1][number][] = []
        const inputs: string[] = []
        for (const [at, message] of messages.entries()) {
          const documents = message.map(({ picture, lost }) => {
            const name = `${files.length + 1}.${picture ? 'png' : 'pdf'}`
            files.push({ picture, name, path: lost ? null : `attachments/2026-10-09/${name}` })
            const made = picture ? shot(name, name) : doc(name, 'application/pdf', Buffer.from(name)) // prettier-ignore
            const load = () => {
              if (lost) throw new Error('gone')
              return made.load()
            }
            return { ...made, load }
          })
          inputs.push(`Message ${at}${(await run(documents, async () => workspace)).note}`)
        }
        const text = `${inputs.join('\n\n')}\nAnd more.`
        expect(toldAnew(text, files)).toBe(text)
        const moved = files.map((one) => ({ ...one, path: `/new/attachments/2026-10-10/${one.name}` })) // prettier-ignore
        const anew = toldAnew(text, moved)
        expect(anew.match(/^Attached.*$/gm) ?? []).toEqual(
          moved.map(({ picture, path }) => `Attached${picture ? ' picture' : ''}: ${path}`),
        )
        expect(anew).not.toContain('Don’t guess')
        expect(toldAnew(anew, files)).toBe(text)
      },
    ),
  )
})
