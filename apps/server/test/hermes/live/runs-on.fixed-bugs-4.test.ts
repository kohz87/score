import fc from 'fast-check'
import { expect, test } from 'vitest'
import { describeRunsOn, hostIs, type TerminalSettings } from '../../../src/hermes/runs-on.ts'

// 11.8a Sonnet security review (2026-10-24), as properties: SSH to this machine in any spelling separates nothing,
// and Docker settings that hand over the machine are "not separated" however the path is written.
const me = { names: ['box.example.lan'], addresses: ['192.168.1.20', 'fe80::1'] }
const home = '/home/me'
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
const octet = fc.integer({ min: 0, max: 255 })

test('any 127.x.y.z address, bracketed, padded or upper-cased, is this machine', () => {
  fc.assert(
    fc.property(octet, octet, octet, fc.constantFrom('', ' ', '  '), (a, b, c, pad) => {
      expect(hostIs(`${pad}127.${a}.${b}.${c}${pad}`, me)).toBe('same')
    }),
  )
  for (const host of [
    '0.0.0.0',
    '::',
    '[::1]',
    '0:0:0:0:0:0:0:1',
    '::FFFF:127.0.0.9',
    '::ffff:7f00:1',
  ])
    expect(hostIs(host, me), host).toBe('same')
})

test('localhost and every *.localhost name is this machine, in any case, with or without a trailing dot', () => {
  fc.assert(
    fc.property(
      fc.stringMatching(/^[a-z][a-z0-9-]{0,10}$/),
      fc.boolean(),
      fc.boolean(),
      (label, dot, upper) => {
        const name = `${label}.localhost${dot ? '.' : ''}`
        expect(hostIs(upper ? name.toUpperCase() : name, me)).toBe('same')
      },
    ),
  )
})

test('an address that is not loopback and not one of this machine’s own is another machine', () => {
  fc.assert(
    fc.property(octet, octet, octet, octet, (a, b, c, d) => {
      fc.pre(a !== 127 && a !== 0 && `${a}.${b}.${c}.${d}` !== '192.168.1.20')
      expect(hostIs(`${a}.${b}.${c}.${d}`, me)).toBe('other')
    }),
  )
})

test('a plain name is only "name": Score checks the spelling, it cannot see where DNS points', () => {
  fc.assert(
    fc.property(fc.stringMatching(/^[a-z][a-z0-9-]{2,12}(\.[a-z]{2,6}){0,2}$/), (host) => {
      fc.pre(
        host !== 'box' &&
          !host.startsWith('box.') &&
          !host.endsWith('localhost') &&
          host !== 'localhost',
      )
      fc.pre(host.split('.')[0] !== 'box')
      expect(hostIs(host, me)).toBe('name')
    }),
  )
})

// A path under a system folder (or the home's hidden folders), written with noise that normalises away.
const system = fc.constantFrom(
  '/etc',
  '/proc',
  '/sys',
  '/dev',
  '/boot',
  '/run',
  '/var/lib/docker',
  '/home/me/.ssh',
  '/home/me/.hermes',
)
const noise = fc.constantFrom(
  (p: string) => p,
  (p: string) => p.replace('/', '//'),
  (p: string) => `/tmp/..${p}`,
  (p: string) => `${p}/./`,
  (p: string) => `${p}/x/..`,
)

test('a mount of this machine’s system folders or the home’s hidden folders is "not separated", however spelled', () => {
  fc.assert(
    fc.property(system, noise, fc.boolean(), (path, spell, readOnly) => {
      const volume = `${spell(path)}:/mnt${readOnly ? ':ro' : ''}`
      const runsOn = describeRunsOn(docker({ dockerVolumes: [volume] }), me, home)
      expect(runsOn.separated, volume).toBe('no')
      expect(runsOn.separatedTools).toEqual([])
    }),
  )
})

test('every privileged, host-namespace or capability option hands the container this machine', () => {
  const options = fc.constantFrom(
    ['--privileged'],
    ['--privileged=1'],
    ['--privileged=yes'],
    ['--network', 'host'],
    ['--net=host'],
    ['--pid=host'],
    ['--ipc=host'],
    ['--cap-add', 'NET_ADMIN'],
    ['--device', '/dev/sda'],
    ['--security-opt', 'seccomp=unconfined'],
    ['--volumes-from', 'other'],
  )
  fc.assert(
    fc.property(
      options,
      fc.array(fc.constantFrom('--rm', '--init'), { maxLength: 2 }),
      (opt, others) => {
        const runsOn = describeRunsOn(docker({ dockerExtraArgs: [...others, ...opt] }), me, home)
        expect(runsOn.separated).toBe('no')
      },
    ),
  )
  expect(
    describeRunsOn(docker({ dockerExtraArgs: ['--privileged=false'] }), me, home).separated,
  ).toBe('partly')
})

test('a named volume or a project folder inside the home is the usual workspace: partly separated', () => {
  fc.assert(
    fc.property(fc.stringMatching(/^[a-z][a-z0-9_-]{0,12}$/), (name) => {
      expect(describeRunsOn(docker({ dockerVolumes: [`${name}:/data`] }), me, home).separated).toBe(
        'partly',
      )
      expect(
        describeRunsOn(docker({ dockerVolumes: [`/home/me/${name}:/w`] }), me, home).separated,
      ).toBe('partly')
    }),
  )
})

test('settings Score cannot read are "unknown", never guessed as safe', () => {
  for (const extra of [
    { dockerVolumes: 'x' },
    { dockerExtraArgs: [1, 2] },
    { dockerForwardEnv: { a: 1 } },
  ])
    expect(describeRunsOn(docker(extra), me, home).separated).toBe('unknown')
})
