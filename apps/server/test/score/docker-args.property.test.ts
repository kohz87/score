import fc from 'fast-check'
import { expect, test } from 'vitest'
import {
  containerName,
  createArgs,
  folderProblem,
  killArgs,
  killNamedArgs,
  listArgs,
  startArgs,
  stateArgs,
  type DockerTarget,
} from '../../src/runtimes/score/sandbox/docker-args.ts'

// 13 #13: the container options are exactly the fixed list.

const hex = (length: number) =>
  fc.string({
    unit: fc.constantFrom(...'0123456789abcdef'),
    minLength: length,
    maxLength: length,
  })
const folder = fc
  .array(
    fc
      .string({ unit: 'binary', minLength: 1, maxLength: 12 })
      .filter((name) => !/[/,"'`\\\p{Cc}\u2028\u2029\uFFFD]/u.test(name) && !/^\.\.?$/.test(name)),
    { minLength: 1, maxLength: 5 },
  )
  .map((names) => `/${names.join('/')}`)
const target: fc.Arbitrary<DockerTarget> = fc.record({
  installationId: hex(16),
  sandboxId: fc.uuid(),
  image: fc.record({
    name: fc.constantFrom('node', 'node:24-bookworm', 'registry.example:5000/team/tools'),
    digest: hex(64).map((digest) => `sha256:${digest}`),
  }),
  folder,
  hooksReadOnly: fc.boolean(),
  network: fc.boolean(),
  uid: fc.integer({ min: 1, max: 2 ** 31 }),
  gid: fc.integer({ min: 0, max: 2 ** 31 }),
})
const command = fc.oneof(
  fc.string({ unit: 'binary', maxLength: 200 }).filter((text) => !text.includes('\0')),
  fc.constantFrom('--privileged', '--network=host', '-v /:/host', '--env A=b ls', '', '$(id)'),
)

test('the options are the fixed list, and the command is one argument after the image', () => {
  fc.assert(
    fc.property(target, command, (t, text) => {
      const args = createArgs(t, ['/bin/sh', '-c', text])
      // Written out here on purpose, as in RT-runtime.md 7.3: a change of the code alone fails.
      // prettier-ignore
      const fixed = [
        'create', '-i', '--pull', 'never',
        '--name', `score-${t.installationId.slice(0, 8)}-t-${t.sandboxId}`,
        '--label', `score.installation=${t.installationId}`,
        '--network', t.network ? 'bridge' : 'none',
        '--read-only', '--tmpfs', '/tmp:size=512m', '--env', 'HOME=/tmp', '--cap-drop', 'ALL',
        '--security-opt', 'no-new-privileges', '--user', `${t.uid}:${t.gid}`,
        '--pids-limit', '512', '--memory', '2g', '--cpus', '2', '--log-driver', 'none',
        '--mount', `type=bind,src=${t.folder},dst=/workspace`,
        ...(t.hooksReadOnly ? ['--tmpfs', '/workspace/.git/hooks:ro'] : []),
        '--workdir', '/workspace', '--entrypoint', '/bin/sh', `${t.image.name}@${t.image.digest}`, '-c',
      ]
      expect(args).toEqual([...fixed, text])
      const options = args.slice(0, fixed.length - 2)
      expect(options.filter((arg) => arg === '--env')).toHaveLength(1)
      for (const never of ['host', '--privileged', '--volume', '-v', '-e'])
        expect(options).not.toContain(never)
    }),
    { numRuns: 300 },
  )
})

test('a folder that --mount would read as more options is refused', () => {
  const bad = fc.constantFrom(
    ',',
    '"',
    "'",
    '`',
    '\\',
    '\0',
    '\n',
    '\r',
    '\u001b',
    '\u0085',
    '\uD800',
  )
  fc.assert(
    fc.property(target, folder, bad, fc.nat(), (t, path, character, at) => {
      expect(folderProblem(path)).toBeNull()
      const cut = 1 + (at % path.length)
      const wrong = path.slice(0, cut) + character + path.slice(cut)
      expect(folderProblem(wrong)).not.toBeNull()
      expect(() => createArgs({ ...t, folder: wrong }, ['/bin/sh'])).toThrow(TypeError)
    }),
    { numRuns: 200 },
  )
  for (const path of [
    '',
    '/',
    '//',
    'work',
    './work',
    '/work/',
    '/work/../etc',
    '/a//b',
    '/a/\uFFFD',
  ])
    expect(folderProblem(path), path).not.toBeNull()
})

test('root, odd ids, an image without a digest and a bare program are refused', () => {
  const good: DockerTarget = {
    installationId: '0'.repeat(16),
    sandboxId: '00000000-0000-4000-8000-000000000000',
    image: { name: 'node', digest: `sha256:${'0'.repeat(64)}` },
    folder: '/work',
    hooksReadOnly: false,
    network: false,
    uid: 1000,
    gid: 1000,
  }
  const sh = ['/bin/sh']
  expect(() => createArgs(good, sh)).not.toThrow()
  const wrong: Partial<DockerTarget>[] = [
    { uid: 0 },
    { uid: -1 },
    { uid: 1.5 },
    { gid: Number.NaN },
    { installationId: 'x' },
    { installationId: `${good.installationId}\n` },
    { sandboxId: good.sandboxId.replace('8', 'A') },
    { image: { ...good.image, name: '--privileged' } },
    { image: { ...good.image, name: '' } },
    { image: { ...good.image, digest: 'latest' } },
    { image: { ...good.image, digest: `${good.image.digest}0` } },
  ]
  for (const change of wrong)
    expect(() => createArgs({ ...good, ...change }, sh)).toThrow(TypeError)
  for (const program of [[], ['sh'], ['--privileged'], ['/bin/sh', '-c', 'a\0b']])
    expect(() => createArgs(good, program)).toThrow(TypeError)
})

test('a container is named by its whole id, or by the whole name Score gave it', () => {
  const id = 'c'.repeat(64)
  expect(startArgs(id)).toEqual(['start', '--attach', '--interactive', id])
  expect(killArgs(id)).toEqual(['rm', '--force', id])
  const name = containerName('0'.repeat(16), '00000000-0000-4000-8000-000000000000')
  expect(killNamedArgs(name)).toEqual(['rm', '--force', name])
  for (const wrong of ['', 'score', '--all', `${name}\n`, `${name} x`, id])
    expect(() => killNamedArgs(wrong)).toThrow(TypeError)
  expect(listArgs('0'.repeat(16)).join(' ')).toBe(
    `ps -aq --no-trunc --filter label=score.installation=${'0'.repeat(16)}`,
  )
  for (const wrong of ['', 'c'.repeat(12), 'C'.repeat(64), `${id}\n`, '--all', `${id} ${id}`])
    for (const args of [startArgs, killArgs, stateArgs])
      expect(() => args(wrong)).toThrow(TypeError)
  expect(() => listArgs('')).toThrow(TypeError)
})
