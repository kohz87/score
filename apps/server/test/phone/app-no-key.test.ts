import { AppUpdatesSchema } from '@score/contract'
import { expect, test, vi } from 'vitest'
import { withDoor } from './door-helpers.ts'

// Settings › Devices while no key is pinned (decision 282), whatever stands in the repository.

vi.mock('../../src/domain/app-updates/key.ts', () => ({ APP_KEY: null }))

test('without a key the page says so, and Check now is refused', async () => {
  const { score } = await withDoor()
  const page = '/api/settings/devices/app'
  expect(AppUpdatesSchema.parse(await score.api('GET', page)).setUp).toBe(false)
  const answer = await score.request('POST', `${page}/check`)
  expect([answer.statusCode, answer.json().error.code]).toEqual([409, 'unsupported'])
}, 30_000)
