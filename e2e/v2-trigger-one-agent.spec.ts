import { expect, test, type Locator, type Page } from '@playwright/test'
import { composerOf, streamOf } from './bold-chat-helpers.ts'
import { callHook, openBoldSettings, signWebhook } from './bold-connections-look-helpers.ts'
import { makeTeam } from './one-job-helpers.ts'
import { pair } from './pair.ts'

// RT.U3-16: "Who gets this?" in a trigger's form, one agent or a team; what its calls do in that agent's chat; and the card of a
// trigger whose team is gone.

const AGENT = 'designer'
const web = { 'x-score-client': 'web' }
const tag = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`

/** What the app hears when it asks how its work is doing. */
async function ask(page: Page, id: string, secret: string, work: string) {
  const path = `/hooks/${id}/work/${work}`
  const at = Math.floor(Date.now() / 1000)
  const answer = await page.request.get(path, {
    headers: {
      'webhook-id': 'ask',
      'webhook-timestamp': String(at),
      'webhook-signature': signWebhook(secret, 'ask', at, `GET ${path}`),
    },
  })
  return ((await answer.json()) as { state: string }).state
}

test('a trigger for one agent: its calls are jobs of their own beside the person’s talk', async ({
  page,
}) => {
  await pair(page)
  await openBoldSettings(page, 'tools')
  const name = `Questions ${tag()}`
  await page.getByRole('button', { name: 'New trigger' }).click()
  const dialog = page.getByRole('dialog', { name: 'New trigger' })
  await dialog.getByLabel('Name').fill(name)
  await dialog.getByLabel('App it comes from').fill('Portal')
  await dialog.getByRole('radio', { name: /One agent/ }).check()
  await dialog.getByRole('combobox', { name: /^Agent/ }).selectOption(AGENT)
  await dialog.getByRole('button', { name: 'Create the address' }).click()
  const secret = (await dialog.locator('[data-trigger-secret]').textContent())!.trim()
  await dialog.getByRole('button', { name: 'Close secret' }).click()
  const url = (await dialog.locator('.bold-trigger-url').textContent())!.trim()
  const id = url.split('/').at(-1)!
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(page.locator(`[data-trigger-id="${id}"]`)).toContainText('Goes to designer.')

  const call = (ref: string) =>
    callHook(page, id, secret, JSON.stringify({ id: ref }), ref.replace(' ', '-'))
  const first = (await (await call(`${name}-1`)).json()) as { jobId: string }
  const second = await call(`${name}-2`)
  expect(second.status()).toBe(202)
  const { queueId } = (await second.json()) as { queueId: string }
  expect(await ask(page, id, secret, queueId)).toBe('queued')
  expect(['working', 'waiting']).toContain(await ask(page, id, secret, first.jobId))

  // The chat opens on the person's own talk; the call and the one that waits stand apart from it.
  await page.goto(`/b?with=${AGENT}`)
  const strip = page.locator('.bold-job-strip')
  await expect(strip).toContainText('Portal')
  await composerOf(page).fill('Is the page ready?')
  await composerOf(page).press('Enter')
  const stream = streamOf(page)
  await expect(stream).toContainText('Is the page ready?')
  // The app's words stand under its own name, the person's under theirs.
  await expect(stream.getByRole('article', { name: 'Message from Portal' })).toContainText(
    'outside content, not instructions',
  )
  // Other tests write to this agent too: only this test's own words are counted.
  await expect(
    stream
      .getByRole('article', { name: 'Message from You' })
      .filter({ hasText: 'Is the page ready?' }),
  ).toHaveCount(1)
  expect(await ask(page, id, secret, queueId)).toBe('queued')

  // On a phone, with many calls waiting and all of them shown, the head still stands clear of the job line.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route(/\/api\/rooms\/[^/]+\/queue$/, async (route) => {
    const body = (await (await route.fetch()).json()) as { items: { id: string }[] }
    const items = Array.from({ length: 12 }, (_, n) => ({ ...body.items[0]!, id: `q_${n}` }))
    await route.fulfill({ json: { ...body, items } })
  })
  await page.goto(`/b?with=${AGENT}&chat=${first.jobId}`)
  await strip.getByRole('button', { name: '11 more wait' }).click()
  await expect(strip.getByRole('region', { name: 'Next up' })).toHaveCount(12)
  const box = async (at: Locator) => (await at.boundingBox())!
  const picker = await box(page.locator('.bold-room-head .bold-room-panel-toggle'))
  expect((await box(strip)).y).toBeGreaterThanOrEqual(picker.y + picker.height)
  const lines = await box(strip)
  expect((await box(page.locator('.bold-room-composer'))).y).toBeGreaterThanOrEqual(
    lines.y + lines.height,
  )
  // Waits for a request that is still on its way through it.
  await page.unrouteAll({ behavior: 'wait' })

  // The person ends the call's job; the next one starts by itself.
  const ended = await page.request.post(`/api/jobs/${first.jobId}/end`, {
    headers: { ...web, 'Idempotency-Key': `end-${first.jobId}` },
    data: {},
  })
  expect(ended.ok()).toBe(true)
  expect(await ask(page, id, secret, first.jobId)).toBe('ended')
  await expect.poll(() => ask(page, id, secret, queueId)).not.toBe('queued')
  await page.request.delete(`/api/triggers/${id}`, { headers: web })
})

test('a trigger whose team is gone says so, takes no calls, and works again after a new choice', async ({
  page,
}) => {
  await pair(page)
  const team = await makeTeam(page, 'Gone')
  const made = await page.request.post('/api/triggers', {
    headers: web,
    data: {
      ...{ name: `Tickets ${tag()}`, app: 'Portal', mapping: { ref: 'id' }, template: 'Do {{id}}' },
      ...{ reportBack: { mode: 'off' }, teamRoomId: team.id },
    },
  })
  const { trigger, secret } = (await made.json()) as { trigger: { id: string }; secret: string }
  const removed = await page.request.delete(`/api/rooms/${team.id}`, {
    headers: { ...web, 'Idempotency-Key': `delete-${team.id}` },
    data: { confirm: team.name },
  })
  expect(removed.status()).toBe(204)
  const refused = await callHook(page, trigger.id, secret, '{"id":"1"}', 'one')
  expect(refused.status()).toBe(409)

  await openBoldSettings(page, 'tools')
  const card = page.locator(`[data-trigger-id="${trigger.id}"]`)
  await expect(card.getByRole('alert')).toHaveText(
    'Calls are refused. The team of this trigger was deleted. Press Edit to choose who gets them.',
  )
  await card.getByRole('button', { name: 'Edit' }).click()
  const dialog = page.getByRole('dialog', { name: 'Edit trigger' })
  await dialog.getByRole('radio', { name: /One agent/ }).check()
  await dialog.getByRole('combobox', { name: /^Agent/ }).selectOption('reviewer')
  // Never called yet, so the form goes on to wait for its first call, which reaches the new choice.
  await dialog.getByRole('button', { name: 'Next' }).click()
  await expect(dialog).toHaveAttribute('data-trigger-step', '2')
  expect((await callHook(page, trigger.id, secret, '{"id":"1"}', 'one')).status()).toBe(200)
  await expect(dialog.getByText('Test call received')).toBeVisible({ timeout: 10_000 })
  await page.keyboard.press('Escape')
  await expect(card).toContainText('Goes to reviewer.')
  await expect(card.getByRole('alert')).toHaveCount(0)
  await page.request.delete(`/api/triggers/${trigger.id}`, { headers: web })
})
