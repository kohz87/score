import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import path from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { DISK_FREE_MIN_BYTES, realDisk } from '../../../src/runtimes/score/sandbox/disk-guard.ts'
import { refusal } from '../git/helpers.ts'
import { copies } from './helpers.ts'
import { failing, far, isFar, started, yes } from './removed-helpers.ts'

// Score's data on another disk than the copies: all is copied first, and compared again before it goes (decision 259).

vi.setConfig({ testTimeout: 120_000 })

test.runIf(isFar)(
  'a file written after a removal was cut off is kept too before the rest goes (BUG NEW GG-27)',
  async () => {
    const home = far()
    const { h, copy, put } = await started(0, copies({ home }))
    put('uploads/a.txt', 'first')
    const undo = failing('rmdir', 'EBUSY', (one) => one.endsWith(`/${copy.id}`))
    expect(await refusal(yes(h, copy.id))).toMatch(/couldn’t remove all of this copy/)
    undo()
    put('uploads/a.txt', 'other')
    put('late.txt', 'late')
    await h.copies.remove(copy.id)
    expect(fs.readdirSync(h.place)).toEqual([])
    const all = path.join(home, 'removed-copies')
    const texts = (name: string) =>
      fs.readdirSync(all).flatMap((id) => {
        const file = path.join(all, id, 'copy', name)
        return fs.existsSync(file) ? [fs.readFileSync(file, 'utf8')] : []
      })
    expect(texts('uploads/a.txt').sort()).toEqual(['first', 'other'])
    expect(texts('late.txt')).toEqual(['late'])
  },
)

test.runIf(isFar)(
  'what is written while Score still copies isn’t removed unkept (BUG NEW GG-27)',
  async () => {
    const home = far()
    const { h, copy, put } = await started(0, copies({ home }))
    put('uploads/a.txt', 'first')
    // All of it is there; the copy isn't called whole yet.
    const real = fsp.rename
    const late = (async (from: string, to: string) => {
      if (to.endsWith(`/${copy.id}/copy`) && from.endsWith('copy.part')) {
        put('uploads/a.txt', 'other')
        put('late.txt', 'late')
      }
      return real(from, to)
    }) as typeof real
    Object.assign(fsp, { rename: late })
    syncBuiltinESMExports()
    onTestFinished(() => {
      Object.assign(fsp, { rename: real })
      syncBuiltinESMExports()
    })
    expect(await refusal(yes(h, copy.id))).toMatch(/couldn’t remove all of this copy/)
    expect(fs.existsSync(path.join(copy.root, 'uploads/a.txt')) && fs.readFileSync(path.join(copy.root, 'uploads/a.txt'), 'utf8')).toBe('other') // prettier-ignore
    await h.copies.remove(copy.id)
    const all = path.join(home, 'removed-copies')
    expect(fs.readdirSync(all).filter((id) => fs.existsSync(path.join(all, id, 'copy/late.txt')))).toHaveLength(1) // prettier-ignore
    expect(fs.readdirSync(h.place)).toEqual([])
  },
)

test.runIf(isFar)(
  'the space for all that is written is there first, also for the history that the project has too (BUG NEW GG-28)',
  async () => {
    const home = far()
    const room = { spare: 1e12 }
    const disk = {
      size: realDisk.size,
      free: () => Promise.resolve(DISK_FREE_MIN_BYTES + room.spare),
    }
    const all = copies({ home, disk })
    all.at.put('big.bin', randomBytes(6_000_000).toString('latin1'))
    all.at.run('add', 'big.bin')
    all.at.run('commit', '-qm', 'Large')
    const { h, copy } = await started(0, all)
    const written = await realDisk.size(copy.root, new AbortController().signal)
    fs.rmSync(path.join(copy.root, 'big.bin'))
    room.spare = 3_000_000
    expect(written).toBeGreaterThan(12_000_000)
    expect(await refusal(yes(h, copy.id))).toMatch(/the disk is full.*nothing was removed/)
    expect(fs.readdirSync(path.join(home, 'removed-copies'))).toEqual([])
    room.spare = written
    await yes(h, copy.id)
    expect(fs.readdirSync(h.place)).toEqual([])
  },
)
