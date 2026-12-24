import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import {
  composerOf,
  makeRoom,
  messageWith,
  openBoldRoomById,
  streamOf,
} from './bold-chat-helpers.ts'
import { pair } from './pair.ts'
import { send } from './score-worker.ts'

// RT.U3-17, in fake mode: a person writes into a room while an agent works and its turn fails; the agent then asks three
// others in one turn, who work side by side. No model is asked (`[fake:…]`, apps/server/src/runtimes/score/fake-tools.ts).
const web = { 'x-score-client': 'web' }
const out = process.env['SCORE_TALK_SHOTS']
const shot = async (page: Page, name: string, width: number) => {
  if (out) await page.screenshot({ path: join(out, `talk-${name}-${width}.png`) })
}

async function post(page: Page, url: string, data: object) {
  const response = await page.request.post(url, { headers: web, data })
  expect(response.ok(), `${url}: ${await response.text()}`).toBe(true)
}
/** Four agents of this test alone, on made-up models. */
async function team(page: Page): Promise<string[]> {
  const mark = Date.now().toString(36) + Math.random().toString(36).slice(2, 5)
  const providerId = `models-${mark}`
  await post(page, '/api/model-providers', {
    ...{ id: providerId, kind: 'openai-compatible', label: 'Made-up models' },
    ...{ baseUrl: 'http://127.0.0.1:9/v1', local: true, pricing: 'none' },
  })
  const looks = [
    ['lead', 'Opus', '#7C5CFF', 'hexagon'],
    ['build', 'Builder', '#19C39A', 'square'],
    ['review', 'Reviewer', '#F2A33A', 'diamond'],
    ['design', 'Designer', '#E0609A', 'triangle'],
  ]
  for (const [word, name, color, shape] of looks)
    await post(page, '/api/score-agents', {
      ...{ id: `${word}-${mark}`, name, role: 'Works in a team', style: { color, shape } },
      ...{ model: { providerId, model: 'fake-large' }, workspace: null },
    })
  return looks.map(([word]) => `${word}-${mark}`)
}

for (const width of [1920, 390])
  test.describe(`at ${width} px`, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 1080 } })

    test('a message sent during a turn that fails is read next; three asked at once work side by side, each with its Stop', async ({
      page,
    }) => {
      test.setTimeout(90_000)
      await pair(page, 'score-agent')
      const [lead, ...others] = await team(page)
      const room = await makeRoom(page, 'talk', [lead!, ...others], lead)
      await openBoldRoomById(page, room.id)

      await send(page, 'Look at the plan [fake:slow-cut]')
      await expect(messageWith(page, 'Some of it.')).toBeVisible()
      const asks = `Ask the others too [fake:ask ${others.join(' ')}]`
      await send(page, asks)
      const mine = messageWith(page, 'Ask the others too')
      await expect(mine.getByRole('status')).toHaveText('Opus reads this next')
      await expect(composerOf(page)).toBeEnabled()
      await shot(page, 'waits', width)

      // The turn breaks off; nobody presses anything.
      const stops = streamOf(page).getByRole('button', { name: /^Stop reply from/ })
      await expect(stops).toHaveCount(3, { timeout: 20_000 })
      await expect(mine.getByRole('status')).toHaveCount(0)
      for (const name of ['Builder', 'Reviewer', 'Designer'])
        await expect(
          streamOf(page).getByRole('button', { name: `Stop reply from ${name}` }),
        ).toBeVisible()
      // A message without a name is still the lead's, whoever wrote last.
      await expect(page.getByText('To Opus (owner)')).toBeVisible()
      await shot(page, 'side-by-side', width)

      // Stop ends one; the lead still waits for the two others, and then hears of all three.
      await streamOf(page).getByRole('button', { name: 'Stop reply from Reviewer' }).click()
      await expect(stops).toHaveCount(2)
      await expect(messageWith(page, 'No model was asked.')).toHaveCount(0)
      await expect(messageWith(page, 'No model was asked.')).toHaveCount(1, {
        timeout: 30_000,
      })
      await shot(page, 'after', width)
    })
  })
