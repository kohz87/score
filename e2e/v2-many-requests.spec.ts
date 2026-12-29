import { expect, test, type Page } from '@playwright/test'
import { openBoldRoom, type RoomRequest } from './bold-room-fixtures.ts'
import { approval, at, roomJobs, sizes, type Json } from './bold-needs-you-helpers.ts'

// RT.U1-20: ten permission requests in one chat. One whole card, the others behind it; answered ones leave.

test.use({ reducedMotion: 'reduce' })

const long = Array.from({ length: 30 }, (_, line) => `echo "step ${line} of the import"`).join('\n')
const command = (n: number) => (n === 2 ? long : `pnpm run step-${n}`)
const FAILS = 'request-08'
const ids = Array.from({ length: 10 }, (_, n) => `request-${String(n + 1).padStart(2, '0')}`)

/** Ten that wait, each with its message, talk before and after them, and a server that keeps the answers. */
async function open(
  page: Page,
  path = '/b?job=job-activity',
  over: (n: number) => Json = () => ({}),
) {
  const requests: Json[] = ids.map((id, n) => ({
    ...approval(id, `May I run step ${n + 1}?`),
    command: command(n + 1),
    createdAt: at(20 + n),
    ...over(n + 1),
  }))
  const sent: string[] = []
  let refuses = 1
  const text = (n: number, minute: number) => ({
    id: `filler-${minute}`,
    parts: [{ kind: 'text', text: `Update ${n}. ${'More words to take room. '.repeat(8)}` }],
    createdAt: at(minute),
  })
  const messages = [
    ...Array.from({ length: 10 }, (_, n) => text(n, 10 + n)),
    ...ids.map((id, n) => ({
      id: `ask-${id}`,
      parts: [{ kind: 'approval', approvalId: id }],
      createdAt: at(20 + n),
    })),
    ...Array.from({ length: 12 }, (_, n) => text(10 + n, 30 + n)),
  ].map((message) => ({
    roomId: 'team-room',
    jobId: 'job-activity',
    author: { kind: 'agent', agentId: 'builder' },
    to: [],
    streaming: false,
    refs: [],
    ...message,
  }))
  await openBoldRoom(page, {
    jobs: roomJobs(),
    exchanges: [],
    handle: ({ method, path, body }: RoomRequest) => {
      const [, id, action] = /^\/api\/approvals\/([^/]+)(\/decision)?$/.exec(path) ?? []
      const request = requests.find((item) => item['id'] === id)
      if (method === 'POST' && action && request) {
        sent.push(id!)
        if (id === FAILS && refuses-- > 0)
          return { status: 502, body: { error: { code: 'upstream', message: 'Hermes is away.' } } }
        const { choice } = body as { choice: string }
        Object.assign(request, {
          phase: 'decided',
          status: choice === 'deny' ? 'denied' : 'approved',
          actionable: false,
          decision: { choice, by: 'you', at: at(45) },
          delivery: 'applied',
        })
        return { body: request }
      }
      if (method !== 'GET') return undefined
      if (path === '/api/approvals')
        return { body: { asOfSeq: 12, items: requests, nextCursor: null } }
      if (request) return { body: request }
      if (path === '/api/rooms/team-room/messages')
        return {
          body: { asOfSeq: 12, items: messages.toReversed(), nextCursor: null, jobId: null },
        }
      return undefined
    },
  })
  await page.goto(path)
  await expect(cards(page)).toHaveCount(1)
  return { sent, requests }
}

// Where the bell's panel is open its card is the one in reach: the chat behind it draws the same request.
const cards = (page: Page) =>
  page
    .locator('.bold-needs-panel [data-pin-key^="approval:"]')
    .or(page.locator('.bold-shell:not(:has(.bold-needs-panel)) [data-pin-key^="approval:"]'))
const answerButton = (page: Page, name: 'Allow' | 'Don’t allow') =>
  cards(page).locator('.bold-approval-actions').getByRole('button', { name, exact: true })
const showing = (page: Page, n: number) =>
  expect(cards(page)).toHaveAttribute('data-pin-key', `approval:${ids[n - 1]}`)
/** Past the moment in which a press on a new card doesn't count. */
const settle = (page: Page) => page.waitForTimeout(650)

