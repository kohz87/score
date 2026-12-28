import { spawnSync } from 'node:child_process'
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { PDEATHSIG_SCRIPT } from '../../src/runtimes/coding/pdeathsig-exec.ts'

// 7.7a part 2 (design 1, payload subgroup): the exec wrapper's --cgroup <dir>. Fake cgroup = a directory with a
// regular cgroup.procs file; the real kernel behaviour is covered by the opt-in systemd suite.

// The gate fd 3 is a pipe holding "g" for the launcher; the parent check needs PARENTPID to be the spawning process.
function launch(args: string[], gate = 'g') {
  return spawnSync(
    'sh',
    [
      '-c',
      `printf '%s' "$GATE" | exec /usr/bin/python3 -I "$0" "$$" 3<&0 ${args.map((a) => `'${a}'`).join(' ')}`,
      PDEATHSIG_SCRIPT,
    ],
    { env: { GATE: gate, PATH: process.env['PATH']! }, encoding: 'utf8' },
  )
}

test('--cgroup: the launcher writes its own pid to cgroup.procs, then execs; the command sees the same pid', () => {
  const dir = mkdtempSync(join(tmpdir(), 'score-wcg-'))
  writeFileSync(join(dir, 'cgroup.procs'), '')
  const r = launch(['3', '--cgroup', dir, '--', '/bin/sh', '-c', 'echo $$'])
  // Argument 2 is the gate fd; pid check: sh -c "echo $$" prints the exec'd pid == the pid the launcher wrote.
  expect(r.status).toBe(0)
  expect(readFileSync(join(dir, 'cgroup.procs'), 'utf8')).toBe(r.stdout.trim())
})

test('--cgroup: if the cgroup cannot be entered the command is NOT run (exit 6)', () => {
  const marker = join(mkdtempSync(join(tmpdir(), 'score-wcg-')), 'ran')
  const r = launch([
    '3',
    '--cgroup',
    '/nonexistent-cgroup-dir',
    '--',
    '/bin/sh',
    '-c',
    `touch ${marker}`,
  ])
  expect(r.status).toBe(6)
  expect(existsSync(marker)).toBe(false)
})

test('--cgroup needs an absolute directory and a command; the old form still works', () => {
  expect(launch(['3', '--cgroup', 'rel', '--', '/bin/true']).status).toBe(5)
  expect(launch(['3', '--cgroup', '/tmp', '--']).status).toBe(5)
  expect(launch(['3', '--', '/bin/sh', '-c', 'exit 0']).status).toBe(0)
})

test('--fds: a file Score was started with stays closed to the command; the ones below stay open', () => {
  const dir = mkdtempSync(join(tmpdir(), 'score-wfd-'))
  writeFileSync(join(dir, 'gate'), 'g')
  const inherited = openSync(join(dir, 'gate'), 'r')
  // ls reads the folder itself under the first free number.
  const openIn = (from: string) => {
    const gate = openSync(join(dir, 'gate'), 'r')
    const args = [
      '-I',
      PDEATHSIG_SCRIPT,
      String(process.pid),
      '3',
      '--fds',
      from,
      '--',
      '/bin/ls',
      '/proc/self/fd',
    ]
    const all = [gate, ...Array.from({ length: 9 }, () => inherited)]
    const { status, stdout } = spawnSync('/usr/bin/python3', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe', ...all],
    })
    closeSync(gate)
    return {
      status,
      open: stdout
        .trim()
        .split('\n')
        .map(Number)
        .sort((a, b) => a - b),
    }
  }
  expect(openIn('6')).toEqual({ status: 0, open: [0, 1, 2, 3, 4, 5] })
  expect(openIn('4')).toEqual({ status: 0, open: [0, 1, 2, 3] })
  expect(openIn('13').open).toHaveLength(13)
  closeSync(inherited)
})

test('--fds needs a number that leaves the three streams open, and a command', () => {
  expect(launch(['3', '--fds', '2', '--', '/bin/true']).status).toBe(5)
  expect(launch(['3', '--fds', 'x', '--', '/bin/true']).status).toBe(5)
  expect(launch(['3', '--fds', '5', '--']).status).toBe(5)
})
