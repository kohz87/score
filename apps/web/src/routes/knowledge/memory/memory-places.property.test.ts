import type { AgentSummary, KnowledgeTree } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { folderOf } from '../knowledge-paths.ts'
import {
  crossing,
  crossingAhead,
  isMemory,
  memoryTakes,
  movePlaces,
  readerOf,
} from './memory-places.ts'

// RT.U2-13: who sees a note is said before it moves, and never wrongly.

const agents = [
  { id: 'builder', name: 'Mason' },
  { id: 'lead', name: 'lead' },
] as AgentSummary[]
const tree = {
  folders: [
    'Guides',
    'Memory',
    'Memory/Childhood',
    'Memory/builder',
    'Memory/builder/Chat summaries',
    'Memory/old',
  ],
  notes: [],
  documents: [],
  memory: [
    { path: 'Memory/builder', agentId: 'builder', left: false },
    { path: 'Memory/lead', agentId: 'lead', left: false },
    { path: 'Memory/old', agentId: 'builder', left: true },
  ],
} as KnowledgeTree

const anyCase = (text: string) =>
  fc
    .array(fc.boolean(), { minLength: text.length, maxLength: text.length })
    .map((up) => [...text].map((c, i) => (up[i] ? c.toUpperCase() : c)).join(''))
/** A place and who sees it: `all`, one agent, or only the person. */
const place = fc.oneof(
  // Also what the person put into Memory: a folder is an agent's only when Score gave it to one.
  fc
    .constantFrom(
      'a.md',
      'Guides/a.md',
      'Memories/builder/a.md',
      'Memory/a.md',
      'Memory/Childhood/a.md',
    )
    .map((path) => ({
      path,
      seen: 'all',
    })),
  fc
    .tuple(anyCase('memory/builder'), fc.constantFrom('', '/Chat summaries'))
    .map(([folder, inside]) => ({ path: `${folder}${inside}/a.md`, seen: 'builder' })),
  anyCase('memory/lead').map((folder) => ({ path: `${folder}/a.md`, seen: 'lead' })),
  anyCase('memory/old').map((folder) => ({ path: `${folder}/a.md`, seen: 'person' })),
)

test('a move is asked about exactly when other people see the note after it (property-tested)', () => {
  fc.assert(
    fc.property(place, place, (from, to) => {
      const change = crossing(tree, agents, from.path, to.path)
      expect(change === null).toBe(from.seen === to.seen)
      if (change === null) return
      const words = crossingAhead(change)
      if (to.seen === 'all') expect(words).toMatch(/^Agents can read/)
      else if (to.seen === 'person') expect(words).toMatch(/^Only you will/)
      else expect(words).toContain(`Only you and ${to.seen === 'builder' ? 'Mason' : 'lead'} will`)
    }),
  )
})

test('nobody is named as the reader of a note but the agent whose folder it is (property-tested)', () => {
  fc.assert(
    fc.property(place, ({ path, seen }) => {
      expect(isMemory(tree, path)).toBe(seen !== 'all')
      expect(readerOf(tree, agents, path)?.agentId ?? null).toBe(
        seen === 'all' || seen === 'person' ? null : seen,
      )
    }),
  )
})

test('Memory takes notes only, into the folder of an agent that is there, and gives no folder away', () => {
  const into = (kind: 'folder' | 'note' | 'document', folder: string, path = 'Guides/x') =>
    memoryTakes(tree, { path, kind }, folder)
  expect(into('note', 'Memory/builder')).toBe(true)
  expect(into('note', 'Memory')).toBe(true)
  expect(into('document', 'Memory/Childhood')).toBe(true)
  expect(into('folder', 'Guides', 'Memory/Childhood')).toBe(true)
  expect(into('folder', 'Guides', 'Memory')).toBe(false)
  expect(into('note', 'Memory/old')).toBe(false)
  expect(into('document', 'Memory/builder')).toBe(false)
  expect(into('folder', 'Memory/builder')).toBe(false)
  expect(into('folder', 'Guides', 'Memory/builder')).toBe(false)
  expect(into('folder', 'Guides', 'Decisions')).toBe(true)
  expect(into('note', 'Guides', 'Memory/builder/a.md')).toBe(true)
})

test('the Folder property offers the agents by name, for notes only, and always the folder it is in', () => {
  expect(movePlaces(tree, agents, 'Guides', true).map(({ label }) => label)).toEqual([
    'Guides',
    'Memory / Childhood',
    'Memory / Mason',
    'Memory / lead',
  ])
  expect(movePlaces(tree, agents, 'Guides', false).map(({ label }) => label)).toEqual([
    'Guides',
    'Memory / Childhood',
  ])
  const now = folderOf('Memory/builder/Chat summaries/x.md')
  expect(movePlaces(tree, agents, now, true).at(-1)).toEqual({
    path: now,
    label: 'Memory / Mason / Chat summaries',
  })
})
