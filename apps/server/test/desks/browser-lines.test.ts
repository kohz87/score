import { duplexPair, type Duplex } from 'node:stream'
import { expect, test } from 'vitest'
import { createBrowserLines } from '../../src/desks/browser-lines.ts'
import { createScoreLease } from '../../src/desks/score-lease.ts'
import { MadeUpClock } from '../score/docker-made-up.ts'
import { never } from './made-up.ts'

// While a person drives, Score has no line to the page (R6-7b): what the page does then reaches nobody, and nobody answers it.

const PASSWORD = 'made-up-password-7'

interface Said {
  id: number
  method: string
  params: Record<string, unknown>
  sessionId?: string
}

interface Target {
  targetId: string
  type: string
  url: string
}
/** The browser behind `desk.mjs`: it outlives each line, and one line at a time is connected. `beside`: what each line is told of too. */
function madeUpBrowser(beside: (line: number) => { before: Target[]; after: Target[] }) {
  const heard: Said[] = []
  let line: Duplex | null = null
  let scores: Duplex | null = null
  let lines = 0
  let answers = true
  let url = 'https://shop.example/'
  const say = (message: object) => line?.write(JSON.stringify(message) + '\0')
  const TREE = () => ({
    frameTree: { frame: { id: 'T', loaderId: 'L', url, securityOrigin: '' } },
  })
  function handle({ id, method, params, sessionId }: Said) {
    const attached = (targetInfo: Target, session: string) =>
      say({
        method: 'Target.attachedToTarget',
        params: { sessionId: session, waitingForDebugger: false, targetInfo },
      })
    if (method === 'Target.setAutoAttach' && params['autoAttach'] === true && !sessionId) {
      const { before, after } = beside(lines)
      for (const one of before) attached(one, `S${lines}-${one.targetId}`)
      attached({ targetId: 'T', type: 'page', url }, `S${lines}`)
      for (const one of after) attached(one, `S${lines}-${one.targetId}`)
    }
    const history = { currentIndex: 0, entries: [{ id: 1, url, title: 'Shop' }] }
    const results: Record<string, object> = {
      'Page.getFrameTree': TREE(),
      'Page.getNavigationHistory': history,
      'Accessibility.getFullAXTree': { nodes: [] },
      'Target.getTargets': { targetInfos: [] },
    }
    if (answers) say({ id, result: results[method] ?? {}, sessionId })
  }
  return {
    heard,
    count: () => lines,
    connected: () => scores !== null && !scores.destroyed,
    event: (method: string, params: object) => say({ method, params, sessionId: `S${lines}` }),
    moveTo: (to: string) => void (url = to),
    silent: () => void (answers = false),
    connect(): Duplex {
      const [ours, theirs] = duplexPair()
      line = theirs
      scores = ours
      lines += 1
      let rest = ''
      theirs.on('error', () => undefined)
      theirs.on('data', (bytes: Buffer) => {
        const parts = (rest + bytes.toString()).split('\0')
        rest = parts.pop()!
        for (const part of parts) {
          const message = JSON.parse(part) as Said
          heard.push(message)
          handle(message)
        }
      })
      // The end of an earlier line is heard after the next one has begun.
      ours.on('close', () => void (line === theirs && (line = null)))
      return ours
    },
  }
}

const ALONE = () => ({ before: [], after: [] })
function world(beside: Parameters<typeof madeUpBrowser>[0] = ALONE) {
  const clock = new MadeUpClock()
  const chrome = madeUpBrowser(beside)
  const asked: string[] = []
  const lines = createBrowserLines({
    clock,
    connect: () => chrome.connect(),
    onLeave: (_id, _from, to) => (asked.push(to), Promise.resolve(false)),
  })
  const lease = createScoreLease({
    ...{ clock, running: () => true, used: () => undefined },
    letGo: (id) => lines.letGo(id),
  })
  const read = () =>
    lease.act('builder', never, ({ signal }) => lines.of('builder', 'control.sock').read(signal))
  return { clock, chrome, asked, lines, lease, read }
}

