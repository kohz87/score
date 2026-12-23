import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import {
  checkCards,
  checkEdges,
  checkFrame,
  checkGaps,
  checkLists,
  checkRows,
} from './alignment-checks.ts'
import { exceptions } from './alignment-exceptions.ts'
import { installGeometry } from './alignment-geometry.ts'
import { ownPlaces, samplePlaces, type Place } from './alignment-pages.ts'
import { ownPopups, samplePopups } from './alignment-popups.ts'
import { pair } from './pair.ts'

// RT.U1-23: everything in Score stands on the same lines. Every page of the shell is measured at three widths: what a card
// holds begins on its columns, rows share a centre or a baseline, like things are equally far apart, and nothing is cut or
// scrolls sideways. SCORE_ALIGNMENT_OUT=<folder> also writes what was found and a picture of every page.

const out = process.env.SCORE_ALIGNMENT_OUT
const only = process.env.SCORE_ALIGNMENT_ONLY?.split(',')
const label = process.env.SCORE_ALIGNMENT_LABEL ?? 'after'
const scheme = process.env.SCORE_ALIGNMENT_LIGHT ? 'light' : 'dark'
const ownPort = Number(process.env.SCORE_WEB_PORT ?? '5173') + 2
/** In parts, so they are measured at the same time. */
const part = (places: Place[], index: number, of: number) =>
  places.filter((_, at) => at % of === index)
const servers = [
  ...[0, 1, 2].map((index) => ({
    name: `the sample team, part ${index + 1}`,
    server: 'dev' as const,
    places: part([...samplePlaces, ...samplePopups], index, 3),
    use: {},
  })),
  {
    name: 'Score’s own agents',
    server: 'score-agent' as const,
    places: [...ownPlaces, ...ownPopups],
    use: { baseURL: `http://127.0.0.1:${ownPort}` },
  },
]

async function measure(page: Page): Promise<string[]> {
  await page.evaluate(installGeometry, exceptions)
  const found: string[] = []
  for (const check of [checkCards, checkLists, checkRows, checkGaps, checkEdges])
    found.push(...(await page.evaluate(check)))
  return [...new Set(found)]
}

async function look(page: Page, place: Place, width: number) {
  await place.open(page)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForLoadState('networkidle').catch(() => {})
  await expect(page.locator('[aria-busy="true"]:visible')).toHaveCount(0)
  // What a page still loads moves it: measured once two readings are the same.
  let found = await measure(page)
  await expect(async () => {
    const before = found
    found = await measure(page)
    expect(found).toEqual(before)
  }).toPass({ timeout: 15_000, intervals: [250] })
  if (out)
    await page.screenshot({
      path: join(out, `${place.name}-${width}-${scheme}-${label}.png`),
      fullPage: true,
    })
  return place.frame ? [...found, ...(await checkFrame(page, width, place.frame))] : found
}

for (const { name, server, places, use } of servers)
  for (const [width, height] of [
    [1440, 900],
    [1000, 800],
    [390, 844],
  ] as const)
    test.describe(`${name} at ${width} px`, () => {
      test.use({
        ...use,
        viewport: { width, height },
        colorScheme: scheme,
        reducedMotion: 'reduce',
      })
      test('every page stands on its lines', async ({ page }) => {
        test.setTimeout(400_000)
        await pair(page, server)
        const all: Record<string, string[]> = {}
        for (const place of places) {
          if (only && !only.includes(place.name)) continue
          await test.step(place.name, async () => {
            // A tab of its own: no page is measured with another one's made-up data.
            const tab = await page.context().newPage()
            tab.setDefaultTimeout(20_000)
            try {
              const found = await look(tab, place, width)
              if (found.length) all[place.name] = found
            } catch (error) {
              all[place.name] = [`could not be measured: ${String(error).slice(0, 900)}`]
            } finally {
              await tab.close()
            }
          })
        }
        if (out) {
          mkdirSync(out, { recursive: true })
          writeFileSync(
            join(out, `found-${label}-${name.replace(/\W+/g, '-')}-${width}.json`),
            JSON.stringify({ all }, null, 1),
          )
        }
        expect(all).toEqual({})
      })
    })
