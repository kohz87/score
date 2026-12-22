import { expect, test, type Page } from '@playwright/test'
import { openInfoSection } from './bold-chat-helpers.ts'
import { openBoldJob, openBoldRoom, openRoomPicker } from './bold-room-fixtures.ts'
import { room as teamRoom } from './bold-room-fixture-data.ts'
import { openMenuRoom } from './bold-room-menu-fixtures.ts'
import { holdLockPerTest } from './locks.ts'
import { pair } from './pair.ts'
import { goTo, openSearch } from './shell.ts'

// PLAN 11.10a: the bold shell as a phone. The room list and full-screen chat use contract-shaped room fixtures so jobs,
// unread counts and state lines do not move under the test; pairing, navigation, the shell and its sheets stay real.
test.use({ reducedMotion: 'reduce' })
holdLockPerTest('roster')

const sizes = [
  { name: '390×844', width: 390, height: 844 },
  { name: '360×740', width: 360, height: 740 },
] as const

const tabs = (page: Page) => page.getByRole('navigation', { name: 'Main' })

async function expectTabBar(page: Page, current: 'Chats' | 'Agents' | 'Settings') {
  const bar = tabs(page)
  await expect(bar).toBeVisible()
  for (const label of ['Chats', 'Tasks', 'Needs you', 'Screens', 'More'])
    await expect(bar.getByRole('button', { name: label })).toBeVisible()
  if (current === 'Chats') {
    await expect(bar.getByRole('button', { name: current })).toHaveAttribute('aria-current', 'page')
    return
  }
  // Agents, Knowledge, Search and Settings are in More, where the page you are on is marked.
  await bar.getByRole('button', { name: 'More' }).click()
  const more = page.getByRole('dialog', { name: 'Go to' })
  for (const label of ['Chats', 'Agents', 'Knowledge', 'Search', 'Settings'])
    await expect(more.getByRole('button', { name: label })).toBeVisible()
  await expect(more.getByRole('button', { name: current })).toHaveAttribute('aria-current', 'page')
  await more.getByRole('button', { name: 'Close' }).click()
  await expect(more).toHaveCount(0)
}

async function expectAtLeast44(locator: ReturnType<Page['locator']>) {
  // Poll: a control can render a frame before its final layout (labels, fonts) settles.
  await expect(locator).toBeVisible()
  await expect
    .poll(
      async () => {
        const box = await locator.boundingBox()
        return box ? Math.min(box.width, box.height) : 0
      },
      { message: `${await locator.first().getAttribute('aria-label')} is at least 44px` },
    )
    .toBeGreaterThanOrEqual(44)
}

async function expectAboveTabBar(page: Page, locator: ReturnType<Page['locator']>) {
  // Tall pages scroll under the fixed bar by design; what counts is that the end of the content clears it. Poll, since
  // content that loads late grows the page after the first scroll.
  await expect
    .poll(async () => {
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      const bar = await tabs(page).boundingBox()
      const content = await locator.boundingBox()
      if (!bar || !content) return Number.POSITIVE_INFINITY
      return content.y + content.height - bar.y
    })
    .toBeLessThanOrEqual(1)
}

