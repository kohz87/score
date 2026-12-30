import { expect, test, type Page } from '@playwright/test'
import { noSideScroll, shot, withAgents } from './goal-helpers.ts'
import { makeRoom } from './rooms.ts'

// A goal in a room (decision 257), on real answers of the server: made-up programs work on it.
test.describe.configure({ mode: 'serial' })
test.use({ reducedMotion: 'reduce' })

const web = { 'x-score-client': 'web' }
/** Where what must not move stands: the chat, its cards, the strip and the message box. */
const places = (page: Page) =>
  page.evaluate(() =>
    ['.goal-card', '.stream', '.goal-strip', '.bold-room-composer .chat-composer'].map((name) => {
      const box = document.querySelector(name)?.getBoundingClientRect()
      return box ? [box.x, box.y, box.width, box.height].map(Math.round) : null
    }),
  )

for (const width of [1440, 1920, 390])
  test(`a goal in a room at ${width}px`, async ({ browser }) => {
    test.setTimeout(240_000)
    const phone = width === 390
    const page = await browser.newPage({
      ...{
        colorScheme: 'dark',
        reducedMotion: 'reduce',
        baseURL: test.info().project.use.baseURL!,
      },
      viewport: { width, height: phone ? 844 : width === 1920 ? 1080 : 900 },
      // A real phone, not only a narrow window.
      ...(phone ? { hasTouch: true, isMobile: true } : {}),
    })
    page.setDefaultTimeout(20_000)
    /** In both looks. */
    const snap = async (what: string) => {
      await noSideScroll(page)
      if (!process.env['SCORE_GOAL_SHOTS']) return
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme })
        await shot(page, `room-${what}-${width}-${colorScheme}`)
      }
    }
    const tag = `room${width}`
    const work = async ([atlas, birch, cedar]: string[]) => {
      const room = await makeRoom(page, 'website', [atlas!, birch!], atlas)
      await page.goto(`/b?room=${room.id}`)
      const box = page.getByRole('combobox', { name: /^(Message|Write to|Describe)/ })
      await box.fill('/')
      await expect(page.getByRole('option', { name: /^\// }).first()).toContainText('/goal')
      await expect(page.getByRole('option', { name: /^\// }).first()).toContainText('Start long work: Score puts a card for it in the chat') // prettier-ignore
      await snap('list')
      await box.fill('/goal Build the start page from my notes. [slow]')
      await page.getByRole('button', { name: /^Send/ }).first().click() // prettier-ignore

      // Its members are on the card, and somebody from outside comes in by name, for this goal only.
      const card = page.getByRole('region', { name: 'Goal', exact: true })
      await expect(card.getByRole('button', { name: /^Atlas starts/ })).toBeVisible()
      await expect(card.getByRole('button', { name: 'Birch' })).toBeVisible()
      await expect(card).toContainText('Atlas’s own folder, this room has none')
      await expect(card).toContainText('rounds, at most 40 turns with 2 agents')
      await snap('card')
      await card.getByRole('button', { name: 'Add an agent' }).scrollIntoViewIfNeeded()
      const before = await places(page)
      await card.getByRole('button', { name: 'Add an agent' }).click()
      const add = card.getByRole('group', { name: 'Add an agent' })
      await expect(add).toContainText('Someone from outside the room joins for this goal only.')
      await add.getByRole('textbox', { name: 'Name of the agent' }).fill('@nobody')
      await expect(add).toContainText('No coding agent with this name.')
      await add.getByRole('textbox', { name: 'Name of the agent' }).fill('@ced')
      await expect(add.getByRole('button', { name: /^Cedar/ })).toContainText('not in this room')
      expect(await places(page)).toEqual(before)
      await snap('add')
      await add.getByRole('button', { name: /^Cedar/ }).click()
      await expect(add).toHaveCount(0)
      const guest = card.getByRole('button', { name: /^Cedar/ })
      await expect(guest).toContainText('for this goal only')
      await expect(card).toContainText('at most 60 turns with 3 agents')
      await guest.click()
      await expect(card.getByRole('group', { name: 'Cedar' })).toContainText('not in this room')
      await snap('agent')
      await page.keyboard.press('Escape')
      await expect(guest).toBeFocused()

      const start = card.getByRole('button', { name: 'Start', exact: true })
      if (phone) {
        await expect(card).toContainText('Start it on a computer. The card waits here.')
        await expect(start).toHaveCount(0)
        // Held sideways it is the same phone; a tablet in split screen has as narrow a window and is none.
        await page.setViewportSize({ width: 844, height: 390 })
        await expect(card).toContainText('Start it on a computer. The card waits here.')
        await expect(start).toHaveCount(0)
        await page.setViewportSize({ width, height: 844 })
        const tablet = await browser.newPage({
          ...{ baseURL: test.info().project.use.baseURL!, hasTouch: true, isMobile: true },
          ...{ viewport: { width: 500, height: 1100 }, screen: { width: 820, height: 1180 } },
          storageState: await page.context().storageState(),
        })
        await tablet.goto(`/b?room=${room.id}`)
        const there = tablet.getByRole('region', { name: 'Goal', exact: true })
        await expect(there.getByRole('button', { name: 'Start', exact: true })).toBeVisible()
        await expect(there).not.toContainText('Start it on a computer.')
        await tablet.close()
        const goalOf = async () => ((await (await page.request.get(`/api/goals?roomId=${room.id}`)).json()) as { goal: { id: string; version: number; orders: { added: string[] } } }).goal // prettier-ignore
        await expect.poll(async () => (await goalOf()).orders.added).toContain(cedar)
        const { id, version } = await goalOf()
        await page.request.post(`/api/goals/${id}/start`, { headers: web, data: { version } })
      } else {
        // A narrow or zoomed window on a computer keeps it.
        await page.setViewportSize({ width: 480, height: 800 })
        await expect(start).toBeVisible()
        await expect(card).not.toContainText('Start it on a computer.')
        await page.setViewportSize({ width, height: width === 1920 ? 1080 : 900 })
        await start.click()
      }

      const strip = page.getByRole('region', { name: 'Goal at work' })
      await expect(strip).toContainText('Atlas works', { timeout: 30_000 })
      await expect(page.getByText('To the goal')).toBeVisible()
      await expect(box).toHaveAttribute('placeholder', 'Write to the goal. It is read when the step ends.') // prettier-ignore
      await box.fill('Please keep the old pictures.')
      await page.getByRole('button', { name: /^Send/ }).first().click() // prettier-ignore
      await expect(page.getByText('Atlas reads this next')).toBeVisible()
      await expect(strip).toContainText('1 message for the next step')
      if (!phone) {
        const beside = page.getByRole('region', { name: 'Agents in this chat' })
        await expect(beside).toContainText('works on the goal')
        await expect(beside.getByRole('listitem').filter({ hasText: 'Cedar' })).toContainText('for this goal only') // prettier-ignore
      }
      await snap('work')

      // One goal in a chat: another /goal says so over the page, and the words stay in the box.
      await box.fill('/goal Write the page about us')
      const still = await places(page)
      await page.getByRole('button', { name: /^Send/ }).first().click() // prettier-ignore
      const second = page.getByRole('region', { name: 'A goal is already at work in this chat' })
      await expect(second).toContainText('Another chat in this room can have its own goal.')
      await expect(box).toHaveValue('/goal Write the page about us')
      expect(await places(page)).toEqual(still)
      await snap('second')
      await second.getByRole('button', { name: 'Show this goal' }).click()
      await expect(second).toHaveCount(0)
      await expect(card.getByText('Project folder')).toBeInViewport()
      await box.fill('')

      // The room stays as long as its goal works: neither put away nor deleted.
      await page.getByRole('button', { name: 'Room menu' }).click()
      await page.getByRole('menuitem', { name: 'Archive' }).click()
      const kept = page.getByRole('menu').getByRole('alert')
      await expect(kept).toContainText('A goal is at work in this room. End it first, then archive the room.') // prettier-ignore
      await snap('archive')
      await expect(page.getByRole('menuitem', { name: 'Show the goal' })).toBeInViewport({
        ratio: 1,
      })
      await page.getByRole('menuitem', { name: 'Show the goal' }).click()
      await expect(page.getByRole('menu')).toHaveCount(0)
      await page.getByRole('button', { name: 'Room menu' }).click()
      await page.getByRole('menuitem', { name: /^Delete/ }).click()
      const dialog = page.getByRole('dialog', { name: /^Delete #website/ })
      await expect(dialog).toContainText('A goal is at work in this room. End it first, then delete the room.') // prettier-ignore
      await expect(dialog.getByRole('button', { name: 'Delete room' })).toBeDisabled()
      await snap('delete')
      await dialog.getByRole('link', { name: 'Show the goal' }).click()
      await expect(dialog).toHaveCount(0)
      await expect(page).toHaveURL(new RegExp(`room=${room.id}`))

      // Whoever has it leaves: it pauses, and one of the card takes over by a press.
      await page.request.patch(`/api/rooms/${room.id}`, { headers: web, data: { members: [birch], leadAgentId: birch } }) // prettier-ignore
      const left = page.getByRole('region', { name: 'Atlas left the room, so the goal paused' })
      await expect(left).toContainText('It had the goal first. Who takes over?')
      await expect(left).toContainText('What is saved so far stays.')
      await expect(left.getByRole('button', { name: 'Let Birch go on' })).toBeVisible()
      await left.scrollIntoViewIfNeeded()
      await snap('left')
      await left.getByRole('button', { name: 'Let Cedar go on' }).click()
      await expect(strip).toContainText('Cedar works', { timeout: 30_000 })
      await strip.getByRole('button', { name: /working/ }).click()
      await expect(page.getByRole('region', { name: 'Who does what' })).toContainText('for this goal only') // prettier-ignore
      await snap('tree')
      await page.getByRole('region', { name: 'Who does what' }).getByRole('link', { name: /Cedar/ }).first().click() // prettier-ignore
      await expect(page.getByText(`Works on the goal you gave in ${room.name}`)).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Goal', exact: true })).toBeVisible()
      await snap('inside')
      await page.getByRole('link', { name: '← Goal' }).click()
      await strip.getByRole('button', { name: 'Stop' }).click()
      await page.getByRole('region', { name: 'You stopped it' }).getByRole('button', { name: 'End the goal' }).click() // prettier-ignore
      await expect(page.getByRole('region', { name: 'Ended', exact: true })).toBeVisible()
      await expect(strip).toHaveCount(0)
      const { rooms } = (await (await page.request.get('/api/rooms')).json()) as { rooms: { id: string; members: string[] }[] } // prettier-ignore
      expect(rooms.find(({ id }) => id === room.id)!.members).toEqual([birch])
      const gone = await page.request.delete(`/api/rooms/${room.id}`, { headers: { ...web, 'idempotency-key': tag }, data: { confirm: room.name } }) // prettier-ignore
      expect(gone.ok(), await gone.text()).toBe(true)
    }
    await withAgents(page, tag, work, 'claude-code', ['Atlas', 'Birch', 'Cedar'])
    await page.close()
  })

test('coming back after a goal ended shows its end, and one’s own next message comes into view', async ({
  page,
}) => {
  test.setTimeout(420_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await withAgents(page, 'back', async ([atlas, birch]) => {
    const room = await makeRoom(page, 'website', [atlas!, birch!], atlas)
    const stream = page.locator('#bold-room-stream')
    const left = () => stream.evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight)) // prettier-ignore
    const box = page.getByRole('combobox', { name: /^(Message|Write to|Describe)/ })
    for (const part of [1, 2, 3]) {
      await page.goto(`/b?room=${room.id}`)
      await box.fill(`/goal Keep the list short, part ${part}.`)
      await page.getByRole('button', { name: /^Send/ }).first().click() // prettier-ignore
      const card = page.getByRole('region', { name: 'Goal', exact: true }).last()
      await card.getByRole('button', { name: 'Start', exact: true }).click()
      await expect(page.getByRole('region', { name: 'Goal at work' })).toBeVisible()
      // Away while it ends. Of more than 30 starts in a minute, from other specs too, a goal waits a minute.
      await page.goto('/b/agents')
      await expect.poll(async () => ((await (await page.request.get(`/api/goals?roomId=${room.id}`)).json()) as { goal: object | null }).goal, { timeout: 130_000 }).toBeNull() // prettier-ignore
      await page.goto(`/b?room=${room.id}`)
      const ends = page.getByRole('region', { name: 'Done', exact: true })
      await expect(ends).toHaveCount(part)
      await expect(ends.last()).toBeInViewport()
      await page.waitForTimeout(500)
      expect(await left()).toBeLessThanOrEqual(1)
    }
    await stream.hover()
    await page.mouse.wheel(0, -900)
    await expect.poll(left).toBeGreaterThan(400)
    const answers = stream.getByRole('article', { name: /^Message from (?!You)/ })
    const before = await answers.count()
    await box.fill('Thank you, that is all for today.')
    await page.getByRole('button', { name: /^Send/ }).first().click() // prettier-ignore
    await expect(stream.getByText('Thank you, that is all for today.')).toBeInViewport()
    // An agent that still answers can’t be removed.
    await expect(answers).toHaveCount(before + 1, { timeout: 40_000 })
    await expect(stream.getByRole('button', { name: /^Stop reply/ })).toHaveCount(0, {
      timeout: 40_000,
    })
  })
})
