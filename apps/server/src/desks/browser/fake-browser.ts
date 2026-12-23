import { duplexPair } from 'node:stream'
import type { Duplex } from 'node:stream'
import { encodePng } from '../view/png.ts'
import { FAKE_WEB } from './fake-pages.ts'
import type { FakeEffect, FakeNode, FakePage, FakeWeb } from './fake-pages.ts'
import type { Method } from './protocol.ts'

// A made-up browser at the other end of the control line, for the tests of the desk and for fake mode. It behaves as the
// real one is documented to; where a page may be hostile, so may this one: a test can change it before any message.

const WIDTH = 800
const HEIGHT = 600
const SESSION = 'S1'
const TARGET = 'T1'

interface Placed {
  node: FakeNode
  id: number
  parent: Placed | null
  frameId: string
}
interface Visit {
  id: number
  url: string
  page: FakePage
}
type Sent = { id: number; method: Method; params: Record<string, never>; sessionId?: string }

export interface FakeBrowser {
  /** Score's end of the control line. */
  socket: Duplex
  readonly page: FakePage
  readonly url: string
  /** What really happened, in order. */
  did: {
    do: 'click' | 'type' | 'key' | 'scroll'
    node: FakeNode | null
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
  focus(node: FakeNode): void
  /** A page kept in memory comes back, by a script, without a request. */
  goBack(): void
  /** Any message, as it is. */
  say(message: object): void
  /** The tab closes, or its page crashes. */
  lose(how: 'closed' | 'crashed'): void
  /** The line breaks. */
  end(): void
}

const FIELD = /^(textbox|searchbox|spinbutton)$/
const EMPTY: FakePage = { title: '', children: [] }

export function createFakeBrowser(web: FakeWeb = FAKE_WEB): FakeBrowser {
  const [socket, line] = duplexPair()
  const ids = new WeakMap<FakeNode, number>()
  let lastId = 100
  let visits: Visit[] = [{ id: 1, url: 'about:blank', page: EMPTY }]
  let current = 0
  let loader = 1
  let navigation = 0
  let focus: FakeNode | null = null
  let pressed: FakeNode | null = null
  let scrollY = 0
  let alive = true
  let gated = false
  let attached = false
  let dialog: string | null = null
  const held = new Map<string, (go: boolean) => void>()
  const opened = new Map<string, string>()

  const visit = () => visits[current]!
  const say = (message: object) => {
    if (!line.destroyed) line.write(JSON.stringify(message) + '\0')
  }
  const event = (method: string, params: object, sessionId: string | undefined = SESSION) =>
    say({ method, params, sessionId })
  const idOf = (node: FakeNode) => {
    if (!ids.has(node)) ids.set(node, ++lastId)
    return ids.get(node)!
  }

  /** Every node with its place, in the order it is painted. */
  function placed(): Placed[] {
    const all: Placed[] = []
    let top = 10
    const add = (node: FakeNode, parent: Placed | null, frameId: string) => {
      if (!node.box && node.role !== 'StaticText') node.box = [10, top, 200, 30]
      if (node.box) top = Math.max(top, node.box[1] + 40)
      const one = { node, id: idOf(node), parent, frameId }
      all.push(one)
      for (const child of node.children ?? []) add(child, one, frameId)
      if (!node.frame?.ownProcess)
        for (const child of node.frame?.children ?? []) add(child, one, `F${one.id}`)
    }
    for (const node of visit().page.children) add(node, null, TARGET)
    return all
  }
  const byId = (id: unknown) => placed().find((one) => one.id === id)
  const under = (x: number, y: number) =>
    placed().findLast(({ node: { box } }) => {
      if (!box) return false
      return x >= box[0] && y >= box[1] && x < box[0] + box[2] && y < box[1] + box[3]
    })

  const property = (name: string, value: unknown) => ({ name, value: { type: 'any', value } })
  function axOf({ node, id, frameId }: Placed) {
    const secret = node.attributes?.['type'] === 'password'
    const value = secret ? '•'.repeat(node.value?.length ?? 0) : node.value
    const inside = FIELD.test(node.role) && value !== undefined ? [`${id}v`] : []
    const own = (node.children ?? []).map((child) => String(idOf(child)))
    return {
      nodeId: String(id),
      ignored: node.role === 'ignored',
      role: { type: 'role', value: node.role },
      name: { type: 'computedString', value: node.name ?? '' },
      ...(value === undefined ? {} : { value: { type: 'string', value } }),
      properties: [
        ...(focus === node ? [property('focused', true)] : []),
        ...(FIELD.test(node.role) ? [property('editable', 'plaintext')] : []),
      ],
      childIds: [...own, ...inside],
      backendDOMNodeId: id,
      frameId,
    }
  }
  function tree(frameId: string) {
    if (frameId === TARGET && visit().page.tree) return visit().page.tree!
    const all = placed().filter((one) => one.frameId === frameId)
    const top = all.filter((one) => one.parent?.frameId !== frameId)
    const root = {
      nodeId: `root-${frameId}`,
      ignored: false,
      role: { type: 'role', value: 'RootWebArea' },
      name: { type: 'computedString', value: visit().page.title },
      properties: focus === null && frameId === TARGET ? [property('focused', true)] : [],
      childIds: top.map((one) => String(one.id)),
      frameId,
    }
    const values = all.flatMap((one) => {
      const { value } = axOf(one)
      if (!value || !FIELD.test(one.node.role)) return []
      const name = { value: value.value }
      return [{ nodeId: `${one.id}v`, ignored: false, role: { value: 'StaticText' }, name }]
    })
    return [root, ...all.map(axOf), ...values]
  }

  function frameTree() {
    const origin = (url: string) => URL.parse(url)?.origin ?? '://'
    const frame = (id: string, url: string, loaderId: string) => ({
      frame: { id, loaderId, url, securityOrigin: origin(url), mimeType: 'text/html' },
    })
    const inside = placed().filter(({ node }) => node.frame && !node.frame.ownProcess)
    return {
      ...frame(TARGET, visit().url, `L${loader}`),
      childFrames: inside.map(({ node, id }) =>
        frame(`F${id}`, node.frame!.url, `L${loader}-${id}`),
      ),
    }
  }

  function show(next: Visit, index: number) {
    visits = [...visits.slice(0, index), next, ...visits.slice(index + 1)]
    current = index
    loader++
    focus = null
    pressed = null
    scrollY = 0
    const url = next.url
    event('Page.frameNavigated', { frame: { id: TARGET, loaderId: `L${loader}`, url } })
    if (!next.page.endless) event('Page.frameStoppedLoading', { frameId: TARGET })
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

  function act(what: 'click' | 'type' | 'key' | 'scroll', node: FakeNode | null, text?: string) {
    fake.did.push({ do: what, node, url: visit().url, ...(text === undefined ? {} : { text }) })
  }
  function click(node: FakeNode | null) {
    act('click', node)
    let one = node ? placed().find((entry) => entry.node === node) : undefined
    focus = one && one.node.role !== 'StaticText' ? one.node : null
    while (one && !one.node.does) one = one.parent ?? undefined
    if (one?.node.does && !FIELD.test(one.node.role)) run(one.node.does)
  }

  type Handler = (
    params: Record<string, unknown>,
    session?: string,
  ) => object | null | Promise<object>
  const gone = null
  const handlers: Record<Method, Handler> = {
    'Target.setAutoAttach': () => {
      attach(false)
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
    'Target.detachFromTarget': () => ({}),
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
      cssLayoutViewport: { pageX: 0, pageY: scrollY, clientWidth: WIDTH, clientHeight: HEIGHT },
    }),
    'Page.captureScreenshot': () => ({ data: picture() }),
    'Page.handleJavaScriptDialog': ({ accept }) => {
      if (dialog === null) return gone
      fake.answered.push({ message: dialog, accept: accept === true })
      dialog = null
      return {}
    },
    'Fetch.enable': () => {
      gated = true
      return {}
    },
    'Fetch.continueRequest': ({ requestId }) => decide(String(requestId), true),
    'Fetch.failRequest': ({ requestId }) => decide(String(requestId), false),
    'Accessibility.getFullAXTree': ({ frameId }) => ({ nodes: tree(String(frameId)) }),
    'Accessibility.getAXNodeAndAncestors': ({ backendNodeId }) => {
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
      if (box[1] < scrollY || box[1] + box[3] > scrollY + HEIGHT)
        scrollY = Math.max(0, box[1] - HEIGHT / 2)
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
    'Input.dispatchKeyEvent': ({ type, key, text }) => {
      if (type === 'keyUp') return {}
      act('key', focus, String(key))
      const does = focus?.does
      if (text !== undefined && focus && !FIELD.test(focus.role)) click(focus)
      else if (key === 'Enter' && does) run(does)
      return {}
    },
    'Input.insertText': ({ text }) => {
      act('type', focus, String(text))
      if (focus && FIELD.test(focus.role)) focus.value = (focus.value ?? '') + String(text)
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
  const picture = () => {
    const pixels = new Uint8Array(160 * 120 * 4).fill(255)
    return encodePng(160, 120, pixels).toString('base64')
  }

  async function handle({ id, method, params, sessionId }: Sent) {
    fake.onMessage(method, params)
    if (method === 'Page.navigate') alive = true
    const said = alive ? await handlers[method]?.(params, sessionId) : new Promise<never>(() => {})
    if (said) say({ id, result: await said, sessionId })
    else say({ id, error: { code: -32000, message: 'Not found' }, sessionId })
  }

  let rest = Buffer.alloc(0)
  line.on('data', (chunk: Buffer) => {
    rest = Buffer.concat([rest, chunk])
    for (let end = rest.indexOf(0); end >= 0; end = rest.indexOf(0)) {
      const message = JSON.parse(rest.subarray(0, end).toString('utf8')) as Sent
      rest = rest.subarray(end + 1)
      void handle(message)
    }
  })
  line.on('error', () => {})
  line.on('end', () => line.destroy())

  const fake: FakeBrowser = {
    socket,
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
    focus: (node) => void (focus = node),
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