for (const size of sizes) {
  test.describe(`phone at ${size.name}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height })
    })

    test('opens on the chat, picks a topic in Info › Topics, writes to it and goes back', async ({
      page,
    }, testInfo) => {
      const state = await openBoldRoom(page)
      await expectTabBar(page, 'Chats')
      // 3.24.0: the All topics screen is gone. A chat opens in its conversation, with the needs-you card inside it, and the
      // topics are Info › Topics (an old `?jobs=1` link opens the sheet there).
      const pinned = page.getByRole('article', { name: /Needs you: May I install a package/ })
      await expect(pinned).toHaveAttribute('data-protected', 'flex')
      await expect(page.locator('.bold-pins')).toHaveCount(0)
      await expect(
        page.locator('#bold-room-stream').getByRole('article', { name: /Needs you/ }),
      ).toHaveCount(2)
      await pinned.scrollIntoViewIfNeeded()
      await expect(pinned.getByRole('button', { name: 'Allow', exact: true })).toBeVisible()
      await expect(pinned.getByRole('button', { name: 'Don’t allow' })).toBeVisible()
      await expectAboveTabBar(page, page.locator('.bold-room-composer'))
      await expectAtLeast44(page.getByRole('button', { name: 'Chat info' }))
      await page.screenshot({
        path: testInfo.outputPath(`bold-phone-chat-first-${size.width}.png`),
      })

      await page.goto('/b?jobs=1')
      const topics = page.getByRole('complementary', { name: 'Side panel' })
      // 3.28.0: the done job is under Past jobs; the two active ones (a legacy room) under Open jobs.
      await expect(topics.getByRole('heading', { name: 'Past jobs' })).toBeVisible()
      await openInfoSection(topics, 'Open jobs')
      await openInfoSection(topics, 'Past jobs')
      const done = topics.getByRole('link', { name: /Queue research/ })
      await expect(done.getByRole('img', { name: 'Done' })).toBeVisible()
      await expectAtLeast44(topics.getByRole('link', { name: /Activity feed/ }))
      await expect(page.getByRole('region', { name: 'All topics' })).toHaveCount(0)
      await page.screenshot({ path: testInfo.outputPath(`bold-phone-jobs-${size.width}.png`) })
      await page.keyboard.press('Escape')

      await openBoldJob(page, /^Activity feed$/)
      await openBoldJob(page, /^Activity feed\./)
      await expect(page).toHaveURL(/job=job-activity/)
      await expect(page.getByRole('button', { name: 'Back to chats' })).toBeVisible()
      await expect(page.locator('.bold-chat-phone-id')).toContainText('Activity feed')
      await expect(page.locator('.bold-chat-phone-id')).toContainText('working')
      await expectAboveTabBar(page, page.locator('.bold-room-composer'))
      // 3.22.0: the Thread panel is gone (the chat is the thread) and "Show deleted messages" moved into the room menu;
      // a topic divider has its own Job menu.
      await expectAtLeast44(page.getByRole('button', { name: 'Job menu' }).first())
      await expectAtLeast44(page.getByRole('button', { name: 'Room menu' }))
      await page.getByRole('button', { name: 'Room menu' }).click()
      await expectAtLeast44(page.getByRole('menuitemcheckbox', { name: 'Show deleted messages' }))
      await page.keyboard.press('Escape')
      await expectAtLeast44(page.getByRole('button', { name: 'Chat info' }))

      const composer = page.getByRole('combobox', { name: /^Message Team room/ })
      await expectAtLeast44(composer)
      await composer.fill('Check the activity feed on a phone.')
      await page.getByRole('button', { name: 'Send', exact: true }).click()
      await expect(composer).toHaveValue('')
      expect(
        state.requests.find(
          (request) =>
            request.method === 'POST' && request.path === '/api/rooms/team-room/messages',
        )?.body,
      ).toMatchObject({ jobId: 'job-activity', text: 'Check the activity feed on a phone.' })
      await page.screenshot({ path: testInfo.outputPath(`bold-phone-chat-${size.width}.png`) })

      await page.getByRole('button', { name: 'Back to chats' }).click()
      await expect(page.getByRole('complementary', { name: 'Chats', exact: true })).toBeVisible()
    })

    test('browser Back leaves the topic and stays in the chat, not out of /b', async ({ page }) => {
      await openBoldRoom(page)
      await openBoldJob(page, /^Activity feed$/)
      await expect(page).toHaveURL(/job=job-activity/)

      await page.goBack()
      expect(new URL(page.url()).searchParams.get('job')).toBeNull()
      await expect(page.getByRole('button', { name: 'Back to chats' })).toBeVisible()
      await expect(page.getByRole('region', { name: 'All topics' })).toHaveCount(0)
    })

    test('the general conversation is the chat itself, the home of a message sent from the composer', async ({
      page,
    }) => {
      const state = await openBoldRoom(page)
      // 3.24.0: the general conversation is not a row of a list any more; its link is `?job=job-default`.
      const composer = page.getByRole('combobox', { name: /^Message Team room/ })
      await composer.fill('A note to the team.')
      await page.getByRole('button', { name: 'Send', exact: true }).click()
      await expect(composer).toHaveValue('')
      const sent = state.requests.find(
        (request) => request.method === 'POST' && request.path === '/api/rooms/team-room/messages',
      )?.body as Record<string, unknown> | undefined
      expect(sent).toEqual(expect.objectContaining({ text: 'A note to the team.' }))
      // 3.22.0 (brief item 2): the composer sends to the current topic, the newest open one (here Activity feed), and
      // the context bar says so.
      expect(sent?.['jobId']).toBe('job-activity')

      await page.goto('/b?job=job-default')
      await expect(page).toHaveURL(/job=job-default/)
      await expect(page.locator('[data-phone-chat-title]')).toHaveText('Team room')
      await expect(page.getByText('Event cursors are (created_at, id).')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Back to chats' })).toBeVisible()
    })

    test('answers the pinned approval in place and reports the POST', async ({ page }) => {
      const state = await openBoldRoom(page)
      const card = page.getByRole('article', { name: /Needs you: May I install a package/ })
      await expect(card).toContainText('npm install ws@8')
      await expectAtLeast44(card.getByRole('button', { name: 'Allow', exact: true }))
      await expectAtLeast44(card.getByRole('button', { name: 'Don’t allow' }))

      await card.getByRole('button', { name: 'Allow', exact: true }).click()
      await expect(card.getByRole('status')).toContainText('Approved by you')
      expect(
        state.requests.find(
          (request) =>
            request.method === 'POST' &&
            request.path === '/api/approvals/approval-package/decision',
        )?.body,
      ).toEqual({ choice: 'once' })
    })

    test('opens the side-panel modes as a sheet, closes it with Escape and returns focus', async ({
      page,
    }, testInfo) => {
      await openBoldRoom(page)
      const opener = page.getByRole('button', { name: 'Chat info' }).first()
      await expectAtLeast44(opener)
      await opener.click()

      const panel = page.getByRole('complementary', { name: 'Side panel' })
      await expect(panel).toBeVisible()
      await expect(panel).toHaveAttribute('aria-modal', 'true')
      await expect(tabs(page)).toHaveAttribute('inert', '')
      await expect(page.getByRole('button', { name: 'Close side panel' })).toBeFocused()
      await page.screenshot({ path: testInfo.outputPath(`bold-phone-sheet-${size.width}.png`) })

      await page.keyboard.press('Escape')
      await expect(panel).toBeHidden()
      await expect(opener).toBeFocused()

      await opener.click()
      await page.getByRole('button', { name: 'Close side panel' }).click()
      await expect(panel).toBeHidden()
      await expect(opener).toBeFocused()
    })

    test('Escape closes the viewer over the sheet first, then the sheet, and returns focus', async ({
      page,
    }) => {
      // 3.25.0: the Results tab is gone; a Files and results row opens the viewer (a full-screen dialog) over Info's sheet.
      // The room's jobs are fixtures, so their results are one too: a draft the builder made.
      await page.route('**/api/jobs/*/results', (route) =>
        route.fulfill({
          json: {
            asOfSeq: 1,
            screens: [],
            items: [
              {
                kind: 'draft',
                id: 'draft-1',
                agentId: 'builder',
                title: 'Notes.md',
                target: { kind: 'workspace', path: 'Notes.md' },
                at: '2026-10-24T10:00:00.000Z',
              },
            ],
          },
        }),
      )
      await openBoldRoom(page)
      const opener = page.getByRole('button', { name: 'Chat info' }).first()
      await opener.click()
      const panel = page.getByRole('complementary', { name: 'Side panel' })
      await expect(panel).toBeVisible()
      await expect(panel.getByRole('tab', { name: 'Results' })).toHaveCount(0)

      const row = panel.getByTestId('files-results').locator('[data-files-row]').first()
      await row.click()
      const viewer = page.getByRole('dialog', { name: 'Workbench viewer' })
      await expect(viewer).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(viewer).toHaveCount(0)
      await expect(panel).toBeVisible()
      await expect(row).toBeFocused()

      await page.keyboard.press('Escape')
      await expect(panel).toBeHidden()
      await expect(opener).toBeFocused()
    })

    test('Room, Agents and Settings each keep the tab bar and content above it', async ({
      page,
    }, testInfo) => {
      await openBoldRoom(page)
      await expectTabBar(page, 'Chats')

      await goTo(page, 'Agents')
      await expect(page).toHaveURL('/b/agents')
      await expect(page.getByRole('heading', { name: 'Agents', level: 1 })).toBeVisible()
      await expectTabBar(page, 'Agents')
      await expectAtLeast44(page.getByRole('button', { name: 'Add' }))
      const builder = page
        .locator('.bold-agentcard')
        .filter({ has: page.getByRole('link', { name: 'builder', exact: true }) })
      await expect(builder.getByRole('link', { name: 'Message', exact: true })).toHaveAttribute(
        'href',
        '/b?with=builder',
      )
      await expectAtLeast44(builder.getByRole('link', { name: 'Message', exact: true }))
      await expectAboveTabBar(page, builder)
      await page.screenshot({ path: testInfo.outputPath(`bold-phone-team-${size.width}.png`) })

      await goTo(page, 'Settings')
      await expect(page).toHaveURL('/b/settings')
      await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible()
      await expectTabBar(page, 'Settings')
      await expectAboveTabBar(page, page.locator('.setmain'))
      await page.screenshot({ path: testInfo.outputPath(`bold-phone-settings-${size.width}.png`) })

      await tabs(page).getByRole('button', { name: 'Chats' }).click()
      await expect(page).toHaveURL(/\/b(\?open=1)?$/)
      await expectTabBar(page, 'Chats')
      const chats = page.getByRole('complementary', { name: 'Chats', exact: true })
      await expect(chats).toBeVisible()
      // Opening the team chat from the list lands in its conversation: its stream and composer, and a way back.
      await chats.getByRole('link', { name: /^Team room/ }).click()
      await expect(page.getByRole('region', { name: 'Team room' })).toBeVisible()
      await expect(page.getByRole('combobox', { name: /^Message Team room/ })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Back to chats' })).toBeVisible()
    })

    test('the Needs you tab keeps its count while Agents is open', async ({ page }) => {
      // RT.U1-6: the count covers every chat and run, so the other specs' rooms on the shared server are left out.
      await openBoldRoom(page, {
        handle: ({ method, path }) => {
          if (method !== 'GET') return undefined
          if (path === '/api/rooms')
            return { body: { asOfSeq: 12, rooms: [], directs: [], projects: [] } }
          if (path === '/api/team-rooms') return { body: { asOfSeq: 12, items: [teamRoom] } }
          if (['/api/orchestrations', '/api/workflow-runs'].includes(path))
            return { body: { asOfSeq: 12, items: [] } }
          if (path === '/api/questions') return { body: { asOfSeq: 12, items: [] } }
          if (path === '/api/tasks')
            return {
              body: {
                asOfSeq: 12,
                columns: { planned: [], working: [], in_review: [], needs_you: [], done: [] },
              },
            }
          return undefined
        },
      })
      const nav = tabs(page)
      const room = nav.getByRole('button', { name: /^Needs you, \d+ waiting$/ })
      await expect(room).toHaveAccessibleName('Needs you, 2 waiting')
      const badge = room.locator('.bold-tab-count')
      await expect(badge).toHaveText('2')
      await expect(badge).toHaveAttribute('data-protected', 'inline-flex')
      expect(await badge.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe(
        'rgba(0, 0, 0, 0)',
      )

      await goTo(page, 'Agents')
      await expect(page).toHaveURL('/b/agents')
      await expectTabBar(page, 'Agents')
      await expect(room).toHaveAccessibleName('Needs you, 2 waiting')
      await expect(badge).toHaveText('2')
    })

    test('older and imported rooms use the phone chat without overflow', async ({
      page,
    }, testInfo) => {
      await openMenuRoom(page)
      // 3.24.0: older and imported rooms are not in the chat list; a phone reaches them from the room menu's
      // "Older, imported and elsewhere chats…" (the title switcher is gone).
      const picker = await openRoomPicker(page)
      await picker.getByRole('option', { name: /#activity-feed/ }).click()

      await expect(page).toHaveURL(/room=room-old/)
      await expect(page.getByRole('button', { name: 'Back to chats' })).toBeVisible()
      await expect(page.locator('[data-phone-chat-title]')).toHaveText('#activity-feed')
      await expect(
        page.getByText('The feed is live. Ask builder for the cursor work.'),
      ).toBeVisible()
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )
      expect(overflow).toBeLessThanOrEqual(0)
      await expectAtLeast44(page.getByRole('button', { name: 'Back to chats' }))
      await expectAtLeast44(page.getByRole('button', { name: 'Room menu' }))
      await page.screenshot({ path: testInfo.outputPath(`bold-phone-older-${size.width}.png`) })

      await page.getByRole('button', { name: 'Back to chats' }).click()
      await expect(page).toHaveURL(/\/b(\?open=1)?$/)
      await expect(page.getByRole('complementary', { name: 'Chats', exact: true })).toBeVisible()

      await page.goto('/b?open=1')
      const second = await openRoomPicker(page)
      await second.getByRole('option', { name: /#telegram-plan #imported/ }).click()
      await expect(page).toHaveURL(/room=room-imported/)
      await expect(page.getByRole('button', { name: 'Back to chats' })).toBeVisible()
      await expect(page.locator('[data-phone-chat-title]')).toHaveText('#telegram-plan #imported')
      await expect(page.getByText('Outline the launch checklist.')).toBeVisible()
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(0)
      await page.screenshot({
        path: testInfo.outputPath(`bold-phone-imported-${size.width}.png`),
      })
    })
  })
}

for (const size of sizes) {
  test(`Agents’ Message opens the one-to-one full screen at ${size.name}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: size.width, height: size.height })
    await pair(page)
    await page.goto('/b/agents')
    const builder = page
      .locator('.bold-agentcard')
      .filter({ has: page.getByRole('link', { name: 'builder', exact: true }) })
    await builder.getByRole('link', { name: 'Message', exact: true }).click()
    await expect(page).toHaveURL(/\/b\?with=builder/)
    // 3.22.0: a one-to-one is the chat view itself (full screen on a phone), with the agent's earlier chats as topics.
    const privacy = page.locator('[data-protected].bold-dm-privacy')
    await expect(privacy).toBeVisible()
    await expect(privacy).toHaveText('Only you and builder see this')
    await expect(page.locator('#bold-room-stream, .bold-dm-welcome').first()).toBeVisible()
    const composer = page.getByPlaceholder('Message builder privately')
    await expectAtLeast44(composer)
    await expectAtLeast44(page.locator('button.chat-send'))
    await page.screenshot({ path: testInfo.outputPath(`bold-phone-one-to-one-${size.width}.png`) })

    await page.getByRole('button', { name: 'Back to chats' }).click()
    // Back returns to the chat list.
    await expect(page).toHaveURL(/\/b(\?open=1)?$/)
    await expect(composer).toBeHidden()
    await expect(page.getByRole('complementary', { name: 'Chats', exact: true })).toBeVisible()
    await expectTabBar(page, 'Chats')
  })
}

test('Search opens a one-to-one full screen and Back returns to the job list', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await openBoldRoom(page)
  await openSearch(page)
  const search = page.getByRole('dialog', { name: 'Search and commands' })
  const query = search.getByRole('combobox', { name: 'Search or run a command' })
  await query.fill('Message reviewer')
  await search.getByRole('option', { name: 'Message reviewer' }).click()
  await expect(search).toBeHidden()
  const composer = page.getByPlaceholder('Message reviewer privately')
  await expect(composer).toBeVisible()
  await expect(page).toHaveURL(/with=reviewer/)
  await expect(page.locator('[data-protected].bold-dm-privacy')).toContainText(
    'Only you and reviewer see this',
  )
  await page.getByRole('button', { name: 'Back to chats' }).click()
  await expect(page).toHaveURL(/\/b(\?open=1)?$/)
  await expect(composer).toBeHidden()
})
