import { appendFileSync, mkdtempSync } from 'node:fs'
import { createServer } from 'node:http'
import { connect } from 'node:net'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { expect, test } from 'vitest'
import { createBrowserLines } from '../../src/desks/browser-lines.ts'
import { click, expects, named, type } from './browser/helpers.ts'
import { DESK_ASKED, DESK_TOP, realDesks } from './real-desk.ts'

// Live check 3 of RT.R6-8: Score's own browser client against the real Chrome, on made-up pages, without the internet. What
// goes over the control line is written to a file, for fixtures and for the names that are marked "(unverified)". Only the
// lead runs it: docs/briefs/RT.R6-8-live-checks.md.

const HOME = 'http://form.test/'
const PAGES: Record<string, string> = {
  [HOME]: `<title>Form</title><h1>Send a message</h1><form action="/sent">
    <label>To <input name="to"></label> <label>Password <input type="password" name="p"></label>
    <button>Send</button></form><a href="http://other.test/">Another site</a>
    <img src="http://parts.test/a.png"><p style="margin-top:2000px">Below</p>`,
  'http://form.test/sent': '<title>Sent</title><h1>It was sent</h1>',
  'http://other.test/': '<title>Other</title>other',
}

test.skipIf(!DESK_ASKED)(
  'live check 3: open, read, type, click, look, a stopped way out, a hand-over; the line is recorded',
  async () => {
    const file = join(mkdtempSync(join(DESK_TOP ?? '/tmp', 'desk-line-')), 'line.jsonl')
    const got: string[] = []
    const web = createServer((request, response) => {
      const url = request.url!
      got.push(url)
      response.setHeader('content-type', 'text/html')
      response.end(PAGES[url.split('?')[0]!] ?? '<title>None</title>')
    })
    web.on('connect', (_request, socket) => socket.end('HTTP/1.1 403 no\r\n\r\n'))
    const { desks, close } = await realDesks({
      listen: (_id, path) => new Promise<void>((resolve) => void web.listen(path, resolve)),
      close: () => new Promise<void>((resolve) => void web.close(() => resolve())),
    })
    const signal = new AbortController().signal
    const left: string[] = []
    const asked = new Set<string>()
    const lines = createBrowserLines({
      clock: { now: Date.now, sleep: (ms, stop) => wait(ms, undefined, { signal: stop }) },
      onLeave: (_id, from, to) => (left.push(`${from} ${to}`), Promise.resolve(false)),
      onRequest: (_id, site) => void asked.add(site),
      connect(path) {
        const socket = connect(path)
        const note = (way: string, piece: unknown) =>
          appendFileSync(file, `${JSON.stringify({ at: Date.now(), way, text: String(piece) })}\n`)
        socket.on('data', (piece) => note('browser', piece))
        const write = socket.write.bind(socket) as (piece: unknown, ...more: unknown[]) => boolean
        socket.write = ((piece: unknown, ...more: unknown[]) => {
          note('score', piece)
          return write(piece, ...more)
        }) as typeof socket.write
        return socket
      },
    })
    try {
      const { control } = await desks.open('builder', signal)
      const browser = lines.of('builder', control)
      expect((await browser.open(HOME, signal)).title).toBe('Form')
      const first = await browser.read(signal)
      expect(first.text).toContain('Send a message')
      expect(named(first, 'Password').kind).toBe('password')
      const site = first.state.site!

      const to = named(first, 'To')
      await browser.act(type(to, 'made up'), expects(to, site), signal)
      const away = named(await browser.read(signal), 'Another site')
      const stayed = await browser.act(click(away), expects(away, site), signal)
      expect([stayed.site, stayed.notes.join(' ')]).toEqual([site, expect.stringContaining('other.test')]) // prettier-ignore
      expect(left).toEqual([`${site} http://other.test:80`])
      expect(got).not.toContain('http://other.test/')
      expect([...asked].sort()).toEqual(expect.arrayContaining([site, 'http://parts.test:80']))

      await browser.scroll(500, signal)
      expect((await browser.look(signal)).png.subarray(1, 4).toString()).toBe('PNG')
      const send = named(await browser.read(signal), 'Send')
      expect((await browser.act(click(send), expects(send, site), signal)).title).toBe('Sent')
      expect(got.some((url) => url.startsWith('http://form.test/sent?to=made+up'))).toBe(true)
      expect((await browser.back(signal)).title).toBe('Form')

      // A person drives: nothing is held any more, so another site opens without a word from Score.
      await lines.letGo('builder')
      const count = left.length
      const again = lines.of('builder', control)
      const back = await again.read(signal)
      expect([back.state.title, left.length]).toEqual(['Form', count])
      console.info(`recorded in ${file}`)
    } finally {
      lines.close()
      await close()
    }
  },
  120_000,
)
