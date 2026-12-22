import { expect, test, type Page } from '@playwright/test'
import { pair } from './pair.ts'
import { shellNav } from './shell.ts'

// PLAN 11.3a: the bold shell's frame at a desktop and a phone width, the per-device switch, and reduced motion.

async function addLivedotProbe(page: Page) {
  await page.locator('[data-ui="bold"]').evaluate((root) => {
    const probe = document.createElement('span')
    probe.className = 'livedot'
    probe.dataset.motionProbe = 'true'
    root.append(probe)
  })
  return page.locator('[data-motion-probe="true"]')
}

test('?ui=bold opens the frame at 1440×900 and 390×844', async ({ page }) => {
  await pair(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?ui=bold')
  await expect(page).toHaveURL('/b')
  // RT.U1-1: no top bar at any width; a rail on a desktop, a bottom bar on a phone.
  await expect(page.getByRole('banner')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Score, go to the team room' })).toBeVisible()
  const rail = shellNav(page)
  for (const label of ['Chats', 'Tasks', 'Knowledge', 'Screens', 'Agents'])
    await expect(rail.getByRole('button', { name: label })).toBeVisible()
  // Decision 184: no agent row in the shell; the chat list's Direct rows open each agent.
  await expect(page.getByRole('group', { name: /Your team/ })).toHaveCount(0)
  const chats = page.getByRole('complementary', { name: 'Chats' })
  await expect(chats.getByRole('link', { name: /^lead/ })).toBeVisible()
  await expect(chats.getByRole('link', { name: /^builder/ })).toBeVisible()
  await expect(page.getByRole('complementary', { name: 'Side panel' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible()

  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('complementary', { name: 'Side panel' })).toHaveCount(0)
  await expect(page.getByRole('group', { name: /Your team/ })).toHaveCount(0)
  const tabs = shellNav(page)
  for (const label of ['Chats', 'Tasks', 'Needs you', 'Screens', 'More'])
    await expect(tabs.getByRole('button', { name: label })).toBeVisible()
  await tabs.getByRole('button', { name: 'More' }).click()
  const more = page.getByRole('dialog', { name: 'Go to' })
  for (const label of ['Agents', 'Knowledge', 'Search', 'Settings'])
    await expect(more.getByRole('button', { name: label })).toBeVisible()
  // The wordmark and the old "Y" avatar have no place on a phone.
  await expect(page.getByRole('button', { name: 'Score, go to the team room' })).toHaveCount(0)
  await expect(page.getByText('Y', { exact: true })).toHaveCount(0)
})

test('the root and the old ?ui=classic address open the new shell, with no way back to a classic view', async ({
  page,
}) => {
  await pair(page)
  await page.goto('/?ui=classic')
  await expect(page).toHaveURL(/\/b(\?|$)/)
  await page.goto('/b/settings')
  await expect(page.getByRole('button', { name: 'Use the classic view' })).toHaveCount(0)
  await page.goto('/chat')
  await expect(page).toHaveURL(/\/b$/)
  await expect(page.getByRole('button', { name: 'Score, go to the team room' })).toBeVisible()
})

test('a workspace link opens the agent page with More and the file panel', async ({ page }) => {
  await pair(page)
  await page.goto('/team/builder/workspace?path=notes.md')
  await expect(page).toHaveURL(/\/b\/agents\/builder\?path=notes\.md/)
  await expect(page.getByRole('heading', { name: 'Files' })).toBeVisible()
})

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } })

  test('no element in the frame keeps a running animation', async ({ page }) => {
    await pair(page)
    await page.goto('/?ui=bold')
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible()
    const probe = await addLivedotProbe(page)
    expect(await probe.evaluate((element) => getComputedStyle(element).animationName)).toBe('none')
    const running = await page.locator('[data-ui="bold"]').evaluate((root) =>
      root
        .getAnimations({ subtree: true })
        .filter((animation) => animation.playState === 'running')
        .map((animation) => (animation as CSSAnimation).animationName ?? 'transition'),
    )
    expect(running).toEqual([])
  })
})

test.describe('normal motion', () => {
  test.use({ reducedMotion: 'no-preference', viewport: { width: 1440, height: 900 } })

  test('the livedot animation runs without a reduced-motion preference', async ({ page }) => {
    await pair(page)
    await page.goto('/?ui=bold')
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible()
    const probe = await addLivedotProbe(page)
    expect(await probe.evaluate((element) => getComputedStyle(element).animationName)).not.toBe(
      'none',
    )
  })
})

test('a classic primary button inside the new shell has readable text (3.8.4, owner)', async ({
  page,
}) => {
  await pair(page)
  await page.goto('/b/settings')
  await expect(page.locator('[data-ui="bold"]')).toBeVisible()
  const colours = await page.evaluate(() => {
    const host = document.querySelector('[data-ui="bold"]')!
    const room = document.createElement('div')
    room.className = 'orch-room'
    const button = document.createElement('button')
    button.className = 'orch-primary'
    button.textContent = 'Lift the block'
    room.append(button)
    host.append(room)
    const style = getComputedStyle(button)
    const result = { color: style.color, background: style.backgroundColor }
    room.remove()
    return result
  })
  expect(colours.color).not.toBe(colours.background)
})
