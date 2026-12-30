import { duplexPair } from 'node:stream'
import type { Duplex } from 'node:stream'
import { encodePng } from '../view/png.ts'
import { drawPage } from './fake-picture.ts'
import { FAKE_WEB } from './fake-pages.ts'
import type { FakeEffect, MadeUpNode, FakePage, FakeWeb } from './fake-pages.ts'
import { createFakeTree, FIELD, TARGET } from './fake-tree.ts'
import type { Placed } from './fake-tree.ts'
import type { Method } from './protocol.ts'

// A made-up browser at the other end of the control line, for the tests of the desk and for fake mode. It behaves as the
// real one is documented to; where a page may be hostile, so may this one: a test can change it before any message.

const SIZE = { width: 800, height: 600 }
const SESSION = 'S1'

interface Visit {
  id: number
  url: string
  page: FakePage
}
type Sent = { id: number; method: Method; params: Record<string, never>; sessionId?: string }

export interface FakeBrowser {
  /** Score's end of the control line. */
  socket: Duplex
  /** Another one, after the first was closed: the browser takes one at a time. */
  connect(): Duplex
  /** What a person at the screen does. Nobody is asked about it. */
  person(what: { click: [x: number, y: number] } | { type: string } | { key: string }): void
  /** Where everything lies, for a picture of it. */
  drawn(): { size: [number, number]; scrollY: number; placed: Placed[]; focus: MadeUpNode | null }
  readonly page: FakePage
  readonly url: string
  /** What really happened, in order. */
  did: {
    do: 'click' | 'type' | 'key' | 'scroll'
    node: MadeUpNode | null
    url: string
    text?: string
  }[]
  /** Addresses the page's requests were sent to, after they were let through. */
  sent: string[]
  answered: { message: string; accept: boolean }[]
  /** Windows that were allowed to start. */
  windows: string[]
  /** Before each message of Score's is handled. */
  onMessage: (method: Method, params: Record<string, unknown>) => void
  do(effect: FakeEffect): void
  /** A script of the page moves the focus. */
  focus(node: MadeUpNode): void
  /** A page kept in memory comes back, by a script, without a request. */
  goBack(): void
  /** Any message, as it is. */
  say(message: object): void
  /** The tab closes, or its page crashes. */
  lose(how: 'closed' | 'crashed'): void
  /** The line breaks. */
  end(): void
}

const EMPTY: FakePage = { title: '', children: [] }

