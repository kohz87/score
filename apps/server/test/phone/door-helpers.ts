import type { Devices, PhoneLinkCode } from '@score/contract'
import { createServer, type AddressInfo } from 'node:net'
import { expect } from 'vitest'
import { PASSWORD, start, type Joined } from '../score/join-helpers.ts'
import { withPassword } from '../score/r6-helpers.ts'
import { MadeUpPhone } from './made-up-phone.ts'

export const ROOT = '/api/settings/devices'

/** One that nobody has now. Only ever 127.0.0.1, and never the door's own 8797. */
export async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo
  await new Promise((done) => server.close(done))
  return port
}
export const devicesOf = ({ api }: Joined) => api<Devices>('GET', ROOT)

/** A whole Score with its door open, as a person does it on the page. `joined` has its password already. */
export async function withDoor(joined?: Joined) {
  const score = joined ?? (await start())
  if (!joined) await withPassword(score)
  const port = await freePort()
  const outside = { host: 'home.example.org', port: 41_000 }
  await score.api('PUT', `${ROOT}/address`, { port, outside, password: PASSWORD })
  const devices = await score.api<Devices>('PUT', `${ROOT}/door`, { on: true, password: PASSWORD })
  expect(devices.door).toMatchObject({ on: true, open: true, trouble: null, port, outside })
  return { score, port }
}
export const beginLink = ({ api }: Joined) =>
  api<PhoneLinkCode>('POST', `${ROOT}/link`, { password: PASSWORD })

/** The whole way: the QR code, the number on both screens, and the person's yes. */
export async function linkPhone(score: Joined, phone = new MadeUpPhone()): Promise<MadeUpPhone> {
  const { code, id } = await beginLink(score)
  const linking = await phone.link(code)
  const { link } = await devicesOf(score)
  expect(link?.asks).toEqual({ name: phone.name, number: linking.number })
  await score.api('POST', `${ROOT}/link/confirm`, { id, number: linking.number })
  expect(await linking.state()).toBe('linked')
  linking.end()
  phone.id = (await phone.good('GET', '/device')).id
  return phone
}
