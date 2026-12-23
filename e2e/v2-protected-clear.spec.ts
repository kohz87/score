import { expect, test, type Page } from '@playwright/test'
import { openBoldRoomWith, type RoomRequest } from './bold-room-fixtures.ts'
import { approval, at, exchange, roomJobs } from './bold-needs-you-helpers.ts'
import { mockThemes } from './themes-fixtures.ts'
import { hostile } from './themes-safety-helpers.ts'

// Nothing that floats may cover a control of a protected card (docs/invariants/v2-runtime.md): not the needs-you chip,
// not an undo toast, not the safe-look banner. The conversation is swept in small steps, so every button passes through
// every height of the view, and each point of a button that is inside the conversation's box must hit its own card.

const sizes = [
  { width: 1440, height: 900 },
  { width: 1000, height: 800 },
  { width: 700, height: 800 },
  { width: 390, height: 844 },
] as const

test.use({ reducedMotion: 'reduce', colorScheme: 'dark' })

const builder = { kind: 'agent', agentId: 'builder' }

function message(id: string, minute: number, parts: unknown[], jobId = 'job-activity') {
  return {
    id,
    roomId: 'team-room',
    jobId,
    author: builder,
    to: [],
    parts,
    createdAt: at(minute),
    streaming: false,
    refs: [],
  }
}

/** Two asking messages with talk before, between and after them, so both cards can sit anywhere in the view. */
function conversation() {
  const filler = (from: number) =>
    Array.from({ length: 9 }, (_, index) =>
      message(`filler-${from + index}`, from + index, [
        { kind: 'text', text: `Update ${from + index}. ${'More words to take room. '.repeat(5)}` },
      ]),
    )
  const ask = (id: string, minute: number) =>
    message(`ask-${id}`, minute, [{ kind: 'approval', approvalId: id }])
  return [
    ...filler(10),
    ask('approval-package', 19),
    ...filler(20),
    ask('approval-deploy', 29),
    ...filler(30),
  ]
}

async function openRoom(page: Page, path: string, safeLook = false) {
  const messages = conversation()
  await openBoldRoomWith(
    page,
    {
      jobs: roomJobs(),
      // RT.U1-20: requests take turns in one card, so a card of another kind is the second one in the view.
      exchanges: [exchange('exchange-needs')],
      approvals: [
        approval('approval-package', 'May I install a package?'),
        { ...approval('approval-deploy', 'May I deploy?'), createdAt: at(8) },
      ],
      handle: (request: RoomRequest) => {
        if (request.method === 'DELETE' && request.path === '/api/jobs/job-notes')
          return { body: { ok: true } }
        if (
          request.method === 'GET' &&
          request.path === '/api/rooms/team-room/messages' &&
          request.search.get('all') === '1'
        )
          return {
            body: {
              asOfSeq: 12,
              items: [...messages].reverse(),
              nextCursor: null,
              jobId: null,
            },
          }
        return undefined
      },
    },
    async (frame) => {
      if (safeLook) await mockThemes(frame, [hostile], { active: 'hostile', mode: 'dark' })
    },
  )
  await page.goto(path)
  await expect(page.getByRole('article', { name: /May I install a package/ })).toBeAttached()
  await expect(page.getByRole('article', { name: /The exchange used its turns/ })).toBeAttached()
}

/** Scrolls the conversation top to bottom; returns every button point something else is on top of. */
async function coveredPoints(page: Page) {
  return page.evaluate(async () => {
    const stream = document.getElementById('bold-room-stream')!
    const frame = () => new Promise((done) => requestAnimationFrame(() => done(null)))
    const bad = new Set<string>()
    let tested = 0
    let chipSeen = false
    const end = () => stream.scrollHeight - stream.clientHeight
    for (let top = 0; top <= end() + 23; top += 24) {
      stream.scrollTop = Math.min(top, end())
      await frame()
      await frame()
      await frame()
      chipSeen ||= document.querySelector('.bold-needs-jump') !== null
      const view = stream.getBoundingClientRect()
      for (const button of stream.querySelectorAll('[data-protected] button')) {
        const card = button.closest('article')
        const box = button.getBoundingClientRect()
        if (!card || box.width === 0) continue
        const inset = 3
        const points = [
          [box.left + box.width / 2, box.top + box.height / 2],
          [box.left + inset, box.top + box.height / 2],
          [box.right - inset, box.top + box.height / 2],
          [box.left + box.width / 2, box.top + inset],
          [box.left + box.width / 2, box.bottom - inset],
          // Corners, far enough in that a pill's rounding doesn't miss the button.
          [box.left + box.height / 2, box.top + inset],
          [box.right - box.height / 2, box.top + inset],
          [box.left + box.height / 2, box.bottom - inset],
          [box.right - box.height / 2, box.bottom - inset],
        ] as const
        for (const [x, y] of points) {
          // Scrolled out of the conversation's box is out of sight, not covered.
          if (y <= view.top + 1 || y >= view.bottom - 1) continue
          tested += 1
          const hit = document.elementFromPoint(x, y)
          if (!hit || hit.closest('article') !== card)
            bad.add(`${button.textContent} under ${hit?.className || hit?.tagName || 'nothing'}`)
        }
      }
    }
    return { bad: [...bad], tested, chipSeen }
  })
}

