import { coversSite, hostKeyOf } from '../../runtimes/score/tools/host-key.ts'
import { createLeaveGate } from './leave.ts'
import { PageErrors } from './page-errors.ts'
import { plainAddress, pageLine, quotePage, siteName } from './page-text.ts'
import type { EventParams, Method, Params, Reply } from './protocol.ts'
import type { PageFrame } from './read-page.ts'
import { BROWSER_WAITS, BrowserError } from './types.ts'
import type { BrowserDeps, Element, PageState } from './types.ts'
import type { Wire } from './wire.ts'

// The one tab of a desk's browser: what page it is on, and the gate every way to another site goes through.

const NOTES = 10
const BLANK = 'about:blank'
const CLOSED = 'The browser has closed.'
const ATTACH = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }
/** Chrome's own parts, as the list below its address bar. After a hand-over it calls them pages too, and names them first at times. */
const CHROMES_OWN = /^chrome:\/\/[a-z0-9-]+\.top-chrome\//
const NOTHING_KEPT = { maxTotalBufferSize: 0, maxResourceBufferSize: 0 } as const

/** An element of the last reading: enough to see that it is still the same one. */
export interface Found {
  element: Element
  nodeId: number
  identity: string
  frame: PageFrame
}

export class Tab {
  readonly waits
  /** Of the last reading. Empty again when the page goes. */
  readonly found = new Map<string, Found>()
  /** Password fields seen on this page: they stay it when the page shows their text. */
  readonly secrets = new Set<number>()
  readonly errors: PageErrors | null
  /** It shows an app that is worked on: its sign-ins are made up, so a password there is a word like any other. */
  readonly app: boolean

  private session: string | undefined
  private mainFrame = ''
  private url = ''
  private title = ''
  private loading = false
  private closed = false
  private notes = new Set<string>()
  private lastChange = 0
  private wake: () => void = () => {}
  private asking = 0
  /** The address the gate has allowed, until its request comes. */
  private opening: string | null = null
  /** Sites the page may arrive at: their request was let through. */
  private readonly allowed = new Set<string>()
  private windowFollowed = false
  private lost = new AbortController()
  private readonly gate
  private readonly start: Promise<void>
  private adopted: Promise<void> | null = null

  constructor(
    private readonly wire: Wire,
    private readonly deps: BrowserDeps,
  ) {
    this.waits = deps.waits ?? BROWSER_WAITS
    this.gate = createLeaveGate(deps.onLeave, this.waits.leaveMs)
    this.app = deps.app !== undefined
    this.errors = deps.app ? new PageErrors(wire, this.mine) : null
    this.listen()
    this.start = wire.send('Target.setAutoAttach', ATTACH).then(() => {})
    this.start.catch(() => {})
    void wire.closed.then(() => {
      this.closed = true
      this.url = ''
      this.loading = false
      this.lost.abort(new BrowserError(CLOSED))
      this.changed()
      deps.onClosed()
    })
  }

  get site(): string | null {
    return hostKeyOf(this.url)
  }

  /** Goes up with each page the tab shows. */
  pages = 0

  state(notes: string[] = []): PageState {
    const { site, title, loading } = this
    return { site, address: plainAddress(this.url), title, loading, notes }
  }

  /** The state with what happened since the last one. */
  async report(signal: AbortSignal): Promise<PageState> {
    const pages = this.pages
    if (this.session !== undefined && this.site !== null) {
      const history = await this.ask('Page.getNavigationHistory', {}, signal).catch(() => null)
      signal.throwIfAborted()
      const entry = history?.entries[history.currentIndex]
      if (entry && pages === this.pages && hostKeyOf(entry.url) === this.site)
        this.title = pageLine(entry.title)
    }
    const notes = [...this.notes]
    this.notes.clear()
    return this.state(notes)
  }

  drop(): void {
    this.notes.clear()
    this.found.clear()
    this.errors?.drop()
  }

  note(sentence: string): void {
    if (this.notes.size < NOTES) this.notes.add(sentence)
  }

