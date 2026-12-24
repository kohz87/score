import { expect, test } from '@playwright/test'
import { pair } from './pair.ts'

// RT.U1-6: Reports is a page of its own; every old address lands there with its query and #hash.

const old = [
  { from: '/reports?tab=journey', to: '/b/reports?tab=journey' },
  { from: '/reports?range=30d#top', to: '/b/reports?range=30d#top' },
  { from: '/b/settings/usage?tab=journey', to: '/b/reports?tab=journey' },
  { from: '/b/settings/usage?range=30d', to: '/b/reports?range=30d' },
  { from: '/settings/usage?range=30d', to: '/b/reports?range=30d' },
]

test('the old Reports and Usage addresses open Reports with their query', async ({ page }) => {
  await pair(page)
  const origin = new URL(page.url()).origin
  for (const { from, to } of old) {
    await page.goto(from)
    await expect(page, from).toHaveURL(`${origin}${to}`)
    await expect(page.getByRole('heading', { name: 'Reports', level: 1 })).toBeVisible()
  }
  await page.goto('/reports?tab=journey')
  await expect(page.getByRole('button', { name: 'Journey' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await page.goto('/reports?range=30d')
  await expect(page.getByRole('button', { name: '30 days' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
})

test('Reports names the median wait and keeps unknown cost words', async ({ page }) => {
  await pair(page)
  await page.goto('/b/reports?range=7d')
  const numbers = page.getByRole('region', { name: 'Usage in numbers' })
  await expect(numbers).toContainText('Median wait for you')
  await expect(numbers).toContainText(/where providers report it|runs? not known/)
  await expect(
    page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Reports' }),
  ).toHaveAttribute('aria-current', 'page')
})
