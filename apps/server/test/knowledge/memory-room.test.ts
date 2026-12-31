import fs from 'node:fs'
import path from 'node:path'
import fc from 'fast-check'
import { afterEach, expect, test } from 'vitest'
import { memoryForPrompt } from '../../src/knowledge/memory/agent-memory.ts'
import { hashOfFact } from '../../src/knowledge/memory/lines.ts'
import { addVersion, isPersonsLine, linesOfAgents } from '../../src/knowledge/memory/versions.ts'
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

const AGENT = { agentId: 'builder' }
test('agents fill two thirds at most, and the person always has the rest', async () => {
  const world = (h = await memoryWorld())
  await tell(world, 'The person wrote this')
  for (const letter of 'abc') await tell(world, letter.repeat(1900), WORK, 'builder', AGENT)
  await expect(tell(world, 'd'.repeat(1900), WORK, 'builder', AGENT)).rejects.toThrow('two thirds')
  await expect(tell(world, 'd'.repeat(1900), PERSON, 'builder', AGENT)).rejects.toThrow('two thirds') // prettier-ignore
  await tell(world, 'p'.repeat(2000), PERSON)
  await tell(world, 'd'.repeat(1900), 'Own', 'builder', AGENT)
  // One of its lines goes: there is room again.
  const look = lookAt(world)!
  const hash = world.vault.memoryFact(look, WORK, 'a'.repeat(1900))!
  await world.vault.agentForgets(`Memory/builder/${WORK}.md`, hash, AGENT, () => {})
  await tell(world, 'd'.repeat(1800), WORK, 'builder', AGENT)
})

test('what the person wrote stands in the prompt whatever agents wrote before, in the note or beside it', () => {
  const note = (name: string, person: string[], agent: string[]) => ({
    ...memoryFileOf(`Memory/builder/${name}.md`, `---\nread: always\n---\n${[...agent, ...person].map((one) => `- ${one}\n`).join('')}`, 0), // prettier-ignore
    agents: new Set(agent.map(hashOfFact)),
  })
  const line = (n: number) => fc.integer({ min: 1, max: 1500 }).map((size) => `${n} ${'x'.repeat(size)}`)
  const lines = (from: number) => fc.tuple(line(from), line(from + 1), line(from + 2)).chain((all) => fc.subarray(all))
  const noteArb = (n: number) => fc.record({ name: fc.constantFrom('a', 'm', 'z').map((one) => one + n), person: lines(n * 10), agent: lines(n * 10 + 5) })
  fc.assert(
    fc.property(noteArb(1), noteArb(2), noteArb(3), (...notes) => {
      const persons = notes.flatMap(({ person }) => person)
      fc.pre(persons.join('').length + 600 < MEMORY_ROOM)
      const plan = planMemory(notes.map(({ name, person, agent }) => note(name, person, agent)))
      for (const one of persons) expect(plan.always).toContain(one)
      expect(plan.used).toBeLessThanOrEqual(MEMORY_ROOM)
      expect(Array.from(plan.always)).toHaveLength(plan.used)
      for (const { name, person, agent } of notes)
        if (plan.inPrompt.has(`Memory/builder/${name}.md`))
          for (const one of [...person, ...agent]) expect(plan.always).toContain(one)
    }),
    { numRuns: 300 },
  )
}) // prettier-ignore

test('whose a line is, for all of a note at once, is what it is for each', async () => {
  h = await memoryWorld()
  const author = fc.constantFrom('you' as const, 'outside' as const, AGENT)
  fc.assert(
    fc.property(fc.array(fc.tuple(author, fc.subarray(['One', 'Two', 'Three'])), { maxLength: 8 }), (all) => {
      const { sqlite } = h!.db
      sqlite.exec('DELETE FROM memory_versions')
      for (const [n, [by, says]] of all.entries())
        addVersion(sqlite, { path: 'a.md', at: `2026-01-01T00:00:0${n}.000Z`, author: by, hash: String(n), text: says.map((one) => `- ${one}\n`).join('') }) // prettier-ignore
      for (const one of ['One', 'Two', 'Three'])
        expect(linesOfAgents(sqlite, 'a.md').has(hashOfFact(one))).toBe(!isPersonsLine(sqlite, 'a.md', hashOfFact(one))) // prettier-ignore
    }),
  )
}) // prettier-ignore

test('an agent far above its share is no reason to refuse the person', async () => {
  const world = (h = await memoryWorld())
  for (const letter of 'abcd') await tell(world, letter.repeat(2000), WORK, 'builder')
  // As it was before there was a share: all of it written by the agent.
  world.db.sqlite.exec(`UPDATE memory_versions SET author = 'agent:builder'`)
  const mine = 'p'.repeat(1900)
  await tell(world, mine, PERSON)
  expect(lookAt(world)!.always).toContain(mine)
  await tell(world, mine.replaceAll('p', 'q'), WORK)
  expect(lookAt(world)!.always).toContain('q'.repeat(1900))
  await expect(tell(world, 'e', WORK, 'builder', AGENT)).rejects.toMatchObject({ code: 'memory_full' }) // prettier-ignore
  // The person's own lines have an end too.
  for (const letter of 'rs') await tell(world, letter.repeat(1900), PERSON)
  await expect(tell(world, 't'.repeat(1900), PERSON)).rejects.toMatchObject({ code: 'memory_full' })
})
