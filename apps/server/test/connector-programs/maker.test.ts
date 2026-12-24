import fc from 'fast-check'
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs' // prettier-ignore
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import type { BoxPlan } from '../../src/connector-programs/box-start.ts'
import { CODE_MAX_BYTES, hashFolder } from '../../src/connector-programs/code-folder.ts'
import { createProgramMaker } from '../../src/connector-programs/maker.ts'
import { preparePlace, programPlace } from '../../src/connector-programs/place.ts'
import { meaningOf, type Meaning } from '../../src/connector-programs/words.ts'
import { dir } from '../db-helpers.ts'

// Where a program's code comes from. What fetches is made up here: it writes what npm or uv would.

type Package = Extract<Meaning, { kind: 'package' }>
const NODE = process.execPath
const never = new AbortController().signal
const write = (path: string, text: string, mode = 0o600) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text, { mode })
}
function setUp(fetched: (into: string) => void = () => undefined, code: number | null = 0) {
  const plans: BoxPlan[] = []
  const maker = createProgramMaker({
    node: NODE,
    find: { npm: () => '/srv/npm/bin/npm-cli.js', uv: () => '/usr/bin/uv' },
    keeper: {
      alone(plan: BoxPlan) {
        plans.push(plan)
        fetched(join(plan.own, 'code'))
        return Promise.resolve({ code, said: '' })
      },
    },
  })
  const at = { id: 'notes', base: join(dir, 'work', 'desks') }
  return { maker, at, plans, place: programPlace(at.base, at.id) }
}
const npx = (...args: string[]) => meaningOf('npx', args, false) as Package
const uvx = (...args: string[]) => meaningOf('uvx', args, false) as Package
const npmPackage = (into: string, name: string, manifest: Record<string, unknown>) => {
  write(join(into, 'node_modules', name, 'package.json'), JSON.stringify(manifest))
  write(join(into, 'node_modules', name, 'dist', 'main.js'), 'run()')
}

test('npm: a box of its own, no script, one version; then the file of its command, by Node', async () => {
  const { maker, at, plans, place } = setUp((into) =>
    npmPackage(into, '@example/notes', { version: '1.2.3', bin: { notes: 'dist/main.js', other: 'x' } }),
  ) // prettier-ignore
  const code = await maker.fetch(at, npx('-y', '@example/notes@1.2.3', '--root'), never)
  expect(code.start).toEqual({
    with: 'node',
    file: 'node_modules/@example/notes/dist/main.js',
  })
  const [plan] = plans
  expect(plan).toMatchObject({ internet: true, folders: [], values: {}, code: null })
  expect(plan!.args).toEqual(expect.arrayContaining(['install', '--ignore-scripts']))
  expect(plan!.args.slice(-2)).toEqual(['--', '@example/notes@1.2.3'])
  // It writes in a folder of its own, not in the one the program keeps things in.
  expect(plan!.own.startsWith(join(place.top, 'fetch-'))).toBe(true)
  expect(readdirSync(place.top).sort()).toEqual([code.folder, 'own', 'way'].sort())
  await maker.forget(at)
  expect(existsSync(place.top)).toBe(false)
})

test('PyPI: only what is built already; then its command, by Python', async () => {
  const { maker, at, plans } = setUp((into) => write(join(into, 'bin', 'serve'), 'run()'))
  const code = await maker.fetch(at, uvx('--from', 'notes[web]==2.0', 'serve', '--x'), never)
  expect(code.start).toEqual({ with: 'python', file: 'bin/serve' })
  const { args } = plans[0]!
  expect(args[args.indexOf('--only-binary') + 1]).toBe(':all:')
  expect(args.slice(-2)).toEqual(['--', 'notes[web]==2.0'])
})

test.each([
  ['another version', { version: '9.9.9', bin: 'dist/main.js' }, 'Another version'],
  ['no command', { version: '1.2.3' }, 'no such command'],
  ['two commands and none named like it', { version: '1.2.3', bin: { a: 'dist/main.js', b: 'dist/main.js' } }, 'no such command'],
  ['a command outside the folder', { version: '1.2.3', bin: '../../../../../../../../etc/hostname' }, 'no such command'],
  ['a command of the prototype', { version: '1.2.3', bin: { x: 'a', y: 'b' } }, 'no such command'],
])('%s is refused, and nothing stays', async (_, manifest, why) => {
  const { maker, at, place } = setUp((into) => npmPackage(into, 'notes', manifest))
  await expect(maker.fetch(at, npx('notes@1.2.3'), never)).rejects.toThrow(why)
  expect(readdirSync(place.top).sort()).toEqual(['own', 'way'])
}) // prettier-ignore

