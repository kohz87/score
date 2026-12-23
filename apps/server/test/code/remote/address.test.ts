import fc from 'fast-check'
import { expect, test } from 'vitest'
import { checkAddress } from '../../../src/code/remote/address.ts'

const ok = (address: string) => checkAddress(address).ok

test('the two forms, and no other', () => {
  for (const address of [
    'https://github.com/kept/app.git',
    'https://me@bitbucket.example/a/b',
    'https://git.example:8443/a%20b/c~d.git',
    'ssh://git@git.example/a.git',
    'ssh://git@git.example:2222/~me/a.git',
    'git@github.com:kept/app.git',
    'git@my_host:app',
    'ssh://git@192.168.1.20:2222/a.git',
    'git@10.0.0.2:a.git',
  ])
    expect(ok(address), address).toBe(true)
  for (const address of [
    ...['', ' ', 'x', '/srv/a.git', './a', '../a', 'a:b', 'C:\\a', 'file:///srv/a.git'],
    ...[
      'http://git.example/a',
      'git://git.example/a',
      'ftp://git.example/a',
      'HTTPS://x.example/a',
    ],
    ...[
      'ext::sh -c id',
      'ext::id',
      'x@ext::id',
      'fd::17',
      'x@git.example:a://b',
      'https::https://git.example/a',
    ],
    ...[
      '--upload-pack=id',
      '-oProxyCommand=id',
      'ssh://-oProxyCommand=id/a',
      'git@-oProxyCommand=id:a',
    ],
    ...['git@git.example:-a', '-x@git.example:a', 'https://me:secret@git.example/a'],
    ...['https://:secret@git.example/a', 'ssh://me:secret@git.example/a', 'https:///a'],
    ...[
      'https://git.example',
      'https://git.example/',
      'https://git.example/a b',
      'https://git.example/a\n',
    ],
    ...[
      'https://git.example/a\u0000',
      'https://git.example/%0ahost=x',
      'https://git.example/a%0D',
      'https://git.example/%7f',
    ],
    ...[
      'https://git.example/a?b',
      'https://git.example/a#b',
      'https://git.example\\@other.example/a',
    ],
    ...['https://github.com@other.example/a', 'https://github.com%2f@other.example/a'],
    ...[
      'https://g\u0456t.example/a',
      'https://git.example/a\u202e',
      `https://git.example/${'a'.repeat(2000)}`,
    ],
    ...['https://2130706433/a', 'https://0x7f.1/a', 'git@127.1:a', 'https://010.0.0.1/a'],
    `https://ghp_${'a1B2'.repeat(9)}@github.com/a`,
  ])
    expect(ok(address), address).toBe(false)
})

test('a very long address is refused at once', () => {
  const start = performance.now()
  for (const long of [`a://${':'.repeat(1_000_000)}`, `https://${'a:'.repeat(500_000)}`])
    expect(ok(long)).toBe(false)
  // Each more character made it slower for all the others: this took minutes.
  expect(performance.now() - start).toBeLessThan(500)
})

test('whatever the text is: what passes has a host and one of the two forms, and a refusal doesn’t repeat it', () => {
  const piece = fc.constantFrom(
    ...[
      'https',
      'ssh',
      'file',
      'ext',
      '://',
      ':',
      '::',
      '@',
      '/',
      '-',
      '--',
      '.',
      '..',
      ' ',
      '\n',
      '%0a',
    ],
    ...[
      'git',
      'git.example',
      'other.example',
      'a.git',
      '\\',
      '?',
      '#',
      '"',
      '[',
      ']',
      '\u202e',
      '8080',
    ],
  )
  const texts = fc.oneof(
    fc.array(piece, { maxLength: 10 }).map((parts) => parts.join('')),
    fc.string({ unit: 'binary' }),
    fc.webUrl({ withQueryParameters: true, withFragments: true }),
    fc
      .tuple(
        fc.constantFrom('https://', 'ssh://', ''),
        piece,
        piece,
        fc.constantFrom(':', '/'),
        piece,
      )
      .map(([scheme, user, host, colon, end]) => `${scheme}${user}@${host}${colon}a${end}`),
  )
  let passed = 0
  fc.assert(
    fc.property(texts, (address) => {
      const said = checkAddress(address)
      if (!said.ok) {
        if (address.length > 12) expect(said.reason).not.toContain(address)
        return
      }
      passed += 1
      expect(address).toMatch(/^[\x21-\x7e]+$/)
      expect(address).not.toMatch(/^-|["\\?#]/)
      if (address.includes('://')) {
        const url = new URL(address)
        expect(['https:', 'ssh:']).toContain(url.protocol)
        expect(url.hostname).not.toBe('')
        expect([url.password, url.search, url.hash]).toEqual(['', '', ''])
        // What stands after the slashes is the host itself, or a user without a dot.
        expect(
          address
            .split('/')[2]!
            .replace(/^[\w-]+@/, '')
            .toLowerCase(),
        ).toMatch(new RegExp(`^${url.hostname.replaceAll('.', '\\.')}(?::\\d+)?$`))
      } else expect(address).toMatch(/^\w[\w-]*@[A-Za-z0-9][\w.-]*:[^-]/)
    }),
    { numRuns: 5000 },
  )
  expect(passed).toBeGreaterThan(20)
})
