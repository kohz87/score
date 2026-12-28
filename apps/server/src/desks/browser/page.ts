import { setTimeout as sleep } from 'node:timers/promises'
import { hostKeyOf } from '../../runtimes/score/tools/host-key.ts'
import { Hands } from './act.ts'
import { siteName } from './page-text.ts'
import { TargetInfoSchema } from './protocol.ts'
import type { Method, Params, Reply } from './protocol.ts'
import {
  axNode,
  describe,
  framesOf,
  identityOf,
  isSecretField,
  kindOf,
  READ_LIMITS,
  readTree,
  valueOf,
} from './read-page.ts'
import type { AxNode, PageFrame } from './read-page.ts'
import { Tab } from './tab.ts'
import type { Found } from './tab.ts'
import { BrowserError, PICTURE_BYTES } from './types.ts'
import type { Browser, BrowserDeps, PageReading, PageState } from './types.ts'
import { WireError } from './wire.ts'
import type { Wire } from './wire.ts'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const TOLD_FRAMES = 5
const SCROLL_MAX = 10_000
/** Between two looks for a text. */
const LOOK_AGAIN_MS = 250
const PICTURE_FIELDS = 100
const HAS_PASSWORD = 'There is a password on this page, so no picture of it is taken.'
const TOO_FULL = 'This page has too many filled fields to be sure that none is a password.'
const MOVING = 'The page keeps changing. Try again in a moment.'

