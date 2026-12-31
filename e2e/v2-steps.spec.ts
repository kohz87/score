import { expect, test, type Page } from '@playwright/test'
import { composerOf, makeRoom, openBoldRoomById, streamOf } from './bold-chat-helpers.ts'
import { pair } from './pair.ts'

// RT.U1-2: one-line steps in the room. The made-up team's reply makes one short finished call, so the messages read is
// rewritten to hold a run of calls with long arguments and one still running.

const LONG = `pnpm test --filter @score/web -- ${'pagination-cursor-'.repeat(30)}`
const tool = (name: string, args: string, status: 'ok' | 'error' | 'running') => ({
  kind: 'tool',
  tool: name,
  args,
  result: status === 'running' ? null : `${name}: 3 checks passed`,
  status,
})

async function roomWithSteps(page: Page, more: ReturnType<typeof tool>[] = []) {
  const room = await makeRoom(page, 'stps')
  await openBoldRoomById(page, room.id)
  await composerOf(page).fill('markdown demo please')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(streamOf(page).locator('details.chat-thinking summary').last()).toContainText(
    'Thought',
    { timeout: 40_000 },
  )
  // Its answer is whole: from here on nothing live changes what is made up below.
  await expect(streamOf(page).getByRole('listitem').filter({ hasText: 'second' })).toBeVisible({ timeout: 40_000 }) // prettier-ignore
  await expect(page.locator('.chat-stop-reply')).toHaveCount(0, { timeout: 20_000 })
  await page.route(
    (url) => url.pathname === `/api/rooms/${room.id}/messages`,
    async (route) => {
      if (route.request().method() !== 'GET') return route.fallback()
      const response = await route.fetch()
      const body = (await response.json()) as {
        items: { author: { kind: string }; parts: unknown[] }[]
      }
      for (const message of body.items.filter((item) => item.author.kind === 'agent'))
        Object.assign(message, {
          streaming: true,
          progressAt: new Date().toISOString(),
          parts: [
            tool('read_file', LONG, 'ok'),
            tool('terminal', 'pnpm lint', 'error'),
            tool('apply_patch', 'src/activity-feed.ts', 'running'),
            { kind: 'text', text: 'Checking the page size.' },
            {
              ...tool('Agent', 'List the files', 'ok'),
              callId: 'call-agent',
              subagent: {
                status: 'done',
                description: 'List the files',
                subagentType: null,
                toolCalls: 1,
                durationMs: null,
                totalTokens: null,
              },
            },
            { ...tool('Bash', 'ls', 'ok'), callId: 'call-ls', parentCallId: 'call-agent' },
            ...more,
          ],
        })
      await route.fulfill({ response, json: body })
    },
  )
  await page.reload()
  await expect(streamOf(page).locator('details.chat-step')).toHaveCount(5 + more.length, {
    timeout: 30_000,
  })
}

