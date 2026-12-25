import { expect } from 'vitest'
import { installApprovalHarness } from '../../domain/approvals-helpers.ts'
import { event, setup } from '../bridge/helpers.ts'

// The ledger of approvals behind the bridge: what Hermes' plugin reports goes in through it.

export let bridge: ReturnType<typeof setup>

export const installBridgeApprovals = () => installApprovalHarness(() => (bridge = setup()))

export async function send(
  token: string,
  counter: number,
  hook: string,
  payload: Record<string, unknown>,
  sessionKey = 'gateway-session',
) {
  const response = await bridge.send(token, [{ ...event(counter, hook, payload), sessionKey }])
  expect(response.statusCode).toBe(200)
}
