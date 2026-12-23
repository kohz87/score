import Fastify from 'fastify'
import { expect, test } from 'vitest'
import { TESTED_CHROMIUM } from '../../src/apps/browsers.ts'
import { GUARD } from '../../src/apps/page.ts'
import { isFrameOfScore, sendApp } from '../../src/apps/serve.ts'

// The values of the Fetch Metadata standard, a missing header, and spellings no browser sends.
const DEST = [undefined, '', 'audio', 'audioworklet', 'document', 'embed', 'empty', 'fencedframe', 'font', 'frame', 'iframe', 'IFRAME', 'iframe, document', 'image', 'json', 'manifest', 'object', 'paintworklet', 'report', 'script', 'serviceworker', 'sharedworker', 'style', 'track', 'video', 'webidentity', 'worker', 'xslt'] // prettier-ignore
const SITE = [undefined, '', 'cross-site', 'none', 'same-origin', 'same-site', 'Same-Origin']

const newest = Math.max(...TESTED_CHROMIUM)
const chrome = (version: number) =>
  `"Google Chrome";v="${version}", "Chromium";v="${version}", "Not_A Brand";v="8"`

test('U3-1b: an app runs its scripts for a frame of Score’s own, and for nothing else', async () => {
  const app = Fastify()
  app.get('/', (request, reply) => sendApp(request, reply, '<p>App</p><script>x()</script>'))
  for (const dest of DEST)
    for (const site of SITE) {
      const headers = {
        'sec-ch-ua': chrome(newest),
        ...(dest === undefined ? {} : { 'sec-fetch-dest': dest }),
        ...(site === undefined ? {} : { 'sec-fetch-site': site }),
      }
      const framed = dest === 'iframe' && site === 'same-origin'
      expect(isFrameOfScore(headers)).toBe(framed)
      const { headers: sent, body } = await app.inject({ url: '/', headers })
      const policy = String(sent['content-security-policy'])
      expect(policy.startsWith(framed ? 'sandbox allow-scripts; ' : 'sandbox; ')).toBe(true)
      expect(policy.includes('script-src')).toBe(framed)
      expect(body.includes(GUARD.slice(0, 30))).toBe(framed)
      expect(body.includes('sandbox="allow-scripts"')).toBe(framed)
      for (const wall of ["default-src 'none'", "frame-src 'none'", "frame-ancestors 'self'"])
        expect(policy).toContain(wall)
      expect(sent).toMatchObject({
        'connection-allowlist': '()',
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
        'x-content-type-options': 'nosniff',
      })
    }
  await app.close()
})

test('U3-1d: in a browser whose walls were not tested an app is the still page, in a frame of Score’s too', async () => {
  const app = Fastify()
  app.get('/', (request, reply) => sendApp(request, reply, '<p>App</p><script>x()</script>'))
  const frame = { 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'same-origin' }
  const runs = async (brands?: string) => {
    const headers = { ...frame, ...(brands === undefined ? {} : { 'sec-ch-ua': brands }) }
    const { headers: sent, body } = await app.inject({ url: '/', headers })
    const policy = String(sent['content-security-policy'])
    expect(policy.startsWith('sandbox allow-scripts; ')).toBe(policy.includes('script-src'))
    expect(body.includes('sandbox="allow-scripts"')).toBe(policy.includes('script-src'))
    return policy.includes('script-src')
  }
  for (let version = 0; version <= newest + 50; version++)
    expect(await runs(chrome(version)), String(version)).toBe(TESTED_CHROMIUM.includes(version))
  for (const brands of [undefined, '', `"Brave";v="${newest}", "Chromium";v="${newest}"`])
    expect(await runs(brands), brands).toBe(false)
  await app.close()
})