  /** A new action: sites are asked about afresh. */
  begin(): void {
    this.gate.reset()
    this.opening = null
    this.windowFollowed = false
  }

  /** One request to the page. It ends with the signal, and when the page is lost. */
  async ask<M extends Method>(
    method: M,
    params: Params<M>,
    signal: AbortSignal,
  ): Promise<Reply<M>> {
    signal.throwIfAborted()
    if (this.closed) throw new BrowserError(CLOSED)
    if (this.session === undefined) throw new BrowserError('No page is open. Open one first.')
    this.lost.signal.throwIfAborted()
    return this.until(
      this.wire.send(method, params, method.startsWith('Target.') ? undefined : this.session),
      signal,
    )
  }

  /** The tab is there; `open` makes a new one when it has gone. */
  async ready(signal: AbortSignal, make: boolean): Promise<void> {
    if (this.closed) throw new BrowserError(CLOSED)
    await this.until(this.start, signal, false)
    if (make && this.lost.signal.aborted) this.lost = new AbortController()
    if (this.session === undefined && make) {
      await this.until(this.wire.send('Target.createTarget', { url: BLANK }), signal)
      for (let i = 0; i < 20 && !this.adopted; i++) await this.change(100, signal)
    }
    if (this.adopted) await this.until(this.adopted, signal)
    else if (make) throw new BrowserError('The browser opened no page. Try again.')
  }

  private async until<T>(work: Promise<T>, signal: AbortSignal, orLost = true): Promise<T> {
    const ends = orLost ? AbortSignal.any([signal, this.lost.signal]) : signal
    let stop: () => void = () => {}
    const stopped = new Promise<never>((_, reject) => {
      stop = () => reject(ends.reason as Error)
      if (ends.aborted) stop()
      else ends.addEventListener('abort', stop, { once: true })
    })
    try {
      return await Promise.race([work, stopped])
    } finally {
      ends.removeEventListener('abort', stop)
    }
  }

  /** Goes to an address the gate has allowed. `settle` waits for the page. */
  open(href: string): void {
    const url = URL.parse(href)
    if (!url) return
    url.hash = ''
    this.opening = url.href
    this.go(href)
  }

  /** Asks whether the page may go there; a no is told to the agent. */
  async mayLeave(to: string, from: string | null = this.site): Promise<boolean> {
    if (from !== null && coversSite(from, to)) {
      if (to !== from) this.allowed.add(to)
      return true
    }
    this.asking++
    try {
      if (await this.gate.ask(from, to)) {
        this.allowed.add(to)
        return true
      }
    } finally {
      this.asking--
      this.changed()
    }
    this.noteLeads(to)
    return false
  }

  /** Until loading has ended and nothing happens for a moment; a page that never rests is left as it is. */
  async settle(signal: AbortSignal): Promise<void> {
    const { loadMs, quietMs, allMs } = this.waits
    const start = performance.now()
    this.lastChange = start
    for (;;) {
      signal.throwIfAborted()
      this.lost.signal.throwIfAborted()
      const now = performance.now()
      const waiting = this.loading || this.asking > 0
      const from = waiting ? Math.max(this.lastChange, start + loadMs) : this.lastChange
      const left = Math.min(from + quietMs, start + allMs) - now
      if (left <= 0) return
      await this.change(left, signal)
    }
  }

  /** Until something happens, or the time is over. */
  private async change(ms: number, signal: AbortSignal): Promise<void> {
    let timer: NodeJS.Timeout | undefined
    const change = new Promise<void>((resolve) => {
      this.wake = resolve
      timer = setTimeout(resolve, Math.ceil(ms))
    })
    try {
      await this.until(change, signal)
    } finally {
      clearTimeout(timer)
    }
  }

  private changed(): void {
    this.lastChange = performance.now()
    this.wake()
  }

  private noteLeads(to: string): void {
    if (this.app)
      return this.note(`This leads to ${siteName(to)}. Only the app itself can be opened here.`)
    this.note(`This leads to ${siteName(to)}. Call browser_open with it if you need it.`)
  }

