import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { inspectProfileArchive } from '../../src/hermes/archive-inspect.ts'
import { tarGz } from '../helpers/tar.ts'

// audit5-g 66140526: PAX records are framed by their length, so a newline inside a value cannot start a second record.

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'score-inspect-fb2-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const pax = (key: string, value: string) => {
  const rest = Buffer.from(` ${key}=${value}\n`)
  let n = rest.length + 1
  while (String(n).length + rest.length !== n) n = String(n).length + rest.length
  return Buffer.concat([Buffer.from(String(n)), rest])
}

async function credentialFiles(entries: Parameters<typeof tarGz>[0]) {
  const path = join(dir, 'a.tar.gz')
  writeFileSync(path, tarGz(entries))
  return (await inspectProfileArchive(path, 200 * 1024 * 1024)).credentialFiles
}

const word = fc.stringMatching(/^[a-z]{1,10}$/)

test('a newline inside a PAX path value stays inside it: one entry, one credential file', async () => {
  await fc.assert(
    fc.asyncProperty(word, word, word, async (first, second, third) => {
      const found = await credentialFiles([
        { name: 'scout/' },
        { name: 'p', type: 'x', body: pax('path', `scout/${first}\n${second}/.env`) },
        { name: 'scout/ignored', body: 'x' },
        { name: `scout/${third}`, body: 'y' },
      ])
      expect(found).toHaveLength(1)
      expect(found[0]!.endsWith('/.env')).toBe(true)
    }),
    { numRuns: 15 },
  )
})

test('a PAX path that really names a credential file is flagged whatever surrounds it', async () => {
  await fc.assert(
    fc.asyncProperty(word, fc.constantFrom('.env', 'auth.json'), async (dirName, secret) => {
      const found = await credentialFiles([
        { name: 'scout/' },
        { name: 'p', type: 'x', body: pax('path', `scout/${dirName}/${secret}`) },
        { name: 'scout/readme', body: 'x' },
      ])
      expect(found).toEqual([`${dirName}/${secret}`])
    }),
    { numRuns: 15 },
  )
})
