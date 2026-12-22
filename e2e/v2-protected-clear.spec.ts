import { expect, test, type Page } from '@playwright/test'
import { openBoldRoomWith, type RoomRequest } from './bold-room-fixtures.ts'
import { approval, at, roomJobs } from './bold-needs-you-helpers.ts'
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
      exchanges: [],
      approvals: [
        approval('approval-package', 'May I install a package?'),
        approval('approval-deploy', 'May I deploy?'),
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
  await expect(page.getByRole('article', { name: /May I deploy/ })).toBeAttached()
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
  const own = (await page.locator(toast).boundingBox())!
  for (const under of ['#bold-room-stream', '.bold-room-composer']) {
    const box = (await page.locator(under).boundingBox())!
    const apart = own.y + own.height <= box.y + 0.5 || own.y >= box.y + box.height - 0.5
    expect(apart, `${toast} over ${under}`).toBe(true)
  }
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
