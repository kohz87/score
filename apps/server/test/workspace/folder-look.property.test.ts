import fc from 'fast-check'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import {
  differences,
  isWhole,
  lookAt,
  LOOK_LIMITS,
  type Difference,
} from '../../src/workspace/folder-look.ts'

// U22-a, U22-b: what two looks at a folder say is what happened between them, and a limit never makes them say more.

let root: string
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'score-look-')))
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

const FILES = ['a.html', 'b.md', 'site/a.html', 'site/deep/c.css', 'site/deep/er/d.js', 'x/y.png']
const HIDDEN = ['.env', '.git/config', 'node_modules/p/index.js', 'site/node_modules/q.js', 'k.pem']
const file = fc.constantFrom(...FILES, ...HIDDEN)
const step = fc.oneof(
  fc.record({ do: fc.constant('write' as const), file, text: fc.constantFrom('1', '2', '33') }),
  fc.record({ do: fc.constant('remove' as const), file }),
  // Other words of the same length, and the old time put back.
  fc.record({ do: fc.constant('disguise' as const), file }),
  fc.record({ do: fc.constant('move' as const), file, to: file }),
)
type Step = typeof step extends fc.Arbitrary<infer T> ? T : never

function play(base: string, one: Step): string[] {
  const at = path.join(base, one.file)
  const there = fs.existsSync(at)
  if (one.do === 'write') {
    fs.mkdirSync(path.dirname(at), { recursive: true })
    fs.writeFileSync(at, one.text)
    return [one.file]
  }
  if (!there) return []
  if (one.do === 'remove') fs.rmSync(at)
  else if (one.do === 'disguise') {
    const { atime, mtime, size } = fs.statSync(at)
    fs.writeFileSync(at, 'z'.repeat(size))
    fs.utimesSync(at, atime, mtime)
  } else {
    const to = path.join(base, one.to)
    fs.mkdirSync(path.dirname(to), { recursive: true })
    fs.renameSync(at, to)
    return [one.file, one.to]
  }
  return [one.file]
}
const isThere = (base: string, name: string) => fs.existsSync(path.join(base, name))
/** The kernel's clock for files moves in ticks: a change in the same one could look like none. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 12))

test('U22-a: every file that was made, changed or removed is named, with what happened, and no other', async () => {
  let count = 0
  await fc.assert(
    fc.asyncProperty(
      fc.array(step, { maxLength: 8 }),
      fc.array(step, { maxLength: 8 }),
      async (first, then) => {
        const base = path.join(root, String((count += 1)))
        fs.mkdirSync(base)
        first.forEach((one) => play(base, one))
        const was = new Set(FILES.filter((name) => isThere(base, name)))
        const before = await lookAt(base)
        await tick()
        const touched = new Set(then.flatMap((one) => play(base, one)))
        const after = await lookAt(base)
        const expected = new Map<string, Difference>()
        for (const name of FILES) {
          if (!touched.has(name)) continue
          const now = isThere(base, name)
          if (now) expected.set(name, was.has(name) ? 'changed' : 'made')
          else if (was.has(name)) expected.set(name, 'removed')
        }
        expect([...differences(before, after, 0n)].sort()).toEqual([...expected].sort())
        expect([isWhole(before), isWhole(after)]).toEqual([true, true])
      },
    ),
    { numRuns: 80 },
  )
}, 60_000)

test('U22-b: with a limit nothing false is said, and that something may be missing is', async () => {
  let [count, cutLooks] = [0, 0]
  await fc.assert(
    fc.asyncProperty(
      fc.array(step, { minLength: 1, maxLength: 8 }),
      fc.array(step, { minLength: 1, maxLength: 8 }),
      fc.record({ entries: fc.integer({ min: 0, max: 8 }), depth: fc.integer({ min: 0, max: 4 }) }),
      async (first, then, limits) => {
        const base = path.join(root, String((count += 1)))
        fs.mkdirSync(base)
        first.forEach((one) => play(base, one))
        const was = new Set(FILES.filter((name) => isThere(base, name)))
        const before = await lookAt(base, { ...LOOK_LIMITS, ...limits })
        await tick()
        const startedNs = BigInt(Date.now()) * 1_000_000n - 8_000_000n
        const touched = new Set(then.flatMap((one) => play(base, one)))
        const after = await lookAt(base, { ...LOOK_LIMITS, ...limits })
        const found = differences(before, after, startedNs)
        for (const [name, what] of found) {
          expect(touched).toContain(name)
          expect(what === 'removed').toBe(!isThere(base, name))
          if (what === 'made') expect(was).not.toContain(name)
        }
        const missed = [...touched].filter(
          (name) =>
            FILES.includes(name) && !found.has(name) && (was.has(name) || isThere(base, name)),
        )
        if (missed.length > 0) {
          cutLooks += 1
          expect(isWhole(before) && isWhole(after)).toBe(false)
        }
      },
    ),
    { numRuns: 120 },
  )
  expect(cutLooks).toBeGreaterThan(5)
}, 60_000)

test('U22-c: a link is not followed and is no file, whatever it leads to', async () => {
  const outside = path.join(root, 'outside')
  const base = path.join(root, 'folder')
  fs.mkdirSync(outside)
  fs.mkdirSync(base)
  const before = await lookAt(base)
  fs.writeFileSync(path.join(outside, 'private.md'), 'x')
  fs.symlinkSync(outside, path.join(base, 'way-out'))
  fs.symlinkSync(path.join(outside, 'private.md'), path.join(base, 'page.md'))
  fs.symlinkSync('.', path.join(base, 'loop'))
  fs.writeFileSync(path.join(base, 'own.md'), 'x')
  const after = await lookAt(base)
  expect([...differences(before, after, 0n)]).toEqual([['own.md', 'made']])
  // The folder itself as a link: nothing is read through it.
  fs.symlinkSync(outside, path.join(root, 'linked'))
  expect((await lookAt(path.join(root, 'linked'))).files.size).toBe(0)
  expect(isWhole(await lookAt(path.join(root, 'missing')))).toBe(false)
})

test('a folder that can’t be read says that something may be missing', async () => {
  const shut = path.join(root, 'shut')
  fs.mkdirSync(shut, { mode: 0o000 })
  fs.writeFileSync(path.join(root, 'a.md'), 'x')
  const look = await lookAt(root)
  fs.chmodSync(shut, 0o700)
  expect([[...look.files.keys()], isWhole(look)]).toEqual([['a.md'], process.getuid!() === 0])
})