test('a fetch that fails, is cut off or was killed with Score leaves nothing', async () => {
  for (const code of [1, null]) {
    const { maker, at, place } = setUp((into) => write(join(into, 'half'), 'x'), code)
    mkdirSync(join(place.top, 'fetch-0123456789abcdef'), { recursive: true, mode: 0o700 })
    chmodSync(place.top, 0o700)
    await expect(maker.fetch(at, npx('notes@1.2.3'), never)).rejects.toThrow('couldn’t be fetched')
    expect(readdirSync(place.top).sort()).toEqual(['own', 'way'])
  }
})

test('a folder is copied without Git and keys, links as links; what isn’t a program there is refused', async () => {
  const { maker, at, place } = setUp()
  const source = join(dir, 'source')
  write(join(source, 'run'), 'x', 0o700)
  write(join(source, 'lib', 'a.js'), 'a')
  write(join(source, 'lib', 'made-up.pem'), 'key')
  write(join(source, '.git', 'config'), 'x')
  symlinkSync('lib/a.js', join(source, 'link'))
  const code = await maker.code(at, { kind: 'copied', path: 'run', args: [] }, source)
  const copy = join(place.top, code!.folder!)
  expect(readdirSync(copy, { recursive: true }).sort()).toEqual(['lib', 'lib/a.js', 'link', 'run'])
  const row = { ...at, code } as Parameters<typeof maker.other>[0]
  expect(await maker.other(row, code!)).toBeNull()
  write(join(source, 'lib', 'a.js'), 'changed by an agent')
  expect(await maker.other(row, code!)).toBeNull()
  expect(readFileSync(join(copy, 'lib', 'a.js'), 'utf8')).toBe('a')
  for (const path of ['lib/a.js', 'lib', 'link', 'none'])
    await expect(maker.code(at, { kind: 'copied', path, args: [] }, source)).rejects.toThrow('can be started') // prettier-ignore
  await maker.tidy(at, code)
  expect(readdirSync(place.top).sort()).toEqual([code!.folder, 'own', 'way'].sort())
  // Too much is refused, and what was copied until then goes.
  write(join(source, 'large'), '')
  truncateSync(join(source, 'large'), CODE_MAX_BYTES + 1)
  await expect(maker.code(at, { kind: 'copied', path: 'run', args: [] }, source)).rejects.toThrow('1 GB') // prettier-ignore
  expect(readdirSync(place.top).sort()).toEqual([code!.folder, 'own', 'way'].sort())
}, 60_000)

// NEW R3-11c: the hash is another one for any change that could make another program of it.
test('any change of a name, a byte, a right, a link or a place is another hash', async () => {
  let n = 0
  const name = fc.stringMatching(/^[a-z]{1,3}$/)
  await fc.assert(
    fc.asyncProperty(
      fc.uniqueArray(fc.tuple(name, name, fc.string()), {
        ...{ minLength: 1, maxLength: 6, selector: ([folder, file]) => `${folder}/${file}` },
      }),
      fc.constantFrom('byte', 'name', 'right', 'link', 'folder', 'more'),
      async (files, change) => {
        const root = join(dir, `hash-${(n += 1)}`)
        for (const [folder, file, text] of files) write(join(root, `d-${folder}`, file), text)
        const before = await hashFolder(root)
        cpSync(root, `${root}-same`, { recursive: true })
        expect(await hashFolder(`${root}-same`)).toEqual(before)
        const [folder, file, text] = files[0]!
        const path = join(root, `d-${folder}`, file)
        if (change === 'byte') writeFileSync(path, `${text}.`)
        if (change === 'name') renameSync(path, `${path}-other`)
        if (change === 'right') chmodSync(path, 0o700)
        if (change === 'link') {
          renameSync(path, `${path}.old`)
          symlinkSync(`${file}.old`, path)
        }
        if (change === 'folder') renameSync(join(root, `d-${folder}`), join(root, `e-${folder}`))
        if (change === 'more') mkdirSync(join(root, 'empty'))
        expect((await hashFolder(root)).hash).not.toBe(before.hash)
      },
    ),
    { numRuns: 100 },
  )
}, 60_000)

