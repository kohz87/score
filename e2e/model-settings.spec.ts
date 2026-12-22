import { expect, test } from '@playwright/test'
import { withLock } from './locks.ts'
import { pair } from './pair.ts'

// 5.31 on the fake adapter: fallback chain, aliases and speech models on the Model tab, and the chosen-models list in
// Settings. Everything is undone at the end so other specs see the demo as it was.
test('fallback chain, aliases, speech models and the chosen-models list', async ({ page }) => {
  await pair(page)
  await page.goto('/b/agents/designer')
  const panel = page.locator('#agent-model')

  // Each row's button opens that row's form in place, one at a time.
  await panel.getByRole('button', { name: 'Add fallback' }).click()
  const chain = panel.getByRole('group', { name: 'Fallback models' })
  await expect(chain.getByText('No fallback configured.')).toBeVisible()
  const add = chain.getByRole('combobox', { name: 'Add a fallback model' })
  await add.fill('solar')
  await chain.getByRole('option', { name: /upstage/ }).click()
  await chain.getByRole('button', { name: 'Add to chain' }).click()
  await chain.getByRole('button', { name: 'Save fallbacks' }).click()
  await expect(chain.getByText('1. upstage/solar-mini4:free')).toBeVisible()
  await expect(panel.getByText('Falls back to upstage/solar-mini4:free')).toBeVisible()

  await panel.getByRole('button', { name: 'Edit model aliases' }).click()
  const aliases = panel.getByRole('group', { name: 'Aliases' })
  const form = aliases.getByRole('form', { name: 'Add alias' })
  await form.getByLabel('Alias name').fill('quick')
  const target = form.getByRole('combobox', { name: 'Model it stands for' })
  await target.fill('local-gpt')
  await form.getByRole('option', { name: /local-gpt-mini/ }).click()
  await form.getByRole('button', { name: 'Add alias' }).click()
  await expect(aliases.getByRole('list', { name: 'Aliases' }).getByText('quick')).toBeVisible()
  // The picker finds the alias by its name.
  await panel.getByRole('button', { name: 'Change the model' }).click()
  const main = panel.getByRole('combobox', { name: 'Model', exact: true })
  await main.fill('quick')
  await expect(panel.getByRole('option', { name: /quick → local-gpt-mini/ })).toBeVisible()

  await panel.getByRole('button', { name: 'Edit voice' }).click()
  const speech = panel.getByRole('form', { name: 'Speech models' })
  await speech.locator('select').nth(1).selectOption('openai')
  await speech.getByLabel('Voice').fill('nova')
  const voiceSaved = page.waitForResponse((response) => response.request().method() !== 'GET')
  await speech.getByRole('button', { name: 'Save speech models' }).click()
  // A reload before the answer would cut the save off.
  expect((await voiceSaved).ok()).toBe(true)
  await page.reload()
  await page.locator('#agent-model').getByRole('button', { name: 'Edit voice' }).click()
  await expect(page.locator('#agent-model').getByLabel('Voice', { exact: true })).toHaveValue(
    'nova',
  )

  // The list is server-wide: hold the lock from narrowing to clearing so no picker-reading spec sees it narrowed.
  await withLock('model-lists', async () => {
    try {
      // Settings › Connections › Models in pickers: choose one model; the pickers list only it until Show all.
      await page.goto('/b/settings/connections')
      const chosen = page.getByRole('group', { name: 'Chosen models' })
      await chosen.getByLabel('Search models').fill('local-gpt-mini')
      await chosen.getByRole('checkbox', { name: /local-gpt-mini/ }).check()
      // The line under it already counts the unsaved choice: only the server's answer says it is saved.
      const saved = page.waitForResponse(
        (response) =>
          response.url().endsWith('/api/settings/model-visibility') &&
          response.request().method() === 'PUT',
      )
      await chosen.getByRole('button', { name: 'Save chosen models' }).click()
      expect((await saved).ok()).toBe(true)
      await expect(chosen.getByText('1 chosen. Pickers list only these.')).toBeVisible()
      await page.goto('/b/agents/designer')
      await page.locator('#agent-model').getByRole('button', { name: 'Change the model' }).click()
      const picker = page
        .locator('#agent-model')
        .getByRole('combobox', { name: 'Model', exact: true })
      await picker.fill('')
      await picker.focus()
      const list = page.getByRole('listbox', { name: 'Model suggestions' })
      await expect(list.getByRole('option')).toHaveCount(1)
      await page.getByRole('button', { name: /^Show all \(\d+ more\)$/ }).click()
      await expect(list.getByRole('option').nth(1)).toBeVisible()

      // Undo.
      await page.goto('/b/settings/connections')
      await page
        .getByRole('group', { name: 'Chosen models' })
        .getByRole('button', { name: 'Clear (show all)' })
        .click()
      await page.getByRole('button', { name: 'Save chosen models' }).click()
      await expect(page.getByText('None chosen: pickers list every model.')).toBeVisible()
    } finally {
      // Whatever failed above, the server-wide list must not stay narrowed for the specs that follow.
      await page.request.put('/api/settings/model-visibility', {
        headers: { 'x-score-client': 'web' },
        data: { items: [] },
      })
    }
  })
  await page.goto('/b/agents/designer')
  const undo = page.locator('#agent-model')
  await undo.getByRole('button', { name: 'Edit model aliases' }).click()
  await undo.getByRole('button', { name: 'Remove alias quick' }).click()
  await expect(undo.getByText('No aliases yet.')).toBeVisible()
  await undo.getByRole('button', { name: 'Edit fallback models' }).click()
  await undo.getByRole('button', { name: 'Remove upstage/solar-mini4:free' }).click()
  await undo.getByRole('button', { name: 'Save fallbacks' }).click()
  await expect(undo.getByText('No fallback configured.').first()).toBeVisible()
})