/** A toast takes a place of its own: it lies over neither the conversation nor the composer, at any scroll position. */
async function expectOwnPlace(page: Page, toast: string) {
  // Measured in one go: read one by one, a late layout between two reads looks like an overlap that was never drawn.
  const over = await page.evaluate((selector) => {
    const own = document.querySelector(selector)!.getBoundingClientRect()
    return ['#bold-room-stream', '.bold-room-composer'].filter((under) => {
      const box = document.querySelector(under)!.getBoundingClientRect()
      return own.bottom > box.top + 0.5 && own.top < box.bottom - 0.5
    })
  }, toast)
  expect(over, `${toast} lies over`).toEqual([])
}

async function expectClear(page: Page) {
  const result = await coveredPoints(page)
  expect(result.tested).toBeGreaterThan(40)
  expect(result.bad).toEqual([])
  return result
}

for (const size of sizes) {
  test.describe(`${size.width}px`, () => {
    test.use({ viewport: size })

    test('the needs-you chip never lies on a card’s buttons', async ({ page }) => {
      await openRoom(page, '/b?job=job-activity')
      const result = await expectClear(page)
      expect(result.chipSeen).toBe(true)
    })

    test('the job-undo toast never lies on a card’s buttons', async ({ page }) => {
      await openRoom(page, '/b?job=job-notes')
      await page.getByRole('button', { name: 'Job menu', exact: true }).first().click()
      await page.getByRole('menuitem', { name: /Delete/ }).click()
      await page.getByRole('textbox', { name: /to confirm/ }).fill('Release notes 2.4')
      await page
        .getByRole('dialog')
        .getByRole('button', { name: /^Delete/ })
        .click()
      await expect(page.locator('.bold-job-toasts')).toBeVisible()
      await expectOwnPlace(page, '.bold-job-toasts')
      await expectClear(page)
      await expect(page.locator('.bold-job-toasts')).toBeInViewport({ ratio: 1 })
      // The toast follows the person to a page that scrolls: it lies over nothing of that page either.
      await page
        .getByRole('navigation', { name: 'Main' })
        .getByRole('button', { name: 'Tasks' })
        .click()
      await expect(page).toHaveURL(/\/b\/tasks$/)
      // The address changes before the page does: measure once the new page is drawn.
      await expect(page.getByRole('heading', { name: 'Tasks', level: 1 })).toBeVisible()
      const toast = (await page.locator('.bold-job-toasts').boundingBox())!
      const main = (await page.locator('main.main').boundingBox())!
      expect(toast.y + toast.height).toBeLessThanOrEqual(main.y + 0.5)
    })

    test('the message-delete toast never lies on a card’s buttons', async ({ page }) => {
      await openRoom(page, '/b?job=job-activity')
      // The last message: an agent's, so it goes to the undo window with no dialog.
      await page
        .getByRole('article', { name: /Message from builder/ })
        .last()
        .hover()
      await page.getByRole('button', { name: 'Delete message from builder' }).last().click()
      const toast = page.locator('.bold-delete-toasts')
      await expect(toast).toBeVisible()
      await expectOwnPlace(page, '.bold-delete-toasts')
      await expectClear(page)
      // Still up: the sweep ran while it was there.
      await expect(toast).toBeInViewport({ ratio: 1 })
    })

    test('the safe-look banner never lies on a card’s buttons', async ({ page }) => {
      await openRoom(page, '/b?job=job-activity&look=safe', true)
      await expect(page.locator('.look-banner')).toBeVisible()
      await expectClear(page)
    })
  })
}

// The pages that scroll (RT.U1): the shell ends above the banner and the page scrolls inside `.main`, so nothing of a
// page can be under it. A tall filler and a protected card are added at the page's end, so every page has to scroll.
const pages = ['/b/screens', '/b/tasks', '/b/agents', '/b/settings/security', '/b/reports']

/** The longest text the banner can carry (themes/LookRuntime.tsx): it wraps to the most lines. */
const longest =
  'Score switched your theme off because it hid part of an approval or a security screen. Nothing was sent. Look at it again and try once more.'

/** The scroller ends above the banner and the window itself has nothing to scroll. */
const clearance = (page: Page) =>
  page.evaluate(() => {
    const banner = document.querySelector('.look-banner')!.getBoundingClientRect()
    const main = document.querySelector('main.main')!.getBoundingClientRect()
    const root = document.documentElement
    return {
      under: Math.max(0, main.bottom - banner.top),
      windowScrolls: Math.max(0, root.scrollHeight - window.innerHeight),
    }
  })

