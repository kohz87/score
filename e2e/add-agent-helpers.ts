import { expect, type Locator, type Page } from '@playwright/test'

/** Fills Add an agent for a Hermes agent, with its other choices open. */
export async function fillHermes(dialog: Locator, id: string, role: string, model = 'fake-model') {
  await dialog.getByLabel('Engine').selectOption('hermes')
  await dialog.getByLabel('Name', { exact: true }).fill(id)
  await dialog.getByLabel('What it does').fill(role)
  // Before the model: its suggestions stand over what comes below until the field is left.
  await dialog.getByRole('button', { name: 'More options' }).click()
  if (!model) return
  await dialog.getByLabel('Model', { exact: true }).fill(model)
  await dialog.getByLabel('Name', { exact: true }).focus()
}

/** The dialog is gone; the new agent's page is open and says once that it joined. */
export async function expectJoined(page: Page, id: string, note = '') {
  await expect(page.getByText(`${id} joined the team.${note && ` ${note}`}`)).toBeVisible({
    timeout: 30_000,
  })
  await expect(page).toHaveURL(new RegExp(`/b/agents/${id}$`))
  await expect(page.getByRole('dialog', { name: 'Add an agent' })).toHaveCount(0)
}
