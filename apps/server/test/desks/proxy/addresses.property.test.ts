import fc from 'fast-check'
import { expect, test } from 'vitest'
import { parseAddress } from '../../../src/net/address.ts'
import { PUBLIC } from '../../net/pinned-helpers.ts'
import { connectTo, get, proxyWith, public4, public6, statusOf } from './proxy-helpers.ts'

const NOT_HERE = 'Score doesn&#39;t open addresses inside this computer or its network.'

const byte = fc.nat({ max: 255 })
const v4 = fc.oneof(
  fc.tuple(byte, byte, byte, byte),
  fc
    .constantFrom([127, 0], [10, 1], [192, 168], [169, 254], [100, 100], [172, 20], [198, 19])
    .chain(([a, b]) => fc.tuple(fc.constant(a!), fc.constant(b!), byte, byte)),
  fc.constantFrom([169, 254, 169, 254], [100, 100, 100, 200], [168, 63, 129, 16]),
)
const group = fc.nat({ max: 0xffff })
const pairs = ([a, b, c, d]: readonly number[]) => [a! * 256 + b!, c! * 256 + d!]
const v6 = fc.oneof(
  fc.array(group, { minLength: 8, maxLength: 8 }),
  fc
    .tuple(fc.constantFrom(0x2001, 0x2a00, 0x3fff, 0xfe80, 0xfc00, 0xfd00), group)
    .map(([first, last]) => [first, 0xdb8, 0, 0, 0, 0, 0, last]),
  v4.chain((bytes) =>
    fc.constantFrom(
      [0, 0, 0, 0, 0, 0xffff, ...pairs(bytes)],
      [0, 0, 0, 0, 0, 0, ...pairs(bytes)],
      [0x64, 0xff9b, 0, 0, 0, 0, ...pairs(bytes)],
      [0x64, 0xff9b, 1, 0, 0, 0, ...pairs(bytes)],
      [0x2002, ...pairs(bytes), 0, 0, 0, 0, 1],
    ),
  ),
)
interface Where {
  text: string
  open: boolean
}
const where: fc.Arbitrary<Where> = fc.oneof(
  v4.map((bytes) => ({ text: bytes.join('.'), open: public4(bytes) })),
  v6.map((groups) => ({
    text: groups.map((one) => one.toString(16)).join(':'),
    open: public6(groups),
  })),
)
const written = ({ text }: Where) => (text.includes(':') ? `[${text}]` : text)

test('a connection is opened only to a public address, and to the one that was checked (13 #18, R6-4a)', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(where, { minLength: 1, maxLength: 3 }),
      fc.boolean(),
      fc.boolean(),
      async (all, named, tunnel) => {
        const { fake, say, dial, proxy, desk } = await proxyWith({
          names: { 'pages.example': [all.map((one) => one.text), ['127.0.0.1']] },
        })
        const asked = named ? all : all.slice(0, 1)
        const host = named ? 'pages.example' : written(all[0]!)
        const request = tunnel ? connectTo(`${host}:443`) : get(`http://${host}/`)
        if (asked.every((one) => one.open)) {
          const { near } = dial()
          near.write(request)
          await expect.poll(() => fake.connects.length, { interval: 1 }).toBe(1)
          expect(parseAddress(fake.connects[0]!.address)).toEqual(parseAddress(asked[0]!.text))
          expect(fake.connects[0]!.port).toBe(tunnel ? 443 : 80)
        } else {
          const answer = await say(request)
          expect([statusOf(answer), answer.includes(NOT_HERE)]).toEqual([403, true])
          expect(fake.connects).toEqual([])
        }
        expect(fake.lookups).toEqual(named ? ['pages.example'] : [])
        await proxy.close(desk)
      },
    ),
    { numRuns: 300 },
  )
})