test('Score tells the browser to hold nothing any more, and is gone before the person drives', async () => {
  const { chrome, lease, lines, read } = world()
  expect((await read()).state.site).toBe('https://shop.example:443')
  expect(chrome.connected()).toBe(true)
  expect(await lease.take('builder', 'desk:a')).toMatchObject({ ok: true })
  expect(chrome.heard.at(-1)).toMatchObject({
    method: 'Target.setAutoAttach',
    params: { autoAttach: false, waitForDebuggerOnStart: false },
  })
  expect(chrome.connected()).toBe(false)
  lines.close()
})

test('a dialog, a new site and a window in the person’s time: no answer, no question, nothing told afterwards', async () => {
  const { chrome, asked, lease, lines, read } = world()
  await read()
  await lease.take('builder', 'desk:a')
  const before = chrome.heard.length
  chrome.event('Page.javascriptDialogOpening', { type: 'prompt', message: PASSWORD })
  chrome.event('Page.windowOpen', { url: `https://other.example/?p=${PASSWORD}` })
  chrome.event('Fetch.requestPaused', {
    ...{ requestId: 'R', frameId: 'T' },
    request: { url: `https://other.example/?p=${PASSWORD}`, method: 'GET' },
  })
  const waits = read()
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(chrome.heard).toHaveLength(before)
  expect(chrome.count()).toBe(1)

  chrome.moveTo('https://bank.example/home')
  await lease.handBack('builder', 'desk:a', null)
  const reading = await waits
  // The page as the person left it, over a new line.
  expect(reading.state).toMatchObject({ site: 'https://bank.example:443', notes: [] })
  expect(chrome.count()).toBe(2)
  expect(asked).toEqual([])
  expect(JSON.stringify([reading, chrome.heard])).not.toContain(PASSWORD)
  expect(chrome.heard.filter(({ method }) => method === 'Page.handleJavaScriptDialog')).toEqual([])
  lines.close()
})

test('a browser that doesn’t answer keeps nobody out, and the line is closed anyway', async () => {
  const { clock, chrome, lease, lines, read } = world()
  await read()
  chrome.silent()
  expect(await clock.until(lease.take('builder', 'desk:a'))).toMatchObject({ ok: true })
  expect(chrome.connected()).toBe(false)
  lines.close()
})

test('NEW LW-s-19: Chrome’s own part is never the page, and the page isn’t closed for it, whichever it names first', async () => {
  // Chrome 158 names the list below its address bar so: a part of its own on the first line, a page on the next ones.
  const part = (line: number) => ({
    ...{ targetId: 'O', url: 'chrome://omnibox-popup.top-chrome/' },
    type: line === 1 ? 'browser_ui' : 'page',
  })
  const places = ['nowhere', 'before', 'after'] as const
  // Where it stands on the first line, and on the one after the hand-over.
  const ways = places.flatMap((first) => places.map((then) => [first, then] as const))
  const play = async (way: (typeof ways)[number]) => {
    const { chrome, lease, lines, read } = world((line) => ({
      before: way[line - 1] === 'before' ? [part(line)] : [],
      after: way[line - 1] === 'after' ? [part(line)] : [],
    }))
    const sites = [(await read()).state.site]
    await lease.take('builder', 'desk:a')
    await lease.handBack('builder', 'desk:a', null)
    sites.push((await read()).state.site)
    lines.close()
    const closed = chrome.heard.filter(({ method }) => method === 'Target.closeTarget').length
    return { way, sites, closed, lines: chrome.count() }
  }
  const site = 'https://shop.example:443'
  expect(await Promise.all(ways.map(play))).toEqual(
    ways.map((way) => ({ way, sites: [site, site], closed: 0, lines: 2 })),
  )
})
