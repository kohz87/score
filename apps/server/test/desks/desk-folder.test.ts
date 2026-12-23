import fc from 'fast-check'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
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
