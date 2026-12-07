import fc from 'fast-check'
import { expect, test } from 'vitest'
import { describeRunsOn, type TerminalSettings } from '../../../src/hermes/runs-on.ts'

// Property versions of the 11.12a "runs on" fixes (4564a0b1, a0f7b0bd): what counts as handing this machine to a
// Docker container, however the option or path is spelled.
const me = { names: ['box.example.lan'], addresses: ['127.0.0.1'] }
const HOME = '/home/me'
const docker = (extra: Partial<TerminalSettings>): TerminalSettings => ({
  backend: 'docker',
  dockerImage: null,
  dockerNetwork: null,
  dockerMountCwd: null,
  dockerRunAsHostUser: null,
  dockerVolumes: [],
  dockerExtraArgs: [],
  dockerForwardEnv: [],
  sshHost: null,
  sshUser: null,
  sshPort: null,
  ...extra,
})
const separatedFor = (extra: Partial<TerminalSettings>) =>
  describeRunsOn(docker(extra), me, HOME).separated

const word = fc.stringMatching(/^[a-z][a-z0-9]{0,7}$/u)
const segments = fc.array(word, { maxLength: 3 })
// A path spelled with extra slashes and a harmless "x/.." detour, which must not change what it points at.
const spelled = (path: string, slashes: number, detour: boolean) => {
  const parts = path.split('/').filter(Boolean)
  const body = detour && parts.length ? [parts[0]!, 'x', '..', ...parts.slice(1)] : parts
  return '/'.repeat(slashes) + body.join('/'.repeat(slashes))
}
const spelling = fc.record({ slashes: fc.integer({ min: 1, max: 3 }), detour: fc.boolean() })
const containerSide = word.map((name) => `:/${name}`)

test('--privileged=<any value but false/0> and --volumes-from <any> give the host; an explicit false does not', () => {
  const truthy = word.filter((value) => value !== 'false')
  fc.assert(
    fc.property(truthy, word, (value, container) => {
      expect(separatedFor({ dockerExtraArgs: [`--privileged=${value}`] })).toBe('no')
      expect(separatedFor({ dockerExtraArgs: ['--volumes-from', container] })).toBe('no')
      expect(separatedFor({ dockerExtraArgs: [`--volumes-from=${container}`] })).toBe('no')
    }),
    { numRuns: 60 },
  )
  expect(separatedFor({ dockerExtraArgs: ['--privileged=false'] })).toBe('partly')
  expect(separatedFor({ dockerExtraArgs: ['--privileged=0'] })).toBe('partly')
})

test('a mount of a system tree, in any spelling, gives the host', () => {
  const trees = ['/etc', '/proc', '/sys', '/dev', '/boot', '/run', '/var/run', '/var/lib/docker']
  fc.assert(
    fc.property(
      fc.constantFrom(...trees),
      segments,
      spelling,
      containerSide,
      (tree, below, spell, target) => {
        const path = spelled([tree, ...below].join('/'), spell.slashes, spell.detour)
        expect(separatedFor({ dockerVolumes: [`${path}${target}`] }), path).toBe('no')
        expect(separatedFor({ dockerExtraArgs: ['--volume', `${path}${target}`] }), path).toBe('no')
        expect(
          separatedFor({ dockerExtraArgs: [`--mount`, `type=bind,source=${path},target=/t`] }),
          path,
        ).toBe('no')
      },
    ),
    { numRuns: 80 },
  )
})

test('a ".." that climbs out of a harmless folder into a system tree or the home is still the host', () => {
  fc.assert(
    fc.property(
      word,
      fc.constantFrom('/etc', '/proc', '/home/me/.ssh', '/home/me', '/home'),
      (folder, target) => {
        const path = `/opt/${folder}/..${'/..'}${target}`
        expect(separatedFor({ dockerVolumes: [`${path}:/x`] }), path).toBe('no')
      },
    ),
    { numRuns: 40 },
  )
})

test('the home, its parents and its hidden folders give the host; a project folder or any other path does not', () => {
  fc.assert(
    fc.property(word, segments, spelling, (name, below, spell) => {
      const hidden = spelled([HOME, `.${name}`, ...below].join('/'), spell.slashes, spell.detour)
      expect(separatedFor({ dockerVolumes: [`${hidden}:/k`] }), hidden).toBe('no')
      const project = spelled([HOME, name, ...below].join('/'), spell.slashes, spell.detour)
      expect(separatedFor({ dockerVolumes: [`${project}:/w`] }), project).toBe('partly')
      const elsewhere = spelled(['/opt', name, ...below].join('/'), spell.slashes, spell.detour)
      expect(separatedFor({ dockerVolumes: [`${elsewhere}:/w`] }), elsewhere).toBe('partly')
    }),
    { numRuns: 80 },
  )
  for (const parent of [
    '/',
    '/home',
    '/home/me',
    '/home/me/',
    '/home/me/.',
    '~',
    '$HOME',
    '${HOME}',
  ])
    expect(separatedFor({ dockerVolumes: [`${parent}:/h`] }), parent).toBe('no')
})

test('~ and $HOME expand to the home before the check', () => {
  fc.assert(
    fc.property(word, fc.constantFrom('~', '$HOME', '${HOME}'), (name, home) => {
      expect(separatedFor({ dockerVolumes: [`${home}/.${name}:/k`] })).toBe('no')
      expect(separatedFor({ dockerVolumes: [`${home}/${name}:/w`] })).toBe('partly')
    }),
    { numRuns: 40 },
  )
})

test('a named volume or an everyday folder is "partly", never "no", and the Docker socket always is', () => {
  fc.assert(
    fc.property(word, segments, (name, below) => {
      expect(separatedFor({ dockerVolumes: [`vol${name}:/data`] })).toBe('partly')
      expect(separatedFor({ dockerVolumes: [`/var/${name}x/${below.join('/')}:/data`] })).toBe(
        'partly',
      )
      expect(separatedFor({ dockerVolumes: [`/opt/${name}/docker.sock:/s`] })).toBe('no')
      expect(separatedFor({ dockerVolumes: [`/var/run/docker.sock:/${name}`] })).toBe('no')
    }),
    { numRuns: 60 },
  )
})

test('a giving-host mount makes the verdict "no" with nothing separated, whatever else is set', () => {
  fc.assert(
    fc.property(fc.boolean(), fc.boolean(), fc.boolean(), (network, cwd, asHost) => {
      const runsOn = describeRunsOn(
        docker({
          dockerVolumes: ['/etc:/etc:ro'],
          dockerNetwork: network,
          dockerMountCwd: cwd,
          dockerRunAsHostUser: asHost,
        }),
        me,
        HOME,
      )
      expect(runsOn.separated).toBe('no')
      expect(runsOn.separatedTools).toEqual([])
      expect(runsOn.hostTools).toEqual([])
    }),
    { numRuns: 20 },
  )
})
