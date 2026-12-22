import { expect, test } from '@playwright/test'
import { makeRoom, openInfoSection, showInfo } from './bold-chat-helpers.ts'
import { pickChat } from './chat-picker.ts'
import { pair } from './pair.ts'

// The messenger layout (chat list, chat head, Info tab), docs/design/v2/prototype (RT.U1-4).

test('the list shows the team room and the directs; a direct opens and the list brings us back', async ({
  page,
}) => {
  await pair(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/b')
  const nav = page.getByRole('navigation', { name: 'Main' })
  await expect(nav.getByRole('button', { name: 'Chats' })).toHaveAttribute('aria-current', 'page')

  const list = page.getByRole('complementary', { name: 'Chats', exact: true })
  await expect(list.getByRole('heading', { name: 'Rooms' })).toBeVisible()
  await expect(list.getByRole('heading', { name: 'Direct' })).toBeVisible()
  await expect(list.getByRole('link', { name: /Team room/ })).toHaveAttribute(
    'aria-current',
    'page',
  )
  for (const name of ['lead', 'builder', 'reviewer', 'designer'])
    await expect(list.getByRole('link', { name: new RegExp(`^${name}`) })).toBeVisible()

  await list.getByRole('link', { name: /^builder/ }).click()
  await expect(page).toHaveURL(/\/b\?with=builder$/)
  await expect(page.getByRole('complementary', { name: 'Side panel' })).toBeVisible()
  await expect(list.getByRole('link', { name: /^builder/ })).toHaveAttribute('aria-current', 'page')

  await list.getByRole('link', { name: /Team room/ }).click()
  await expect(page).toHaveURL(/\/b$/)
  await expect(page.getByRole('heading', { name: 'Team room', level: 1 })).toBeVisible()
})

test('the Info tab has members and past jobs, and hiding the panel gives the chat the width', async ({
  page,
}) => {
  await pair(page)
  const room = await makeRoom(page, 'chatinfo', ['lead', 'builder'])
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/b?room=${room.id}`)
  const head = page.locator('.bold-room-head')
  await expect(head).toContainText('Room · 2 agents')
  await expect(
    head.getByRole('group', { name: 'Agents in this chat' }).getByRole('link'),
  ).toHaveCount(2)

  // RT.U1-5: the panel opens on Results; beside it the head has no panel button.
  await expect(head.getByRole('button', { name: 'Show panel' })).toHaveCount(0)
  await showInfo(page)
  const panel = page.getByLabel(`${room.name}, chat info`)
  await expect(panel.getByRole('heading', { name: 'Members' })).toBeVisible()
  await openInfoSection(panel, 'Members')
  await expect(panel.getByText('owner', { exact: true })).toBeVisible()
  await expect(panel.getByRole('heading', { name: 'Past jobs' })).toBeVisible()

  const wide = (await page.locator('.roomcol').boundingBox())!.width
  await page.getByRole('button', { name: 'Hide the panel' }).click()
  await expect(page.getByRole('complementary', { name: 'Side panel' })).toBeHidden()
  expect((await page.locator('.roomcol').boundingBox())!.width).toBeGreaterThan(wide)
  await expect(head.getByRole('button', { name: 'Show panel' })).toBeFocused()
})

test('on a phone `/b` is the default room, and the head’s picker moves between chats', async ({
  page,
}) => {
  await pair(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/b')
  await expect(page.getByRole('heading', { name: 'Team room', level: 1 })).toBeVisible()
  await expect(page.getByRole('complementary', { name: 'Chats', exact: true })).toHaveCount(0)
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible()

  await pickChat(page, '@ builder')
  await expect(page).toHaveURL(/with=builder/)
  await expect(page.getByRole('heading', { name: 'builder', level: 1 })).toBeVisible()

  await pickChat(page, '# Team room')
  await expect(page).toHaveURL(/\/b$/)
})