  /** The only way to `Page.navigate`: never an address that would run a script. */
  private go(href: string): void {
    if (this.session === undefined || (href !== BLANK && hostKeyOf(href) === null)) return
    this.loading = true
    this.changed()
    this.wire.send('Page.navigate', { url: href }, this.session).then(
      ({ errorText, loaderId }) => {
        // Without a loader it was a jump inside the page: nothing loads.
        if (errorText !== undefined || loaderId === undefined) this.loading = false
        const code = /ERR_[A-Z0-9_]{1,60}/.exec(errorText ?? '')?.[0]
        if (errorText !== undefined && code !== 'ERR_ABORTED')
          this.note(`The page couldn’t be opened (${code ?? 'no reason given'}).`)
        this.changed()
      },
      () => {},
    )
  }

  private listen(): void {
    const { wire } = this
    wire.on('Target.attachedToTarget', ({ sessionId, targetInfo, waitingForDebugger }, on) => {
      // A part inside a part of the page.
      if (on !== undefined) {
        if (targetInfo.type !== 'page') this.watchPart(sessionId)
        return
      }
      const isPage = targetInfo.type === 'page' && !CHROMES_OWN.test(targetInfo.url)
      if (isPage && this.session === undefined) {
        this.session = sessionId
        this.mainFrame = targetInfo.targetId
        this.adopted = this.adopt(sessionId, waitingForDebugger)
        this.adopted.catch(() => {})
        this.changed()
      } else if (isPage) {
        // It was held at its start, so it has sent nothing yet. `Page.windowOpen` says where it wanted to go.
        this.quietly('Target.closeTarget', { targetId: targetInfo.targetId })
      } else {
        this.watchPart(sessionId)
      }
    })
    wire.on('Target.detachedFromTarget', ({ sessionId }) => {
      if (sessionId !== this.session) return
      this.session = undefined
      this.adopted = null
      this.gone('The page was closed. Open an address again.')
    })
    wire.on('Inspector.targetCrashed', (_, on) => {
      if (this.mine(on)) this.gone('The page has crashed. Open it again.')
    })
    wire.on('Page.windowOpen', ({ url }, on) => {
      if (!this.mine(on)) return
      if (hostKeyOf(url) === null || this.windowFollowed)
        return this.note('The page wanted to open another window. It was closed.')
      this.windowFollowed = true
      this.go(url)
    })
    wire.on('Page.frameNavigated', ({ frame }, on) => {
      if (!this.mine(on)) return
      if (frame.id === this.mainFrame) this.arrived(frame.unreachableUrl ? '' : frame.url)
      else
        for (const [ref, found] of this.found)
          if (found.frame.id === frame.id) this.found.delete(ref)
    })
    wire.on('Page.navigatedWithinDocument', ({ frameId, url }, on) => {
      if (this.mine(on) && frameId === this.mainFrame && hostKeyOf(url) === this.site)
        this.url = url
    })
    wire.on('Page.frameStartedLoading', ({ frameId }, on) => this.loads(frameId, on, true))
    wire.on('Page.frameStoppedLoading', ({ frameId }, on) => this.loads(frameId, on, false))
    wire.on('Page.javascriptDialogOpening', ({ type, message }, on) => {
      if (!this.mine(on)) return
      // "Do you want to leave this page?" would hold the tab for ever with a no; every other question gets one.
      const accept = type === 'beforeunload'
      this.quietly('Page.handleJavaScriptDialog', { accept }, on)
      if (accept) this.note('The page asked whether to leave it. It was left.')
      else this.note(`The page showed a message: ${quotePage(message)}. It was answered with “no”.`)
      this.changed()
    })
    wire.on('Network.requestWillBeSent', ({ request }) => this.requested(request.url))
    wire.on('Network.webSocketCreated', ({ url }) => this.requested(url.replace(/^ws/i, 'http')))
    wire.on('Fetch.requestPaused', (request, on) => {
      if (this.mine(on)) void this.held(request, on!)
    })
  }

