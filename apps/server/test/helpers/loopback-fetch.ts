// On the global object, because a test may load this module anew after the setup replaced `fetch`.
const REAL: unique symbol = Symbol.for('score.test.realFetch')
const store = globalThis as { [REAL]?: typeof fetch }

export function keepRealFetch(): void {
  store[REAL] ??= globalThis.fetch
}

/** The real `fetch`, for a server the test itself started on this machine; any other address is refused. */
export const loopbackFetch: typeof fetch = async (input, init) => {
  const { hostname } = new URL(input instanceof Request ? input.url : String(input))
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(hostname))
    throw new Error('loopbackFetch is for servers on this machine only')
  return store[REAL]!(input, init)
}
