import { expect, test } from '@playwright/test'
import {
  composerOf,
  makeRoom,
  messageWith,
  openBoldRoomById,
  streamOf,
} from './bold-chat-helpers.ts'

// S6-2: naming an agent that isn't in the room starts nobody; one press adds it and passes the message on.

test.use({ reducedMotion: 'reduce' })

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
])
  test(`${viewport.width}px: the line under the message, and “Add” passes it on once`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport)
    const room = await makeRoom(page, 'outside')
    await openBoldRoomById(page, room.id)
    await composerOf(page).fill('@reviewer read the notes, please')
    await composerOf(page).press('Escape')
    await composerOf(page).press('Enter')
    const mine = messageWith(page, 'read the notes, please')
    const line = mine.getByRole('note')
    await expect(line).toContainText('reviewer isn’t in this room.')
    const replies = streamOf(page).getByRole('article', { name: /^Message from reviewer/ })
    await expect(replies).toHaveCount(0)
    // The line stays inside the page and under the words.
    const [box, add] = [await line.boundingBox(), line.getByRole('button')]
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width)
    await add.click()
    await expect(line).toHaveText('reviewer was added and has this message.')
    await expect(replies).toHaveCount(1)
    await page.reload()
    await expect(line).toHaveText('reviewer was added and has this message.')
    await expect(add).toHaveCount(0)
    await expect(replies).toHaveCount(1)
  })
