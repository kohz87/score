// Renders the Score mark to the PNG icons in apps/web/public (run `node scripts/make-pwa-icons.mjs`).
// The PNGs are committed, so a build never needs this; it exists so the icons can be regenerated.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import { MARK_BOX, MARK_LINES, MARK_WIDTH } from '../apps/web/src/components/score-mark.ts'

const out = join(import.meta.dirname, '..', 'apps', 'web', 'public')
mkdirSync(out, { recursive: true })

const lines = (ink, accent) =>
  MARK_LINES.map((line) => `<path ${line.accent ? accent : ink} d="${line.d}"/>`).join('')
const group = `fill="none" stroke-width="${MARK_WIDTH}" stroke-linecap="round"`

// White on violet. `scale` keeps the lines inside the maskable safe zone (the inner 80% circle) on full-bleed icons.
function tile({ rounded, scale }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="100%" height="100%">
  <defs><linearGradient id="g" x2=".4" y2="1"><stop stop-color="#8272f7"/><stop offset="1" stop-color="#5a49d6"/></linearGradient></defs>
  <rect width="64" height="64" rx="${rounded ? 15 : 0}" fill="url(#g)"/>
  <g ${group} transform="translate(32 32) scale(${scale}) translate(-32 -32)">${lines('stroke="#fff"', 'stroke="#d9d3ff"')}</g>
</svg>`
}

// The tab icon has no tile: it takes the ink of a light or a dark browser.
const favicon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${MARK_BOX}">
  <style>.i{stroke:#15171d}.a{stroke:#6a58ea}@media (prefers-color-scheme:dark){.i{stroke:#f3f4f8}.a{stroke:#9a8cff}}</style>
  <g ${group}>${lines('class="i"', 'class="a"')}</g>
</svg>
`

const icons = [
  ['icon-192.png', 192, { rounded: true, scale: 1 }],
  ['icon-512.png', 512, { rounded: true, scale: 1 }],
  ['icon-maskable-512.png', 512, { rounded: false, scale: 0.8 }],
  ['apple-touch-icon.png', 180, { rounded: false, scale: 0.95 }],
]
const browser = await chromium.launch()
const page = await browser.newPage()
for (const [name, size, options] of icons) {
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(`<style>html,body{margin:0;background:transparent}</style>${tile(options)}`)
  writeFileSync(join(out, name), await page.screenshot({ omitBackground: true }))
}
writeFileSync(join(out, 'favicon.svg'), favicon)
await browser.close()
