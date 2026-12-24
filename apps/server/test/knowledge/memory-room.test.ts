import fs from 'node:fs'
import path from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { memoryForPrompt } from '../../src/knowledge/memory/agent-memory.ts'
import { MEMORY_ROOM, MORE_LINE, planMemory } from '../../src/knowledge/memory/plan.ts'
import { memoryFileOf } from '../../src/knowledge/memory/read-folder.ts'
import { forgetKnownSecret, registerKnownSecret } from '../../src/redact.ts'
import type { Harness } from './helpers.ts'
import { lookAt, memoryWorld, PERSON, tell, WORK } from './memory-helpers.ts'

// RT.U2-13, 3: the room of memory at its edge, and the list of the notes that are read when they are needed.

let h: Harness | undefined
afterEach(async () => {
  await h?.cleanup()
  h = undefined
})
const lines = (files: readonly { body: string }[]) => files.map(({ body }) => body)

test('the fact that doesn’t fit is refused, nothing is cut, and there is room again after something is forgotten', async () => {
  const world = (h = await memoryWorld())
  for (const letter of 'abcd') await tell(world, letter.repeat(2000))
  const before = lines(lookAt(world)!.files)
  await expect(tell(world, 'e'.repeat(1500))).rejects.toMatchObject({ code: 'memory_full' })
  await expect(tell(world, 'e'.repeat(1500), PERSON)).rejects.toMatchObject({ code: 'memory_full' })
  expect(lines(lookAt(world)!.files)).toEqual(before)
  // A note that is read when it is needed has all the room it wants, and can't come into every chat then.
  await tell(world, 'e'.repeat(1500), 'Own')
  await expect(world.vault.setReads('Memory/builder/Own.md', 'always')).rejects.toMatchObject({
    code: 'memory_full',
  })
  // The other agent has a room of its own; an emoji is one character.
  await tell(world, '😀'.repeat(2000), PERSON, 'reviewer')
  expect(lookAt(world, 'reviewer')!.used).toBeLessThan(2200)
  await world.vault.setReads(`Memory/builder/${WORK}.md`, 'needed')
  await world.vault.setReads('Memory/builder/Own.md', 'always')
  expect(lookAt(world)!.used).toBeLessThan(MEMORY_ROOM)
  await expect(tell(world, 'x'.repeat(2001))).rejects.toThrow('at most 2000')
})

test('a key that Score is given after the note was written goes to no model, and the page says why', async () => {
  const world = (h = await memoryWorld())
  const later = 'made-up-word-of-41-letters'
  await tell(world, `The door says ${later}.`)
  await tell(world, 'Uses tabs', PERSON)
  registerKnownSecret(later)
  try {
    const prompt = world.db.read((sqlite) => memoryForPrompt(world.vault, sqlite, 'builder'))
    expect(prompt).not.toContain(later)
    expect(prompt).toContain('Uses tabs')
    expect([...lookAt(world)!.leftOut]).toEqual([[`Memory/builder/${WORK}.md`, 'key']])
  } finally {
    forgetKnownSecret(later)
  }
})

test('the list: by weight, 5 first, then the newest; what is no weight counts as 3; what isn’t named is counted', () => {
  const file = (name: string, weight: unknown, at: number) =>
    memoryFileOf(
      `Memory/builder/${name}.md`,
      `---\nweight: ${JSON.stringify(weight)}\ntags: [plans]\n---\nx\n`,
      at,
    )
  const named = (list: string) => [...list.matchAll(/^- (\w+) \(#plans\)$/gm)].map((hit) => hit[1])
  const files = [file('a', 9, 1), file('b', 'high', 2), file('c', 4, 0), file('d', 2, 9)]
  expect(named(planMemory(files).list)).toEqual(['c', 'b', 'a', 'd'])
  const many = Array.from({ length: 900 }, (_, n) => file(`note${n}`, 3, n))
  const plan = planMemory(many)
  const { list } = plan
  expect(list.length).toBeLessThanOrEqual(MEMORY_ROOM + MORE_LINE)
  const others = 900 - named(list).length
  expect(list).toMatch(new RegExp(`\\n- and ${others} more: search for them, by`))
  expect([...plan.leftOut.values()]).toEqual(Array(others).fill('unlisted'))
  // Also when the notes of every chat leave no room at all (fault 11 of the second look).
  const long = memoryFileOf(
    'Memory/builder/a.md',
    `---\nread: always\n---\n${'x'.repeat(9060)}\n`,
    0,
  )
  const full = planMemory([long, file('plans', 3, 1), file('accounts', 3, 2)])
  expect(full.always).toContain('xxx')
  expect(full.list).toMatch(/\n- 2 notes: search for them, by/)
  expect(planMemory([long, file('plans', 3, 1)]).list).toMatch(/\n- 1 note: search for it, by/)
})

test('a file that is too large, not text or a link is named with its reason, and the others are read', async () => {
  const world = (h = await memoryWorld())
  await tell(world, 'Uses tabs')
  const folder = path.join(world.vaultDir, 'Memory/builder')
  fs.writeFileSync(path.join(folder, 'Large.md'), `---\nread: always\n---\n${'x'.repeat(300_000)}`)
  fs.symlinkSync('/etc/hostname', path.join(folder, 'Link.md'))
  const look = lookAt(world)!
  expect(look.always).toContain('Uses tabs')
  expect(look.leftOut.get('Memory/builder/Large.md')).toBe('large')
  expect(look.files.map(({ name }) => name)).not.toContain('Link')
})