// NEW R3-11h: whatever the links look like, a copy that is taken holds all that its names lead to.
test('any links, in a file or in a folder above it: a copy that is taken leads nowhere else', async () => {
  let n = 0
  let taken = 0
  let refused = 0
  const step = fc.constantFrom('..', '.', 'a', 'b', 'l0', 'l1', 'l2', 'main.js')
  const target = fc.oneof(
    { weight: 6, arbitrary: fc.array(step, { minLength: 1, maxLength: 5 }).map((all) => all.join('/')) }, // prettier-ignore
    fc.constantFrom('OUT', 'OUT/main.js', '/usr/bin/true', '/proc/self/cwd'),
  )
  const link = fc.record({ in: fc.constantFrom('', 'a/', 'a/b/'), to: target })
  await fc.assert(
    fc.asyncProperty(fc.array(link, { minLength: 1, maxLength: 3 }), async (links) => {
      const top = join(dir, `links-${(n += 1)}`)
      const root = join(top, 'x', 'copy')
      const out = join(top, 'work')
      write(join(out, 'main.js'), 'the agent’s')
      write(join(root, 'a', 'b', 'main.js'), 'ours')
      links.forEach(({ in: folder, to }, at) =>
        symlinkSync(to.replace('OUT', out), join(root, `${folder}l${at}`)),
      )
      const ok = await hashFolder(root).then(
        () => true,
        (error: Error) => {
          expect(error.message).toContain('leads out')
          return false
        },
      )
      // The kernel says where each one leads.
      const leads = links.map(({ in: folder }, at) => {
        try {
          return realpathSync(join(root, `${folder}l${at}`))
        } catch {
          return null
        }
      })
      const away = leads.some((path) => path !== null && path !== root && !path.startsWith(`${root}/`)) // prettier-ignore
      if (ok) taken += 1
      else refused += 1
      if (away) expect(ok).toBe(false)
    }),
    { numRuns: 400 },
  )
  expect(taken).toBeGreaterThan(40)
  expect(refused).toBeGreaterThan(40)
}, 60_000)

test('a package with a compiled command starts it by itself; one in Python by Python', async () => {
  const { maker, at } = setUp((into) => write(join(into, 'bin', 'serve'), '\x7fELF…', 0o700))
  const code = await maker.fetch(at, uvx('serve==1.0'), never)
  expect(code).toMatchObject({ start: { with: 'itself', file: 'bin/serve' }, runtime: null })
})

test('the program of this computer that runs the copy is part of what is approved', async () => {
  const source = join(dir, 'source')
  write(join(source, 'server.mjs'), 'x')
  const node = join(dir, 'node')
  write(node, 'one Node', 0o700)
  const maker = createProgramMaker({ node, keeper: { alone: () => Promise.reject(new Error()) } })
  const at = { id: 'notes', base: join(dir, 'work', 'desks') }
  const code = (await maker.code(at, { kind: 'runtime', with: 'node', args: ['server.mjs'] }, source))! // prettier-ignore
  const row = { ...at, code } as Parameters<typeof maker.other>[0]
  expect(await maker.other(row, code)).toBeNull()
  write(node, 'two Node', 0o700)
  const other = await maker.other(row, code)
  expect(other?.hash).toBe(code.hash)
  expect(other?.runtime).not.toBe(code.runtime)
})

test('its own folder starts empty, whatever the old one holds', async () => {
  const { maker, at, place } = setUp()
  preparePlace(at.base, place)
  write(join(place.own, 'kept'), 'x')
  // One that can’t be deleted by just asking: it is out of the way all the same.
  mkdirSync(join(place.own, 'shut', 'in'), { recursive: true })
  chmodSync(join(place.own, 'shut'), 0o000)
  await maker.emptyOwn(at)
  expect(readdirSync(place.own)).toEqual([])
  for (const name of readdirSync(place.top))
    if (name.startsWith('old-')) chmodSync(join(place.top, name, 'shut'), 0o700)
  await maker.tidy(at, null)
  expect(readdirSync(place.top).sort()).toEqual(['own', 'way'])
})
