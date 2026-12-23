import fc from 'fast-check'
import { homedir } from 'node:os'
import { expect, test } from 'vitest'
import { ANSWER_HERE, antigravityDriver } from '../../src/runtimes/coding/antigravity.ts'
import { DRIVERS } from '../../src/runtimes/coding/drivers.ts'
import { ownPlanNote } from '../../src/runtimes/coding/service-cli.ts'
import {
  agy,
  calls,
  finished,
  makeRoom,
  replies,
  runs,
  say,
  setEnv,
  setupCodingRuntime,
} from './coding-runtime-helpers.ts'

setupCodingRuntime()

// RT.CC-3: in "Read only" agy 1.6.1 wrote a plan into its own folder and answered with the address of that.

const NOTE = 'Antigravity kept a plan of its own in its own folder, which Score doesn’t open.'
const said = (nth: number) => JSON.stringify(replies()[nth]!.parts)

test('Read only asks for the answer itself with every message, the other levels ask for nothing', async () => {
  setEnv('SCORE_CODING_VERIFIED_ANTIGRAVITY', 'read-only,workspace-write,full')
  await agy()
  await makeRoom()
  await say('@agy1 Say OK.')
  await finished()
  await say('@agy1 And again.')
  await finished(2)
  for (const { prompt } of calls()) {
    expect(prompt.endsWith(`\n\n---\n\n${ANSWER_HERE}`)).toBe(true)
    expect(prompt.split(ANSWER_HERE)).toHaveLength(2)
  }
  expect(calls()[1]!.args).toContain('--conversation')
  for (const level of ['workspace-write', 'full'] as const)
    expect(antigravityDriver.levelNote!(level)).toBeNull()
  for (const runtime of ['claude-code', 'codex'] as const)
    expect(DRIVERS[runtime].levelNote).toBeUndefined()
})

test('an answer that names a file in the program’s own folder gets one sentence about it, once', async () => {
  await agy()
  await makeRoom()
  await say('@agy1 [fixture:plan] Say OK.')
  await finished()
  expect(runs()[0]!.status).toBe('completed')
  expect(said(0)).toContain('I have written the plan in')
  expect(said(0).split(NOTE)).toHaveLength(2)
  await say('@agy1 [fixture:handoff] and this')
  await finished(2)
  expect(said(1)).not.toContain(NOTE)
})

test('the sentence comes for a file there, however it is written, and for no other file or program', () => {
  const words = fc.stringMatching(/^[a-z ]{0,20}$/)
  const name = fc.stringMatching(/^[a-z]{1,8}(\/[a-z]{1,8}){0,3}\.md$/)
  const home = fc.constantFrom('/home/someone', '/home/some one', '/Users/zoë', homedir())
  fc.assert(
    fc.property(words, name, words, home, (before, file, after, at) => {
      const note = (path: string, driver = antigravityDriver) =>
        ownPlanNote(driver, at, `${before} ${path} ${after}`)
      expect(note(`${at}/.gemini/${file}`)).toBe(NOTE)
      expect(note(`[${file}](file://${encodeURI(at)}/.gemini/${file})`)).toBe(NOTE)
      expect(note(`~/.gemini/${file}`)).toBe(NOTE)
      // A project has a folder of that name too, and another program's answer may name it.
      for (const other of [
        `.gemini/${file}`,
        `/work/.gemini/${file}`,
        `${at}/.geminis/${file}`,
        file,
      ])
        expect(note(other)).toBeNull()
      expect(note(`${at}/.gemini/${file}`, DRIVERS.codex)).toBeNull()
    }),
    { numRuns: 100 },
  )
})
