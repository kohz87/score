import { expect, test } from '@playwright/test'
import { pair } from './pair.ts'
import { inspector, openRecipes, showText, side } from './bold-recipes-helpers.ts'

test('leaving a dirty recipe asks first, and the old addresses land on the page', async ({
  page,
}) => {
  await pair(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openRecipes(page, 'new')
  await showText(page)
  await inspector(page).getByLabel('Title').fill('Changed, not saved')
  // Another workflow of the list on the left: a dirty draft asks first. Each answer is awaited with its own click.
  const back = side(page).getByRole('link', { name: /^lead decides/ })
  const askedToStay = page.waitForEvent('dialog').then((prompt) => prompt.dismiss())
  await back.click({ noWaitAfter: true })
  await askedToStay
  await expect(page).toHaveURL(/\/b\/workflows\/new$/)
  await expect(inspector(page).getByLabel('Title')).toHaveValue('Changed, not saved')
  // The other workflow replaces the page as the click lands, so Playwright's own waits for a stable link would race it.
  const askedToLeave = page.waitForEvent('dialog').then((prompt) => prompt.accept())
  await back.click({ noWaitAfter: true, force: true })
  await askedToLeave
  await expect(page).toHaveURL(/\/b\/workflows\/lead-decides$/)
  await expect(side(page)).toBeVisible()
  await page.getByRole('link', { name: /Run now/ }).waitFor()

  for (const [from, to] of [
    ['/b?recipes=1', /\/b\/workflows$/],
    ['/b/workflows?x=1', /\/b\/workflows\?x=1$/],
    ['/workflows', /\/b\/workflows$/],
    ['/workflows#step', /\/b\/workflows#step$/],
    ['/b?recipes=1&job=j1#step', /\/b\/workflows\?job=j1#step$/],
    ['/b/recipes?x=1', /\/b\/workflows\?x=1$/],
    ['/b/recipes/lead-decides?x=1', /\/b\/workflows\/lead-decides\?x=1$/],
    // RT.U1-3: every other address that moved.
    ['/b/tasks/recipes?x=1#step', /\/b\/workflows\?x=1#step$/],
    ['/b/tasks/recipes/lead-decides', /\/b\/workflows\/lead-decides$/],
    ['/b/settings/recipes', /\/b\/workflows$/],
    ['/b/settings/recipes/lead-decides', /\/b\/workflows\/lead-decides$/],
    ['/workflows/lead-decides', /\/b\/workflows\/lead-decides$/],
    ['/now/flow/workflows', /\/b\/workflows$/],
    ['/now/flow/workflows/lead-decides', /\/b\/workflows\/lead-decides$/],
    ['/b/tasks/repeating?new=1#x', /\/b\/workflows\/scheduled\?new=1#x$/],
    ['/runs/brief-1?keep=2', /\/b\/workflows\?keep=2&run=brief-1$/],
    ['/b/runs/brief-1', /\/b\/workflows\?run=brief-1$/],
    ['/now/flow/brief-1#top', /\/b\/workflows\?run=brief-1#top$/],
  ] as const) {
    await page.goto(from)
    await expect(page).toHaveURL(to)
    if (/lead-decides/.test(String(to)))
      await expect(page.getByRole('region', { name: 'Workflow editor' })).toBeVisible()
    else if (/scheduled/.test(String(to)))
      await expect(page.getByRole('button', { name: 'New schedule' })).toBeVisible()
    // A run nobody has opens the read-only sheet over the Designer.
    else if (/run=/.test(String(to)))
      await expect(page.getByRole('dialog', { name: /^Run:/ })).toBeVisible()
    else await expect(side(page)).toBeVisible()
  }
})
