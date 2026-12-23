import fs from 'node:fs'
import path from 'node:path'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { textAfter, textBefore } from '../../src/code/undo-run.ts'
import { editorFramesFromTool } from '../../src/domain/watch-diff.ts'
import { changesPlace } from './changes-helpers.ts'

// U4-11a: agents "add" files that are there already, and their tools let them. Undo takes a file away only when it is known that
// there was none.

const added = (content: string, previous?: string | null) =>
  editorFramesFromTool(
    'patch',
    {
      mode: 'patch',
      patch: `*** Begin Patch\n*** Add File: a.ts\n${content.replace(/^/gm, '+')}\n*** End Patch`,
    },
    {},
    previous,
  )[0]!.diff
/** What steps stored before RT.U4-11. */
const old = (content: string) =>
  `--- /dev/null\n+++ a.ts\n@@ -0,0 +1,${content.split('\n').length} @@\n${content.replace(/^/gm, '+')}\n\\ No newline at end of file\n`

test('U4-11a: only a file that is known not to have been there is shown as a new one', () => {
  const lines = '@@ -0,0 +1,1 @@\n+one\n\\ No newline at end of file\n'
  expect(added('one', null)).toBe(`new file mode 100644\n--- /dev/null\n+++ a.ts\n${lines}`)
  expect(added('one')).toBe(`--- a.ts\n+++ a.ts\n${lines}`)
  expect(added('one', 'old\n')).toBe(
    '--- a.ts\n+++ a.ts\n@@ -1,1 +1,1 @@\n-old\n+one\n\\ No newline at end of file\n',
  )
})

test('U4-11a: whatever an “Add File” wrote, a file that was there is never undone into nothing', () => {
  const text = fc
    .array(fc.constantFrom('one', 'two', '', '}'), { minLength: 1, maxLength: 5 })
    .map((lines) => lines.join('\n'))
    .filter((one) => one.trim() !== '')
  const told = fc.constantFrom('nothing', 'before', 'stored')
  const met = { gone: 0, back: 0, unknown: 0 }
  fc.assert(
    fc.property(fc.option(text), text, told, (before, after, how) => {
      const diff =
        how === 'stored' ? old(after) : added(after, how === 'before' ? before : undefined)
      const found = textBefore([diff], after)
      if (how !== 'before' || before === after) return void expect(found).toBeUndefined()
      if (found === undefined) return void (met.unknown += 1)
      expect(found).toBe(before)
      expect(textAfter([diff], before)).toBe(after)
      met[before === null ? 'gone' : 'back'] += 1
    }),
    { numRuns: 1000 },
  )
  expect(Math.min(met.gone, met.back)).toBeGreaterThan(20)
})

test('U4-11a: a file the run removed and made again is known, for the run saw it go', () => {
  const gone = '--- a.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-one\n'
  expect(textBefore([gone, old('two')], 'two')).toBe('one\n')
  expect(textBefore([old('two'), gone], null)).toBeUndefined()
})

test('U4-11a: over a file that was there: no undo, a reason, and the file stays; the same for steps stored before', async () => {
  const p = changesPlace()
  for (const diff of [added('new'), old('new')]) {
    p.write('a.ts', 'mine\n')
    const turn = await p.turn()
    await p.step(turn.runId, 'a.ts', 'new', 'a.ts', diff)
    await p.h.finish(turn, 'Done.')
    expect(await p.of(turn.messageId)).toMatchObject({
      state: 'unknown',
      reason: 'Can’t be undone here: Score doesn’t know what was in “a.ts” before.',
    })
    expect((await p.go(turn.messageId, 'undone')).statusCode).toBe(409)
    expect(p.read('a.ts')).toBe('new')
  }
  // Known to be new: it goes, and comes back.
  p.write('a.ts', null)
  const turn = await p.turn()
  await p.step(turn.runId, 'a.ts', 'new', 'a.ts', added('new', null))
  await p.h.finish(turn, 'Done.')
  expect((await p.go(turn.messageId, 'undone')).json()).toMatchObject({
    state: 'undone',
    reason: null,
  })
  expect(p.read('a.ts')).toBeNull()
  expect((await p.go(turn.messageId, 'stands')).json()).toMatchObject({ state: 'stands' })
  expect(p.read('a.ts')).toBe('new')
})

test('U4-11h: the run also ran commands, and that is said, also once its changes are undone', async () => {
  const p = changesPlace()
  p.write('a.ts', 'a\n')
  const turn = await p.turn()
  await p.step(turn.runId, 'a.ts', 'b\n')
  await p.h.finish(turn, 'Done.')
  expect(await p.of(turn.messageId)).toMatchObject({ commands: false, reason: null })
  const next = await p.turn()
  await p.step(next.runId, 'a.ts', 'c\n')
  await p.command(next.runId)
  await p.h.finish(next, 'Done.')
  expect(await p.of(next.messageId)).toMatchObject({ commands: true, state: 'stands' })
  expect((await p.go(next.messageId, 'undone')).json()).toMatchObject({
    commands: true,
    state: 'undone',
  })
})

test('U4-11j: why nothing can be undone, in one short line for each case', async () => {
  const p = changesPlace()
  const reasonOf = async (id: string) => (await p.of(id)).reason
  p.write('a.ts', 'a\n')
  const turn = await p.turn()
  await p.step(turn.runId, 'a.ts', 'b\n')
  expect(await reasonOf(turn.messageId)).toBe('Can’t be undone here: the agent hasn’t finished.')
  await p.h.finish(turn, 'Done.')
  expect(await reasonOf(turn.messageId)).toBeNull()

  const same = await p.turn()
  await p.step(same.runId, 'a.ts', 'c\n')
  await p.step(same.runId, 'a.ts', 'b\n')
  await p.h.finish(same, 'Done.')
  expect(await reasonOf(same.messageId)).toBe(
    'Can’t be undone here: the files are the same as before.',
  )

  const away = await p.turn()
  const long = `/tmp/${'x'.repeat(80)}.ts`
  await p.step(away.runId, 'b.ts', 'b\n', long)
  await p.h.finish(away, 'Done.')
  const reason = (await reasonOf(away.messageId))!
  expect(reason).toMatch(/^Can’t be undone here: “…x+\.ts” isn’t in this folder\.$/)
  expect(reason.length).toBeLessThan(120)
})

test('U4-11j: a removed file that comes back may be run again when Git knows it as a program', async () => {
  const p = changesPlace()
  p.programs.are = ['go.sh']
  for (const name of ['go.sh', 'a.ts']) p.write(name, `${name}\n`)
  fs.chmodSync(path.join(p.at.own, 'go.sh'), 0o755)
  const turn = await p.turn()
  for (const name of ['go.sh', 'a.ts']) await p.step(turn.runId, name, null)
  await p.h.finish(turn, 'Done.')
  expect((await p.go(turn.messageId, 'undone')).json()).toMatchObject({ state: 'undone' })
  const mode = (name: string) => fs.statSync(path.join(p.at.own, name)).mode & 0o111
  expect([mode('go.sh') & 0o100, mode('a.ts')]).toEqual([0o100, 0])
  expect(p.programs.asked.sort()).toEqual(['a.ts', 'go.sh'])
})
