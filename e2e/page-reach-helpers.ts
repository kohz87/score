import { expect, type Frame, type Page } from '@playwright/test'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

// The outside for the specs of an agent's page (v2-preview-reach, v2-page-scripts): made-up servers on this computer that
// count every connection, and the page framed as the panel does it.

export interface Outside {
  url: string
  connections: () => number
  /** Those that also asked for something. */
  requests: () => number
  server: Server
}
/** Answers everything with `page`. */
export async function outside(page = '<p>Outside</p>'): Promise<Outside> {
  let connections = 0
  let requests = 0
  const server = createServer((_, response) => {
    requests += 1
    response.setHeader('Content-Type', 'text/html')
    response.end(page)
  })
  server.on('connection', () => (connections += 1))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { url, server, connections: () => connections, requests: () => requests }
}
export const close = ({ server }: Outside) => {
  server.closeAllConnections()
  server.close()
}
export async function outsides(pages: Record<string, (to: string) => string>) {
  const made = new Map<string, Outside>()
  for (const name of Object.keys(pages)) made.set(name, await outside())
  return {
    made,
    reached: () => [...made].filter(([, one]) => one.connections() > 0).map(([name]) => name),
    close: () => made.forEach(close),
  }
}

/** Uploads the page as an agent's file and gives its address as a page. */
export async function upload(page: Page, html: string): Promise<string> {
  const response = await page.request.post('/api/media', {
    headers: { 'x-score-client': 'web' },
    multipart: { file: { name: 'page.html', mimeType: 'text/html', buffer: Buffer.from(html) } },
  })
  expect(response.status(), await response.text()).toBe(201)
  return `/api/media/${((await response.json()) as { mediaId: string }).mediaId}?view=page`
}
/** The same page with its scripts, as the panel asks for it. */
export const withScripts = (address: string) => `${address}&scripts=1`
/** As the panel frames a page (`BoldWorkbenchFile.tsx`), on Score's own page; `into`: in this element, as a chat does. */
export const frameIt = (page: Page, src: string, into?: string) =>
  page.evaluate(
    ([address, hold]) =>
      new Promise<void>((resolve) => {
        const frame = document.createElement('iframe')
        frame.setAttribute('sandbox', 'allow-scripts')
        frame.referrerPolicy = 'no-referrer'
        frame.src = address
        frame.style.cssText = hold
          ? 'width:600px;height:400px'
          : 'position:fixed;inset:0;width:600px;height:400px;z-index:99999'
        frame.onload = () => resolve()
        ;(hold ? document.querySelector(hold)! : document.body).append(frame)
      }),
    [src, into ?? ''] as const,
  )
/** The frame that holds the file itself. */
export const inner = (page: Page): Frame => page.frames().at(-1)!
/** Long enough for the control below to reach all of them. */
export const settle = (page: Page) => page.waitForTimeout(1500)
