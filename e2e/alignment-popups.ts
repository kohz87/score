import { expect, type Page } from '@playwright/test'
import { own, room, type Place } from './alignment-pages.ts'

/** What opens over a page: its menus and dialogs, each measured with the page under it. */
const click = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name }).filter({ visible: true }).first().click()
const menu = (page: Page) => expect(page.locator('[role="menu"]:visible').first()).toBeVisible()
const dialog = (page: Page, name: string | RegExp) =>
  expect(page.getByRole('dialog', { name })).toBeVisible()

export const samplePopups: Place[] = [
  {
    name: 'menu-chat',
    open: async (page) => (await room(page), await click(page, /^(Room|Chat) menu$/), menu(page)),
  },
  {
    name: 'menu-attach',
    open: async (page) => {
      await room(page)
      await click(page, 'Attach, voice and commands')
      await expect(page.getByRole('button', { name: 'Start a run…' })).toBeVisible()
    },
  },
  {
    name: 'dialog-start-job',
    open: async (page) => (await page.goto('/b?start=job'), dialog(page, 'Start a job')),
  },
  {
    name: 'menu-agent',
    open: async (page) => {
      await page.goto('/b/agents/builder')
      await click(page, 'More actions')
      await menu(page)
    },
  },
  {
    name: 'dialog-board-keys',
    open: async (page) => {
      await page.goto('/b/boards')
      await page.getByRole('application', { name: 'Board' }).focus()
      await page.keyboard.press('Shift+?')
      await dialog(page, 'Keys')
    },
  },
  {
    name: 'dialog-room',
    open: async (page) => {
      await room(page)
      await click(page, /^(Room|Chat) menu$/)
      await page.getByRole('menuitem', { name: 'Team lead…' }).click()
      await expect(page.getByRole('dialog').first()).toBeVisible()
    },
  },
]

export const ownPopups: Place[] = [
  {
    name: 'dialog-engine',
    open: async (page) => {
      await own(({ agent }) => `/b/agents/${agent}`)(page)
      await page.getByRole('combobox', { name: 'Engine' }).selectOption('codex')
      await expect(page.getByRole('dialog').first()).toBeVisible()
    },
  },
  {
    // On a phone it is only told.
    name: 'dialog-desktop-set-up',
    open: async (page) => {
      await page.route('**/api/settings/linux-desktop/driver', async (route) => {
        const answer = await route.fetch()
        const none = { ...(await answer.json()), state: 'not_set_up', usedBy: [] }
        await route.fulfill({ response: answer, json: none })
      })
      await own(() => '/b/settings/computer')(page)
      await expect(page.getByText(/^Not set up yet\. It needs Cua Driver/)).toBeVisible()
      const opener = page.getByRole('button', { name: 'Set up', exact: true })
      if (!(await opener.count())) return
      await opener.click()
      await dialog(page, 'Set up the desktop?')
    },
  },
]
