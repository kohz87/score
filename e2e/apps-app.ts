import type { Page } from '@playwright/test'
import { appsStage, type AppsStage } from '../apps/server/test/apps/apps-stage.ts'

// The apps of the pages under test: the real routes over a store of their own, in the page's own stream.

export interface Stage extends AppsStage {
  /** Every request that changes something or costs something, as `METHOD path body`. */
  calls: string[]
  /** What a page of an app was asked for with. */
  pages: string[]
  /** Answers instead of the server, once each: `lost` does the act and drops the answer, `cut` does nothing. */
  next: ('lost' | 'cut')[]
}

export async function serveApps(page: Page, roomId?: string): Promise<Stage> {
  await page.addInitScript(() => {
    const streams = new Set<EventSource>()
    const Native = window.EventSource
    window.EventSource = class extends Native {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init)
        streams.add(this)
      }
    }
    Object.assign(window, {
      tellApps(type: string, data: unknown) {
        // Number 1 is under every number the page knows by then, so it stays where it is in the real stream.
        const frame = JSON.stringify({ seq: 1, ts: '2026-12-23T08:00:00.000Z', type, data })
        for (const one of streams)
          one.dispatchEvent(new MessageEvent(type, { data: frame, lastEventId: '1' }))
      },
    })
  })
  const stage: Stage = Object.assign(
    appsStage(({ type, data }) => {
      // The page may be gone by then, or not there yet: it reads everything when it opens.
      page
        .evaluate(
          ([name, value]) =>
            (window as unknown as { tellApps?(type: string, data: unknown): void }).tellApps?.(
              name as string,
              value,
            ),
          [type, data] as const,
        )
        .catch(() => undefined)
    }, roomId),
    { calls: [], pages: [], next: [] },
  )
  await page.route(/\/api\/apps(?:[/?]|$)/, async (route) => {
    const request = route.request()
    const { pathname, search } = new URL(request.url())
    const method = request.method()
    const isPage = pathname.endsWith('/page')
    if (isPage) stage.pages.push(pathname + search)
    if (method !== 'GET')
      stage.calls.push(`${method} ${pathname} ${request.postData() ?? ''}`.trim())
    const what = method === 'GET' ? undefined : stage.next.shift()
    if (what === 'cut') return route.abort()
    if (pathname.endsWith('/refresh')) return route.fulfill({ json: { started: true } })
    if (pathname.endsWith('/ask'))
      return route.fulfill({ json: { status: 'answered', text: 'Fine.' } })
    // The browser's own words about itself don't reach a test's route: a frame of Score's says these.
    const { 'content-type': type, 'idempotency-key': key } = request.headers()
    const headers: Record<string, string> = {
      'sec-ch-ua': '"Chromium";v="153"',
      ...(isPage && { 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'same-origin' }),
      ...(type && { 'content-type': type }),
      ...(key && { 'idempotency-key': key }),
    }
    const answer = await stage.send(method, pathname + search, headers, request.postData())
    if (what === 'lost') return route.abort()
    return route.fulfill(answer)
  })
  return stage
}

/** The prototype's two apps (docs/design/v2/prototype/chat.js and boot.js), with a script in the timer. */
export const TIMER = `<!doctype html><title>Stand-up timer</title><style>body{margin:0;font:14px sans-serif;background:#fff4e8;color:#3b2412;min-height:100vh}.w{padding:28px;text-align:center}.n{font:700 64px/1 sans-serif;margin:14px 0}button{border:0;border-radius:999px;padding:10px 18px;background:#e8590c;color:#fff}</style>
<div class="w"><b>Stand-up timer</b><div class="n" id="n">01:30</div><button id="go">Next speaker</button></div>
<script>addEventListener('DOMContentLoaded',()=>0);let left=90;document.getElementById('go').addEventListener('click',()=>{left-=10;document.getElementById('n').textContent='00:'+left;scoreApp.send({type:'save',state:{left}})});scoreApp.send({type:'ready'})</script>`
export const PRICES = `<!doctype html><title>Price tracker</title><style>body{margin:0;font:15px sans-serif;background:#eef6ff;color:#12283f}main{padding:28px}h1{margin:0 0 12px;font-size:30px}td{padding:8px 24px 8px 0}</style>
<main><h1>Prices this week</h1><table><tr><td>Small plan<td>$12<tr><td>Team plan<td>$48<tr><td>Large plan<td>$120</table></main>`

/** The apps of the pictures: a timer that waits with a new version, and a page of prices. */
export async function seed(stage: Stage) {
  stage.say('m-timer')
  const prices = await stage.apps.create(stage.put('price-tracker.html', PRICES, 'm-timer'))
  await stage.apps.change(prices.id, { refresh: 'on_open' })
  const timer = await stage.apps.create(stage.put('standup-timer.html', TIMER, 'm-timer'))
  return { timer: timer.id, prices: prices.id }
}
/** A version of an agent's, which waits for a person. */
export const propose = (stage: Stage, id: string, html: string, note = 'Larger numbers.') =>
  stage.apps.propose(id, { html, agentId: 'designer', runId: null, note })
