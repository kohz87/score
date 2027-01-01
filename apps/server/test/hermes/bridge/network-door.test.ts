import { expect, test } from 'vitest'
import { readCertificate, type DoorCertificate } from '../../../src/network-door/certificate.ts'
import { openDoorAt } from '../../../src/network-door/listener.ts'
import { originAt } from '../../../src/network-door/settings.ts'
import { parseRouteTree } from '../../helpers/route-tree.ts'
import {
  ask,
  certify,
  cleanup,
  folder,
  freePort,
  HOME,
  LOOPBACK,
  pairAt,
  web,
} from '../../network-door-helpers.ts'
import { setup as bridgeSetup } from './helpers.ts'

const concrete = (path: string) => path.replace(/:[A-Za-z]+/g, 'x')

test('the bridge of Hermes, which local mode has on its own port, isn’t at the door, with its token or without', async () => {
  const score = bridgeSetup()
  cleanup.push(() => score.close())
  const home = folder()
  certify(home, HOME)
  const port = await freePort()
  const origin = originAt(HOME, port)
  const listener = await openDoorAt({
    ...{ address: LOOPBACK[HOME]!, port, origin, app: score.app, home, ownAuthority: true },
    certificate: readCertificate(home, HOME, Date.now()) as DoorCertificate,
    onError: () => undefined,
  })
  cleanup.push(() => listener.close())
  const bridge = parseRouteTree(score.app.printRoutes({ commonPrefix: false })).filter(({ path }) =>
    path.startsWith('/bridge/'),
  )
  expect(bridge.length).toBeGreaterThan(3)
  const cookie = await pairAt(score.app, HOME, port)
  for (const { method, path } of bridge)
    for (const url of [concrete(path), concrete(path).replace('b', '%62')]) {
      const headers = { ...web(HOME, port), authorization: `Bearer ${score.bootstrap}` }
      expect((await ask(HOME, port, url, { method, headers })).status, url).toBe(401)
      expect(
        (await ask(HOME, port, url, { method, headers: { ...headers, cookie } })).status,
        url,
      ).toBe(404)
    }
  // Its token opens nothing under /api, paired or not.
  const authorization = `Bearer ${await score.token()}`
  const answer = await ask(HOME, port, '/api/system', { headers: { cookie, authorization } })
  expect(answer.status).toBe(401)
})
