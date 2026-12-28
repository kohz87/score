import { setTimeout as sleep } from 'node:timers/promises'
import type { BrowserKey } from '../../runtimes/score/tools/types.ts'
import { targetOf } from './page-text.ts'
import type { Method, Params, Reply } from './protocol.ts'
import {
  axNode,
  framesOf,
  identityOf,
  isFocused,
  isPageRoot,
  isSecretField,
  kindOf,
  roleOf,
  valueOf,
} from './read-page.ts'
import type { AxNode } from './read-page.ts'
import type { Found, Tab } from './tab.ts'
import { BrowserError } from './types.ts'
import type { ClickOrTypeOrKey, Expected } from './types.ts'
import { WireError } from './wire.ts'

// Clicks, typing and keys. What the person allowed is an element with a name on a site; right before the real pointer or
// key events, it is read again and must be that element still (R6-5a).

const CHANGED = 'The page changed before this could be done. Read it again.'
const PASSWORD = 'Only a person can type a password. Ask them to take over this screen.'
const TRIES = 5

interface Key {
  code: string
  number: number
  text?: string
  /** It can press, change or erase what has the focus; the others only move. */
  touches?: true
}
const KEYS: Record<BrowserKey, Key> = {
  Enter: { code: 'Enter', number: 13, text: '\r', touches: true },
  Tab: { code: 'Tab', number: 9 },
  Escape: { code: 'Escape', number: 27 },
  Backspace: { code: 'Backspace', number: 8, touches: true },
  Delete: { code: 'Delete', number: 46, touches: true },
  ArrowUp: { code: 'ArrowUp', number: 38, touches: true },
  ArrowDown: { code: 'ArrowDown', number: 40, touches: true },
  ArrowLeft: { code: 'ArrowLeft', number: 37, touches: true },
  ArrowRight: { code: 'ArrowRight', number: 39, touches: true },
  Home: { code: 'Home', number: 36 },
  End: { code: 'End', number: 35 },
  PageUp: { code: 'PageUp', number: 33 },
  PageDown: { code: 'PageDown', number: 34 },
  Space: { code: 'Space', number: 32, text: ' ', touches: true },
}
/** They change what is in a field. */
const WRITES: ReadonlySet<BrowserKey> = new Set(['Space', 'Backspace', 'Delete'])

type Point = { x: number; y: number; scrollX: number; scrollY: number }

export class Hands {
  constructor(
    private readonly tab: Tab,
    private readonly signal: AbortSignal,
  ) {}

  /** Resolves when the events are sent. The promise inside tells whether the browser took them. */
  async act(action: ClickOrTypeOrKey, expected: Expected): Promise<{ taken: Promise<unknown> }> {
    if (this.tab.site !== expected.site) throw new BrowserError(CHANGED)
    if (action.do === 'key') return this.key(action.key, expected.site)
    const found = this.tab.found.get(action.ref)
    if (!found) throw new BrowserError('The page has changed. Read it again.')
    if (action.target !== expected.target || targetOf(found.element) !== expected.target)
      throw new BrowserError(CHANGED)
    if (action.do === 'click') return this.click(found, expected)
    if (found.element.kind === 'password' && !this.tab.app) throw new BrowserError(PASSWORD)
    if (!['field', 'password'].includes(found.element.kind))
      throw new BrowserError('Nothing can be typed into this.')
    return this.type(found, expected, action.text, action.enter)
  }

  private ask<M extends Method>(method: M, params: Params<M>): Promise<Reply<M>> {
    return this.tab.ask(method, params, this.signal)
  }

  private async type(found: Found, expected: Expected, text: string, enter: boolean) {
    const clicked = await this.click(found, expected)
    await clicked.taken
    // What is there is marked, so that the text takes its place.
    const all = { key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2 } as const
    await this.together([
      this.ask('Input.dispatchKeyEvent', { ...all, type: 'rawKeyDown', commands: ['selectAll'] }),
      this.ask('Input.dispatchKeyEvent', { ...all, type: 'keyUp' }),
    ])
    const before = 'The field was clicked, but nothing was typed'
    const node = await this.focused(found, expected, before)
    // The card said that nothing would be replaced. In an app that is worked on there is no card.
    if (!this.tab.app && !found.element.value && valueOf(node) !== '')
      throw new BrowserError(`${before}: it isn’t empty any more. Read the page again.`)
    const typed = this.ask('Input.insertText', { text })
    typed.catch(() => {})
    if (!enter) return { taken: typed }
    await typed
    // Enter presses what has the focus: after the typing that may be another element.
    const after = 'The text was typed, but Enter wasn’t pressed'
    const now = await this.focused(found, expected, after)
    // A page can keep what was there, or change the text. A person allowed only this one to be sent.
    if (found.element.kind === 'field' && bare(valueOf(now)) !== bare(text))
      throw new BrowserError(`${after}: the field holds something else now. Read the page again.`)
    return { taken: this.press('Enter') }
  }