/** Scrolls `.main` top to bottom; returns the controls the banner was over, and whether the end card was reached. */
async function sweepPage(page: Page) {
  return page.evaluate(async () => {
    const main = document.querySelector('main.main')!
    const probe = document.createElement('div')
    probe.innerHTML =
      '<div style="height:1500px;flex:none"></div><div data-protected="block" style="flex:none"><button id="end-card" style="height:44px">Approve</button></div>'
    probe.style.flex = 'none'
    main.append(probe)
    const frame = () => new Promise((done) => requestAnimationFrame(() => done(null)))
    const bad = new Set<string>()
    let endReached = false
    const end = () => main.scrollHeight - main.clientHeight
    for (let top = 0; top <= end() + 39; top += 40) {
      main.scrollTop = Math.min(top, end())
      await frame()
      const view = main.getBoundingClientRect()
      for (const control of main.querySelectorAll('button, a[href], input, select, textarea')) {
        const box = control.getBoundingClientRect()
        if (box.width === 0) continue
        const x = box.left + box.width / 2
        for (const y of [box.top + 2, box.top + box.height / 2, box.bottom - 2]) {
          if (y <= view.top || y >= view.bottom || y >= window.innerHeight) continue
          const hit = document.elementFromPoint(x, y)
          if (hit?.closest('.look-banner')) bad.add(control.textContent || control.tagName)
          if (control.id === 'end-card' && hit === control) endReached = true
        }
      }
    }
    return { bad: [...bad], endReached, scrolled: main.scrollTop }
  })
}

for (const size of sizes) {
  test.describe(`${size.width}px`, () => {
    test.use({ viewport: size })

    for (const path of pages)
      test(`the safe-look banner lies over nothing of ${path}`, async ({ page }) => {
        await mockThemes(page, [hostile], { active: 'hostile', mode: 'dark' })
        await page.goto(`${path}?look=safe`)
        await expect(page.locator('.look-banner')).toBeVisible()
        await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
        await expect.poll(() => clearance(page)).toEqual({ under: 0, windowScrolls: 0 })
        // A longer text makes a taller banner: the shell follows it.
        await page.locator('.look-banner span').evaluate((span, text) => {
          span.textContent = text
        }, longest)
        await expect.poll(() => clearance(page)).toEqual({ under: 0, windowScrolls: 0 })
        const result = await sweepPage(page)
        expect(result.scrolled).toBeGreaterThan(0)
        expect(result.endReached).toBe(true)
        expect(result.bad).toEqual([])
        // Settings stays on screen beside or under the shorter page.
        if (size.width > 600)
          await expect(
            page
              .getByRole('navigation', { name: 'Main' })
              .getByRole('button', { name: 'Settings' }),
          ).toBeInViewport({ ratio: 1 })
      })
  })
}

// `.main` outlives the page inside it, so under the banner a new page has to be put at its top by the shell.
test('under the safe-look banner a new page starts at its top', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 500 })
  await mockThemes(page, [hostile], { active: 'hostile', mode: 'dark' })
  await page.goto('/b/settings/security?look=safe')
  await expect(page.locator('.look-banner')).toBeVisible()
  const top = () => page.evaluate(() => document.querySelector('main.main')!.scrollTop)
  // Both pages are made long by the stylesheet, with nothing the browser can anchor to: only the shell moves them.
  await page.addStyleTag({
    content:
      "main.main { overflow-anchor: none } main.main::after { content: ''; flex: none; display: block; height: 1500px }",
  })
  await page.evaluate(() => {
    document.querySelector('main.main')!.scrollTop = 600
  })
  expect(await top()).toBe(600)
  const nav = page.getByRole('navigation', { name: 'Main' })
  await nav.getByRole('button', { name: 'Tasks' }).click()
  await expect(page.getByRole('heading', { name: 'Tasks', level: 1 })).toBeVisible()
  expect(await top()).toBe(0)
})

// The banner sits higher on a phone only once the shell is there, after it was first measured.
test('on a phone, entering by the front door, the shell still ends above the banner', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await mockThemes(page, [hostile], { active: 'hostile', mode: 'dark' })
  await page.goto('/?look=safe')
  await expect(page).toHaveURL(/\/b(\?|$)/)
  await expect(page.locator('.look-banner')).toBeVisible()
  await expect.poll(() => clearance(page)).toEqual({ under: 0, windowScrolls: 0 })
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('button', { name: 'Tasks' })
    .click()
  await expect(page.getByRole('heading', { name: 'Tasks', level: 1 })).toBeVisible()
  await expect.poll(() => clearance(page)).toEqual({ under: 0, windowScrolls: 0 })
})