for (const width of [1440, 1000, 390])
  for (const scheme of ['dark', 'light'] as const)
    test.describe(`${width}px ${scheme}`, () => {
      test.use({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        hasTouch: width === 390,
        isMobile: width === 390,
      })

      test('what an agent does with its notes stands whole, and its words are what is cut', async ({
        page,
      }) => {
        test.setTimeout(120_000)
        await pair(page)
        const labels = ['Remembers:', 'Suggests:', 'Suggests to forget:']
        await roomWithSteps(
          page,
          labels.map((label) => tool('memory', `${label} ${LONG}`, 'ok')),
        )
        for (const label of labels) {
          const step = streamOf(page).locator('details.chat-step').filter({ hasText: label })
          const verb = step.locator('.chat-step-verb')
          await expect(verb).toHaveText(label)
          expect(await verb.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
          const target = step.locator('.chat-step-target')
          expect(await target.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
          expect((await target.boundingBox())!.width).toBeGreaterThan(40)
        }
      })

      test('each step is one line, opens by keyboard, and never widens the chat', async ({
        page,
      }) => {
        test.setTimeout(120_000)
        await pair(page)
        await roomWithSteps(page)
        const stream = streamOf(page)
        const steps = stream.locator('details.chat-step')
        const heads = stream.locator('.chat-step-head')
        // The reply is still written: its last run goes on, and the one before it has a step that does.
        await expect(heads).toHaveText([/working · 3 steps · 1 failed/, /working · 1 step$/])
        await expect(heads.nth(1)).toHaveAttribute('aria-expanded', 'true')
        await heads.first().click()
        for (const summary of await stream.locator('.chat-run-body > details > summary').all()) {
          const { height } = (await summary.boundingBox())!
          expect(height).toBeLessThanOrEqual(44)
          if (width === 390) expect(height).toBeGreaterThanOrEqual(44)
        }
        await expect(steps.locator('.chat-step-verb')).toHaveText([
          'Read',
          'Command',
          'Edit',
          'Agent',
          'Command',
        ])
        // The border follows the shell's own dark or light line, not the device's card border.
        expect(
          await steps.first().evaluate((el) => {
            const style = getComputedStyle(el)
            return style.getPropertyValue('--chat-card-border') === style.getPropertyValue('--line')
          }),
        ).toBe(true)
        // A custom look or a pack keeps the card border its own token sets; Score's own pack follows the shell's line.
        const borders = await steps.first().evaluate((el) => {
          const root = document.documentElement
          const parts = el.closest<HTMLElement>('.chat-message-parts')!
          const kept = ['data-look', 'data-pack'].map(
            (name) => [name, root.getAttribute(name)] as const,
          )
          const set = (name: string, value: string | null) =>
            value === null ? root.removeAttribute(name) : root.setAttribute(name, value)
          parts.style.setProperty('--chat-card-border', 'rgb(1, 2, 3)')
          const seen = (look: string | null, pack: string | null) => {
            set('data-look', look)
            set('data-pack', pack)
            return getComputedStyle(el).getPropertyValue('--chat-card-border') === 'rgb(1, 2, 3)'
          }
          const result = [
            seen(null, null),
            seen(null, 'score'),
            seen('custom', null),
            seen(null, 'night'),
          ]
          parts.style.removeProperty('--chat-card-border')
          for (const [name, value] of kept) set(name, value)
          return result
        })
        expect(borders).toEqual([false, false, true, true])
        await expect(steps.nth(1).getByText('Failed')).toBeVisible()

        // The rail is unbroken: one line from the head to the end of the last row, and every row stands inside it.
        const run = stream.locator('.chat-run').first()
        await expect(run).toHaveCSS('border-left-width', '2px')
        const rail = (await run.boundingBox())!
        for (const row of [heads.first(), ...(await steps.all()).slice(0, 3)]) {
          const box = (await row.boundingBox())!
          expect(box.y).toBeGreaterThanOrEqual(rail.y - 1)
          expect(box.y + box.height).toBeLessThanOrEqual(rail.y + rail.height + 1)
        }

        const target = steps.first().locator('.chat-step-target')
        expect(await target.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
        await expect(target).toHaveCSS('text-overflow', 'ellipsis')
        const fits = () => stream.evaluate((el) => el.scrollWidth <= el.clientWidth)
        expect(await fits()).toBe(true)

        const first = steps.first()
        const summary = first.locator('summary')
        await summary.focus()
        await page.keyboard.press('Enter')
        await expect(first).toHaveAttribute('open', '')
        await expect(first.getByLabel('Arguments')).toHaveText(LONG)
        await expect(first.getByLabel('Result')).toHaveText('read_file: 3 checks passed')
        expect(await fits()).toBe(true)
        await page.keyboard.press('Space')
        await expect(first).not.toHaveAttribute('open', '')

        // A sub-agent's nested call is the same line inside the open step, with no head and no rail of its own.
        const agent = steps.nth(3)
        await agent.locator('summary').first().click()
        const nested = agent.locator('.chat-subagent-calls details.chat-step')
        await expect(nested).toBeVisible()
        await expect(nested).toHaveCSS('border-left-width', '0px')
        expect((await nested.locator('summary').boundingBox())!.height).toBeLessThanOrEqual(44)
        expect(await fits()).toBe(true)

        const spinner = steps.nth(2).locator('.chat-step-spin')
        const turning = () => spinner.evaluate((el) => el.getAnimations().length)
        await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'no-preference' })
        expect(await turning()).toBe(1)
        await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
        expect(await turning()).toBe(0)
      })
    })
