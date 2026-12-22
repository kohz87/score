import { keepRealFetch } from './loopback-fetch.ts'
import { closeSockets } from './no-sockets.ts'

// No test reaches the network: the global `fetch` throws, whoever calls it (RT-runtime.md 13 #23). A test that starts a
// server on this machine asks for `loopbackFetch` by name.
keepRealFetch()
globalThis.fetch = () => {
  throw new Error('A test called the global fetch: hand in a fake one, or loopbackFetch')
}
closeSockets()
