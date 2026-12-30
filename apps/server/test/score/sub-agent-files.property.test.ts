import fc from 'fast-check'
import { expect, test } from 'vitest'
import { redactKeys } from '../../src/redact-keys.ts'
import { createFakeSandbox } from '../../src/runtimes/score/sandbox/fake-sandbox.ts'
import { createFileTools } from '../../src/runtimes/score/tools/file-tools.ts'
import { createSeenFiles } from '../../src/runtimes/score/tools/seen-files.ts'
import type { CheckedCall } from '../../src/runtimes/score/tools/types.ts'
import { engineSuite } from './engine-helpers.ts'
import { NO_NOTES, permission } from './files-helpers.ts'
import { FakeClock } from './loop-helpers.ts'
import { delegate, helpersWorld, resultsOf } from './sub-agents-helpers.ts'
import { step } from './tools-loop-helpers.ts'

// `write_file` replaces a file only for who knows what is in it: the turn and each of its helpers for themselves.

engineSuite()

const filesOn = () =>
  createFileTools({
    ...{ sandbox: createFakeSandbox(new FakeClock()), redactKeys, seen: createSeenFiles() },
    notes: NO_NOTES,
  })
const PATH = 'README.md'
const who = fc.constantFrom(
  { runId: 'r1' },
  { runId: 'r1', helperId: 'sa_a' },
  { runId: 'r1', helperId: 'sa_b' },
  { runId: 'r2' },
)

test('R4-7e: a file is replaced exactly by who read or wrote it last as it is now, never by what another one read', async () => {
  const seen = { replaced: 0, refused: 0, known: 0 }
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.record({ who, op: fc.constantFrom('read', 'read', 'write', 'edit') }), { maxLength: 14 }), // prettier-ignore
      async (steps) => {
        const files = filesOn()
        const run = (
          { runId, helperId }: { runId: string; helperId?: string },
          call: CheckedCall,
        ) =>
          files.run(
            permission(call, runId, '/work/example', helperId),
            new AbortController().signal,
          )
        const writer = { runId: 'first' }
        await run(writer, { tool: 'read_file', path: PATH, offset: 1, limit: 2000 })
        let now = 'text 0'
        expect((await run(writer, { tool: 'write_file', path: PATH, text: now })).state).toBe('ok')
        const knows = new Map<string, string>()
        for (const [i, { who: by, op }] of steps.entries()) {
          const name = JSON.stringify(by)
          const next = `text ${i + 1}`
          if (op === 'read') {
            await run(by, { tool: 'read_file', path: PATH, offset: 1, limit: 2000 })
            knows.set(name, now)
          } else if (op === 'edit') {
            const edited = await run(by, { tool: 'edit_file', path: PATH, old: now, new: next })
            expect(edited.state).toBe('ok')
            if (knows.get(name) === now) knows.set(name, next)
            now = next
          } else {
            const may = knows.get(name) === now
            const { state } = await run(by, { tool: 'write_file', path: PATH, text: next })
            expect(state).toBe(may ? 'ok' : 'error')
            seen[may ? 'replaced' : 'refused'] += 1
            // Somebody else knew it: before, that was enough.
            if (!may && [...knows.values()].includes(now)) seen.known += 1
            if (!may) continue
            now = next
            knows.set(name, now)
          }
        }
        const last = await run(writer, { tool: 'read_file', path: PATH, offset: 1, limit: 2000 })
        expect(last.text.endsWith(`\n${now}`)).toBe(true)
      },
    ),
    { numRuns: 150 },
  )
  for (const [what, some] of Object.entries(seen)) expect(some, what).toBeGreaterThan(20)
})

test('a helper can’t replace a file that only its turn has read, and the turn not one that a helper changed', async () => {
  const files = filesOn()
  const read = { callId: 'r', name: 'read_file', args: { path: PATH } }
  const write = (text: string) => ({ callId: 'w', name: 'write_file', args: { path: PATH, text } })
  const world = helpersWorld(
    [step('', read), step('', delegate(['blind', 'reads'])), step('', write('The turn’s.'))],
    { blind: [step('', write('Blind.'))], reads: [step('', read), step('', write('Its own.'))] },
    {
      parts: {
        runners: {
          ...{ shell: files, read_file: files, search_files: files, write_file: files },
          ...{ edit_file: files, web_fetch: files, mcp: files, own: files, browser: files },
          desktop: files,
        },
      },
    },
  )
  await world.over(await world.start())
  const last = (task: string) => resultsOf(world.helperRequests(task).at(-1)!).at(-1)!
  expect(last('blind')).toMatchObject({ ok: false, text: expect.stringMatching(/^Read this file first/) }) // prettier-ignore
  expect(last('reads').ok).toBe(true)
  expect(world.answers().at(-1)).toMatchObject({ ok: false, text: expect.stringContaining('changed since you read it') }) // prettier-ignore
})
