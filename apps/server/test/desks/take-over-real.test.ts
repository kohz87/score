import { readdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { expect, test } from 'vitest'
import type { BotInputEvent } from '@score/contract'
import { createScoreLease } from '../../src/desks/score-lease.ts'
import { BotTakeovers } from '../../src/desks/takeover.ts'
import { BotScreens } from '../../src/desks/view/screens.ts'
import { everythingIn, takeOverDb } from './made-up-screen.ts'
import { ask, DESK_ASKED, realDesks } from './real-desk.ts'

// Live check 5 of RT.R6-8: a person takes over a real browser, types a password into a page and hands back. The page has it, and
// nothing of Score's does. The real bwrap, Xvnc and Chrome, a page of the test's own, no internet: SCORE_TEST_DESK=1.

// One word after the other: sent beside each other they arrive in any order (NEW DT-12).
const FIELD =
  '<title>Sign in</title><input id="f" type="password" autofocus style="position:fixed;inset:0;width:100%;height:100%">' +
  '<script>let sent = Promise.resolve(); f.oninput = () => { const now = encodeURIComponent(f.value); sent = sent.then(() => fetch("/typed?" + now)) }</script>'
const AGENT = 'builder'

/** All files under a folder that hold the text. */
function holding(folder: string, text: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => readFileSync(path).includes(text))
}

test.skipIf(!DESK_ASKED)(
  'a password typed in a take-over reaches the page, and Score keeps nothing of it',
  async () => {
    const typed: string[] = []
    const proxy = createServer((request, response) => {
      const url = new URL(request.url!)
      if (url.pathname === '/typed') typed.push(decodeURIComponent(url.search.slice(1)))
      response.setHeader('content-type', 'text/html')
      response.end(url.pathname === '/typed' ? '' : FIELD)
    })
    proxy.on('connect', (_request, socket) => socket.end('HTTP/1.1 403 no\r\n\r\n'))
    const { desks, said, close } = await realDesks({
      listen: (_id, path) => new Promise<void>((resolve) => void proxy.listen(path, resolve)),
      close: () => new Promise<void>((resolve) => void proxy.close(() => resolve())),
    })
    const db = takeOverDb()
    const paths = await desks.open(AGENT, new AbortController().signal).catch(async (error) => {
      await close()
      throw error
    })
    const lease = createScoreLease({
      ...{ running: () => true, used: () => undefined, letGo: () => Promise.resolve() },
      clock: { now: Date.now, sleep: (ms, signal) => wait(ms, undefined, { signal }) },
    })
    const screens: BotScreens = new BotScreens({
      source: {
        place: () => Promise.resolve({ folder: paths.folder, socket: paths.rfb }),
        lease: () => Promise.resolve(lease.lease(AGENT)),
      },
      onLost: (id, control) => takeovers.lost(id, control),
    })
    const takeovers = new BotTakeovers({ screens, db, keeper: lease })
    try {
      const browser = ask(paths.control)
      await browser.say('Target.createTarget', { url: 'http://sign-in.example/' })
      await wait(2000)
      const taken = await takeovers.take(AGENT, 'me')
      if (!taken.ok) throw new Error(taken.message)
      const id = taken.control.takeoverId
      const send = (events: BotInputEvent[]) => screens.input(AGENT, 'me', id, events)
      const at = { k: 'pointer', x: 700, y: 500 } as const
      expect(await send([{ ...at, buttons: 1 }, { ...at, buttons: 0 }])).toBe('sent') // prettier-ignore
      const password = `zz${Math.random().toString(36).slice(2, 12)}`
      for (const letter of password)
        for (const down of [true, false])
          expect(await send([{ k: 'key', keysym: letter.charCodeAt(0), down }])).toBe('sent')
      // The field after every letter: none is lost, and none comes before another.
      const all = [...password].map((_, at) => password.slice(0, at + 1))
      await expect.poll(() => typed, { timeout: 10_000 }).toEqual(all)

      expect(lease.lease(AGENT).holder).toBe('human')
      expect(await takeovers.handBack(AGENT, 'me', id)).toBe(true)
      expect(lease.lease(AGENT).holder).toBe('agent')
      expect(await send([{ k: 'key', keysym: 0x61, down: true }])).toBe('lost')
      browser.close()
      expect(everythingIn(db)).not.toContain(password)
      expect(said.join('\n')).not.toContain(password)
      // Nor the browser's own files, once it is off.
      expect(await desks.stop(AGENT)).toBe('gone')
      expect(holding(paths.folder, password)).toEqual([])
    } finally {
      await takeovers.close()
      screens.close()
      await close()
    }
  },
  120_000,
)
