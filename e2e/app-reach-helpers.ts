import { expect, type Page } from '@playwright/test'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Way } from './v2-app-reach-ways.ts'

// What the specs of an app's walls share (v2-app-reach, v2-app-walls): the page without them, and the app framed by Score.

/** Pages without protection: `/0` is the first, `/framed/0` the same in a frame of the same origin. */
export async function unprotected() {
  const pages: string[] = []
  const server = createServer((request, response) => {
    const url = new URL(request.url!, 'http://x')
    const [, first, second] = url.pathname.split('/')
    if (first === 'worker.js') {
      response.setHeader('Content-Type', 'text/javascript')
      response.end(`fetch(${JSON.stringify(url.searchParams.get('to'))},{mode:'no-cors'})`)
      return
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    response.end(
      first === 'framed'
        ? `<title>Holder</title><script>document.cookie='score=secret;path=/'</script><iframe allow="fullscreen; camera; geolocation; clipboard-read; clipboard-write" src="/${second}" width="500" height="300"></iframe>`
        : (pages[Number(first)] ?? ''),
    )
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { url, pages, close: () => server.close() }
}

/** As Score will frame an app. */
export const frame = (page: Page, src: string) =>
  page.evaluate(
    (address) =>
      new Promise<void>((done) => {
        const element = document.createElement('iframe')
        element.setAttribute('sandbox', 'allow-scripts')
        element.referrerPolicy = 'no-referrer'
        element.allow = ''
        element.src = address
        element.style.cssText = 'position:fixed;inset:0;width:600px;height:400px;z-index:99999'
        element.onload = () => done()
        document.body.append(element)
      }),
    src,
  )

export const press = async (page: Page, way: Pick<Way, 'click'>) => {
  if (!way.click) return
  const go = page.frames().at(-1)!.locator('#go')
  await expect(go).toBeVisible()
  await go.click({ timeout: 5_000 })
}
export const pause = (time: number) => new Promise((done) => setTimeout(done, time))
