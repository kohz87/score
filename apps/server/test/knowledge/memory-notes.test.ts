import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import {
  memoryFileLabel,
  type MemoryNoteInput,
  saveMemoryNote,
  summaryNote,
} from '../../src/knowledge/memory-notes.ts'
import { parseNote } from '../../src/knowledge/note.ts'
import { gitOut, makeVault, type Harness } from './helpers.ts'

let h: Harness
beforeEach(async () => {
  h = await makeVault()
})
afterEach(() => h.cleanup())

// 17:00 UTC on 16 October is already 17 October in GMT+8.
const NOW = Date.UTC(2026, 9, 16, 17, 0, 0)
const save = ({ agentId = 'builder', ...extra }: Partial<MemoryNoteInput> = {}) =>
  saveMemoryNote(h, agentId, summaryNote({ agentId, ...input, ...extra }))
const input = {
  roomName: 'Launch plan',
  sessionId: 'score-room-1-builder',
  summary: '## Goal\nShip it.',
  now: NOW,
}
const read = (rel: string) => fs.readFileSync(path.join(h.vaultDir, rel), 'utf8')

test('the note lands under Memory/<agent>/Chat summaries/ with the date in GMT+8 and the agent as author', async () => {
  const rel = await save()
  expect(rel).toBe('Memory/builder/Chat summaries/2026-10-17 Launch plan.md')
  const note = parseNote(read(rel))
  expect(note.frontmatter).toEqual({
    date: '2026-10-17',
    agent: 'builder',
    room: 'Launch plan',
    session: 'score-room-1-builder',
    source: 'compaction',
  })
  expect(note.body.trim()).toBe('## Goal\nShip it.')
  // RT.U2-13: nothing of it is in Git, which keeps every version for good.
  expect(gitOut(h.vaultDir, 'ls-files')).not.toContain('Memory')
  const history = await h.vault.history(rel)
  expect(history[0]?.author).toEqual({ agentId: 'builder' })
})

test('a second compaction the same day gets (2), and an existing note is never overwritten', async () => {
  const first = await save({ summary: 'first' })
  const second = await save({ summary: 'second' })
  const third = await save({ summary: 'third' })
  expect([second, third]).toEqual([
    'Memory/builder/Chat summaries/2026-10-17 Launch plan (2).md',
    'Memory/builder/Chat summaries/2026-10-17 Launch plan (3).md',
  ])
  expect(parseNote(read(first)).body.trim()).toBe('first')
  expect(parseNote(read(second)).body.trim()).toBe('second')
})

test('room names become safe file names', () => {
  expect(memoryFileLabel('a/b: c|d [x] #tag?')).toBe('a b c d x tag')
  expect(memoryFileLabel('///')).toBe('Room')
  expect(memoryFileLabel('x'.repeat(100))).toHaveLength(60)
})

test('summaries are read when they are needed, and each agent’s are in its own folder', async () => {
  const mine = await save({ roomName: 'One' })
  const theirs = await save({ roomName: 'Three', agentId: 'lead' })
  expect([mine, theirs]).toEqual([
    'Memory/builder/Chat summaries/2026-10-17 One.md',
    'Memory/lead/Chat summaries/2026-10-17 Three.md',
  ])
  const look = h.db.read((sqlite) => h.vault.memoryOf(sqlite, 'builder'))!
  expect(look.always).toBe('')
  expect(look.list.split('\n').slice(1)).toEqual(['- Chat summaries/2026-10-17 One'])
  fs.rmSync(path.join(h.vaultDir, mine))
  await h.vault.scanNow()
  expect(h.db.read((sqlite) => h.vault.memoryOf(sqlite, 'builder'))!.list).toBe('')
})
