import { expect, test } from 'vitest'
import { OTHER, PUBLIC } from '../../net/pinned-helpers.ts'
import { connectTo, get, proxyWith, statusOf } from './proxy-helpers.ts'

const ELSEWHERE = '93.184.216.34'

test('Score’s own names are refused in every spelling, whatever they resolve to (R6-4b)', async () => {
  const { fake, say } = await proxyWith({
    ownHosts: ['Score.Example', 'bücher.example', '[2a00:1:2:3::4]', PUBLIC],
    names: { 'score.example': [[ELSEWHERE]], 'xn--bcher-kva.example': [[ELSEWHERE]] },
  })
  for (const host of [
    'score.example',
    'score.example.',
    'SCORE.Example',
    'xn--bcher-kva.example',
    'XN--BCHER-KVA.example.',
    '[2a00:1:2:3::4]',
    '[2A00:1:2:3:0:0:0:4]',
    PUBLIC,
    `[::ffff:${PUBLIC}]`,
    `[64:ff9b::${PUBLIC}]`,
  ])
    // prettier-ignore
    for (const request of [connectTo(`${host}:443`), get(`http://${host}/`)])
      expect([host, statusOf(await say(request))]).toEqual([host, 403])
  expect(fake.connects).toEqual([])
})

test('another name for Score’s address is refused too, also after the address has changed', async () => {
  let at = 0
  const { fake, dial, say } = await proxyWith({
    ownHosts: ['score.example'],
    now: () => at,
    names: { 'score.example': [[PUBLIC], [OTHER], []], 'trick.example': [[PUBLIC], [OTHER]] },
  })
  expect(statusOf(await say(connectTo('trick.example:443')))).toBe(403)
  at = 61_000
  expect(statusOf(await say(connectTo('trick.example:443')))).toBe(403)
  expect(fake.connects).toEqual([])
  dial().near.write(connectTo(`${ELSEWHERE}:443`))
  await expect.poll(() => fake.connects.length).toBe(1)
})

test('when Score’s own name can’t be looked up, the address it had still counts', async () => {
  let at = 0
  const { fake, say } = await proxyWith({
    ownHosts: ['score.example'],
    now: () => at,
    lookup: async (name) => {
      if (name === 'score.example' && at > 0) throw new Error('No name server')
      return [{ address: PUBLIC }]
    },
  })
  for (at of [0, 61_000, 122_000])
    expect(statusOf(await say(connectTo('trick.example:443')))).toBe(403)
  expect(fake.connects).toEqual([])
})

// R6-4h: what Score can't know. A name that never had an answer tells no address.
test('a name of Score’s that was never found leaves another name for the same address open', async () => {
  const { fake, dial, say } = await proxyWith({
    ownHosts: ['score.example'],
    lookup: async (name) => {
      if (name === 'score.example') throw new Error('No name server')
      return [{ address: PUBLIC }]
    },
  })
  dial().near.write(connectTo('trick.example:443'))
  await expect.poll(() => fake.connects.length).toBe(1)
  expect(statusOf(await say(connectTo('score.example:443')))).toBe(403)
})

test('a name of Score’s that can’t be read stops the start instead of being left out', async () => {
  for (const name of ['', 'a b', 'score..example', '%'])
    await expect(proxyWith({ ownHosts: [name] })).rejects.toThrow('own names')
})

test('a device of the same network is refused by its public address', async () => {
  const { say } = await proxyWith({ own: [{ address: '2a00:1:2:3::9', prefix: 64 }] })
  expect(statusOf(await say(connectTo('[2a00:1:2:3::77]:443')))).toBe(403)
})
