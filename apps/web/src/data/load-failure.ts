import { ApiError } from './api.ts'

export type LoadFailure = {
  text: string
  /** Only pairing this browser helps. */
  pair?: true
}

/** Codes under which the server's sentence says nothing about what was asked for. */
const NO_REASON: readonly string[] = ['request_failed', 'internal', 'bad_request', 'network_error']

/**
 * What is true when something couldn't be read, by the answer that came. `what` is said in the sentence ("this file");
 * `gone` replaces the sentence for a 404 where "moved or deleted" isn't what it means. Every guarded read uses it.
 */
export function loadFailure(error: unknown, what: string, gone?: string): LoadFailure {
  const Named = what.charAt(0).toUpperCase() + what.slice(1)
  // What `fetch` throws when no answer came.
  if (error instanceof TypeError || (error instanceof ApiError && error.status === 0))
    return {
      text: `Score didn’t answer, so ${what} couldn’t be loaded. Check that Score is running, then try again.`,
    }
  if (!(error instanceof ApiError)) return { text: `Couldn’t load ${what}. Try again.` }
  // An answer to HEAD has no body, so no code either.
  if (error.code === 'not_paired' || (error.status === 401 && error.code === 'request_failed'))
    return { text: `Pair this browser with Score to see ${what}.`, pair: true }
  if (error.status === 404)
    return { text: gone ?? `${Named} isn’t there. It may have been moved or deleted.` }
  if (error.status === 413) return { text: `${Named} is too large to show here.` }
  const reason = NO_REASON.includes(error.code) ? '' : error.message.trim()
  if (error.status === 401 || error.status === 403)
    return { text: `Score may not show ${what}. ${reason}`.trim() }
  if (error.status >= 500)
    return { text: `Something went wrong while Score loaded ${what}. ${reason || 'Try again.'}` }
  return { text: reason || `Couldn’t load ${what}. Try again.` }
}

/** The error of a refused answer that has no body to read (HEAD), or whose body isn't Score's. */
export const refusedAnswer = ({ status }: { status: number }): ApiError =>
  new ApiError(status, 'request_failed', '')