test.each([
  'localhost', 'a.localhost', 'printer.local', 'metadata.google.internal', 'LOCALHOST', 'localhost.', '127.1', '0x7f.1',
  '0x7f000001', '2130706433', '0177.0.0.1', '127.0.0.1.', '1.2.3', '[::1]', '[::ffff:7f00:1]', '[::ffff:127.0.0.1]', '%6cocalhost',
  '[127.0.0.1]', '[fe80::1%25eth0]', 'a..example', `${'a'.repeat(64)}.example`,
])('refused before a lookup: %s', async (host) => {
  const { fake, say } = await proxyWith()
  for (const request of [connectTo(`${host}:443`), get(`http://${host}/`)]) {
    const answer = await say(request)
    expect([host, statusOf(answer), answer.includes(NOT_HERE)]).toEqual([host, 403, true])
  }
  expect([fake.lookups, fake.connects]).toEqual([[], []])
}) // prettier-ignore

test('a name that changes between two connections is judged each time', async () => {
  const { fake, dial, say } = await proxyWith({
    names: { 'pages.example': [[PUBLIC], ['192.168.1.1'], [PUBLIC, '10.0.0.1']] },
  })
  dial().near.write(connectTo('pages.example:443'))
  await expect.poll(() => fake.connects.length).toBe(1)
  for (let i = 0; i < 2; i += 1)
    expect(statusOf(await say(connectTo('pages.example:443')))).toBe(403)
  expect(fake.connects).toEqual([{ address: PUBLIC, port: 443 }])
  expect(fake.lookups).toHaveLength(3)
})

test('a socket that ended up elsewhere is closed before a byte is sent', async () => {
  for (const remote of ['127.0.0.1', undefined]) {
    const { fake, say, events } = await proxyWith({ remote: () => remote })
    expect(statusOf(await say(get('http://pages.example/')))).toBe(403)
    expect(fake.sockets.map(({ sent, destroyed }) => [sent, destroyed])).toEqual([['', true]])
    expect(events).toEqual([])
  }
})

test('a name without an address, one that fails, and one nobody answers at', async () => {
  const none = await proxyWith({ names: { 'pages.example': [[]] } })
  expect(statusOf(await none.say(connectTo('pages.example:443')))).toBe(502)
  const down = await proxyWith({ connect: () => Promise.reject(new Error('10.1.2.3 said no')) })
  const answer = await down.say(connectTo('pages.example:443'))
  expect(statusOf(answer)).toBe(502)
  expect(answer).not.toContain('10.1.2.3')
})

const PORTS = [22, 25, 80, 443, 3128, 8080, 8443, 8740, 8741, 8790]
test('which ports are open, by tunnel and without, before and after a site was opened with one', async () => {
  const tried = async (allowPort: (desk: string, key: string) => boolean) => {
    const open: string[] = []
    const { fake, dial, say } = await proxyWith({ allowPort })
    for (const port of PORTS)
      for (const tunnel of [true, false]) {
        const before = fake.connects.length
        const { near, got, closed } = dial()
        near.write(tunnel ? connectTo(`a.example:${port}`) : get(`http://a.example:${port}/`))
        await Promise.race([
          closed,
          expect.poll(() => fake.connects.length).toBeGreaterThan(before),
        ])
        if (fake.connects.length > before) open.push(`${tunnel ? 'tunnel' : 'plain'} ${port}`)
        else expect(statusOf(got())).toBe(403)
      }
    expect(statusOf(await say(connectTo('a.example:0')))).toBe(400)
    expect(statusOf(await say(connectTo('a.example:65536')))).toBe(400)
    expect(statusOf(await say(connectTo('a.example')))).toBe(400)
    return open
  }
  expect(await tried(() => false)).toEqual(['plain 80', 'tunnel 443'])
  // Whoever hands in "yes" to everything still opens no other port.
  expect(await tried(() => true)).toEqual([
    'tunnel 80', 'plain 80', 'tunnel 443', 'tunnel 8080', 'plain 8080', 'tunnel 8443', 'plain 8443',
  ]) // prettier-ignore
  expect(await tried((_, key) => key === 'https://a.example:8443')).toEqual([
    'plain 80', 'tunnel 443', 'tunnel 8443',
  ]) // prettier-ignore
})
