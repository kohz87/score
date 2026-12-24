import fs from 'node:fs'
import path from 'node:path'
import fc from 'fast-check'
import { afterEach, expect, test } from 'vitest'
import type { KnowledgeAuthor } from '@score/contract'
import { factsOf, hashOfFact } from '../../src/knowledge/memory/lines.ts'
import {
  keepVersion,
  ONE_VERSION_MS,
  VERSIONS_BYTES,
  versionsOf,
} from '../../src/knowledge/memory/versions.ts'
import { hashContent } from '../../src/knowledge/note.ts'
import { forgetKnownSecret, registerKnownSecret } from '../../src/redact.ts'
import '../helpers/fast-check-seed.ts'
import { makeVault, type Harness } from './helpers.ts'
import { lookAt, oldAgents, tell, WORK } from './memory-helpers.ts'

// RT.U2-13: versions of memory notes (U2-13l to U2-13n): how many there are, whose they are, and that they move along.

let h: Harness | undefined
afterEach(async () => {
  await h?.cleanup()
  h = undefined
})
const NOTE = `Memory/builder/${WORK}.md`
const AGENT = { agentId: 'builder' }
// Git's commits have the time of this computer.
const START = Date.now()

async function world(files: Record<string, string> = {}) {
  const clock = { at: START }
  h = await makeVault({
    files,
    now: () => clock.at,
    prepare: (_dir, _vault, db) => oldAgents(db, { builder: false, reviewer: false }),
  })
  return { ...h, clock }
}

const words = async (at: string) => (await h!.vault.history(at)).map(({ message }) => message)

test('what a person types within a minute is one version, from its first save on; an agent’s write ends it', async () => {
  const { vault, clock } = await world()
  await tell(h!, 'Start')
  const save = async (body: string) => {
    const { etag } = await vault.readNote(NOTE)
    await vault.writeNote(NOTE, { body, etag })
  }
  clock.at += ONE_VERSION_MS
  for (let n = 1; n <= 9; n += 1) {
    await save(`- Start\n- ${'long word '.repeat(n)}\n`)
    clock.at += 5000
  }
  expect(await words(NOTE)).toHaveLength(2)
  // A minute after the first of them, not after the last one: somebody who types all day has more than one.
  clock.at += ONE_VERSION_MS - 45_000
  await save('- Start\n- later\n')
  expect(await words(NOTE)).toHaveLength(3)
  await tell(h!, 'From the agent', WORK, 'builder', AGENT)
  await save('- Start\n- later\n- From the agent\n- mine\n')
  expect(await words(NOTE)).toHaveLength(5)
  const newest = (await vault.history(NOTE))[0]!
  expect(await vault.version(NOTE, newest.commit)).toMatchObject({
    body: expect.stringContaining('- mine'),
  })
})

test('one note’s versions have a bound: the oldest of whoever saves go, never the newest nor somebody else’s (property-tested)', async () => {
  const { db } = await world()
  const big = VERSIONS_BYTES / 8
  const save = fc.record({
    author: fc.constantFrom<KnowledgeAuthor[]>('you', AGENT, 'outside'),
    size: fc.integer({ min: 1, max: big }),
  })
  let [run, thinned] = [0, 0]
  fc.assert(
    fc.property(fc.array(save, { minLength: 5, maxLength: 40 }), (saves) => {
      const at = `Memory/builder/${(run += 1)}.md`
      const columns = new Map<number, string>()
      for (const [n, { author, size }] of saves.entries()) {
        const text = `${n} ${'x'.repeat(size)}`
        const had = versionsOf(db.sqlite, at)
        const time = new Date(START + n * ONE_VERSION_MS).toISOString()
        db.tx((sqlite) =>
          keepVersion(sqlite, { path: at, at: time, author, hash: hashContent(text), text }),
        )
        const now = versionsOf(db.sqlite, at)
        expect(now.at(-1)!.text).toBe(text)
        columns.set(now.at(-1)!.id, now.at(-1)!.author)
        const left = new Set(now.map(({ id }) => id))
        const gone = had.filter(({ id }) => !left.has(id))
        for (const { author: of } of gone) expect(of).toBe(now.at(-1)!.author)
        if (gone.length > 0) thinned += 1
        // Over the bound only when nothing of this author is left to let go.
        const bytes = now.reduce((sum, one) => sum + Buffer.byteLength(one.text), 0)
        if (bytes > VERSIONS_BYTES)
          expect(now.slice(0, -1).filter((one) => one.author === now.at(-1)!.author)).toEqual([])
      }
      db.tx((sqlite) => sqlite.prepare('DELETE FROM memory_versions').run())
    }),
    { numRuns: 25 },
  )
  expect(thinned).toBeGreaterThan(10)
})

