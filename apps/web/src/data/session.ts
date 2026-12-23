import { clearUnreadApprovals } from './unread-approvals.ts'
import type { QueryClient } from '@tanstack/react-query'
import type { StreamClient } from './stream.ts'
import type { StreamQueryRegistry } from './resync.ts'

// Remote mode is HTTPS-only: the server marks the page 'tls'; local mode has no marker.
export function remoteTransport(): 'tls' | undefined {
  return document.documentElement.getAttribute('data-score-transport') === 'tls' ? 'tls' : undefined
}

export function announceLogout(): void {
  window.dispatchEvent(new Event('score:logout'))
}

/**
 * The stream was refused (RT.U1-30): a browser that isn't paired goes to the page that says how to pair it. Any other
 * reason, and any answer that can't be read, leaves the page as it is: the stream is tried again.
 */
export async function pairIfNeeded(): Promise<void> {
  if (window.location.pathname === '/pair') return
  try {
    const response = await fetch('/api/session')
    const answer: unknown = response.ok ? await response.json() : null
    if (answer && typeof answer === 'object' && 'paired' in answer && answer.paired === false)
      announceLogout()
  } catch {
    // The server is away.
  }
}

export function clearBrowserSession(
  queryClient: QueryClient,
  context: { client: Pick<StreamClient, 'close'>; queries: Pick<StreamQueryRegistry, 'dispose'> },
): void {
  context.queries.dispose()
  context.client.close()
  void queryClient.cancelQueries()
  queryClient.clear()
  clearUnreadApprovals()
}
