import fc from 'fast-check'
import { matchRoutes, type LoaderFunctionArgs, type RouteObject } from 'react-router'
import { expect, test } from 'vitest'
import { appRoutes } from '../../App.tsx'
import { BoldRecipesPage } from '../BoldRecipes.tsx'
import { BoldRepeatingPage } from '../repeating/BoldRepeating.tsx'
import { WorkflowRuns } from './WorkflowRuns.tsx'

// RT.U1-3: every moved address, walked through the app's real routes: its loader redirects, and the address it redirects
// to has no loader, so no second redirect can follow.

const ORIGIN = 'http://score.test'

function loaderOf(path: string): RouteObject['loader'] {
  const matches = matchRoutes(appRoutes, path)
  expect(matches, path).not.toBeNull()
  return matches!.at(-1)!.route.loader
}

async function follow(address: string): Promise<string> {
  const url = new URL(address, ORIGIN)
  // A loader's request has no #hash; the app reads it from the address bar (hashOf).
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
  const loader = loaderOf(url.pathname)
  expect(typeof loader, address).toBe('function')
  const response = (await (loader as (args: LoaderFunctionArgs) => unknown)({
    request: new Request(`${ORIGIN}${url.pathname}${url.search}`),
    params: matchRoutes(appRoutes, url.pathname)!.at(-1)!.params,
    context: {},
  } as unknown as LoaderFunctionArgs)) as Response
  const to = response.headers.get('Location')!
  expect(loaderOf(new URL(to, ORIGIN).pathname), `${address} -> ${to}`).toBeUndefined()
  return to
}

const LISTS = [
  '/b/tasks/recipes',
  '/b/recipes',
  '/b/settings/recipes',
  '/workflows',
  '/now/flow/workflows',
]

test('every old list and workflow address reaches Workflows in one redirect', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom(...LISTS),
      fc.option(fc.constantFrom('new', 'lead-decides', 'wf-0a1b2c3d'), { nil: undefined }),
      fc.constantFrom('', '?x=1', '?job=j1&x=a%20b'),
      fc.constantFrom('', '#step'),
      async (base, id, search, hash) => {
        const tail = id ? `/${id}` : ''
        expect(await follow(`${base}${tail}${search}${hash}`)).toBe(
          `/b/workflows${tail}${search}${hash}`,
        )
      },
    ),
    { numRuns: 60 },
  )
})

test('repeating and run addresses reach Scheduled and Workflows in one redirect', async () => {
  expect(await follow('/b/tasks/repeating?agent=builder&new=1#x')).toBe(
    '/b/workflows/scheduled?agent=builder&new=1#x',
  )
  for (const prefix of ['/runs/', '/b/runs/', '/now/flow/'])
    expect(await follow(`${prefix}brief-1?keep=2#top`)).toBe('/b/workflows?keep=2&run=brief-1#top')
})

test('an old address in another case still keeps its id and query', async () => {
  expect(await follow('/Runs/brief-1?x=1')).toBe('/b/workflows?x=1&run=brief-1')
})

test('the Workflows views resolve to their own pages, never to a workflow called by their name', () => {
  for (const [path, page] of [
    ['/b/workflows/scheduled', BoldRepeatingPage],
    ['/b/workflows/runs', WorkflowRuns],
    ['/b/workflows/wf-0a1b2c3d', BoldRecipesPage],
  ] as const)
    expect(matchRoutes(appRoutes, path)!.at(-1)!.route.Component, path).toBe(page)
})

test('the Workflows views are pages, not redirects', () => {
  for (const path of [
    '/b/workflows',
    '/b/workflows/scheduled',
    '/b/workflows/runs',
    '/b/workflows/wf-0a1b2c3d',
  ])
    expect(loaderOf(path), path).toBeUndefined()
})
