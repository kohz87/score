import fc from 'fast-check'
import { expect, test } from 'vitest'
import { BadArchive, takeFile } from '../../../../src/desks/desktop/driver/take-file.ts'
import { entries, PROGRAM, tar, TOP, type Entry } from './made-up-release.ts'

// NEW LD-15: only the one plain file comes out of the archive, whatever else is in it and however it arrives.

const WANTED = { name: TOP + '/driver', bytes: PROGRAM.length }

async function take(archive: Buffer, cuts: number[] = [], max = 1_000_000): Promise<Buffer> {
  const at = [0, ...cuts.map((cut) => cut % archive.length).sort((a, b) => a - b), archive.length]
  async function* pieces() {
    for (let i = 1; i < at.length; i += 1) yield await Promise.resolve(archive.subarray(at[i - 1], at[i])) // prettier-ignore
  }
  const got: Buffer[] = []
  await takeFile(
    pieces(),
    WANTED,
    max,
    (piece) => (got.push(Buffer.from(piece)), Promise.resolve()),
  )
  return Buffer.concat(got)
}

test('the file comes out whole, however the archive is cut into pieces', async () => {
  const archive = tar(entries())
  await fc.assert(
    fc.asyncProperty(fc.array(fc.nat(), { maxLength: 40 }), async (cuts) => {
      expect((await take(archive, cuts)).equals(PROGRAM)).toBe(true)
    }),
    { numRuns: 100 },
  )
})

const bad: [string, Entry][] = [
  ['a symbolic link', { name: TOP + '/link', type: '2', link: '/etc/passwd' }],
  ['a hard link', { name: TOP + '/link', type: '1', link: TOP + '/driver' }],
  ['a device', { name: TOP + '/device', type: '3' }],
  ['a long name of GNU', { name: '././@LongLink', type: 'L' }],
  ['a way out', { name: TOP + '/../../out' }],
  ['a whole path', { name: '/etc/cron.d/it' }],
  ['a second folder', { name: 'other/driver' }],
  ['the file twice', { name: TOP + '/driver', content: PROGRAM }],
  ['a folder with a content', { name: TOP + '/f/', type: '5', content: Buffer.from('x') }],
]
test.each(bad)('%s ends it, wherever it stands', async (_, entry) => {
  for (let at = 0; at <= entries().length; at += 1) {
    const all = entries()
    all.splice(at, 0, entry)
    await expect(take(tar(all))).rejects.toThrow(BadArchive)
  }
})

test('cut off anywhere, damaged, too large, without the file or with one of another size: never taken', async () => {
  const archive = tar(entries(), 1)
  await fc.assert(
    fc.asyncProperty(fc.nat(archive.length - 1), async (length) => {
      await expect(take(archive.subarray(0, length))).rejects.toThrow(BadArchive)
    }),
    { numRuns: 100 },
  )
  await fc.assert(
    // All of a head but the two bytes that end its sum.
    fc.asyncProperty(
      fc.nat(500).filter((at) => at !== 154 && at !== 155),
      fc.integer({ min: 1, max: 255 }),
      async (at, by) => {
        const damaged = Buffer.from(archive)
        damaged[at]! ^= by
        await expect(take(damaged)).rejects.toThrow(BadArchive)
      },
    ),
    { numRuns: 200 },
  )
  await expect(take(archive, [], archive.length - 1)).rejects.toThrow(/too large/)
  await expect(take(tar(entries().filter(({ name }) => name !== WANTED.name)))).rejects.toThrow(/doesn’t have/) // prettier-ignore
  const short = entries().map((one) => one.name === WANTED.name ? { ...one, content: PROGRAM.subarray(1) } : one) // prettier-ignore
  await expect(take(tar(short))).rejects.toThrow(/another size/)
})
