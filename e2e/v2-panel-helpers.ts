import { expect, type Page } from '@playwright/test'
import { approval, at, roomJobs } from './bold-needs-you-helpers.ts'
import { openBoldRoomWith, type RoomRequest } from './bold-room-fixtures.ts'
import { mockThemes } from './themes-fixtures.ts'
import { hostile } from './themes-safety-helpers.ts'

// RT.U1-5: the room of the panel specs, and the panel's own controls.

export const panel = (page: Page) => page.getByRole('complementary', { name: 'Side panel' })
export const full = (page: Page) => page.getByRole('button', { name: 'Make the panel full screen' })
/** The panel's own; a file's bar may have “1 needs you · Back to the chat” beside it. */
export const back = (page: Page) =>
  page.getByRole('button', { name: 'Back to the chat', exact: true })

/** A long conversation with one waiting approval near its end, and twelve steps for the Activity count. */
function messages() {
  return Array.from({ length: 30 }, (_, index) => ({
    id: `m-${index}`,
    roomId: 'team-room',
    jobId: 'job-activity',
    author: { kind: 'agent', agentId: 'builder' },
    to: [],
    parts:
      index === 27
        ? [{ kind: 'approval', approvalId: 'approval-package' }]
        : [
            { kind: 'text', text: `Update ${index}. ${'More words to take room. '.repeat(5)}` },
            ...(index < 12
              ? [{ kind: 'tool', tool: 'bash', args: 'pnpm test', result: null, status: 'ok' }]
              : []),
          ],
    createdAt: at(index + 1),
    streaming: false,
    refs: [],
  }))
}

export async function openRoom(page: Page, safeLook = false) {
  await openBoldRoomWith(
    page,
    {
      jobs: roomJobs(),
      exchanges: [],
      approvals: [approval('approval-package', 'May I install a package?')],
      handle: (request: RoomRequest) =>
        request.method === 'GET' &&
        request.path === '/api/rooms/team-room/messages' &&
        request.search.get('all') === '1'
          ? {
              body: { asOfSeq: 12, items: messages().reverse(), nextCursor: null, jobId: null },
            }
          : undefined,
    },
    async (frame) => {
      if (safeLook) await mockThemes(frame, [hostile], { active: 'hostile', mode: 'dark' })
    },
  )
  await page.goto('/b')
  await expect(page.getByRole('article', { name: /May I install a package/ })).toBeAttached()
}

/** What the person sees of the waiting card: its words, its buttons and whether each button takes a click. */
export async function card(page: Page) {
  const article = page.getByRole('article', { name: /May I install a package/ })
  const allow = article.getByRole('button').first()
  await allow.scrollIntoViewIfNeeded()
  await allow.click({ trial: true })
  return {
    text: await article.innerText(),
    buttons: await article.getByRole('button').allInnerTexts(),
  }
}

/** Opens the newest page that an agent typed into the chat, from Results. */
export async function openTypedPage(page: Page) {
  await panel(page).getByRole('tab', { name: 'Results' }).click()
  await panel(page).locator('[data-files-row^="typed:"]').first().click()
}
