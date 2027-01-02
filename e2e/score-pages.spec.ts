import { expect, test, type Page } from '@playwright/test'
import { composerOf, makeDirectChat, messageWith, streamOf } from './bold-chat-helpers.ts'
import { close, outside, settle } from './page-reach-helpers.ts'
import { makeWorker, send } from './score-worker.ts'
import { openTypedPage, panel } from './v2-panel-helpers.ts'

// RT.U1-21: a page that an agent typed into the chat is looked at there, saved, and found in Results; and an agent without a
// folder gets one in one press. On the server of Score's own agents: `[fake:page]` answers with a page.

async function openChat(page: Page, folder = true): Promise<string> {
  const id = await makeWorker(page, folder)
  const chat = await makeDirectChat(page, id, 'A page')
  await page.goto(`/b?with=${id}&chat=${chat.id}`)
  await expect(composerOf(page)).toBeEnabled({ timeout: 30_000 })
  return id
}
const block = (page: Page) => streamOf(page).locator('.chat-drawn').last()
const name = (text: string) => ({ name: text, exact: true })
/** Asks for the page and waits until it is whole. */
async function askForPage(page: Page) {
  await send(page, 'Make a page [fake:page]')
  await expect(block(page).getByRole('button', name('Code'))).toBeEnabled({ timeout: 20_000 })
}

test('a page in the chat is shown in its place and larger, and the chat doesn’t jump (RT.U1-21c)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openChat(page)
  await send(page, 'Make a page [fake:page]')
  // Half written it isn't drawn, and has its space already.
  await expect(block(page).getByRole('button', name('Code'))).toBeDisabled({ timeout: 20_000 })
  await expect(streamOf(page).locator('iframe')).toHaveCount(0)
  const { height } = (await block(page).boundingBox())!
  await expect(block(page).getByRole('button', name('Code'))).toBeEnabled({ timeout: 20_000 })

  const head = block(page).locator('.chat-code-head')
  await head.scrollIntoViewIfNeeded()
  const frame = block(page).locator('iframe')
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts')
  const inside = frame.contentFrame().locator('iframe').contentFrame()
  await expect(inside.getByText('4 stops, 75 minutes')).toBeVisible({ timeout: 15_000 })
  await settle(page)
  expect((await block(page).boundingBox())!.height).toBe(height)

  // Large over the page, and as a file of the chat in the panel.
  await head.getByRole('button', name('Open larger')).click()
  const large = page.getByRole('dialog', { name: /^Page by .+ · Harbour walk$/ })
  const there = large.locator('iframe').contentFrame().locator('iframe').contentFrame()
  await expect(there.getByText('4 stops, 75 minutes')).toBeVisible({ timeout: 15_000 })
  await large.getByRole('button', name('Close')).click()
  await openTypedPage(page)
  await expect(panel(page).getByText('Sandboxed · no network')).toBeVisible()
  const larger = panel(page).locator('iframe.bold-file-page')
  await expect(larger).toHaveAttribute('sandbox', 'allow-scripts')
  await expect(
    larger.contentFrame().locator('iframe').contentFrame().getByText('4 stops, 75 minutes'),
  ).toBeVisible({ timeout: 15_000 })
  await expect(panel(page).getByText('From a message in the chat')).toBeVisible()
  // The same address again, after a reload.
  await page.reload()
  await expect(larger).toBeVisible({ timeout: 15_000 })
})

test('U21-c: a page in the chat runs its scripts and reaches nothing, in place and larger', async ({
  page,
}) => {
  await openChat(page)
  const there = await outside()
  const code = [
    '<p id="t">still</p><script>',
    'document.getElementById("t").textContent = "ran " + origin',
    `fetch("${there.url}/a", { mode: "no-cors" }).catch(() => {})`,
    `new Image().src = "${there.url}/b"`,
    'try { parent.parent.document.title } catch { document.getElementById("t").append(" walled") }',
    `setTimeout(() => { location = "${there.url}/c" }, 300)`,
    '</script>',
  ].join('\n')
  // One's own message is shown by the same walls.
  await composerOf(page).fill(`Look at this\n\n\`\`\`html\n${code}\n\`\`\``)
  await page.getByRole('button', { name: /^Send/ }).first().click()
  const mine = messageWith(page, 'Look at this').first()
  await mine.getByRole('button', name('Preview')).click()
  const seen = (scope: ReturnType<typeof mine.locator>) =>
    expect(scope.contentFrame().locator('iframe').contentFrame().locator('#t')).toHaveText(
      'ran null walled',
      { timeout: 15_000 },
    )
  await seen(mine.locator('iframe'))
  await mine.getByRole('link', name('Open larger')).click()
  await seen(panel(page).locator('iframe.bold-file-page'))
  await settle(page)
  expect(there.connections()).toBe(0)
  close(there)
})