  private async focused(found: Found, expected: Expected, sofar: string): Promise<AxNode> {
    const node = await this.same(found, expected).catch((error: unknown) => {
      throw error instanceof BrowserError && error.message === CHANGED
        ? new BrowserError(`${sofar}: the page changed. Read it again.`)
        : error
    })
    if (!isFocused(node))
      throw new BrowserError(`${sofar}: the field doesn’t have the focus. Read the page again.`)
    return node
  }

  private async click(found: Found, expected: Expected) {
    const { nodeId } = found
    await this.same(found, expected)
    await this.optional('DOM.scrollIntoViewIfNeeded', { backendNodeId: nodeId })
    for (let i = 0; i < TRIES; i++) {
      if (i) await sleep(this.tab.waits.stillMs, undefined, { signal: this.signal })
      const point = await this.pointOf(nodeId)
      // The pointer arrives first: a page may move or cover things when it does.
      await this.ask('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y })
      // Everything is looked at in one go, and the press follows: what a page can change in between is that one moment.
      const { x, y } = point
      const { pages } = this.tab
      const [again, clear] = await Promise.all([
        this.pointOf(nodeId),
        this.uncovered(nodeId, x + point.scrollX, y + point.scrollY),
        this.same(found, expected),
      ])
      if (pages !== this.tab.pages || this.tab.site !== expected.site)
        throw new BrowserError(CHANGED)
      if (Math.abs(x - again.x) > 1 || Math.abs(y - again.y) > 1) continue
      if (!clear)
        throw new BrowserError('Something else lies over this element, so nothing was done.')
      const at = { x, y, button: 'left', clickCount: 1 } as const
      return {
        // Sent together: a stop between them would leave the button held down.
        taken: this.together([
          this.ask('Input.dispatchMouseEvent', { ...at, type: 'mousePressed', buttons: 1 }),
          this.ask('Input.dispatchMouseEvent', { ...at, type: 'mouseReleased', buttons: 0 }),
        ]),
      }
    }
    throw new BrowserError('This element keeps moving. Read the page again.')
  }

  /** The element is still the one that was read, on the same page, and is called what the person was told. */
  private async same(found: Found, expected: Expected): Promise<AxNode> {
    const isField = ['field', 'password'].includes(found.element.kind)
    const [{ frameTree }, nodes, secret] = await Promise.all([
      this.ask('Page.getFrameTree', {}),
      this.withParents(found.nodeId),
      isField && this.isSecret(found.nodeId),
    ])
    const frames = framesOf(frameTree)
    const frame = frames.find(({ id }) => id === found.frame.id)
    if (frames[0]?.site !== expected.site || frame?.site !== expected.site)
      throw new BrowserError(CHANGED)
    if (frame.loaderId !== found.frame.loaderId) throw new BrowserError(CHANGED)
    const node = nodes.find((one) => one.backendDOMNodeId === found.nodeId)
    if (!node || identityOf(node) !== found.identity) throw new BrowserError(CHANGED)
    const kind = kindOf(node)
    const now = kind === 'field' && secret ? 'password' : kind
    if (now !== found.element.kind) throw new BrowserError(CHANGED)
    return node
  }

  private async withParents(backendNodeId: number): Promise<AxNode[]> {
    const read = await this.optional('Accessibility.getAXNodeAndAncestors', { backendNodeId })
    return (read?.nodes ?? []).map(axNode).filter((node) => node !== null)
  }

  private async isSecret(backendNodeId: number): Promise<boolean> {
    if (this.tab.secrets.has(backendNodeId)) return true
    const read = await this.optional('DOM.describeNode', { backendNodeId, depth: 0 })
    return isSecretField(read?.node.attributes)
  }

  /** The middle of the first visible part of the element. */
  private async pointOf(backendNodeId: number): Promise<Point> {
    const quads = (await this.optional('DOM.getContentQuads', { backendNodeId }))?.quads ?? []
    const { cssLayoutViewport: view } = await this.ask('Page.getLayoutMetrics', {})
    for (const q of quads) {
      const x = (q[0]! + q[2]! + q[4]! + q[6]!) / 4
      const y = (q[1]! + q[3]! + q[5]! + q[7]!) / 4
      let area = 0
      for (let i = 0; i < 8; i += 2) area += q[i]! * q[(i + 3) % 8]! - q[(i + 2) % 8]! * q[i + 1]!
      if (Math.abs(area) / 2 < 1) continue
      if (x < 0 || y < 0 || x >= view.clientWidth || y >= view.clientHeight) continue
      return { x, y, scrollX: view.pageX, scrollY: view.pageY }
    }
    throw new BrowserError('This element can’t be seen on the page, so nothing was done.')
  }

  /** What the pointer would hit is the element, or lies inside it and isn't a thing to press of its own. */
  private async uncovered(nodeId: number, x: number, y: number): Promise<boolean> {
    const hit = await this.optional('DOM.getNodeForLocation', {
      x: Math.round(x),
      y: Math.round(y),
    })
    if (hit?.backendNodeId === nodeId) return true
    if (hit)
      for (const node of await this.withParents(hit.backendNodeId)) {
        if (node.backendDOMNodeId === nodeId) return true
        if (kindOf(node)) return false
      }
    return false
  }

  private async key(key: BrowserKey, site: string) {
    const { frameTree } = await this.ask('Page.getFrameTree', {})
    const frames = framesOf(frameTree)
    if (frames[0]?.site !== site) throw new BrowserError(CHANGED)
    if (KEYS[key].touches) {
      const own = frames.filter((frame) => frame.site === site)
      let known = false
      for (const frame of own) {
        const tree = await this.optional('Accessibility.getFullAXTree', { frameId: frame.id })
        for (const raw of tree?.nodes ?? []) {
          if (!mayBeFocused(raw)) continue
          const node = axNode(raw)
          if (!node || !isFocused(node) || isFrame(node)) continue
          if (isPageRoot(node)) known ||= frame === own[0]
          else known = true
          if (this.tab.app || !WRITES.has(key) || node.backendDOMNodeId === undefined) continue
          if (kindOf(node) === 'field' && (await this.isSecret(node.backendDOMNodeId)))
            throw new BrowserError(PASSWORD)
        }
      }
      if (!known)
        throw new BrowserError('Nobody can say what this key would reach. Click an element first.')
      // Reading the frames takes a while: once more, right before the press.
      const now = framesOf((await this.ask('Page.getFrameTree', {})).frameTree)[0]
      if (now?.site !== site || now.loaderId !== frames[0].loaderId) throw new BrowserError(CHANGED)
    }
    return { taken: this.press(key) }
  }

  private press(name: BrowserKey): Promise<unknown> {
    const { code, number, text } = KEYS[name]
    const key = { key: name === 'Space' ? ' ' : name, code, windowsVirtualKeyCode: number }
    return this.together([
      this.ask('Input.dispatchKeyEvent', {
        ...key,
        type: text === undefined ? 'rawKeyDown' : 'keyDown',
        ...(text === undefined ? {} : { text }),
      }),
      this.ask('Input.dispatchKeyEvent', { ...key, type: 'keyUp' }),
    ])
  }

  private together(sent: Promise<unknown>[]): Promise<unknown> {
    const all = Promise.all(sent)
    all.catch(() => {})
    return all
  }

  /** Null when the browser says no: the element has gone, or has no place on the page. */
  private async optional<M extends Method>(method: M, params: Params<M>): Promise<Reply<M> | null> {
    try {
      return await this.ask(method, params)
    } catch (error) {
      if (error instanceof WireError && error.problem === 'refused') return null
      throw error
    }
  }
}

const bare = (text: string): string => text.replace(/\s/g, '')

const mayBeFocused = (raw: unknown): boolean => {
  const properties = (raw as { properties?: unknown } | null)?.properties
  return (
    Array.isArray(properties) &&
    properties.some((entry) => (entry as { name?: unknown } | null)?.name === 'focused')
  )
}
const isFrame = (node: AxNode): boolean => roleOf(node).startsWith('Iframe')
