import fc from 'fast-check'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import {
  PROGRAM_IN_BOX,
  boxConfinement,
  type BoxPlan,
} from '../../src/connector-programs/box-start.ts'
import { programPlace } from '../../src/connector-programs/place.ts'
import { meaningOf } from '../../src/connector-programs/words.ts'
import { confinedCommand, confinementProblem } from '../../src/runtimes/confine/args.ts'

const NODE = '/srv/node/bin/node'
const VALUE = 'made-up value of a program'
const word = fc.oneof(
  fc.string(),
  fc.constantFrom('--share-net', '--bind', '/', '--', '$(id)', '; rm', "'", '\n', '--dev-bind'),
)

// NEW R3-11b: what a program sees and reaches comes from what a person approved, and none of its words changes that.
test('the command of any program: no network, its own folder and what was added, no value, one plan', () => {
  vi.stubEnv('SCORE_HOME', '/made/up/home')
  const name = fc.stringMatching(/^[a-z][a-z0-9]{0,12}$/)
  const folder = fc.record({ path: name.map((one) => `/srv/shared/${one}`), write: fc.boolean() })
  fc.assert(
    fc.property(
      name,
      fc.array(word, { maxLength: 6 }),
      fc.uniqueArray(folder, { maxLength: 4, selector: ({ path }) => path }),
      fc.constantFrom('node' as const, 'python' as const, 'itself' as const),
      fc.boolean(),
      fc.boolean(),
      (id, args, folders, runtime, copied, internet) => {
        const place = programPlace('/srv/work/desks', id)
        const code = copied ? join(place.top, 'code-0123456789abcdef') : null
        const file = copied ? 'main' : runtime === 'itself' ? '/usr/bin/example' : null
        const plan: BoxPlan = {
          ...{ id, place, own: place.own, starts: { with: runtime, file }, args, code, internet },
          ...{ folders, values: { TOKEN: VALUE } },
        }
        const { args: all, env } = confinedCommand('/usr/bin/bwrap', boxConfinement(plan, NODE))
        expect(env).toEqual({})
        const at = all.indexOf('--')
        const [options, program] = [all.slice(0, at), all.slice(at + 1)]
        expect(options).not.toContain('--share-net')
        expect(options).toContain('--unshare-all')
        const written = options.flatMap((one, n) => (/^--(?:dev-)?bind/.test(one) ? [options[n + 2]] : [])) // prettier-ignore
        const writable = folders.filter(({ write }) => write).map(({ path }) => path)
        expect(written.sort()).toEqual([place.own, ...writable].sort())
        // Its words are in the one plan alone, where no option is looked for.
        expect(program.slice(0, 2)).toEqual([NODE, PROGRAM_IN_BOX])
        expect(program).toHaveLength(3)
        const inside = JSON.parse(program[2]!) as { args: string[]; proxy: unknown }
        expect(inside.args.slice(inside.args.length - args.length)).toEqual(args)
        expect(inside.proxy !== null).toBe(internet)
        expect(all.join('\n')).not.toContain(VALUE)
        // Everything of Score's but this connector's own things stays out.
        const shown = options.filter((one) => one.startsWith('/srv/work'))
        for (const path of shown) expect(path.startsWith(place.top)).toBe(true)
        expect(shown.includes(place.top)).toBe(false)
        expect(shown.includes(place.way)).toBe(internet)
      },
    ),
    { numRuns: 300 },
  )
  vi.unstubAllEnvs()
})

test('a folder of Score’s can’t be shown, whatever stands in the plan', () => {
  const place = programPlace('/srv/work/desks', 'one')
  for (const write of [false, true])
    for (const path of ['/home/x/.score', '/home/x', '/home/x/.score/deep', '/']) {
      const plan: BoxPlan = {
        ...{ id: 'one', place, own: place.own, starts: { with: 'node', file: null }, args: [] },
        ...{ code: null, internet: false, values: {}, folders: [{ path, write }] },
      }
      expect(confinementProblem(boxConfinement(plan, NODE), ['/home/x/.score'])).not.toBeNull()
    }
})

test('any command: a package has one fixed version, a file stays in its folder or under /usr, and there is no shell', () => {
  const command = fc.oneof(
    { withCrossShrink: true },
    fc.constantFrom('npx', 'npx', 'uvx', 'uvx', 'node', 'python3', 'sh', '/bin/bash', 'npm', 'env', '../x', '~/x', '/etc/x', '/usr/../etc/x', './run', 'bin/run'), // prettier-ignore
    fc.string({ minLength: 1 }),
  )
  const spec = fc.oneof(
    word,
    fc.constantFrom('name@1.2.3', 'name==1.2.3'),
    fc.constantFrom('-y', '-p', '--from', '--', 'name', 'name@latest', 'name@^1.2.3', 'name@1.2.3', '@scope/name@1.2.3', 'name==1.2', 'name>=1', 'name@1', 'git+https://x.example/a', 'name@npm:other@1.0.0', '-c'), // prettier-ignore
  )
  let packages = 0
  fc.assert(
    fc.property(command, fc.array(spec, { maxLength: 5 }), fc.boolean(), (one, args, copied) => {
      const means = meaningOf(one, args, copied)
      if (means.kind === 'no') {
        expect(means.why).toMatch(/\.$/)
        return
      }
      // What isn't a word for npx or uvx themselves goes to the program as it is.
      expect(args.slice(args.length - means.args.length)).toEqual(means.args)
      if (means.kind === 'package') {
        packages += 1
        expect(means.version).toMatch(/^\d+(?:\.\d+)*[\w.+-]*$/)
        expect(means.name).not.toMatch(/^[-.]|\.\.|:|\s/)
      }
      if (means.kind === 'system') {
        expect(means.path.startsWith('/usr/')).toBe(true)
        expect(means.path).not.toMatch(/\/(?:ba|da|z)?sh$|(?:^|\/)\.\.(?:\/|$)/)
      }
      if (means.kind === 'copied') expect(means.path).not.toMatch(/^\/|(?:^|\/)\.\.(?:\/|$)/)
    }),
    { numRuns: 3000 },
  )
  expect(packages).toBeGreaterThan(20)
})

test.each([
  ['npx', ['-y', '@example/notes@1.2.3', '--root', '/x'], { name: '@example/notes', version: '1.2.3', bin: null, args: ['--root', '/x'] }],
  ['npx', ['-p', 'notes@1.2.3', 'serve', 'a'], { name: 'notes', bin: 'serve', args: ['a'] }],
  ['uvx', ['notes==2.0'], { from: 'PyPI', name: 'notes', version: '2.0', args: [] }],
  ['uvx', ['--from', 'notes[web]@2.0', 'serve'], { name: 'notes[web]', bin: 'serve' }],
])('%s %j', (command, args, wanted) => {
  expect(meaningOf(command, args, false)).toMatchObject({ kind: 'package', ...wanted })
}) // prettier-ignore

test.each(['notes', 'notes@latest', 'notes@1', 'notes@^1.2.3', 'notes@1.2.x'])(
  'npx %s asks for a fixed version',
  (spec) => {
    expect(meaningOf('npx', [spec], false)).toMatchObject({
      kind: 'no',
      why: expect.stringContaining('Fix the version') as string,
    })
  },
)