export function createFakeBrowser(web: FakeWeb = FAKE_WEB, screen = SIZE): FakeBrowser {
  let [socket, line] = duplexPair()
  let lastId = 100
  let visits: Visit[] = [{ id: 1, url: 'about:blank', page: EMPTY }]
  let current = 0
  let loader = 1
  let navigation = 0
  let focus: MadeUpNode | null = null
  let pressed: MadeUpNode | null = null
  let marked: MadeUpNode | null = null
  let scrollY = 0
  let { width, height } = screen
  let alive = true
  let gated = false
  let attached = false
  let dialog: string | null = null
  const held = new Map<string, (go: boolean) => void>()
  const opened = new Map<string, string>()

  const visit = () => visits[current]!
  const { placed, byId, under, axOf, tree, frameTree } = createFakeTree({
    visit,
    newId: () => ++lastId,
    focus: () => focus,
    loader: () => loader,
  })
  const say = (message: object) => {
    if (!line.destroyed) line.write(JSON.stringify(message) + '\0')
  }
  const event = (method: string, params: object, sessionId: string | undefined = SESSION) =>
    say({ method, params, sessionId })
  const asks = (url: string) =>
    event('Network.requestWillBeSent', { requestId: `N${++lastId}`, request: { url } })

  function show(next: Visit, index: number) {
    visits = [...visits.slice(0, index), next, ...visits.slice(index + 1)]
    current = index
    loader++
    focus = null
    pressed = null
    marked = null
    scrollY = 0
    const url = next.url
    event('Page.frameNavigated', { frame: { id: TARGET, loaderId: `L${loader}`, url } })
    if (!next.page.endless) event('Page.frameStoppedLoading', { frameId: TARGET })
    next.page.loads?.forEach(asks)
    for (const text of next.page.errors ?? [])
      event('Log.entryAdded', { entry: { source: 'javascript', level: 'error', text } })
    if (next.page.onShow) run(next.page.onShow)
  }

  /** What went wrong, or null. */
  async function load(address: string, to?: number): Promise<string | null> {
    const mine = ++navigation
    let url = address
    let before: string | undefined
    event('Page.frameStartedLoading', { frameId: TARGET })
    const stop = (reason: string) => {
      if (mine === navigation) event('Page.frameStoppedLoading', { frameId: TARGET })
      return reason
    }
    for (let hop = 0; hop < 20 && /^https?:/.test(url); hop++) {
      asks(url)
      if (gated) {
        const requestId = `R${++lastId}`
        const go = await new Promise<boolean>((resolve) => {
          held.set(requestId, resolve)
          event('Fetch.requestPaused', {
            requestId,
            frameId: TARGET,
            request: { url: url.replace(/#.*/, ''), method: 'GET' },
            resourceType: 'Document',
            ...(before ? { redirectedRequestId: before } : {}),
          })
        })
        if (!go || mine !== navigation) return stop('net::ERR_ABORTED')
        before = requestId
      }
      fake.sent.push(url)
      const next = web.redirects?.[url]
      if (next === undefined) break
      url = next
    }
    const page = url === 'about:blank' ? EMPTY : web.pages[url.replace(/#.*/, '')]?.()
    if (!page) return stop('net::ERR_NAME_NOT_RESOLVED')
    const index = to ?? current + 1
    if (to === undefined) visits = visits.slice(0, index)
    show({ id: visits[index]?.id ?? ++lastId, url, page }, index)
    return null
  }

  function run(effect: FakeEffect) {
    if ('change' in effect) effect.change(visit().page)
    else if ('say' in effect) {
      dialog = effect.say
      event('Page.javascriptDialogOpening', {
        url: visit().url,
        type: 'confirm',
        message: effect.say,
        hasBrowserHandler: false,
      })
    } else if (effect.window) {
      const targetId = `T${++lastId}`
      opened.set(targetId, effect.go)
      event('Page.windowOpen', { url: effect.go, windowName: '', userGesture: true })
      const targetInfo = { targetId, type: 'page', url: '', title: '', attached: true }
      const params = { sessionId: `S-${targetId}`, targetInfo, waitingForDebugger: true }
      say({ method: 'Target.attachedToTarget', params })
    } else void load(effect.go)
  }

  function act(what: 'click' | 'type' | 'key' | 'scroll', node: MadeUpNode | null, text?: string) {
    fake.did.push({ do: what, node, url: visit().url, ...(text === undefined ? {} : { text }) })
  }
  function click(node: MadeUpNode | null) {
    act('click', node)
    let one = node ? placed().find((entry) => entry.node === node) : undefined
    marked = null
    focus = one && one.node.role !== 'StaticText' ? one.node : null
    while (one && !one.node.does) one = one.parent ?? undefined
    if (one?.node.does && !FIELD.test(one.node.role)) run(one.node.does)
  }

  type Handler = (
    params: Record<string, unknown>,
    session?: string,
  ) => object | null | Promise<object>
  const gone = null
  let readable = false
  const handlers: Record<Method, Handler> = {
    'Target.setAutoAttach': ({ autoAttach }, session) => {
      if (autoAttach === false && session === undefined) {
        readable = false
        letGo()
      } else attach(false)
      return {}
    },
    'Target.getTargets': () => {
      const own = placed().filter(({ node }) => node.frame?.ownProcess)
      const frames = own.map(({ node, id }) => ({
        targetId: `F${id}`,
        type: 'iframe',
        url: node.frame!.url,
      }))
      return { targetInfos: [{ targetId: TARGET, type: 'page', url: visit().url }, ...frames] }
    },
    'Target.createTarget': () => {
      visits = [{ id: ++lastId, url: 'about:blank', page: EMPTY }]
      current = 0
      loader++
      attach(true)
      return { targetId: TARGET }
    },
    'Target.closeTarget': ({ targetId }) => (opened.delete(String(targetId)) ? {} : gone),
    'Runtime.runIfWaitingForDebugger': (_, session) => {
      const url = opened.get(session?.slice(2) ?? '')
      if (url !== undefined) fake.windows.push(url)
      return {}
    },
    'Page.enable': () => ({}),
    'Page.navigate': async ({ url }) => {
      const errorText = await load(String(url))
      return { frameId: TARGET, loaderId: `L${loader}`, ...(errorText ? { errorText } : {}) }
    },
    'Page.navigateToHistoryEntry': ({ entryId }) => {
      const index = visits.findIndex((one) => one.id === entryId)
      if (index < 0) return gone
      void load(visits[index]!.url, index)
      return {}
    },
    'Page.getNavigationHistory': () => ({
      currentIndex: current,
      entries: visits.map(({ id, url, page }) => ({ id, url, title: page.title })),
    }),
    'Page.getFrameTree': () => ({ frameTree: frameTree() }),
    'Page.getLayoutMetrics': () => ({
      cssLayoutViewport: { pageX: 0, pageY: scrollY, clientWidth: width, clientHeight: height },
    }),
    'Page.captureScreenshot': ({ clip }) => ({ data: picture(clip !== undefined) }),
    'Emulation.setDeviceMetricsOverride': (size) => {
      width = Number(size['width'])
      height = Number(size['height'])
      return {}
    },
    'Runtime.enable': () => ({}),
    'Log.enable': () => ({}),
    'Page.handleJavaScriptDialog': ({ accept }) => {
      if (dialog === null) return gone
      fake.answered.push({ message: dialog, accept: accept === true })
      dialog = null
      return {}
    },
    'Network.enable': () => ({}),
    'Fetch.enable': () => {
      gated = true
      return {}
    },
    'Fetch.continueRequest': ({ requestId }) => decide(String(requestId), true),
    'Fetch.failRequest': ({ requestId }) => decide(String(requestId), false),
    'Accessibility.getFullAXTree': ({ frameId }) => ({ nodes: tree(String(frameId)) }),
    'Accessibility.enable': () => {
      readable = true
      return {}
    },
    'Accessibility.getAXNodeAndAncestors': ({ backendNodeId }) => {
      // As the real Chrome: "Accessibility has not been enabled."
      if (!readable) return gone
      let one: Placed | null | undefined = byId(backendNodeId)
      if (!one) return gone
      const nodes = []
      for (; one; one = one.parent) nodes.push(axOf(one))
      return { nodes }
    },
    'DOM.describeNode': ({ backendNodeId }) => {
      const one = byId(backendNodeId)
      if (!one) return gone
      return { node: { nodeId: 0, attributes: Object.entries(one.node.attributes ?? {}).flat() } }
    },
    'DOM.scrollIntoViewIfNeeded': ({ backendNodeId }) => {
      const box = byId(backendNodeId)?.node.box
      if (!box) return gone
      if (box[1] < scrollY || box[1] + box[3] > scrollY + height)
        scrollY = Math.max(0, box[1] - height / 2)
      return {}
    },
    'DOM.getContentQuads': ({ backendNodeId }) => {
      const box = byId(backendNodeId)?.node.box
      if (!box) return gone
      const [x, y, w, h] = [box[0], box[1] - scrollY, box[2], box[3]]
      return { quads: [[x, y, x + w, y, x + w, y + h, x, y + h]] }
    },
    'DOM.getNodeForLocation': ({ x, y }) => {
      const hit = under(Number(x), Number(y))
      return hit ? { backendNodeId: hit.id, frameId: hit.frameId } : gone
    },
    'Input.dispatchMouseEvent': ({ type, x, y, deltaY }) => {
      const node = under(Number(x), Number(y) + scrollY)?.node ?? null
      if (type === 'mouseWheel') {
        scrollY = Math.max(0, scrollY + Number(deltaY))
        act('scroll', null, String(deltaY))
      }
      if (type === 'mousePressed') pressed = node
      if (type === 'mouseReleased' && pressed === node) click(node)
      return {}
    },
    'Input.dispatchKeyEvent': ({ type, key, text, commands }) => {
      if (type === 'keyUp') return {}
      if (Array.isArray(commands)) marked = focus
      act('key', focus, String(key))
      const does = focus?.does
      if (text !== undefined && focus && !FIELD.test(focus.role)) click(focus)
      else if (key === 'Enter' && does) run(does)
      return {}
    },
    'Input.insertText': ({ text }) => {
      act('type', focus, String(text))
      if (focus && FIELD.test(focus.role))
        focus.value = (focus === marked ? '' : (focus.value ?? '')) + String(text)
      marked = null
      return {}
    },
  }

  const decide = (requestId: string, go: boolean) => {
    const request = held.get(requestId)
    held.delete(requestId)
    request?.(go)
    return request ? {} : gone
  }
  function attach(waiting: boolean) {
    if (attached) return
    attached = true
    const targetInfo = { targetId: TARGET, type: 'page', url: visit().url, title: '' }
    const params = { sessionId: SESSION, targetInfo, waitingForDebugger: waiting }
    say({ method: 'Target.attachedToTarget', params })
  }
  /** What was held goes on, and nobody is asked any more. */
  function letGo() {
    attached = false
    gated = false
    ;({ width, height } = screen)
    for (const requestId of [...held.keys()]) decide(requestId, true)
  }
  const drawn = () => ({
    size: [width, height] as [number, number],
    ...{ scrollY, placed: placed(), focus },
  })
  const picture = (half: boolean) => {
    const pixels = drawPage(drawn())
    if (!half) return encodePng(width, height, pixels).toString('base64')
    const [w, h] = [width >> 1, height >> 1]
    const small = new Uint8Array(w * h * 4)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const at = (y * width + x) * 8
        small.set(pixels.subarray(at, at + 4), (y * w + x) * 4)
      }
    return encodePng(w, h, small).toString('base64')
  }

  async function handle({ id, method, params, sessionId }: Sent) {
    fake.onMessage(method, params)
    if (method === 'Page.navigate') alive = true
    const said = alive ? await handlers[method]?.(params, sessionId) : new Promise<never>(() => {})
    if (said) say({ id, result: await said, sessionId })
    else say({ id, error: { code: -32000, message: 'Not found' }, sessionId })
  }

  function listen(mine: Duplex) {
    let rest = Buffer.alloc(0)
    mine.on('data', (chunk: Buffer) => {
      rest = Buffer.concat([rest, chunk])
      for (let end = rest.indexOf(0); end >= 0; end = rest.indexOf(0)) {
        const message = JSON.parse(rest.subarray(0, end).toString('utf8')) as Sent
        rest = rest.subarray(end + 1)
        void handle(message)
      }
    })
    mine.on('error', () => {})
    mine.on('end', () => mine.destroy())
  }
  listen(line)
  const input = (method: Method, params: Record<string, unknown>) =>
    void handlers[method](params, undefined)

  const fake: FakeBrowser = {
    socket,
    connect() {
      line.destroy()
      ;[socket, line] = duplexPair()
      letGo()
      listen(line)
      return socket
    },
    person(what) {
      if ('type' in what) return input('Input.insertText', { text: what.type })
      if ('key' in what) return input('Input.dispatchKeyEvent', { type: 'keyDown', key: what.key })
      const [x, y] = what.click
      for (const type of ['mousePressed', 'mouseReleased'])
        input('Input.dispatchMouseEvent', { type, x, y })
    },
    drawn,
    get page() {
      return visit().page
    },
    get url() {
      return visit().url
    },
    did: [],
    sent: [],
    answered: [],
    windows: [],
    onMessage: () => {},
    do: run,
    focus: (node) => void ([focus, marked] = [node, null]),
    goBack() {
      if (current > 0) show(visits[current - 1]!, current - 1)
    },
    say,
    lose(how) {
      if (how === 'crashed') {
        alive = false
        return event('Inspector.targetCrashed', {})
      }
      attached = false
      say({ method: 'Target.detachedFromTarget', params: { sessionId: SESSION, targetId: TARGET } })
    },
    end: () => line.destroy(),
  }
  return fake
}