test('a note that moves in and out keeps its whole history, and outside agents may only read it', async () => {
  const { vault, clock, vaultDir } = await world({ 'Plans.md': 'x\n' })
  const save = async (at: string, body: string) => {
    clock.at += ONE_VERSION_MS
    const etag = fs.existsSync(path.join(vaultDir, at)) ? (await vault.readNote(at)).etag : null
    await vault.writeNote(at, { body, etag })
  }
  await save('Rules.md', '- one\n')
  await save('Rules.md', '- one\n- two\n')
  const outside = await vault.history('Rules.md')
  await vault.moveNote('Rules.md', 'Memory/builder/Rules.md', true)
  expect(await words('Memory/builder/Rules.md')).toEqual(['Added “two”', 'Wrote the note'])
  await save('Memory/builder/Rules.md', '- one\n- two\n- three\n')
  clock.at += ONE_VERSION_MS
  await vault.moveNote('Memory/builder/Rules.md', 'Rules again.md', true)
  const items = await vault.history('Rules again.md')
  expect(items.map(({ message }) => message)).toContain('Added “three”')
  const bodies = await Promise.all(
    items.map(async ({ commit }) => (await vault.version('Rules again.md', commit)).body),
  )
  for (const body of ['- one\n', '- one\n- two\n', '- one\n- two\n- three\n'])
    expect(bodies).toContain(body)
  expect(outside.length).toBe(2)
  expect((await vault.readNote('Rules again.md')).access).toBe('read')
})

test('an agent takes out a person’s line: it stays as an older version, and History says who did it; its own is gone', async () => {
  const { vault, clock } = await world()
  await tell(h!, 'From the person')
  clock.at += ONE_VERSION_MS
  await tell(h!, 'From the agent', WORK, 'builder', AGENT)
  clock.at += ONE_VERSION_MS
  const forgets = (text: string) => vault.agentForgets(NOTE, hashOfFact(text), AGENT, () => {})
  expect(await forgets('From the person')).toBe('kept')
  expect((await vault.history(NOTE))[0]).toMatchObject({
    ...{ author: AGENT, message: 'Took out “From the person”' },
  })
  expect(await forgets('From the agent')).toBe('forgotten')
  expect(await forgets('From the agent')).toBe('missing')
  const { lines } = await vault.memoryKept(NOTE)
  expect(lines.map(({ text, now }) => [text, now])).toEqual([['From the person', false]])
  // The person can bring it back, and take it out of the older versions too.
  const old = (await vault.history(NOTE)).at(-1)!
  await vault.restoreNote(NOTE, old.commit)
  expect(factsOf((await vault.readNote(NOTE)).body)).toEqual(['From the person'])
  expect(await vault.forgetFact(NOTE, lines[0]!.id)).toBe(true)
  expect((await vault.memoryKept(NOTE)).lines).toEqual([])
})

test('a line that an agent wrote and a person changed is the person’s', async () => {
  const { vault, clock } = await world()
  await tell(h!, 'Ships on Fridays', WORK, 'builder', AGENT)
  clock.at += ONE_VERSION_MS
  const { body, etag } = await vault.readNote(NOTE)
  await vault.writeNote(NOTE, { body: body.replace('Fridays', 'Mondays'), etag })
  expect(await vault.agentForgets(NOTE, hashOfFact('Ships on Mondays'), AGENT, () => {})).toBe(
    'kept',
  )
})

test('a note that was read already is looked at again when Score learns a key, or the file changes', async () => {
  const { vaultDir } = await world()
  const secret = 'correct-horse-battery-staple'
  await tell(h!, `Say ${secret}`)
  const at = path.join(vaultDir, NOTE)
  // Old enough to be remembered.
  await new Promise((done) => setTimeout(done, 1100))
  expect(lookAt(h!)!.always).toContain(secret)
  registerKnownSecret(secret)
  try {
    expect(lookAt(h!)).toMatchObject({ always: '', leftOut: new Map([[NOTE, 'key']]) })
  } finally {
    forgetKnownSecret(secret)
  }
  expect(lookAt(h!)!.always).toContain(secret)
  // The same size and time: only the file system's own mark tells.
  const { atime, mtime } = fs.statSync(at)
  fs.writeFileSync(at, fs.readFileSync(at, 'utf8').replace('horse', 'mouse'))
  fs.utimesSync(at, atime, mtime)
  expect(lookAt(h!)!.always).toContain('correct-mouse')
})
