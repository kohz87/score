import fc from 'fast-check'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { deskPlace, forgetProfile, prepareDesk } from '../../src/desks/desk-folder.ts'
import { DeskError } from '../../src/desks/types.ts'
import { shortFolder } from './made-up.ts'

const mode = (path: string) => lstatSync(path).mode & 0o777

test('a name is a folder right below desks/, or refused with a sentence', () => {
  const names = fc.oneof(
    fc.constantFrom(
      '..',
      '.',
      '',
      '../lead',
      'a/b',
      'a b',
      '/etc',
      'x'.repeat(256),
      'lead\0',
      '-x',
    ),
    fc.string(),
    fc.stringMatching(/^[a-z0-9_-]{1,64}$/),
  )
  fc.assert(
    fc.property(names, (id) => {
      try {
        const { box, paths, profile } = deskPlace('/srv/base', id, [])
        expect(box).toBe(`/srv/base/desks/${id}/box`)
        expect(join(box, '..', 'sockets')).toBe(paths.folder)
        expect(profile).toBe(`${box}/profile`)
        expect(id).toMatch(/^[\w.-]+$/)
      } catch (error) {
        expect(error).toBeInstanceOf(DeskError)
      }
    }),
  )
})

test('a path that no socket can have is refused before anything is made', () => {
  const base = `/srv/${'b'.repeat(107 - '/srv//desks/lead/sockets/control.sock'.length)}`
  expect(Buffer.byteLength(deskPlace(base, 'lead', []).paths.control)).toBe(107)
  expect(() => deskPlace(`${base}b`, 'lead', [])).toThrow('too long')
  // Bytes are counted, not letters.
  expect(() => deskPlace(`${base.slice(0, -1)}é`, 'lead', [])).toThrow('too long')
})

test('the folders are for their owner only, and the one around them keeps its rights', () => {
  const base = shortFolder()
  chmodSync(base, 0o755)
  const place = deskPlace(base, 'lead', [])
  mkdirSync(place.box, { recursive: true, mode: 0o755 })
  prepareDesk(base, place)
  for (const path of [place.box, place.profile, place.paths.folder, join(base, 'desks')])
    expect(mode(path)).toBe(0o700)
  expect(mode(base)).toBe(0o755)
})

test.each(['desks', 'desks/lead', 'desks/lead/box', 'desks/lead/box/profile'])(
  'a link in the place of %s is refused, and what it leads to is untouched',
  (name) => {
    const [base, other] = [shortFolder(), shortFolder()]
    writeFileSync(join(other, 'kept'), 'made up')
    const place = deskPlace(base, 'lead', [])
    prepareDesk(base, place)
    rmSync(join(base, name), { recursive: true })
    symlinkSync(other, join(base, name))
    expect(() => prepareDesk(base, place)).toThrow(DeskError)
    expect(existsSync(join(other, 'kept'))).toBe(true)
  },
)

test('links that a box left in the place of its sockets, or as its profile, are removed as links', () => {
  const [base, other] = [shortFolder(), shortFolder()]
  writeFileSync(join(other, 'kept'), 'made up')
  const place = deskPlace(base, 'lead', [])
  prepareDesk(base, place)
  symlinkSync(other, place.inside.control)
  prepareDesk(base, place)
  expect(existsSync(place.inside.control)).toBe(false)
  rmSync(place.profile, { recursive: true })
  symlinkSync(other, place.profile)
  forgetProfile(place)
  prepareDesk(base, place)
  expect(lstatSync(place.profile).isDirectory()).toBe(true)
  expect(existsSync(join(other, 'kept'))).toBe(true)
})

/** Folders that nobody may open, one in the other, a name that isn't text, and links out of the box. */
function lockUp(folder: string, other: string) {
  let deep = folder
  for (const [n, mode] of [0o000, 0o500, 0o100, 0o000].entries()) {
    const next = join(deep, `locked-${n}`)
    mkdirSync(next)
    writeFileSync(join(next, 'file'), 'made up', { mode: 0o000 })
    symlinkSync(other, join(next, 'link'))
    writeFileSync(Buffer.concat([Buffer.from(`${next}/`), Buffer.of(0xff, 0xfe)]), '')
    if (n > 0) chmodSync(deep, mode)
    deep = next
  }
  chmodSync(join(folder, 'locked-0'), 0o000)
}

test.each(['desktop', 'browser'] as const)(
  'NEW DT-4: locked folders that a %s’s box left are cleared at the next start, and nothing behind a link is touched',
  (kind) => {
    const [base, other] = [shortFolder(), shortFolder()]
    writeFileSync(join(other, 'kept'), 'made up')
    chmodSync(other, 0o500)
    const place = deskPlace(base, 'lead', [], kind)
    prepareDesk(base, place)
    // In the place of a socket, which is removed at each start; a desktop's whole folder is.
    if (kind === 'desktop') lockUp(place.box, other)
    else {
      mkdirSync(place.inside.control)
      lockUp(place.inside.control, other)
    }
    chmodSync(place.box, 0o000)
    prepareDesk(base, place)
    expect(mode(place.box)).toBe(0o700)
    expect(existsSync(place.inside.control)).toBe(false)
    if (kind === 'desktop') expect(readdirSync(place.box)).toEqual([])
    else {
      lockUp(place.profile, other)
      chmodSync(place.profile, 0o000)
      // A locked profile can be used again, and forgotten.
      prepareDesk(base, place)
      expect(mode(place.profile)).toBe(0o700)
      forgetProfile(place)
      expect(existsSync(place.profile)).toBe(false)
    }
    expect(mode(other)).toBe(0o500)
    expect(existsSync(join(other, 'kept'))).toBe(true)
    chmodSync(other, 0o700)
  },
)

test('NEW DT-4: folders nested deeper than a path can be long are cleared too, also locked ones', () => {
  const base = shortFolder()
  const place = deskPlace(base, 'lead', [], 'desktop')
  prepareDesk(base, place)
  // Built from the inside out, as a path to the innermost could not be said.
  const name = 'n'.repeat(200)
  let inner = join(place.box, 'a')
  mkdirSync(inner)
  chmodSync(join(inner), 0o700)
  for (let n = 0; n < 40; n += 1) {
    const around = join(place.box, n % 2 ? 'a' : 'b')
    mkdirSync(around)
    renameSync(inner, join(around, name))
    if (n === 1) chmodSync(join(around, name), 0o500)
    inner = around
  }
  prepareDesk(base, place)
  expect(readdirSync(place.box)).toEqual([])
})
