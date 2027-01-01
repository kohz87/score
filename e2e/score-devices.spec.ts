import {
  AppAgentsActedSchema,
  AppAgentsSettingsSchema,
  AppChatsSchema,
  AppMessagesSchema,
} from '../packages/contract/src/index.ts'
import { expect, test, type Page } from '@playwright/test'
import { createServer, type AddressInfo } from 'node:net'
import { MadeUpPhone } from '../apps/server/test/phone/made-up-phone.ts'
import { checkFilled } from './alignment-frame.ts'
import { pair } from './pair.ts'
import { makeRoom } from './rooms.ts'
import { makeWorker, SCORE_PASSWORD, setScorePassword } from './score-worker.ts'

// Settings › Devices (decision 232) with a made-up phone, over real TLS on a free port of 127.0.0.1: fake mode listens nowhere else.
// SCORE_DEVICES_SHOTS=<folder> takes the pictures.
test.use({ reducedMotion: 'reduce' })
// One door for the whole server.
test.describe.configure({ mode: 'serial' })
const shots = process.env.SCORE_DEVICES_SHOTS
const web = { 'x-score-client': 'web' }

async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo
  await new Promise((done) => server.close(done))
  return port
}
const door = (page: Page) => page.getByRole('region', { name: 'The door for the app' })
const phones = (page: Page) => page.getByRole('region', { name: 'Linked phones' })
const password = (page: Page) => page.getByLabel('Security password')
/** As if nobody had ever opened it. */
async function without(page: Page) {
  const gone = await page.request.post('/api/settings/devices/renew', {
    ...{ headers: web, data: { password: SCORE_PASSWORD } },
  })
  expect(gone.ok(), await gone.text()).toBe(true)
}

for (const { width, colorScheme } of [
  { width: 1440, colorScheme: 'dark' },
  { width: 390, colorScheme: 'light' },
] as const)
  test(`the door from the switch to a linked phone and back, ${width} ${colorScheme}`, async ({
    page,
  }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme })
    await pair(page, 'score-agent')
    await setScorePassword(page)
    await without(page)
    // Its own agent and room: the others on this server belong to specs that take them away again.
    const own = await makeWorker(page)
    const { id: ownRoom } = await makeRoom(page, 'devices', [own], own)
    const phone = new MadeUpPhone('Pixel of Sam')
    const shot = async (name: string) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0) // prettier-ignore
      expect(await page.evaluate(checkFilled)).toEqual([])
      if (width === 390)
        // 44px for a finger.
        for (const it of await page.locator('.bold-devices button:visible').all())
          expect((await it.boundingBox())!.height, String(await it.textContent())).toBeGreaterThanOrEqual(44) // prettier-ignore
      if (shots) await page.screenshot({ path: `${shots}/${name}-${width}.png`, fullPage: true })
    }
    try {
      await page.goto('/b/settings/devices')
      const box = door(page).getByRole('checkbox', { name: 'Linked phones can connect' })
      await expect(box).not.toBeChecked()
      await expect(phones(page).getByRole('button', { name: 'Link a phone' })).toBeDisabled()
      await shot('1-off')

      await door(page).getByRole('button', { name: 'Change' }).click()
      const port = await freePort()
      await door(page).getByLabel('Port on Score’s computer').fill(String(port))
      await door(page)
        .getByRole('textbox', { name: 'Outside address' })
        .fill('home.example.org:41000')
      await password(page).fill(SCORE_PASSWORD)
      await shot('2-address')
      await door(page).getByRole('button', { name: 'Save' }).click()
      await expect(door(page)).toContainText('home.example.org:41000')

      await box.click()
      await password(page).fill(SCORE_PASSWORD)
      await shot('3-switch-on')
      await door(page).getByRole('button', { name: 'Switch on' }).click()
      await expect(box).toBeChecked()
      await expect(door(page)).toContainText(`TCP 41000 outside to ${port} there`)

      await phones(page).getByRole('button', { name: 'Link a phone' }).click()
      await password(page).fill(SCORE_PASSWORD)
      const told = page.waitForResponse((one) => one.url().endsWith('/api/settings/devices/link') && one.request().method() === 'POST') // prettier-ignore
      await phones(page).getByRole('button', { name: 'Show the code' }).click()
      const { code } = (await (await told).json()) as { code: string }
      await expect(
        phones(page).getByRole('img', { name: 'Code for linking a phone' }),
      ).toBeVisible()
      await shot('4-code')

      const linking = await phone.link(code)
      const ask = phones(page).getByRole('form', { name: 'Is this your phone?' })
      await expect(ask).toContainText(linking.number)
      await expect(ask).toContainText('“Pixel of Sam” read the code.')
      expect(await linking.state()).toBe('asks')
      await shot('5-is-it-yours')
      await ask.getByRole('button', { name: 'Yes, that is my phone' }).click()
      await expect(phones(page)).toContainText('Pixel of Sam is linked.')
      expect(await linking.state()).toBe('linked')
      linking.end()

      // The phone writes into a room, and the message is the person's own.
      phone.id = (await phone.good('GET', '/device')).id
      const { items } = AppChatsSchema.parse(await phone.good('GET', '/chats'))
      const room = items.find(({ id }) => id === ownRoom)!
      const text = `From the phone ${Date.now()}`
      await phone.good('POST', `/chats/${room.id}/messages`, { key: `e2e-${Date.now()}-${width}`, text }) // prettier-ignore
      const said = AppMessagesSchema.parse(await phone.good('GET', `/chats/${room.id}/messages`))
      expect(said.items.find(({ agentId }) => agentId === null)?.parts).toContainEqual({ kind: 'text', text, fromOthers: false }) // prettier-ignore
      // It pauses an agent and, with its finger, lets it go on; both stand here.
      const { items: agents } = AppAgentsSettingsSchema.parse(await phone.good('GET', '/settings/agents')) // prettier-ignore
      const { id: agentId, name, pausedAt } = agents.find(({ id }) => id === own)!
      const way = `/settings/agents/${agentId}`
      const acted = AppAgentsActedSchema.parse(await phone.good('POST', `${way}/pause`, { seen: pausedAt })) // prettier-ignore
      const seen = acted.agents.items.find(({ id }) => id === agentId)!.pausedAt!
      await phone.good('POST', `${way}/resume`, { seen, signature: phone.yes({ act: 'resume', agentId, seen }) }) // prettier-ignore
      await page.reload()
      await expect(phones(page)).toContainText(/connected now at home/)
      await phones(page).getByText('What phones changed').click()
      await expect(phones(page).getByText(`${name} was paused`).first()).toBeVisible()
      await expect(phones(page).getByText(`${name} may work again`).first()).toBeVisible()
      await shot('6-linked')

      const socket = await phone.connect(phone.door!.port, phone.door!.key)
      await phones(page).getByRole('button', { name: 'Remove Pixel of Sam' }).click()
      await shot('7-remove')
      await phones(page).getByRole('button', { name: 'Remove', exact: true }).click()
      await expect(phones(page)).toContainText('No phone is linked.')
      await expect.poll(() => socket.destroyed).toBe(true)

      // One press shuts it.
      await box.click()
      await expect(box).not.toBeChecked()
      await expect(phone.ask('GET', '/hello')).rejects.toThrow()
    } finally {
      phone.leave()
      await without(page)
    }
  })
