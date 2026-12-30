import { expect, test } from '@playwright/test'
import { pair } from './pair.ts'

// RT.U1-33: the charts of Reports stand two and two with spend by model, and in one line or two without it.

const byModel = [
  { model: 'deepseek/deepseek-v4-pro-thinking', spendUsd: 4.2, estimated: true },
  { model: null, spendUsd: 2.9 },
]
/** How many charts stand in each row, by the width of the window. */
const rows = {
  390: { with: [1, 1, 1, 1], without: [1, 1, 1] },
  880: { with: [2, 2], without: [2, 1] },
  1000: { with: [2, 2], without: [2, 1] },
  1440: { with: [2, 2], without: [2, 1] },
  1920: { with: [2, 2], without: [3] },
}

test('U1-33: the charts of a row are as wide and as high as each other, and their titles and days stand in line', async ({
  page,
}) => {
  await pair(page)
  let models = true
  await page.route(/\/api\/reports(\?|$)/, async (route) => {
    const json = await (await route.fetch()).json()
    await route.fulfill({ json: { ...json, byModel: models ? byModel : undefined } })
  })
  for (const kind of ['with', 'without'] as const) {
    models = kind === 'with'
    await page.goto('/b/reports?range=7d')
    await expect(page.locator('.usage-charts > *')).toHaveCount(models ? 4 : 3)
    for (const [width, wanted] of Object.entries(rows)) {
      await page.setViewportSize({ width: Number(width), height: 900 })
      const look = () =>
        page.locator('.usage-charts').evaluate((charts) => {
          const box = (el: Element) => el.getBoundingClientRect()
          const middle = (el: Element) => box(el).left + box(el).width / 2
          const row = new Map<number, Element[]>()
          for (const card of charts.children) {
            const top = Math.round(box(card).top)
            row.set(top, [...(row.get(top) ?? []), card])
          }
          const cards = [...row.values()]
          const apart = (all: number[]) => Math.max(...all) - Math.min(...all)
          const off = cards.map((some) =>
            Math.max(
              ...[
                some.map((card) => box(card).width),
                some.map((card) => box(card).height),
                some.map((card) => box(card.querySelector('h3')!).top),
              ].map(apart),
            ),
          )
          const days = [...charts.querySelectorAll('.usage-jobs-chart')].flatMap((chart) => {
            const names = chart.querySelectorAll('.usage-jobs-label')
            return [...chart.querySelectorAll('.usage-jobs-column')].map((bar, i) =>
              Math.abs(middle(bar) - middle(names[i]!)),
            )
          })
          const inside =
            box(charts).right - Math.max(...[...charts.children].map((c) => box(c).right))
          return {
            rows: cards.map((some) => some.length),
            off: Math.max(...off) > 1,
            days: Math.max(...days) > 1,
            inside: Math.abs(inside) <= 1,
          }
        })
      await expect
        .poll(look, { message: `${kind} spend by model at ${width}` })
        .toEqual({ rows: wanted[kind], off: false, days: false, inside: true })
    }
  }
  // Reports may ask again just as the test ends; that answer is nobody's any more.
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})
