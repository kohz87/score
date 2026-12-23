import type { Page } from '@playwright/test'
import type { TestCode } from '../apps/web/src/bold/code/code-test-server.ts'
import { serveBuild } from './apps-build.ts'
import { tellPage } from './tell-page.ts'

/** Scripted folders behind the routes of Code, and the page's own stream to say that they changed. */
export async function serveCode(page: Page, code: TestCode, built: string) {
  const tell = await tellPage(page)
  await page.route(/\/api\/code\//, (route) => {
    const request = route.request()
    const { status, json, text, headers } = code.answer(
      ...([request.method(), new URL(request.url()), request.postData()] as const),
      request.headers()['idempotency-key'] ?? null,
    )
    if (text === undefined) return route.fulfill({ status, json })
    return route.fulfill({ status, body: text, headers: headers ?? {} })
  })
  await page.route(/\/api\/workspaces$/, (route) =>
    route.fulfill({
      json: {
        workspaces: code.folders
          .filter(({ about }) => about.ref.startsWith('project:'))
          .map(({ about }) => ({
            ...{ id: about.ref.slice(8), name: about.name, path: about.root ?? '/gone' },
            ...{ agentIds: ['builder', 'reviewer'], roomIds: [] },
          })),
      },
    }),
  )
  await serveBuild(page, built)
  return { tell }
}
