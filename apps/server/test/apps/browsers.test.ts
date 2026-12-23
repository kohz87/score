import { AppScriptsSchema } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { chromiumOf, scriptsIn, TESTED_CHROMIUM } from '../../src/apps/browsers.ts'

// U3-1d: which browsers run the scripts of an app.

const said = (...brands: [name: string, version: string][]) =>
  brands.map(([name, version]) => `"${name}";v="${version}"`).join(', ')

test('Chrome, Edge and Chromium say their version, whatever filler stands beside it and in any order', () => {
  // The first two as the browser of the tests sends them.
  expect(chromiumOf('"Chromium";v="153", "Not_A Brand";v="8"')).toBe(153)
  expect(chromiumOf('"HeadlessChrome";v="153", "Not_A Brand";v="8", "Chromium";v="153"')).toBe(153)
  const sign = fc.constantFrom(...' ():-./;=?_')
  const filler = fc
    .tuple(sign, sign, fc.constantFrom('8', '24', '99', '8.0.0.0'))
    .map(([a, b, version]): [string, string] => [`Not${a}A${b}Brand`, version])
  const name = fc.constantFrom('Google Chrome', 'Microsoft Edge', 'HeadlessChrome')
  fc.assert(
    fc.property(
      fc.integer({ min: 1, max: 9999 }),
      name,
      filler,
      fc.boolean(),
      (version, brand, other, first) => {
        // prettier-ignore
        const own: [string, string][] = [
        [brand, `${version}`],
        ['Chromium', `${version}`],
      ]
        expect(chromiumOf(first ? said(other, ...own) : said(...own, other))).toBe(version)
      },
    ),
    { numRuns: 200 },
  )
})

test('any other browser is none of them, also one built on Chromium, and so is anything unreadable', () => {
  const chromium: [string, string] = ['Chromium', '153']
  for (const name of [
    'Brave',
    'Opera',
    'Samsung Internet',
    'Android WebView',
    'Microsoft Edge WebView2',
    'Vivaldi',
    'Yandex',
    'chromium',
    'My Not A Brand',
  ])
    // prettier-ignore
    for (const brands of [said([name, '153'], chromium), said(chromium, [name, '153'])])
      expect(chromiumOf(brands), brands).toBe(null)
  for (const text of [
    undefined,
    '',
    '"Chromium"',
    'Chromium;v="153"',
    '"Chromium";v=153',
    '"Chromium";v="x"',
    said(['Google Chrome', '153']),
    said(chromium, chromium),
    `${said(chromium)} x`,
    `x ${said(chromium)}`,
    '"a\\"Chromium";v="153"',
  ])
    // prettier-ignore
    expect(chromiumOf(text), text).toBe(null)
  expect(chromiumOf([said(chromium), said(chromium)])).toBe(null)
  fc.assert(
    fc.property(fc.string({ unit: fc.constantFrom(...'"\\;v=,15 Chromium') }), (text) => {
      const version = chromiumOf(text)
      if (version !== null) expect(text).toContain(`"Chromium";v="${version}`)
    }),
    { numRuns: 500 },
  )
})

test('the page is told whether scripts run, why not, and the newest tested version', () => {
  const tested = Math.max(...TESTED_CHROMIUM)
  const at = (version: number) => scriptsIn({ 'sec-ch-ua': said(['Chromium', `${version}`]) })
  expect(at(tested)).toEqual({ run: true })
  expect(at(Math.min(...TESTED_CHROMIUM) - 1)).toEqual({ run: false, reason: 'older', tested })
  expect(at(tested + 1)).toEqual({ run: false, reason: 'newer', tested })
  expect(scriptsIn({})).toEqual({ run: false, reason: 'other', tested })
  for (const answer of [at(tested), at(tested + 1), scriptsIn({})])
    expect(AppScriptsSchema.parse(answer)).toEqual(answer)
})
