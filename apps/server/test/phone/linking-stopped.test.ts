import { AppLinkStateSchema, LINK_PATH } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { newIdentity } from '../../src/phone/certificate.ts'
import { openLinking } from '../../src/phone/linking.ts'
import { beginLink, devicesOf, ROOT, withDoor } from './door-helpers.ts'
import { MadeUpPhone, over, portOf } from './made-up-phone.ts'

// A phone that stops while its number is shown (review of A1): Score's page hears it, and nobody can say yes to it any more.

async function alone() {
  let now = Date.now()
  const stored: string[] = []
  const session = await openLinking({
    ...{ owner: 'page', host: '127.0.0.1', identity: newIdentity(), clock: () => now },
    at: { home: ['127.0.0.1'], door: { home: ['127.0.0.1:1'], outside: null } },
    onOver: () => undefined,
  })
  const phone = new MadeUpPhone('One')
  const linking = await phone.link(JSON.stringify(session.code))
  return {
    ...{ session, phone, linking, stored },
    pass: (ms: number) => void (now += ms),
    yes: () => session.confirm(linking.number, ({ name }) => stored.push(name)),
    /** Over a connection of its own, as when the first one was cut in the middle of a request. */
    async cancel() {
      const socket = await phone.connect(portOf(session.code.link[0]!), session.code.key)
      const { json } = await over(socket, 'DELETE', LINK_PATH)
      return AppLinkStateSchema.parse(json).state
    },
  }
}

test('Cancel on the phone: the page says so, the yes is refused, and the code links nobody else', async () => {
  const { score } = await withDoor()
  const { code, id } = await beginLink(score)
  const phone = new MadeUpPhone()
  const { number } = await phone.link(code)
  expect((await devicesOf(score)).link).toMatchObject({ asks: { number }, stopped: false })
  const { link, key } = JSON.parse(code) as { link: string[]; key: string }
  const again = await phone.connect(portOf(link[0]!), key)
  expect((await over(again, 'DELETE', LINK_PATH)).json).toEqual({ state: 'refused' })
  expect((await devicesOf(score)).link).toMatchObject({ id, stopped: true })
  const refused = await score.request('POST', `${ROOT}/link/confirm`, { id, number })
  expect(refused.statusCode).toBe(409)
  expect(refused.json()).toMatchObject({ error: { message: expect.stringContaining('The phone stopped') } }) // prettier-ignore
  expect((await devicesOf(score)).phones).toEqual([])
  for (const other of [phone, new MadeUpPhone('Two')])
    await expect(other.link(code)).rejects.toThrow()
  // A new code is as good as ever.
  const second = await beginLink(score)
  expect((await devicesOf(score)).link).toMatchObject({ id: second.id, asks: null, stopped: false })
})

test('No in Score: the phone hears it, instead of finding nobody there', async () => {
  const { score } = await withDoor()
  const { code } = await beginLink(score)
  const linking = await new MadeUpPhone().link(code)
  expect((await score.request('DELETE', `${ROOT}/link`)).statusCode).toBeLessThan(300)
  expect(await linking.state()).toBe('refused')
  expect((await devicesOf(score)).link).toBeNull()
})
test('a phone whose connection ended gets no yes at once, and counts as gone after three seconds', async () => {
  const { session, linking, pass, yes, stored } = await alone()
  linking.end()
  // Until the end of the connection has come over the wire.
  await new Promise((next) => setTimeout(next, 200))
  expect(tried(yes)).toContain('isn’t connected just now')
  expect(session.look()?.stopped).toBe(false)
  pass(3000)
  expect(session.look()?.stopped).toBe(true)
  expect(tried(yes)).toContain('The phone stopped')
  expect(stored).toEqual([])
  await session.close()
})
test('a phone that comes back in time over another connection is still the one', async () => {
  const { session, phone, linking, pass, yes, stored } = await alone()
  linking.end()
  pass(2000)
  const socket = await phone.connect(portOf(session.code.link[0]!), session.code.key)
  expect((await over(socket, 'GET', LINK_PATH)).json).toEqual({ state: 'asks' })
  pass(2000)
  expect(session.look()?.stopped).toBe(false)
  yes()
  expect(stored).toEqual(['One'])
  await session.close()
})
test('a phone that is connected and says nothing for ten seconds has gone too', async () => {
  const { session, pass, yes, stored } = await alone()
  pass(9000)
  expect(session.look()?.stopped).toBe(false)
  pass(1000)
  expect(tried(yes)).toContain('The phone stopped')
  expect(session.look()?.stopped).toBe(true)
  expect(stored).toEqual([])
  await session.close()
})
test('only the phone that asks can stop it', async () => {
  const { session, yes, stored } = await alone()
  const other = new MadeUpPhone('Other')
  await expect(other.connect(portOf(session.code.link[0]!), session.code.key).then((socket) => over(socket, 'DELETE', LINK_PATH))).rejects.toThrow() // prettier-ignore
  yes()
  expect(stored).toEqual(['One'])
  await session.close()
})

const tried = (work: () => void): string => {
  try {
    work()
    return 'done'
  } catch (error) {
    return String(error)
  }
}

test('yes and Cancel in any order: linked exactly when the phone hears “linked”', async () => {
  const steps = fc.array(fc.constantFrom('yes', 'cancel', 'state'), { minLength: 1, maxLength: 5 })
  await fc.assert(
    fc.asyncProperty(steps, async (all) => {
      const { session, linking, cancel, yes, stored } = await alone()
      const first = all.find((step) => step !== 'state')
      let heard = 'asks'
      for (const step of all) {
        if (step === 'yes') tried(yes)
        else heard = step === 'cancel' ? await cancel() : await linking.state()
      }
      expect(stored).toEqual(first === 'yes' ? ['One'] : [])
      if (heard !== 'asks') expect(heard === 'linked').toBe(stored.length === 1)
      await session.close()
    }),
    { numRuns: 25, seed: 20261226 },
  )
})
