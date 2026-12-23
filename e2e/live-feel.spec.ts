import { expect, test, type Page } from '@playwright/test'
import { releaseDefinition } from './workflow-fixtures.ts'
import { pair } from './pair.ts'
import { startRecipe, uniqueRecipeName } from './recipe-run.ts'

// PLAN 5.39 against the fake adapter: no model is called. Status lines, check chips, run summaries, the halo and the
// workflow editor's preview and live overlay.

test.describe.configure({ mode: 'serial' })
const web = { 'x-score-client': 'web' }

async function createWorkflow(page: Page, name: string, gate?: string): Promise<string> {
  const response = await page.request.post('/api/workflows', {
    headers: web,
    data: {
      definition: {
        ...releaseDefinition,
        name,
        // A gate title of its own: other specs leave "Approve the draft" gates pending on the shared server.
        nodes: releaseDefinition.nodes.map((node) =>
          gate && node.id === 'approve' ? { ...node, label: gate } : node,
        ),
      },
    },
  })
  expect(response.ok()).toBe(true)
  return ((await response.json()) as { workflowId: string }).workflowId
}

test('the workflow editor previews a gate and a branch without calling the server, and Stop returns to the recipe', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await pair(page)
  const id = await createWorkflow(page, uniqueRecipeName('Preview'))
  const posts: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && !request.url().endsWith('/api/workflows/validate'))
      posts.push(request.url())
  })
  await page.goto(`/b/workflows/${id}`)
  await page.getByRole('button', { name: 'More' }).click()
  const preview = page.getByRole('button', { name: 'Preview, nothing runs' })
  await expect(preview).toBeEnabled({ timeout: 20_000 })
  await preview.click()
  await expect(page.getByText('Preview: nothing runs, no tokens')).toBeVisible()
  await page.getByRole('button', { name: '4×' }).click()

  // The first steps light up in order, then the gate waits for a choice.
  const gate = page.getByLabel('Preview: Approve the draft')
  await expect(gate).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-node="draft"]')).toHaveAttribute('data-state', 'succeeded')
  await expect(page.locator('[data-node="approve"]')).toHaveAttribute('data-state', 'gate')
  await gate.getByRole('button', { name: 'Continue as approved' }).click()

  // The branch asks which outcome to follow; the first rule is chosen by default. Choose "otherwise" instead.
  const branch = page.getByLabel('Preview: Passed review?')
  await expect(branch).toBeVisible({ timeout: 30_000 })
  await expect(branch.getByRole('radio').first()).toBeChecked()
  await branch.getByRole('radio', { name: 'otherwise' }).check()
  await branch.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByText('Preview finished. Nothing ran.')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-node="repair"]')).toHaveAttribute('data-state', 'succeeded')
  await expect(page.locator('[data-node="publish"]')).toHaveAttribute('data-state', 'skipped')

  await page
    .getByRole('region', { name: 'Preview' })
    .getByRole('button', { name: 'Stop', exact: true })
    .click()
  await expect(page.getByText('Preview: nothing runs, no tokens')).toHaveCount(0)
  await expect(page.locator('[data-node="draft"]')).toBeVisible()
  expect(posts).toEqual([])
})

test('the editor draws a run of the version on screen over the cards and links to it', async ({
  page,
}) => {
  test.setTimeout(150_000)
  await pair(page)
  const name = uniqueRecipeName('Overlay')
  const gateTitle = `Sign off ${name.slice(-6)}`
  const id = await createWorkflow(page, name, gateTitle)
  await startRecipe(page, id, { Topic: 'the live overlay' })
  const approve = page.getByRole('region', { name: `Decide on ${gateTitle}` })
  await expect(approve).toBeVisible({ timeout: 60_000 })

  // Back in the editor, the run is drawn over the version that is open.
  await page.goto(`/b/workflows/${id}`)
  const live = page.getByText(/Live: run started/)
  await expect(live).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('[data-node="approve"]')).toHaveAttribute('data-state', 'gate')
  await expect(page.locator('[data-node="draft"]')).toHaveAttribute('data-state', 'succeeded')
  // The draft is untouched.
  await expect(page.getByText(/unsaved changes/)).toHaveCount(0)
  await page.getByRole('link', { name: /Open the run/ }).click()
  await expect(page.getByRole('region', { name: `Decide on ${gateTitle}` })).toBeVisible({
    timeout: 30_000,
  })
  // Finish the run: approve the gate (rejecting would stop it).
  const gate = page.getByRole('region', { name: `Decide on ${gateTitle}` })
  await expect(async () => {
    if (await gate.isVisible()) await gate.getByRole('button', { name: 'Approve' }).click()
    await expect(gate).toBeHidden({ timeout: 4000 })
  }).toPass({ timeout: 45_000 })
  // 3.29.0: the chat's Graph tab keeps the decision (no "Just decided" chip): the gate node reads approved and the log
  // says who decided.
  await expect(page.getByRole('button', { name: `Gate ${gateTitle}, approved` })).toBeVisible()
  await expect(page.getByRole('log', { name: 'Events' })).toContainText(`You approved ${gateTitle}`)
})
