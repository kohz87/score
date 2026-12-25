import { LINK_PATH } from '@score/contract'
import { createHook } from 'node:async_hooks'
import { expect, test } from 'vitest'
import { newIdentity } from '../../src/phone/certificate.ts'
import { openLinking } from '../../src/phone/linking.ts'
import { MadeUpPhone, newKey, over, portOf } from './made-up-phone.ts'

// Rules of linking that nothing noticed when they were taken away (review of A0).

async function alone() {
  const session = await openLinking({
    ...{ owner: 'page', host: '127.0.0.1', identity: newIdentity(), clock: Date.now },
    at: { home: ['127.0.0.1'], door: { home: ['127.0.0.1:1'], outside: null } },
    onOver: () => undefined,
  })
  return { session, text: JSON.stringify(session.code) }
}

test('the second key has to show that the phone has it, and it can’t be the first one again', async () => {
  const { session, text } = await alone()
  const [mine, other] = [newKey(), newKey()]
  const borrowed = new MadeUpPhone()
  Object.assign(borrowed, { approval: { ...mine, privateKey: other.privateKey } })
  await expect(borrowed.link(text)).rejects.toThrow()
  const twice = new MadeUpPhone()
  Object.assign(twice, { approval: twice.tls })
  await expect(twice.link(text)).rejects.toThrow()
  expect(session.look()?.asks).toBeNull()
  // Both knew the secret, so what was wrong was the key.
  const good = await new MadeUpPhone('Good').link(text)
  expect(session.look()?.asks).toEqual({ name: 'Good', number: good.number })
  await session.close()
})

test('what a phone may send to be linked has an end, whatever is in it', async () => {
  const { session, text } = await alone()
  await expect(new MadeUpPhone().link(text, { size: 2049 })).rejects.toThrow()
  expect(session.look()?.asks).toBeNull()
  await new MadeUpPhone().link(text, { size: 2048 })
  expect(session.look()?.asks).not.toBeNull()
  await session.close()
})

test('how it stands is told to the phone that asks and to nobody else, though both came at the same time', async () => {
  const { session, text } = await alone()
  const other = new MadeUpPhone('Other')
  const early = await other.connect(portOf(session.code.link[0]!), session.code.key)
  const phone = await new MadeUpPhone().link(text)
  await expect(over(early, 'GET', LINK_PATH)).rejects.toThrow()
  expect(await phone.state()).toBe('asks')
  await session.close()
})

test('a code that is over leaves nothing behind that goes on', async () => {
  const timers = new Set<number>()
  const hook = createHook({
    init(id, type) {
      // Only Node's own watch over the times of a server, and what `linking.ts` starts.
      if (type === 'Timeout' && /setupConnectionsTracking|phone\/linking\.ts/.test(new Error().stack ?? '')) timers.add(id) // prettier-ignore
    },
    destroy: (id) => void timers.delete(id),
  }).enable()
  const limit = Error.stackTraceLimit
  Error.stackTraceLimit = 30
  try {
    for (let n = 0; n < 5; n++) {
      const { session, text } = await alone()
      expect(timers.size).toBeGreaterThanOrEqual(2)
      if (n % 2) (await new MadeUpPhone().link(text)).end()
      await session.close()
    }
    // Only the two farewells of ten seconds are left, of those that had a phone. Node's own clock for the `Date` of an answer ends
    // by itself within a second.
    await expect.poll(() => timers.size, { timeout: 4000 }).toBeLessThanOrEqual(2)
  } finally {
    Error.stackTraceLimit = limit
    hook.disable()
  }
})