/** A call of a connector about one mail (RT.R3-31). */
const mail = (n: number): Json => ({
  ...{ origin: 'score-agent', title: 'Use trash_thread of Gmail', cwd: null },
  command: `{ "threadId": "19b4c0de0000000${n}" }`,
  description: 'Use trash_thread of Gmail\nThis tool of an outside server asks first.',
  choices: ['once', 'session', 'deny'],
  grant: 'every use of “trash_thread” of Gmail in this job',
  sandbox: { kind: 'docker', network: false, folder: null },
  list: {
    ...{ asks: 'score', server: 'Gmail', tool: 'trash_thread', fields: [], next: null },
    ...{ serverAsksToo: true, remember: null },
    calls: [
      {
        ...{ n: 1, args: [], shown: '{}', said: null, listed: true, ticked: null },
        ...{ state: 'waiting', note: null },
        names: [{ what: `Winter sale ${n}`, who: 'Shop <news@shop.example>', when: '2026-12-23' }],
      },
    ],
  },
})

for (const size of sizes) {
  test.describe(`${size.width}px`, () => {
    test.use({ viewport: size })

    test('one card, the count of the others, and the next one under the pointer', async ({
      page,
    }) => {
      const { sent } = await open(page)
      await showing(page, 1)
      await expect(cards(page)).toContainText('1 of 10')
      await cards(page).scrollIntoViewIfNeeded()
      await settle(page)

      const allow = answerButton(page, 'Allow')
      const box = (await allow.boundingBox())!
      const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      // A double click answers the one it was pressed on, and no other.
      await page.mouse.dblclick(point.x, point.y)
      await showing(page, 2)
      await expect(cards(page)).toContainText('1 of 9')
      expect(sent).toEqual([ids[0]])

      // The long one: never more than half the height, its command scrolls inside, the answers haven't moved.
      const card = (await cards(page).boundingBox())!
      expect(card.height).toBeLessThanOrEqual(size.height / 2)
      const code = cards(page).locator('.bold-request-command')
      expect(await code.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
      expect(Math.abs((await allow.boundingBox())!.y - box.y)).toBeLessThanOrEqual(1)

      for (const n of [2, 3, 4]) {
        await settle(page)
        await page.mouse.click(point.x, point.y)
        await showing(page, n + 1)
      }
      expect(sent).toEqual(ids.slice(0, 4))
      // Allowed ones leave nothing behind.
      await expect(page.locator('.bold-request-note')).toHaveCount(0)
      // The focus went to the card in the same place, not to the page's start.
      await expect(page.locator('[data-pin-key]:focus-within, [data-pin-key]:focus')).toHaveCount(1)
    })

    test('NEW LW-s-29: slow to draw, a card that looks ready answers the press', async ({
      page,
    }) => {
      const { sent } = await open(page)
      await settle(page)
      // Each next card takes nearly as long to draw as a press on it has to wait, on a page that is always drawing something.
      await page.evaluate(() => {
        const frame = () => requestAnimationFrame(frame)
        frame()
        for (const name of ['appendChild', 'insertBefore'] as const) {
          const real = Node.prototype[name] as (...args: unknown[]) => Node
          Object.assign(Node.prototype, {
            [name](this: Node, ...args: unknown[]) {
              const [node] = args
              const until = performance.now() + 450
              if (node instanceof Element && node.matches('.bold-approval-body'))
                while (performance.now() < until);
              return real.apply(this, args)
            },
          })
        }
      })
      for (const n of [1, 2, 3]) {
        // Pressed the moment it can be.
        await answerButton(page, 'Allow').click()
        await showing(page, n + 1)
        expect(sent).toEqual(ids.slice(0, n))
      }
    })

    test('“Allow all” shows the subject and the sender of every mail', async ({ page }) => {
      const { sent } = await open(page, undefined, mail)
      await settle(page)
      await cards(page).getByRole('button', { name: 'Allow all 10…' }).click()
      const items = cards(page).getByRole('list', { name: 'What you would allow' }).locator('> li')
      await expect(items).toHaveCount(10)
      for (const n of [1, 10]) {
        const item = items.nth(n - 1)
        await item.scrollIntoViewIfNeeded()
        await expect(item.getByText(`Winter sale ${n}`, { exact: true })).toBeInViewport()
        await expect(item.getByText('Shop <news@shop.example>')).toBeInViewport()
      }
      if (process.env.SCORE_ELICIT_OUT)
        await cards(page).screenshot({
          path: `${process.env.SCORE_ELICIT_OUT}/7-allow-all-${size.width}.png`,
        })
      await settle(page)
      await cards(page).getByRole('button', { name: 'Allow these 10' }).click()
      await expect.poll(() => sent.length).toBe(10)
    })

    test('stepping, the list, refusing and a failed answer', async ({ page }) => {
      const { sent } = await open(page)
      await cards(page).getByRole('button', { name: 'Next request' }).click()
      await showing(page, 2)
      await cards(page).getByRole('button', { name: 'Previous request' }).click()
      await showing(page, 1)

      await cards(page).getByRole('button', { name: '9 more', exact: true }).click()
      const rows = page.getByRole('list', { name: 'Other requests' }).getByRole('listitem')
      await expect(rows).toHaveCount(9)
      // A row that can't show all of its command brings it up as the card instead of allowing it.
      await expect(rows.first().getByRole('button', { name: /^Read and allow/ })).toBeVisible()
      await settle(page)
      for (const n of [3, 4, 5]) {
        await page.getByRole('button', { name: new RegExp(`^Don’t allow .*step-${n}$`) }).click()
        await expect(rows).toHaveCount(11 - n)
        await settle(page)
      }
      const line = page.locator('.bold-request-note')
      await expect(line).toHaveCount(1)
      await expect(line.locator('summary')).toHaveText('You didn’t allow 3 requests')
      await line.locator('summary').click()
      await expect(line).toContainText('pnpm run step-4')

      await page.getByRole('button', { name: /^Allow .*step-8$/ }).click()
      await expect(cards(page).getByRole('alert')).toContainText('Hermes is away.')
      await expect(rows).toHaveCount(6)
      expect(sent).toEqual([ids[2], ids[3], ids[4], FAILS])
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(0)
    })

    test('nothing jumps when a card above the view is answered, and the end stays the end', async ({
      page,
    }) => {
      await open(page)
      const stream = page.locator('#bold-room-stream')
      const gap = () =>
        stream.evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight))
      const press = (name: 'Allow' | 'Don’t allow') =>
        answerButton(page, name).evaluate((button: HTMLElement) => button.click())
      const reading = page.getByText('Update 19.')
      await stream.evaluate((el) => el.scrollTo(0, el.scrollHeight))
      await settle(page)
      await press('Allow')
      await showing(page, 2)
      await settle(page)
      expect(await gap()).toBeLessThanOrEqual(1)

      await stream.evaluate((el) => el.scrollBy(0, -120))
      await expect(answerButton(page, 'Allow')).not.toBeInViewport()
      const before = (await reading.boundingBox())!.y
      // The long card goes, a short one and a line come.
      await press('Don’t allow')
      await showing(page, 3)
      await expect(page.locator('.bold-request-note')).toHaveCount(1)
      await settle(page)
      expect(Math.abs((await reading.boundingBox())!.y - before)).toBeLessThanOrEqual(1)
    })

    test('the bell’s panel lets answered ones leave too, and Activity keeps them all', async ({
      page,
    }) => {
      const { requests } = await open(page, '/b/needs-you')
      await cards(page).scrollIntoViewIfNeeded()
      await settle(page)
      const badge = page.locator('.bold-nav-count, .bold-tab-count')
      const before = Number(await badge.textContent())
      await answerButton(page, 'Don’t allow').click()
      await showing(page, 2)
      // No wait here: until a press counts, the button shows that it can't be pressed, with reduced motion too.
      await answerButton(page, 'Allow').click()
      await showing(page, 3)
      await expect(badge).toHaveText(String(before - 2))

      // Old answers show the new way from the first look.
      await page.goto('/b?job=job-activity')
      await showing(page, 3)
      await expect(page.locator('.bold-request-note')).toHaveCount(1)
      expect(requests.filter((request) => request['status'] === 'pending')).toHaveLength(8)
      const panel = page.getByRole('complementary', { name: 'Side panel' })
      if (size.width < 861)
        await page.getByRole('button', { name: 'Results', exact: true }).first().click()
      await panel.getByRole('tab', { name: /^Activity/ }).click()
      const record = panel.locator('.bold-request-row')
      await expect(record).toHaveCount(10)
      await expect(record.nth(0)).toContainText('You didn’t allow it')
      await expect(record.nth(1)).toContainText('You allowed it')
      await expect(record.filter({ hasText: 'Waiting for you' })).toHaveCount(8)
    })
  })
}
