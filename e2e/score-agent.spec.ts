import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { composerOf, makeDirectChat, messageWith, streamOf } from './bold-chat-helpers.ts'

// An agent of Score's own runtime in fake mode, on a server of its own (playwright.config.ts). No model is asked: the words
// `[fake:…]` choose the reply (apps/server/src/runtimes/score/fake-provider.ts). The provider and the agent are made
// through the API, because their screens come with a later task.
const web = { 'x-score-client': 'web' }
const REPLY = 'This is a made-up reply. No model was asked.'

async function pairHere(page: Page) {
  const log = join(process.env.SCORE_E2E_HOME!, 'score-agent.log')
  const token = () => /\/pair#([\w-]+)/.exec(readFileSync(log, 'utf8'))?.[1]
  await expect.poll(token, { timeout: 30_000 }).toBeTruthy()
  await page.goto(`/pair#${token()!}`)
  await expect(page.getByText('This browser is paired')).toBeVisible({ timeout: 15_000 })
}
async function send(page: Page, text: string) {
  await composerOf(page).fill(text)
  await composerOf(page).press('Enter')
  await expect(messageWith(page, text)).toBeVisible()
}

test('a Score agent answers in its direct chat, stops, comes back after a reload and says what went wrong', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await pairHere(page)
  const provider = await page.request.post('/api/model-providers', {
    headers: web,
    data: {
      id: 'made-up',
      kind: 'openai-compatible',
      label: 'Made-up models',
      baseUrl: 'http://127.0.0.1:9/v1',
      local: true,
      pricing: 'none',
    },
  })
  expect(provider.status()).toBe(201)
  const agent = await page.request.post('/api/score-agents', {
    headers: web,
    data: {
      id: 'helper',
      name: 'Helper',
      role: 'Answers',
      style: { color: '#19C39A', shape: 'hexagon' },
      model: { providerId: 'made-up', model: 'fake-large' },
    },
  })
  expect(agent.status()).toBe(201)

  const chat = await makeDirectChat(page, 'helper', 'First words')
  await page.goto(`/b?with=helper&chat=${chat.id}`)
  await expect(composerOf(page)).toBeEnabled({ timeout: 30_000 })
  await send(page, 'Good morning')
  await expect(messageWith(page, REPLY)).toHaveCount(1, { timeout: 15_000 })

  // The answer arrives in parts, and Stop keeps what is there.
  await send(page, 'Tell me more [fake:slow]')
  const slow = messageWith(page, 'Part 1.')
  await expect(slow).toContainText('Part 3.', { timeout: 15_000 })
  await expect(slow).not.toContainText('Part 20.')
  await page.getByRole('button', { name: /^Stop/ }).first().click()
  await expect(page.getByRole('button', { name: /^Stop/ })).toHaveCount(0, { timeout: 15_000 })
  await expect(slow).toContainText('Part 3.')
  await expect(slow).not.toContainText('Part 20.')

  await page.reload()
  await expect(composerOf(page)).toBeEnabled({ timeout: 30_000 })
  await expect(slow).toContainText('Part 3.')
  await expect(slow).not.toContainText('Part 20.')
  await send(page, 'And once more')
  await expect(messageWith(page, REPLY)).toHaveCount(2, { timeout: 15_000 })

  // Three tries, a second apart, and then the sentence.
  await send(page, 'Are you there? [fake:busy]')
  await expect(streamOf(page)).toContainText(
    'The provider is too busy or is limiting requests. Try again in a few minutes.',
    { timeout: 20_000 },
  )

  // Agents of Score's own runtime don't join rooms yet, so not the room of everyone either.
  const answer = await page.request.get('/api/team-rooms')
  const { items } = (await answer.json()) as { items: { everyone?: boolean; members: string[] }[] }
  const everyone = items.find((room) => room.everyone)
  expect(everyone?.members).toContain('lead')
  expect(everyone?.members).not.toContain('helper')
})
