import { expect, type Page } from '@playwright/test'

// PLAN 11.10d, as the Recipes page since 2.8.0, against the fake adapter. A recipe is the 7.1 workflow definition, so
// every edit here goes through the same API and engine; no model is called. Instruction markers script the fake agents:
// [fake:verdict:passed] replies with a passed verdict and [fake:fail] ends that step's attempt failed.

export const web = { 'x-score-client': 'web' }
export const steps = (page: Page) => page.getByRole('list', { name: 'Steps' })
export const exact = (text: string) =>
  new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)
export const step = (page: Page, text: string) =>
  steps(page)
    .locator('.bold-step')
    .filter({ has: page.locator('.bold-step-copy > b', { hasText: exact(text) }) })
export const inspector = (page: Page) => page.locator('.bold-rp-aside')

/** The page opens on the canvas; the step list is the "List" tab. */
export async function showText(page: Page) {
  await page.getByRole('tab', { name: 'List', exact: true }).click()
  await expect(steps(page)).toBeVisible()
}

export async function openRecipes(page: Page, id = 'new') {
  await page.goto(`/b/workflows/${id}`)
  await expect(page.getByRole('region', { name: 'Workflow editor' })).toBeVisible()
}

/** The list of workflows down the left (a narrow page shows it alone). */
export const side = (page: Page) => page.getByRole('navigation', { name: 'Workflows', exact: true })

/** Opens a saved recipe from the list on the left and switches to its step list. */
export async function openRecipeText(page: Page, name: string) {
  await page.goto('/b/workflows')
  await side(page)
    .getByRole('link', { name: new RegExp(`^${name}`) })
    .click()
  await expect(page.getByRole('textbox', { name: 'Workflow name' })).toHaveValue(name)
  await showText(page)
}

/** The ⋯ menu (Preview, Undo, Redo, Export, Duplicate, View a version, Archive, Delete): opens it once. */
export async function openMore(page: Page) {
  const dots = page.getByRole('button', { name: 'More' })
  if ((await dots.getAttribute('aria-expanded')) !== 'true') await dots.click()
  return page.getByRole('group', { name: 'More' })
}

/** How the workflow starts (RT.U1-10; it was "Workflow details"): the first card, on the canvas and in the list. */
export async function openDetails(page: Page) {
  await page.locator('.rl-card[data-kind="start"], .bold-rp-startrow').click()
  const start = page.getByRole('complementary', { name: 'How it starts' })
  await expect(start).toBeVisible()
  return start
}

export async function nameRecipe(page: Page, name: string) {
  await page.getByRole('textbox', { name: 'Workflow name' }).fill(name)
}

export async function chooseStep(page: Page, text: string) {
  await step(page, text).click()
}

export async function createViaApi(page: Page, definition: unknown): Promise<string> {
  const response = await page.request.post('/api/workflows', {
    headers: web,
    data: { definition },
  })
  expect(response.ok()).toBe(true)
  return ((await response.json()) as { workflowId: string }).workflowId
}

export async function workflows(page: Page) {
  const response = await page.request.get('/api/workflows', { headers: web })
  expect(response.ok()).toBe(true)
  return (
    (await response.json()) as {
      items: { id: string; name: string; latestVersion: number; versions?: unknown[] }[]
    }
  ).items
}

export async function workflowDetail(page: Page, id: string) {
  const response = await page.request.get(`/api/workflows/${id}`, { headers: web })
  expect(response.ok()).toBe(true)
  return (await response.json()) as {
    latest: {
      definition: { nodes: { id: string }[]; edges: { from: string; port: string; to: string }[] }
    }
  }
}

/** Coding agents in front of the fake team, including one workflow steps must refuse (the classic editor test). */
export async function withCodingAgents(page: Page) {
  await page.route('**/api/agents', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const response = await route.fetch()
    const body = (await response.json()) as { items: Record<string, unknown>[] }
    const template = body.items[0]!
    body.items.push(
      ...[
        { id: 'coder-a', runtime: 'codex', engine: 'codex', shape: 'hexagon', color: '#19C39A' },
        // As the server lists them: a program Score no longer offers has no engine.
        {
          id: 'coder-b',
          runtime: 'claude-code',
          engine: null,
          shape: 'triangle',
          color: '#FFB61E',
        },
        { id: 'coder-c', runtime: 'antigravity', engine: null, shape: 'diamond', color: '#6B4EFF' },
      ].map((agent) => ({
        ...template,
        id: agent.id,
        name: agent.id,
        role: 'Coding agent',
        runtime: agent.runtime,
        engine: agent.engine,
        style: { color: agent.color, shape: agent.shape },
        status: 'idle',
        activity: null,
        served: true,
      })),
    )
    await route.fulfill({ response, json: body })
  })
}