test('a page is saved as a new file each time, opens from there, and stands in Results (RT.U1-21e)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const id = await openChat(page)
  await askForPage(page)
  const saving = page.getByTestId('save-file')
  for (const saved of ['harbour-walk.html', 'harbour-walk-2.html']) {
    await block(page).getByRole('button', name('Save to Files')).click()
    await expect(saving.getByLabel('Name')).toHaveValue('harbour-walk.html')
    await saving.getByRole('button', name('Save')).click()
    await expect(saving.getByRole('link', name(saved))).toBeVisible()
    if (saved.endsWith('-2.html')) await saving.getByRole('link', name(saved)).click()
    else await saving.getByRole('button', name('Close')).click()
  }
  await expect(panel(page).locator('iframe.bold-file-page')).toBeVisible()
  // A folder in the name that isn't there is made: every new agent's folder begins empty (RT.U1-24c).
  await saving.getByRole('button', name('Close')).click()
  await block(page).getByRole('button', name('Save to Files')).click()
  await saving.getByLabel('Name').fill('site/index.html')
  await saving.getByRole('button', name('Save')).click()
  await expect(saving.getByRole('link', name('site/index.html'))).toBeVisible()
  await saving.getByRole('button', name('Close')).click()
  const file = await page.request.get(`/api/agents/${id}/workspace/file?path=site/index.html`)
  expect(await file.text()).toMatch(/^<!doctype html>[\s\S]+<\/html>$/)

  await panel(page).getByRole('tab', { name: 'Results' }).click()
  const listed = panel(page).getByRole('link', { name: /Harbour walk.*page · in the chat/ })
  await listed.click()
  await expect(panel(page).getByText('From a message in the chat')).toBeVisible()
})

test('an agent without a folder gets one in one press, in the chat and in Files (RT.U1-21b)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openChat(page, false)
  await panel(page).getByRole('tab', { name: 'Files' }).click()
  const offer = panel(page).getByRole('region', { name: 'Make a folder' })
  await expect(offer).toContainText('has no folder, so it can’t save files')
  await askForPage(page)
  await block(page).getByRole('button', name('Save to Files')).click()
  const saving = page.getByTestId('save-file')
  await saving.getByRole('button', name('Make a folder')).click()
  await saving.getByRole('button', name('Save')).click()
  await expect(saving.getByText(/^Saved as/)).toBeVisible()
  // Files saw it too, and has the new file.
  await expect(offer).toHaveCount(0)
  await panel(page).getByLabel('Whose files').selectOption({ index: 1 })
  await expect(panel(page).getByRole('treeitem', { name: /harbour-walk\.html/ })).toBeVisible()
})

for (const width of [390, 1000])
  test(`at ${width} px the head of the code is one line that fits`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await openChat(page)
    await askForPage(page)
    await expect(block(page).locator('iframe')).toBeVisible()
    const head = block(page).locator('.chat-code-head')
    const box = (await head.boundingBox())!
    expect(box.height).toBeLessThanOrEqual(width === 390 ? 60 : 44)
    for (const control of await head.locator('button, a').all()) {
      const { x, y, width: wide, height } = (await control.boundingBox())!
      expect(x).toBeGreaterThanOrEqual(box.x)
      expect(x + wide).toBeLessThanOrEqual(box.x + box.width + 0.5)
      expect(y).toBeGreaterThanOrEqual(box.y)
      if (width === 390) expect(Math.min(wide, height)).toBeGreaterThanOrEqual(44)
    }
    // The title is still there to read.
    expect((await head.locator('.chat-code-label').boundingBox())!.width).toBeGreaterThan(20)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
  })
