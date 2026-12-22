import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { AGENT_READ_BYTES } from '../../src/knowledge/agent-api.ts'
import { redactKeys } from '../../src/redact-keys.ts'
import { registerKnownSecret } from '../../src/redact.ts'
import { createOwnTools } from '../../src/runtimes/score/tools/own-tools.ts'
import { toolText } from '../../src/runtimes/score/tools/tool-text.ts'
import { shownOn } from '../../src/runtimes/score/gate-facts.ts'
import type { CheckedCall } from '../../src/runtimes/score/tools/types.ts'
import { anyKey, shapedKey } from '../helpers/made-up-keys.ts'
import { engineSuite } from './engine-helpers.ts'
import { ownWorld, permission, type OwnWorld } from './own-tools-helpers.ts'

// Two things an agent must not get from a note: a key, and the right to replace what it didn't see.

engineSuite()

let world: OwnWorld
beforeEach(async () => void (world = await ownWorld()))
afterEach(() => world.close())

/** As the engine makes it: with the keys removed. */
const own = (name: string, args: Record<string, unknown>) =>
  createOwnTools({
    handlers: world.handlers,
    askPerson: { ask: () => Promise.reject(new Error('nobody is asked')) },
    toolText: (bytes) => toolText(bytes, redactKeys),
    onError: (error) => world.errors.push(error),
  }).run(permission(name, args), new AbortController().signal)

/** A provider's key may hold these two, and JSON writes both with a backslash. */
const escapedKey = fc
  .tuple(anyKey, fc.constantFrom('"', '\\', '"\\'))
  .map(([key, mark]) => key.slice(0, 8) + mark + key.slice(8))
const inJson = (key: string) => JSON.stringify(key).slice(1, -1)

test('R3-9e: a key in a note never reaches the model, also one that JSON writes differently', async () => {
  await fc.assert(
    fc.asyncProperty(escapedKey, fc.nat({ max: 1e9 }), async (key, n) => {
      registerKnownSecret(key)
      world.handlers.knowledge!.read = () =>
        Promise.resolve({
          ...{ path: `n${n}.md`, title: 'x', body: `before ${key} after`, etag: 'e' },
          ...{ updatedAt: '', truncated: false },
        } as never)
      const { state, text } = await own('knowledge.read', { path: 'n.md' })
      expect(state).toBe('ok')
      expect(text).toContain('before ')
      expect(text).not.toContain(key)
      expect(text).not.toContain(inJson(key))
    }),
    { numRuns: 100 },
  )
})

test('R3-13: no card shows a key that JSON writes differently; a call without one is shown', () => {
  fc.assert(
    fc.property(escapedKey, fc.constantFrom('mcp', 'own', 'write_file'), (key, tool) => {
      registerKnownSecret(key)
      const call = (text: string) =>
        ({
          mcp: { tool: 'mcp', serverId: 's', origin: 'o', name: 'n', toolDigest: 'd', args: { a: { [text]: [text] } } }, // prettier-ignore
          own: { tool: 'own', name: 'rooms.post', args: { text } },
          write_file: { tool: 'write_file', path: 'a.txt', text },
        })[tool] as CheckedCall
      expect(shownOn(call(`x ${key} y`), null)).toEqual({
        ok: false,
        why: 'hidden_text',
      })
      expect(shownOn(call('say "hi" \\ there'), null)).toMatchObject({ ok: true })
    }),
    { numRuns: 60 },
  )
})

test('R3-9e: where a long note is cut, no part of a key stays', async () => {
  const { knowledge } = world.handlers
  await fc.assert(
    fc.asyncProperty(shapedKey, fc.double({ min: 0, max: 1, noNaN: true }), async (key, share) => {
      const inside = 10 + Math.floor(share * (key.length - 10))
      const before = 'word '.repeat(AGENT_READ_BYTES).slice(0, AGENT_READ_BYTES - inside - 1)
      world.vault.readNote = () =>
        Promise.resolve({
          path: 'a.md',
          title: 'a',
          body: `${before} ${key} end`,
          etag: 'e',
        } as never)
      const { body, truncated } = await knowledge!.read('builder', 'a.md')
      expect(truncated).toBe(true)
      expect(body.slice(-200)).not.toContain(key.slice(0, 10))
    }),
    { numRuns: 25 },
  )
})

const etagOf = async (path: string) => (await world.vault.readNote(path)).etag
const save = (path: string, body: string, etag: string | null) =>
  world.vault.writeNote(path, { body, etag }, { agentId: 'lead' }, false, () => undefined)

test('R3-10e: an agent replaces a note exactly when it was given every character of it', async () => {
  const seen = { whole: 0, cut: 0 }
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom(10, 30_000, 64_000, 65_300, 65_600, 70_000, 200_000),
      fc.constantFrom('a', 'é', '"', '\n'),
      fc.option(shapedKey, { nil: null, freq: 1 }),
      async (length, letter, key) => {
        const path = `n${seen.whole + seen.cut}.md`
        // `lead` writes past the redactor of agents, as a person does.
        const body = `start ${letter.repeat(length)} ${key ?? ''} end`
        await save(path, body, null)
        const read = await own('knowledge.read', { path })
        const got = (JSON.parse(whole(read.text)) as { content: Record<string, unknown> }).content
        const all = got['body'] === (await world.vault.readNote(path)).body
        // Also one who knows the etag from elsewhere, such as the answer to a conflict.
        const etag = await etagOf(path)
        const wrote = await own('knowledge.write', { path, body: 'new', expectedEtag: etag })
        if (all) {
          seen.whole += 1
          expect(got).toMatchObject({ etag, truncated: false })
          expect(wrote.state).toBe('ok')
        } else {
          seen.cut += 1
          expect(read.text).not.toContain(etag)
          expect(wrote).toMatchObject({ state: 'error' })
          expect(wrote.text).toContain('can’t see all of this note')
          expect((await world.vault.readNote(path)).body).toContain('end')
        }
      },
    ),
    { numRuns: 30 },
  )
  expect(seen.whole).toBeGreaterThan(3)
  expect(seen.cut).toBeGreaterThan(3)
}, 30_000)

/** An answer that was cut is no JSON any more: then the agent has no whole note in any case. */
function whole(text: string): string {
  try {
    JSON.parse(text)
    return text
  } catch {
    return '{"content":{}}'
  }
}

test('R3-10e: a note over 256 KB is replaced by no agent of any engine', async () => {
  await save('long.md', 'x'.repeat(AGENT_READ_BYTES + 1), null)
  const etag = await etagOf('long.md')
  await expect(
    world.handlers.knowledge!.write('builder', 'long.md', 'new', etag),
  ).rejects.toMatchObject({ status: 409, code: 'too_long_to_replace' })
  expect(await etagOf('long.md')).toBe(etag)
})
