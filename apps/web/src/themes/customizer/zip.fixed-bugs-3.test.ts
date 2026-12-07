import fc from 'fast-check'
import { expect, test } from 'vitest'
import { readZip, writeZip, ZipError } from './zip.ts'

const enc = (value: string) => new TextEncoder().encode(value)
const fileName = fc.stringMatching(/^[a-z][a-z0-9]{0,8}(\.[a-z]{1,3})?$/)
const bytesOf = fc.uint8Array({ maxLength: 40 })

// G2 #1 (cd960e96): the zip reader must refuse what the server refuses: the same name twice, ignoring case and a
// folder's trailing slash, and bytes after the end record (they could hide a second end record).
test('a zip that repeats a name in any letter case is refused, a zip with distinct names is read back', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.uniqueArray(fileName, { minLength: 1, maxLength: 5, selector: (n) => n.toLowerCase() }),
      bytesOf,
      fc.nat(),
      async (names, data, pick) => {
        const files = names.map((n): [string, Uint8Array] => [n, data])
        expect([...(await readZip(writeZip(files))).keys()]).toEqual(names)
        const victim = names[pick % names.length]!
        const flipped = victim.toUpperCase()
        const dup: [string, Uint8Array][] = [...files, [flipped, enc('x')]]
        await expect(readZip(writeZip(dup))).rejects.toBeInstanceOf(ZipError)
      },
    ),
    { numRuns: 40 },
  )
})

test('bytes appended after the end record make the zip unreadable', async () => {
  await fc.assert(
    fc.asyncProperty(
      fileName,
      bytesOf,
      fc.uint8Array({ minLength: 1, maxLength: 30 }),
      async (name, data, tail) => {
        const zip = writeZip([[name, data]])
        await expect(readZip(Uint8Array.from([...zip, ...tail]))).rejects.toBeInstanceOf(ZipError)
      },
    ),
    { numRuns: 40 },
  )
})