/** A desk's browser with its one tab. One action at a time; the others wait for their turn. */
export function createBrowser(wire: Wire, deps: BrowserDeps): Browser {
  const tab = new Tab(wire, deps)
  let turn: Promise<void> = Promise.resolve()
  let lastRef = 0

  /** Runs one action in its turn. Errors are sentences for the agent, or the signal's reason. */
  async function run<T>(signal: AbortSignal, work: () => Promise<T>, opens = false): Promise<T> {
    signal.throwIfAborted()
    const before = turn
    let done!: () => void
    turn = Promise.all([before, new Promise<void>((resolve) => (done = resolve))]).then(() => {})
    try {
      await orStopped(before, signal)
      await tab.ready(signal, opens)
      tab.begin()
      return await work()
    } catch (error) {
      signal.throwIfAborted()
      if (!(error instanceof WireError)) throw error
      if (error.problem === 'closed') throw new BrowserError('The browser has closed.')
      throw new BrowserError(
        error.problem === 'timeout'
          ? 'The browser didn’t answer. The page may be stuck: open it again.'
          : 'The browser couldn’t do this. Read the page again.',
      )
    } finally {
      done()
    }
  }

  /** Waits for what the action set off, then says where the page is. */
  async function finish(signal: AbortSignal, taken?: Promise<unknown>): Promise<PageState> {
    const { pages } = tab
    let refused = false
    taken?.catch(() => (refused = true))
    await tab.settle(signal)
    // A page that has gone can't confirm the click that sent it away.
    if (refused && pages === tab.pages)
      throw new BrowserError(
        'The browser didn’t confirm this. Read the page to see whether it was done.',
      )
    return tab.report(signal)
  }

  async function read(signal: AbortSignal): Promise<PageReading | null> {
    const { pages, site } = tab
    const ask = <M extends Method>(method: M, params: Params<M>): Promise<Reply<M>> =>
      tab.ask(method, params, signal)
    tab.found.clear()
    if (site === null)
      return { state: await tab.report(signal), text: '', elements: [], more: false }

    const frames = framesOf((await ask('Page.getFrameTree', {})).frameTree)
    if (frames[0]?.site !== site) return null
    const own = frames.filter((frame) => frame.site === site)
    let more = own.length > READ_LIMITS.frames
    const texts: string[] = []
    const seen: { frame: PageFrame; node: AxNode; nodeId: number }[] = []
    let textBytes = READ_LIMITS.textBytes
    for (const frame of own.slice(0, READ_LIMITS.frames)) {
      const { nodes } = await ask('Accessibility.getFullAXTree', { frameId: frame.id }).catch(
        (error: unknown) => {
          // A frame can go while the page is read; the page itself can't.
          if (frame === frames[0] || !(error instanceof WireError) || error.problem !== 'refused')
            throw error
          return { nodes: [] }
        },
      )
      const elements = READ_LIMITS.elements - seen.length
      const part = readTree(nodes, { ...READ_LIMITS, elements, textBytes })
      more ||= part.more
      if (part.text) texts.push(part.text)
      textBytes = Math.max(0, textBytes - Buffer.byteLength(part.text) - 1)
      for (const node of part.found) seen.push({ frame, node, nodeId: node.backendDOMNodeId! })
    }

    const fields = seen.filter(({ node }) => kindOf(node) === 'field')
    for (let i = 0; i < fields.length; i += 50)
      await Promise.all(
        fields.slice(i, i + 50).map(async ({ nodeId }) => {
          const said = await ask('DOM.describeNode', { backendNodeId: nodeId, depth: 0 }).catch(
            (error: unknown) => {
              if (error instanceof WireError && error.problem !== 'closed') return null
              throw error
            },
          )
          if (isSecretField(said?.node.attributes)) tab.secrets.add(nodeId)
        }),
      )
    const foreign = await foreignSites(frames, site, signal)
    if (pages !== tab.pages) return null

    const found: Found[] = []
    for (const { frame, node, nodeId } of seen) {
      const said = describe(node, tab.secrets.has(nodeId))
      if (!said) continue
      const element = { ref: `e${++lastRef}`, ...said }
      found.push({ element, nodeId, identity: identityOf(node), frame })
    }
    for (const name of foreign.slice(0, TOLD_FRAMES))
      tab.note(`A part of this page comes from ${name} and isn’t shown.`)
    if (foreign.length > TOLD_FRAMES)
      tab.note(`${foreign.length - TOLD_FRAMES} more parts from other sites aren’t shown.`)
    const state = await tab.report(signal)
    if (pages !== tab.pages) return null
    for (const one of found) tab.found.set(one.element.ref, one)
    return { state, text: texts.join('\n'), elements: found.map((one) => one.element), more }
  }

  /** A page can show the text of a password, so no picture is taken of one that holds something. */
  async function noPassword(signal: AbortSignal): Promise<void> {
    if (tab.app) return
    const { frameTree } = await tab.ask('Page.getFrameTree', {}, signal)
    const filled: number[] = []
    for (const { id } of framesOf(frameTree)) {
      const tree = await orGone(tab.ask('Accessibility.getFullAXTree', { frameId: id }, signal))
      for (const raw of tree?.nodes ?? []) {
        const node = axNode(raw)
        if (node?.backendDOMNodeId === undefined || kindOf(node) !== 'field') continue
        if (valueOf(node) !== '') filled.push(node.backendDOMNodeId)
      }
    }
    if (filled.length > PICTURE_FIELDS) throw new BrowserError(TOO_FULL)
    const secret = await Promise.all(
      filled.map(async (nodeId) => {
        if (tab.secrets.has(nodeId)) return true
        const field = { backendNodeId: nodeId, depth: 0 }
        const said = await orGone(tab.ask('DOM.describeNode', field, signal))
        return isSecretField(said?.node.attributes)
      }),
    )
    if (secret.includes(true)) throw new BrowserError(HAS_PASSWORD)
  }

  /** Null when the browser says no: a frame or an element can go while the page is read. */
  const orGone = <T>(asked: Promise<T>): Promise<T | null> =>
    asked.catch((error: unknown) => {
      if (error instanceof WireError && error.problem === 'refused') return null
      throw error
    })

  /** Whose frames are left out: those in this page's process, and those that have one of their own. */
  async function foreignSites(frames: PageFrame[], site: string, signal: AbortSignal) {
    const names = new Set<string>()
    for (const frame of frames) if (frame.site !== site) names.add(siteName(frame.site ?? ''))
    const { targetInfos } = await tab.ask('Target.getTargets', {}, signal)
    for (const raw of targetInfos) {
      const target = TargetInfoSchema.safeParse(raw)
      if (!target.success || target.data.type !== 'iframe') continue
      names.add(siteName(hostKeyOf(target.data.url) ?? ''))
    }
    return [...names]
  }

  async function picture(scale: number, signal: AbortSignal): Promise<Buffer> {
    const { cssLayoutViewport: view } = await tab.ask('Page.getLayoutMetrics', {}, signal)
    const { pageX: x, pageY: y, clientWidth: width, clientHeight: height } = view
    const clip = scale === 1 ? {} : { clip: { x, y, width, height, scale } }
    const { data } = await tab.ask('Page.captureScreenshot', { format: 'png', ...clip }, signal)
    const png = Buffer.from(data, 'base64')
    if (!png.subarray(0, PNG.length).equals(PNG))
      throw new BrowserError('The browser gave no picture.')
    return png
  }

  /** Twice, because a page may just be arriving. */
  async function steady<T>(work: () => Promise<T | null>): Promise<T> {
    const result = (await work()) ?? (await work())
    if (result === null) throw new BrowserError(MOVING)
    return result
  }

  return {
    state: () => tab.state(),

    open: (url, signal) =>
      run(
        signal,
        async () => {
          if (hostKeyOf(url) === null)
            throw new BrowserError('This isn’t the address of a web page.')
          tab.open(new URL(url).href)
          return finish(signal)
        },
        true,
      ),

    read: (signal) => run(signal, () => steady(() => read(signal))),
    forget: () => tab.drop(),

    look: (signal) =>
      run(signal, () =>
        steady(async () => {
          const { pages } = tab
          if (tab.site === null) throw new BrowserError('There is no page to look at.')
          await noPassword(signal)
          let png = await picture(1, signal)
          const half = deps.app !== undefined && png.length > PICTURE_BYTES
          if (half) png = await picture(0.5, signal)
          // One that was filled in just before the picture is in it.
          await noPassword(signal)
          const state = await tab.report(signal)
          return pages === tab.pages ? { state, png, ...(half && { half }) } : null
        }),
      ),

    act: (action, expected, signal) =>
      run(signal, async () => {
        const { taken } = await new Hands(tab, signal).act(action, expected)
        return finish(signal, taken)
      }),

    back: (signal) =>
      run(signal, async () => {
        const { currentIndex, entries } = await tab.ask('Page.getNavigationHistory', {}, signal)
        const entry = entries[currentIndex - 1]
        const to = hostKeyOf(entry?.url ?? '')
        if (!entry || to === null) throw new BrowserError('There is no page before this one.')
        // Asked here as well: a page kept in memory comes back without a request.
        if (!(await tab.mayLeave(to))) return tab.report(signal)
        signal.throwIfAborted()
        return finish(signal, tab.ask('Page.navigateToHistoryEntry', { entryId: entry.id }, signal))
      }),

    scroll: (by, signal) =>
      run(signal, async () => {
        const { cssLayoutViewport: view } = await tab.ask('Page.getLayoutMetrics', {}, signal)
        const deltaY = Math.max(-SCROLL_MAX, Math.min(SCROLL_MAX, Number.isFinite(by) ? by : 0))
        const at = { x: view.clientWidth / 2, y: view.clientHeight / 2 }
        const wheel = { type: 'mouseWheel', ...at, deltaX: 0, deltaY } as const
        return finish(signal, tab.ask('Input.dispatchMouseEvent', wheel, signal))
      }),

    size: (size, signal) =>
      run(signal, async () => {
        if (!deps.app) throw new BrowserError('This screen has one size.')
        deps.app.size = size
        await tab.sized()
        return finish(signal)
      }),

    wait: ({ ms, text }, signal) =>
      run(signal, async () => {
        const until = performance.now() + ms
        for (;;) {
          const seen = text === null ? null : await read(signal)
          const found =
            seen !== null &&
            (seen.text.includes(text!) || seen.elements.some(({ name }) => name.includes(text!)))
          const left = until - performance.now()
          if (found || left <= 0) {
            const state = seen?.state ?? (await tab.report(signal))
            return { state, found: text === null ? null : found }
          }
          await sleep(text === null ? left : Math.min(left, LOOK_AGAIN_MS), undefined, { signal })
        }
      }),

    errors: () => tab.errors?.take() ?? [],
  }
}

/** The work's result, or the signal's reason as soon as it stops. */
async function orStopped<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  let stop: () => void = () => {}
  const stopped = new Promise<never>((_, reject) => {
    stop = () => reject(signal.reason as Error)
    signal.addEventListener('abort', stop, { once: true })
  })
  try {
    return await Promise.race([work, stopped])
  } finally {
    signal.removeEventListener('abort', stop)
  }
}
