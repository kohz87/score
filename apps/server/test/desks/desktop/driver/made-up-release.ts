import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import type { DriverPin } from '../../../../src/desks/desktop/driver/pin.ts'

// A made-up release: an archive as GNU tar writes it, and what Score would know of it. Nothing real is in it.

export const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

export interface Entry {
  name: string
  content?: Buffer
  type?: string
  link?: string
  /** The size it claims. */
  size?: number
}

export function tar(entries: Entry[], end = 2): Buffer {
  const parts = entries.flatMap(
    ({ name, content = Buffer.alloc(0), type = '0', link = '', size }) => {
      const head = Buffer.alloc(512)
      head.write(name, 0)
      head.write('0000755\0', 100)
      head.write((size ?? content.length).toString(8).padStart(11, '0') + '\0', 124)
      head.write('00000000000\0', 136)
      head.write('        ', 148)
      head.write(type, 156, 'latin1')
      head.write(link, 157)
      head.write('ustar  \0', 257)
      const sum = head.reduce((all, byte) => all + byte, 0)
      head.write(sum.toString(8).padStart(6, '0') + '\0 ', 148)
      return [head, content, Buffer.alloc((512 - (content.length % 512)) % 512)]
    },
  )
  return Buffer.concat([...parts, Buffer.alloc(512 * end)])
}

export const TOP = 'made-up-1.0.0'
export const PROGRAM = Buffer.from('#!/bin/false\n' + 'made up '.repeat(5000))
export const entries = (): Entry[] => [
  { name: TOP + '/', type: '5' },
  { name: TOP + '/LICENSE', content: Buffer.from('Anybody may.') },
  { name: TOP + '/driver', content: PROGRAM },
  { name: TOP + '/skills/', type: '5' },
  { name: TOP + '/skills/words.md', content: Buffer.alloc(1024, 'w') },
]

/** What Score knows; `archive` may be another one than the real one, with sums that fit it. */
export function release(archive = gzipSync(tar(entries()))): { archive: Buffer; pin: DriverPin } {
  const pin: DriverPin = {
    ...{ version: '1.0.0', path: '/made/up/driver.tar.gz', source: 'https://pages.example' },
    ...{ origin: 'https://pages.example', leadsTo: 'https://files.example', licences: [] },
    archive: { bytes: archive.length, sha256: sha(archive) },
    file: { name: TOP + '/driver', bytes: PROGRAM.length, sha256: sha(PROGRAM) },
  }
  return { archive, pin }
}
