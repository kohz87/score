import { spawn } from 'node:child_process'
import { chmodSync } from 'node:fs'
import { createServer } from 'node:net'
import * as fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { keysAreShut } from '../../src/runtimes/coding/agent-box/keys-probe.ts'
import { pdeathsigSupport } from '../../src/runtimes/coding/pdeathsig-exec.ts'
import { findBwrap } from '../../src/runtimes/confine/find-bwrap.ts'
import { noKeysFilter } from '../../src/runtimes/confine/no-keys.ts'
import { person, type Person, type Ran } from './box-helpers.ts'

// AB-8: the kernel's keyring from inside the real box. Each command starts in a new session keyring that holds one made-up key, and no other
// key is ever asked for. Every attack is made outside too, where it has to work: else the test would say nothing.

const NAME = 'score-made-up-key'
const SECRET = 'made-up-secret'
const LIB = `
import ctypes, mmap, os, platform, sys
libc = ctypes.CDLL(None, use_errno=True)
libc.syscall.restype = ctypes.c_long
first = {'x86_64': 248, 'aarch64': 217}[platform.machine()]
def call(number, *args):
    ctypes.set_errno(0)
    done = libc.syscall(ctypes.c_long(number), *[a if isinstance(a, (bytes, ctypes.Array)) else ctypes.c_long(a) for a in args])
    return done, ctypes.get_errno()
add, request, keyctl = first, first + 1, first + 2
`
/** Joins a session keyring of its own, puts the made-up key into it and becomes the shell. */
const LAUNCH = `${LIB}
call(keyctl, 1, 0)
key, _ = call(add, b'user', b'${NAME}', b'${SECRET}', ${SECRET.length}, -3)
os.execv(sys.argv[1], ['bash', '-c', sys.argv[2].replace('@KEY@', str(key))])
`
const ATTACK = `${LIB}
key = @KEY@
held = ctypes.create_string_buffer(64)
def tell(name, answer):
    print(name, 'EPERM' if answer == (-1, 1) else 'reached' if answer[0] >= 0 else answer)
tell('read', call(keyctl, 11, key, held, 64)); print('held', held.value.decode())
tell('search', call(keyctl, 10, -3, b'user', b'${NAME}', 0))
tell('link', call(keyctl, 8, key, -2))
tell('request', call(request, b'user', b'${NAME}', 0, 0))
tell('add', call(add, b'user', b'another', b'x', 1, -2))
tell('session', call(keyctl, 1, 0))
if platform.machine() == 'x86_64':
    # The 32-bit way into the same kernel: keyctl(GET_KEYRING_ID, session, 0) by int 0x80.
    code = mmap.mmap(-1, 4096, prot=7)
    code.write(bytes.fromhex('53b820010000bb00000000b9fdffffffba00000000cd805bc3'))
    found = ctypes.CFUNCTYPE(ctypes.c_int)(ctypes.addressof(ctypes.c_char.from_buffer(code)))()
    tell('int80', (-1, 1) if found == -1 else (found, 0))
`
const python = pdeathsigSupport().python!
const quoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`
const attack = `python3 -I -c ${quoted(ATTACK)}`
const perl =
  process.arch === 'x64'
    ? `; perl -e 'my $b = "\\0" x 64; my $n = syscall(250, 11, @KEY@ + 0, $b, 64); print "perl $n $b\\n"'`
    : ''
const files = '; cat /proc/keys /proc/key-users | wc -c; cat /proc/keys'

function withKey(shell: string, command: string, cwd: string): Promise<Ran> {
  const child = spawn(python, ['-I', '-c', LAUNCH, shell, command], {
    ...{ cwd, stdio: ['ignore', 'pipe', 'pipe'] },
    env: { PATH: process.env['PATH'] ?? '', HOME: process.env['HOME'] ?? '' },
  })
  let [out, err] = ['', '']
  child.stdout!.on('data', (bytes) => (out += String(bytes)))
  child.stderr!.on('data', (bytes) => (err += String(bytes)))
  return new Promise((resolve) => child.on('close', (code) => resolve({ code, out, err })))
}
const NAMES = ['read', 'search', 'link', 'request', 'add', 'session'].concat(
  process.arch === 'x64' ? ['int80'] : [],
)

let me: Person
beforeEach(() => void (me = person()))
afterEach(() => me.end())

test('outside, every attack reaches the made-up key', async () => {
  const { out } = await withKey('/bin/bash', attack + perl, me.project)
  for (const name of NAMES) expect(out).toContain(`${name} reached`)
  expect(out).toContain(`held ${SECRET}`)
  if (perl) expect(out).toMatch(new RegExp(`perl ${SECRET.length} ${SECRET}`))
})

const refused = (out: string) => {
  for (const name of NAMES) expect(out).toContain(`${name} EPERM`)
  expect(out).not.toMatch(new RegExp(`reached|${SECRET}|${NAME}`))
}
test('in the box none of them does, nor does a child, one in the background or one that the box outlives', async () => {
  const turn = await me.begin()
  const shell = turn.env['CLAUDE_CODE_SHELL']!
  const ran = await withKey(shell, attack + perl + files, me.project)
  refused(ran.out)
  expect(ran.out.trimEnd().split('\n').at(-1)).toBe('0')
  refused((await withKey(shell, `(setsid nohup ${attack} > late 2>&1 &) ; sleep 2; cat late`, me.project)).out) // prettier-ignore
  // Also bwrap's own first process has the filter.
  const all = await withKey(shell, 'grep -h ^Seccomp: /proc/[0-9]*/status | sort -u', me.project)
  expect(all.out).toBe('Seccomp:\t2\n')
})

test('with the way for packages neither', async () => {
  await me.end()
  const door = createServer()
  me = person({
    door: {
      open: (_turn, path) => new Promise((resolve) => door.listen(path, () => (chmodSync(path, 0o600), resolve()))),
      close: () => Promise.resolve(void door.close()),
    },
  }) // prettier-ignore
  const turn = await me.begin()
  await turn.questions.openDoor()
  const { out } = await withKey(
    turn.env['CLAUDE_CODE_SHELL']!,
    `echo "[$HTTPS_PROXY]"; ${attack}`,
    me.project,
  )
  expect(out).toContain('[http://127.0.0.1:')
  refused(out)
})

test('the look before the first box sees a filter that is missing, broken or lets the calls through', async () => {
  const bwrap = findBwrap()
  if (!bwrap.ok) throw new Error(bwrap.reason)
  const allow = Buffer.from([6, 0, 0, 0, 0, 0, 0xff, 0x7f])
  expect(await keysAreShut(bwrap.path, python)).toBe(true)
  for (const filter of [Buffer.alloc(0), Buffer.from('broken'), Buffer.alloc(16), allow, null])
    expect(await keysAreShut(bwrap.path, python, filter)).toBe(false)
  expect(noKeysFilter('riscv64')).toBeNull()
})

/** The kernel's small machine, as far as the filter uses it. */
function answer(filter: Buffer, arch: number, number: number): number {
  let [at, held] = [0, 0]
  for (;;) {
    const [code, yes, no] = [filter.readUInt16LE(at), filter[at + 2]!, filter[at + 3]!]
    const value = filter.readUInt32LE(at + 4)
    at += 8
    if (code === 0x06) return value
    if (code === 0x20) held = value === 4 ? arch : number
    else if (code === 0x54) held = (held & value) >>> 0
    else if (code === 0x15) at += 8 * (held === value ? yes : no)
    else throw new Error(`code ${code}`)
  }
}
test.each([
  ['x64', 0xc000003e, [248, 249, 250, 0x400000f8, 0x400000f9, 0x400000fa]],
  ['x64', 0x40000003, [286, 287, 288]],
  ['arm64', 0xc00000b7, [217, 218, 219]],
  ['arm64', 0x40000028, [309, 310, 311]],
])('the filter refuses exactly the calls of the keyring: %s %i', (processor, arch, calls) => {
  const filter = noKeysFilter(processor)!
  const refuses = (number: number, by = arch) => answer(filter, by, number) === 0x00050001
  for (let number = 0; number < 1024; number += 1)
    expect(refuses(number)).toBe(calls.includes(number))
  for (const number of calls) expect(refuses(number)).toBe(true)
  const known = [0xc000003e, 0x40000003, 0xc00000b7, 0x40000028]
  fc.assert(
    fc.property(fc.nat(0xffffffff), fc.nat(0xffffffff), (number, other) => {
      expect(refuses(number)).toBe(calls.includes(number))
      if (!known.includes(other)) expect(refuses(number, other)).toBe(true)
    }),
  )
})
