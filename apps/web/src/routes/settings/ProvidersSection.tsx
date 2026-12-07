import type { ProviderItem } from '@score/contract'

/** Local providers carry `keySet` and no `signIn` (contract §10, 2.0.10). */
export function isLocalProvider(item: ProviderItem): boolean {
  return item.keySet !== undefined && item.signIn === undefined
}

/**
 * What the button on a provider row does. A connected provider has a working edit flow only when it takes a
 * pasted key (adds another one). Browser sign-ins and terminal-only providers are connected already, and
 * "Edit" would restart the sign-in or show a `hermes auth add` command for a provider that works, so nothing
 * is offered; local endpoints live in the Hermes configuration (Advanced).
 */
export function providerAction(item: ProviderItem): string | null {
  if (isLocalProvider(item)) return item.keySet ? 'Change key' : 'Add key'
  if (item.status === 'missing') return 'Connect'
  if (item.status === 'needs_signin') return 'Reconnect'
  return item.signIn === 'api_key' ? 'Add key' : null
}
