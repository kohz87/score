import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { createGoalPlace } from '../../src/code/copies/goal-place.ts'
import type { GoalPlace } from '../../src/domain/goals/work/place.ts'
import { scriptRefusal } from '../../src/runtimes/coding/long-work/list-scripts.ts'
import { seen, world, type World } from './work-helpers.ts'

// Decision 245, invariant LS-m: what the person allowed for goals is looked at in the copy, right before each run.

const GEN = 'npm run gen'
let w: World
let copy: string
let ran: string[]
let run: GoalPlace['run']
beforeEach(() => {
  copy = mkdtempSync(join(tmpdir(), 'score-changed-'))
  ran = []
  const place = createGoalPlace({
    ...{ copies: {} as never, store: {} as never, git: {} as never },
    refused: scriptRefusal,
    spawn({ argv, cwd }) {
      ran.push(`${argv.join(' ')} in ${cwd}`)
      const done = Promise.resolve({ exitCode: 0, timedOut: false, output: '' })
      return Promise.resolve({ done, stop: () => undefined } as never)
    },
  })
  run = (chat, at, ...rest) => place.run(chat, { ...at, root: copy }, ...rest)
})
afterEach(async () => {
  expect(w.errors).toEqual([])
  await w.close()
  rmSync(copy, { recursive: true, force: true })
  expect(existsSync(copy)).toBe(false)
})
const scripts = (all: Record<string, string>) =>
  writeFileSync(join(copy, 'package.json'), JSON.stringify({ scripts: all }))
const push = 'git push origin main'
const CHANGED: [string, Record<string, string>][] = [
  ['itself', { gen: push }],
  ['before it', { gen: 'node gen.js', pregen: push }],
  ['after it', { gen: 'node gen.js', postgen: push }],
  ['called by it', { gen: 'npm run other', other: 'npm run last', last: push }],
]

test.each(CHANGED)(
  '“Before a goal starts”: a script changed into a push (%s) isn’t run',
  async (_, all) => {
    scripts({ gen: 'node gen.js' })
    w = await world({}, true, [], { prepare: [GEN], run })
    expect(ran).toEqual([`${GEN} in ${copy}`])
    scripts(all)
    w.ready.locks = 'two'
    await w.end({ changes: true })
    expect(ran).toHaveLength(1)
    const told = seen(w).work.copy?.ready.join()
    expect(told).toContain('“npm run gen”, which prepares the copy, failed: Not run.')
    expect(told).toContain('looks like a release or a push')
    expect(w.now()?.input).toContain('Not run.')
    // Put right, it runs again.
    scripts({ gen: 'node gen.js' })
    await w.end({ changes: true })
    expect(ran).toHaveLength(2)
  },
)

test.each(CHANGED)(
  '“Done when”: a script changed into a push (%s) isn’t run, and the line says why',
  async (_, all) => {
    scripts({ gen: 'node gen.js' })
    w = await world({ doneWhen: [{ id: 'c', kind: 'command', words: GEN }] }, true, [], {
      run,
      listed: [GEN],
    })
    scripts(all)
    await w.end({ changes: true })
    expect(ran).toEqual([])
    const [line] = seen(w).view.lines
    expect(line).toMatchObject({ state: 'not_met' })
    expect(line!.note).toMatch(/^Not run\. .*looks like a release or a push/)
    scripts({ gen: 'node gen.js' })
    await w.end({ changes: true })
    expect(ran).toEqual([`${GEN} in ${copy}`])
    expect(seen(w).view.lines).toMatchObject([{ state: 'met' }])
  },
)