  /** A frame or a worker with a process of its own: nothing of it is read, but what it asks for has to be let out. */
  private watchPart(session: string): void {
    this.quietly('Network.enable', NOTHING_KEPT, session)
    this.quietly('Target.setAutoAttach', ATTACH, session)
    this.quietly('Runtime.runIfWaitingForDebugger', {}, session)
  }

  private requested(url: string): void {
    const site = hostKeyOf(url)
    if (site !== null) this.deps.onRequest?.(site)
  }

  private mine = (session: string | undefined) => session !== undefined && session === this.session

  private quietly<M extends Method>(method: M, params: Params<M>, session?: string): void {
    this.wire.send(method, params, session).catch(() => {})
  }

  private loads(frameId: string, on: string | undefined, loading: boolean): void {
    if (!this.mine(on) || frameId !== this.mainFrame) return
    this.loading = loading
    this.changed()
  }

  /** Takes a page as the tab. Its ways out are held before it may go on. */
  private async adopt(session: string, waiting: boolean): Promise<void> {
    const { wire, pages } = this
    await Promise.all([
      wire.send('Page.enable', {}, session),
      wire.send('Accessibility.enable', {}, session),
      wire.send('Network.enable', NOTHING_KEPT, session),
      wire.send('Target.setAutoAttach', ATTACH, session),
      wire.send(
        'Fetch.enable',
        { patterns: [{ urlPattern: '*', resourceType: 'Document', requestStage: 'Request' }] },
        session,
      ),
      this.errors?.begin(session),
      this.sized(session),
    ])
    const { frameTree } = await wire.send('Page.getFrameTree', {}, session)
    if (session !== this.session) return
    if (pages === this.pages) {
      this.mainFrame = frameTree.frame.id
      this.url = frameTree.frame.url
    }
    if (waiting) await wire.send('Runtime.runIfWaitingForDebugger', {}, session)
  }

  /** As the app is to be seen, on every line and in every tab. */
  async sized(session = this.session): Promise<void> {
    const size = this.deps.app?.size
    const whole = { ...size!, deviceScaleFactor: 1, mobile: false } as const
    if (size) await this.wire.send('Emulation.setDeviceMetricsOverride', whole, session)
  }

  private gone(reason: string): void {
    this.forget('')
    this.loading = false
    this.lost.abort(new BrowserError(reason))
    this.changed()
  }

  private forget(url: string): void {
    this.pages++
    this.url = url
    this.title = ''
    this.found.clear()
    this.secrets.clear()
  }

  /** The main page shows another document. */
  private arrived(url: string): void {
    const from = this.site
    const site = hostKeyOf(url)
    const allowed =
      site === null || this.allowed.delete(site) || (from !== null && coversSite(from, site))
    this.forget(allowed ? url : '')
    if (!allowed) {
      // It came without a request that could be held, as a page kept for "back" does. It isn't shown.
      this.noteLeads(site)
      this.go(BLANK)
    }
    this.changed()
  }

  /** A document is asked for. It is held until this answers. */
  private async held(request: EventParams<'Fetch.requestPaused'>, session: string): Promise<void> {
    const { requestId } = request
    const go = () => this.quietly('Fetch.continueRequest', { requestId }, session)
    if (request.frameId !== this.mainFrame) {
      this.requested(request.request.url)
      return go()
    }
    this.changed()
    const url = URL.parse(request.request.url)
    const to = hostKeyOf(request.request.url)
    let allowed = false
    if (url === null || to === null) {
      this.note('The page wanted to open something that isn’t a web page. It was stopped.')
    } else {
      url.hash = ''
      const opened = this.opening === url.href
      if (opened) {
        this.opening = null
        this.allowed.add(to)
      }
      // A further step of a chain of redirects may stay on the site the step before was allowed to go to.
      const further =
        request.redirectedRequestId !== undefined &&
        [...this.allowed].some((site) => coversSite(site, to))
      if (further) this.allowed.add(to)
      allowed = opened || further || (await this.mayLeave(to))
    }
    if (allowed) {
      this.requested(request.request.url)
      go()
    } else this.quietly('Fetch.failRequest', { requestId, errorReason: 'Aborted' }, session)
  }
}
