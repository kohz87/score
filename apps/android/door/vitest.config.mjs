// The server's own test setup (no real programs, no network, a throw-away folder), for one file that isn't one of its tests.
import { join } from 'node:path'
import server from '../../server/vitest.config.ts'

const root = join(import.meta.dirname, '../../server')
const inServer = (path) => join(root, path)
export default {
  ...server,
  root: import.meta.dirname,
  // Not a node_modules folder of its own beside this file.
  cacheDir: inServer('node_modules/.vite-app-door'),
  test: {
    ...server.test,
    globalSetup: server.test.globalSetup.map(inServer),
    setupFiles: server.test.setupFiles.map(inServer),
    include: ['open-door.session.mjs'],
    testTimeout: 240_000,
  },
}
