import fc from 'fast-check'
import { expect, test } from 'vitest'
import { addressProblem } from '../../src/net/guarded-fetch.ts'

const both = (url: string) => [
  addressProblem(url, false) === null,
  addressProblem(url, true) === null,
]

test.each([
  'https://api.example/v1',
  'https://8.8.8.8/v1',
  'https://[2606:4700::1111]/',
  'https://172.32.0.1/',
])('%s is fine', (url) => {
  expect(both(url)).toEqual([true, true])
})

test.each([
  'http://api.example/v1',
  'http://localhost:11434/v1',
  'https://localhost/',
  'https://ollama/v1',
  'https://box.local/',
  'https://box.local./',
  'https://127.0.0.1/',
  'https://2130706433/',
  'https://0x7f.1/',
  'https://10.1.2.3/',
  'https://172.31.0.1/',
  'https://192.168.1.2/',
  'https://100.64.0.1/',
  'https://0.0.0.0/',
  'https://[::1]/',
  'https://[::]/',
  'https://[::ffff:192.168.1.2]/',
  'https://[fd12::1]/',
  'https://[fe80::1]/',
  // 127.0.0.1 and 8.8.8.8 in their 6to4 form.
  'https://[2002:7f00:1::]/',
  'https://[2002:808:808::1]/',
])('%s only for a server marked as local', (url) => {
  expect(both(url)).toEqual([false, true])
})

test.each([
  'not an address',
  'ftp://api.example/',
  'file:///etc/hostname',
  'https://user@api.example/',
  'https://user:made-up@api.example/',
  'https://api.example/?',
  'https://api.example/?key=x',
  'https://api.example/#',
  'http://169.254.169.254/latest',
  'http://169.254.169.254./',
  'http://2852039166/',
  'http://0xa9.0xfe.0xa9.0xfe/',
  'http://[::ffff:169.254.169.254]/',
  'http://[::169.254.169.254]/',
  'http://[64:ff9b::169.254.169.254]/',
  'http://[2002:a9fe:a9fe::1]/',
  'http://[fd00:ec2::254]/',
  'http://[fd00:0ec2:0:0::254]/',
  'http://metadata.google.internal/',
  'http://METADATA.google.internal./',
  'http://metadata/',
  'http://Metadata./computeMetadata/v1',
  'http://169.254.170.2/',
  'http://169.254.170.23/',
  'http://[fd00:ec2::23]/',
  'http://100.100.100.200/',
  'http://[::ffff:100.100.100.200]/',
  'http://[::100.100.100.200]/',
  'http://[64:ff9b::100.100.100.200]/',
  'http://[2002:6464:64c8::1]/',
  'http://168.63.129.16/',
  'http://[::ffff:168.63.129.16]/',
  'http://[64:ff9b::168.63.129.16]/',
  'http://[2002:a83f:8110::1]/',
  'http://[fd20:ce::254]/',
])('%s never', (url) => {
  expect(both(url)).toEqual([false, false])
})

test('no address of 169.254.0.0/16 is ever accepted, in any of its forms (NEW)', () => {
  const byte = fc.nat({ max: 255 })
  fc.assert(
    fc.property(byte, byte, fc.boolean(), (a, b, local) => {
      const v4 = `169.254.${a}.${b}`
      const pair = ((a << 8) | b).toString(16)
      for (const host of [
        v4,
        String(((169 << 24) >>> 0) + (254 << 16) + (a << 8) + b),
        `[::ffff:${v4}]`,
        `[::${v4}]`,
        `[64:ff9b::${v4}]`,
        `[2002:a9fe:${pair}::1]`,
      ])
        expect(addressProblem(`http://${host}/`, local), host).toMatch(/^This address belongs/)
    }),
    { numRuns: 100 },
  )
})

test('it answers any text with a sentence or null, and never repeats the address', () => {
  fc.assert(
    fc.property(
      fc.oneof(fc.string(), fc.webUrl({ withQueryParameters: true })),
      fc.boolean(),
      (url, local) => {
        const problem = addressProblem(url, local)
        expect(problem === null || /^[A-Z].*\.$/.test(problem)).toBe(true)
        if (problem !== null && url.length > 12) expect(problem).not.toContain(url)
      },
    ),
    { numRuns: 200 },
  )
})
