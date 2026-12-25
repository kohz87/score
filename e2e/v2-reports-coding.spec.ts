import { expect, test } from '@playwright/test'
import { api, from, openRoom, removeCodingAgent, say } from './coding-helpers.ts'
import { withLock } from './locks.ts'
import { pair } from './pair.ts'

// RT.U1-36: a Codex agent's run in Reports: its tokens, "no price" without one, and ≈ at API prices once there is one. The fake
// CLI says 2400 tokens in, 1000 of them cached, and 150 out.

test('a coding agent stands in Reports with its tokens, at API prices and never as money billed', async ({
  page,
}) => {
  test.setTimeout(120_000)
  const id = `gauge-${Date.now().toString(36)}`
  const model = `made-up-${id}`
  await page.setViewportSize({ width: 1440, height: 900 })
  await pair(page)
  await withLock('roster', async () => {
    try {
      const style = { color: '#19C39A', shape: 'hexagon' }
      const access = { permission: 'read-only', acknowledgeReads: true }
      const made = { id, name: id, runtime: 'codex', model, style, ...access }
      expect(await api(page, 'coding-agents', made)).toMatchObject({ id })
      const room = await openRoom(page, 'gauge', id)
      await say(room, `@${id} look around`)
      await expect(
        from(room, id).filter({ hasText: 'Updated notes.txt and added new.txt.' }),
      ).toBeVisible({ timeout: 30_000 })

      await page.goto('/b/reports?range=today')
      const billed = page.locator('[data-stat="spend"]')
      await expect(billed).toContainText('Billed')
      const before = await billed.locator('b').textContent()
      const card = page.getByRole('region', { name: 'Coding agents' })
      const row = card.getByRole('row').filter({ hasText: id })
      const cells = (amount: string) => [id, 'Codex', '1', '2.4K', '1K', '150', '', amount]
      await expect(row.locator('th, td')).toHaveText(cells('no price'))
      await expect(card).toContainText(`${model} (1 run)`)
      await expect(card.getByRole('link', { name: /Prices/ })).toHaveAttribute(
        'href',
        /\/b\/settings\/connections$/,
      )

      // A person types the price of the model: the run that is over has an amount too.
      const saved = await page.evaluate(async (name) => {
        const response = await fetch('/api/model-providers/demo/prices', {
          method: 'PUT',
          headers: { 'content-type': 'application/json', 'X-Score-Client': 'web' },
          body: JSON.stringify({
            ...{ model: name, inputUsd: 500, outputUsd: 2000 },
            ...{ cacheReadUsd: 50, cacheWriteUsd: null },
          }),
        })
        return response.ok
      }, model)
      expect(saved).toBe(true)
      await page.reload()
      await expect(row.locator('th, td')).toHaveText(cells('≈ $1.05'))
      await expect(billed.locator('b')).toHaveText(before!)
      const listed = page.getByRole('region', { name: 'By model' }).getByRole('listitem')
      await expect(listed.filter({ hasText: model })).toContainText('≈ $1.05')
      const day = page.getByRole('region', { name: 'Spend by day' })
      await expect(day.locator('[data-part="coding"]')).toHaveCount(1)

      // On a phone the row opens up: each number with its name, and nothing to scroll sideways.
      await page.setViewportSize({ width: 390, height: 844 })
      const tokens = row.locator('[data-l="Tokens in"]')
      await expect(tokens).toBeVisible()
      expect((await tokens.boundingBox())!.width).toBeGreaterThan(250)
      const wider = await page
        .locator('.usage-rows')
        .evaluateAll((tables) => tables.some((table) => table.scrollWidth > table.clientWidth + 1))
      expect(wider).toBe(false)
    } finally {
      await removeCodingAgent(page, id)
    }
  })
})
