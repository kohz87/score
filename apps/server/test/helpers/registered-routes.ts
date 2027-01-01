import type { FastifyInstance } from 'fastify'
import type { Route } from './route-tree.ts'

const tables = new WeakMap<object, Route[]>()

/**
 * Every route as it was registered. Fastify's printed tree (`route-tree.ts`) writes several routes that end in `/*` as one, and
 * none of them by its own path, so a test of all routes would ask some of them never. In the test file, before all else:
 * `vi.mock('fastify', async (original) => (await import('./helpers/registered-routes.ts')).recording(await original()))`
 */
export function recording<T extends { default: (...args: never[]) => unknown }>(fastify: T): T {
  const make = (...args: never[]) => {
    const app = fastify.default(...args) as FastifyInstance
    const routes: Route[] = []
    tables.set(app, routes)
    app.addHook('onRoute', ({ method, url }) => {
      for (const one of [method].flat()) routes.push({ method: one, path: url })
    })
    return app
  }
  return { ...fastify, default: make }
}

export function routesOf(app: FastifyInstance): Route[] {
  const routes = tables.get(app)
  if (!routes?.length) throw new Error('This app was not made with the recording fastify')
  return routes
}

/** An address that this route answers, whatever its parameters are. */
export const addressOf = ({ path }: Route): string =>
  path.replace(/:[A-Za-z]+/g, 'x').replace(/\*/g, 'x')
