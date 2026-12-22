import { mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync } from 'node:fs' // prettier-ignore
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { DEFAULT_PATH, type Confinement } from '../../src/runtimes/confine/args.ts'
import { closeBound, openBound } from '../../src/runtimes/confine/open-bound.ts'

let top: string
beforeEach(() => void (top = realpathSync(mkdtempSync(join(tmpdir(), 'score-open-')))))
afterEach(() => rmSync(top, { recursive: true, force: true }))

const confinement = (workspace: string, programFolders: string[] = []): Confinement => ({
  program: '/usr/bin/x',
  args: [],
  programFolders,
  workspace,
  workspaceWritable: true,
  network: false,
  resolvConf: null,
  home: '/tmp',
  env: { PATH: DEFAULT_PATH },
})
const count = () => readdirSync('/proc/self/fd').length

test('what was opened stays the same folder when its name is swapped for a link', () => {
  for (const name of ['work', 'program', 'other']) mkdirSync(join(top, name))
  const [work, program, other] = ['work', 'program', 'other'].map((name) => join(top, name)) as [string, string, string] // prettier-ignore
  const inodes = [work, program].map((path) => statSync(path).ino)
  const open = openBound(confinement(work, [program]))
  for (const path of [work, program]) {
    renameSync(path, `${path}-moved`)
    symlinkSync(other, path)
  }
  expect(open.map((fd) => statSync(`/proc/self/fd/${fd}`).ino)).toEqual(inodes)
  closeBound(open)
})

test('one that is a link by then, lies behind one or is gone is refused, and nothing stays open', () => {
  mkdirSync(join(top, 'real', 'deep'), { recursive: true })
  symlinkSync(join(top, 'real'), join(top, 'link'))
  const before = count()
  for (const path of ['link', 'link/deep', 'gone'])
    expect(() => openBound(confinement(join(top, 'real'), [join(top, path)]))).toThrow()
  expect(count()).toBe(before)
})
