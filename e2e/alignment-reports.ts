import { expect } from '@playwright/test'
import type { Place } from './alignment-pages.ts'

/** Reports with the longest words an amount has, whatever the other specs spent on the server they share. */
export const reportsGaps: Place = {
  name: 'reports-gaps',
  open: async (page) => {
    await page.route('**/api/reports?**', async (route) => {
      const report = await (await route.fetch()).json()
      const gaps = {
        spendUsd: 4.53,
        spendBasis: 'estimated',
        spendUnknownRuns: 4,
        spendOpenRuns: 1,
      }
      const byAgent = report.byAgent.map((row: object) => ({ ...row, ...gaps }))
      await route.fulfill({ json: { ...report, byAgent } })
    })
    await page.goto('/b/reports?range=7d')
    await expect(page.getByRole('heading', { name: 'Reports', level: 1 })).toBeVisible()
    await expect(page.getByText(/4 runs not known/).first()).toBeVisible()
  },
  frame: 'page',
}
