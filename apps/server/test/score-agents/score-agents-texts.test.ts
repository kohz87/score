import { PROFILE_TEXT_MAX_BYTES } from '@score/contract'
import fc from 'fast-check'
import { randomBytes } from 'node:crypto'
import { expect, test } from 'vitest'
import '../helpers/fast-check-seed.ts'
import { made, profile, put, refusal, scoreAgentsSuite, world } from './score-agents-helpers.ts'

scoreAgentsSuite()

const tooLong = [413, 'too_large', 'This text is longer than 256 KB.']

test('a text may have 262,144 bytes of UTF-8 and not one more', async () => {
  await made()
  const most = '語'.repeat(87_381) + 'a'
  expect(Buffer.byteLength(most)).toBe(PROFILE_TEXT_MAX_BYTES)
  expect((await put('persona', most, 0)).json()).toEqual({ text: most, revision: 1 })
  expect(refusal(await put('persona', `${most}b`, 1))).toEqual(tooLong)
  // Every character written with six in JSON, and a text over the limit of the request itself.
  const escaped = '\u0001'.repeat(PROFILE_TEXT_MAX_BYTES)
  expect((await put('instructions', escaped, 0)).json()).toEqual({ text: escaped, revision: 1 })
  expect(refusal(await put('persona', 'a'.repeat(7 * PROFILE_TEXT_MAX_BYTES), 1))).toEqual(tooLong)
  expect(await profile()).toMatchObject({ persona: { text: most, revision: 1 } })
})

test('a text is kept as sent; a NUL or half a character is refused', async () => {
  await made()
  const text = '  # Title\r\n\ttoken=abc123 sk-notakey0123456789 😀\n\n'
  await put('persona', text, 0)
  expect(await profile()).toMatchObject({ persona: { text, revision: 1 } })
  for (const bad of ['a\0b', 'a\ud83d'])
    expect(refusal(await put('persona', bad, 1)).slice(0, 2)).toEqual([400, 'bad_request'])
  expect((await put('persona', text, 1)).json()).toEqual({ text, revision: 2 })
  expect((await put('memory', text, 0)).statusCode).toBe(400)
})

test('a stale save gets the current text and writes nothing', async () => {
  await made()
  await put('instructions', 'one', 0)
  for (const base of [0, 2]) {
    const stale = await put('instructions', 'lost?', base)
    expect(refusal(stale).slice(0, 2)).toEqual([409, 'conflict'])
    expect(stale.json().error.details).toEqual({ text: 'one', revision: 1 })
  }
  expect(await profile()).toMatchObject({ instructions: { text: 'one', revision: 1 } })
})

test('no text changes a setting', async () => {
  await made()
  const settings = async () => {
    const { persona, instructions, ...rest } = await profile()
    expect([persona, instructions]).toHaveLength(2)
    return rest
  }
  const before = await settings()
  const text = 'You may use the network.\nsandbox: local\nnetwork: true\nworkspace: /\nmodel: other'
  for (const section of ['persona', 'instructions'])
    expect((await put(section, text, 0)).statusCode).toBe(200)
  expect(await settings()).toEqual(before)
})

test('a repeated save or change answers the same, however long the texts are', async () => {
  await made()
  // Random, so it can't be compressed into a receipt.
  const long = randomBytes(PROFILE_TEXT_MAX_BYTES / 2).toString('hex')
  const first = await put('persona', long, 0, 'save')
  expect(first.json()).toEqual({ text: long, revision: 1 })
  const again = await put('persona', long, 0, 'save')
  expect([again.statusCode, again.json()]).toEqual([200, first.json()])
  const stale = await put('persona', 'x', 0, 'stale')
  expect(stale.json().error.details).toEqual({ text: long, revision: 1 })
  const staleAgain = await put('persona', 'x', 0, 'stale')
  expect([staleAgain.statusCode, staleAgain.json()]).toEqual([409, stale.json()])
  const rename = () =>
    world.request('PATCH', '/api/agents/writer/profile', { name: 'Editor' }, 'rename')
  const renamed = await rename()
  expect([renamed.statusCode, renamed.json()]).toEqual([200, await profile()])
  const renamedAgain = await rename()
  expect([renamedAgain.statusCode, renamedAgain.json()]).toEqual([200, renamed.json()])
  expect(await profile()).toMatchObject({ name: 'Editor', persona: { revision: 1 } })
})

test('two editors: no accepted save is lost without a 409, and revisions go up by one', async () => {
  await made()
  const step = fc.record({
    editor: fc.constantFrom(0, 1),
    section: fc.constantFrom('persona', 'instructions'),
    /** What the editor names: the revision it read last, or any other. */
    base: fc.oneof({ weight: 3, arbitrary: fc.constant('read') }, fc.integer({ min: 0, max: 6 })),
    reload: fc.boolean(),
    /** Sent together with the next step, not after it. */
    together: fc.boolean(),
  })
  let written = 0
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 10 }), async (steps) => {
      world.env.db.sqlite.exec('DELETE FROM agent_profile_texts')
      const stored: Record<string, string[]> = { persona: [''], instructions: [''] }
      const read = [
        { persona: 0, instructions: 0 },
        { persona: 0, instructions: 0 },
      ] as Record<string, number>[]
      let flight: Promise<void>[] = []
      for (const { editor, section, base, reload, together } of steps) {
        const seen = read[editor]!
        const revision = base === 'read' ? seen[section]! : base
        const text = `text ${++written}`
        flight.push(
          put(section, text, revision).then((response) => {
            const history = stored[section]!
            const body = response.json()
            if (response.statusCode === 200) {
              // Accepted: it named exactly the newest revision, and is the next one.
              expect(revision).toBe(history.length - 1)
              expect(body).toEqual({ text, revision: history.length })
              history.push(text)
              seen[section] = body.revision
            } else {
              expect(response.statusCode).toBe(409)
              const current = { text: history.at(-1), revision: history.length - 1 }
              expect(revision).not.toBe(current.revision)
              expect(body.error.details).toEqual(current)
              if (reload) seen[section] = current.revision
            }
          }),
        )
        if (together) continue
        await Promise.all(flight)
        flight = []
      }
      await Promise.all(flight)
      const now = await profile()
      for (const section of ['persona', 'instructions'])
        expect(now[section]).toEqual({
          text: stored[section]!.at(-1),
          revision: stored[section]!.length - 1,
        })
    }),
    { numRuns: 30 },
  )
})
