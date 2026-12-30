import type { ConnectDeps } from '../../../net/checked-connect.ts'
import { createDeskProxy, type DeskProxyDeps } from '../../../desks/proxy/desk-proxy.ts'

// The one way out of a box (decision 266): to the npm registry, once the person has said yes for the job. It is the proxy of the desks
// with a list of one, so it looks each address up itself and never goes to this computer or its network. What goes through is
// encrypted, so Score sees where to and how much, not what: a package's own script could also send something there.

const REGISTRY = 'https://registry.npmjs.org:443'

export interface PackageDoor {
  /** Opens it for a turn, at this socket. */
  open(turn: string, socket: string): Promise<void>
  close(turn: string): Promise<void>
}

export function createPackageDoor(deps: {
  net: ConnectDeps
  ownHosts: readonly string[]
  serve?: DeskProxyDeps['serve']
}): PackageDoor {
  const proxy = createDeskProxy({
    ...deps,
    allowPort: () => false,
    asked: (_turn, site) => site.toLowerCase() === REGISTRY,
  })
  return { open: (turn, socket) => proxy.listen(turn, socket), close: (turn) => proxy.close(turn) }
}
