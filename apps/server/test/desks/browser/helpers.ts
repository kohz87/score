import { afterEach } from 'vitest'
import { createFakeBrowser } from '../../../src/desks/browser/fake-browser.ts'
import type { FakeBrowser } from '../../../src/desks/browser/fake-browser.ts'
import type { MadeUpNode, FakePage, FakeWeb } from '../../../src/desks/browser/fake-pages.ts'
import { createBrowser } from '../../../src/desks/browser/page.ts'
import { targetOf } from '../../../src/desks/browser/page-text.ts'
import type { Browser, Element, PageReading } from '../../../src/desks/browser/types.ts'
import { createWire } from '../../../src/desks/browser/wire.ts'
import type { Wire } from '../../../src/desks/browser/wire.ts'

export const SHORT = { leaveMs: 25, loadMs: 60, quietMs: 4, allMs: 90, stillMs: 1 }
export const SITE = 'https://page.example:443'
export const URL_ = 'https://page.example/'

export interface Desk {
  fake: FakeBrowser
  browser: Browser
  wire: Wire
  asked: [string, string][]
  closed: () => number
}

const wires: Wire[] = []
afterEach(() => {
  for (const wire of wires.splice(0)) wire.close()
})

export function desk(
  web?: FakeWeb,
  onLeave: (from: string, to: string) => Promise<boolean> | boolean = () => false,
  waits = SHORT,
): Desk {
  const fake = createFakeBrowser(web)
  const wire = createWire(fake.socket)
  wires.push(wire)
  const asked: [string, string][] = []
  let closed = 0
  const browser = createBrowser(wire, {
    onLeave: async (from, to) => {
      asked.push([from, to])
      return onLeave(from, to)
    },
    onClosed: () => void closed++,
    waits,
  })
  return { fake, browser, wire, asked, closed: () => closed }
}

export const web = (children: MadeUpNode[], more: Partial<FakePage> = {}): FakeWeb => ({
  pages: { [URL_]: () => ({ title: 'Page', children, ...more }) },
})

export const go = () => new AbortController().signal

/** A desk on a page of these nodes, read once. */
export async function onPage(
  children: MadeUpNode[],
  more: Partial<FakePage> = {},
): Promise<Desk & { reading: PageReading }> {
  const made = desk(web(children, more))
  await made.browser.open(URL_, go())
  return { ...made, reading: await made.browser.read(go()) }
}

export function named(reading: PageReading, name: string): Element {
  const element = reading.elements.find((one) => one.name === name)
  if (!element) throw new Error(`no element ${name}`)
  return element
}
export const expects = (element: Element, site = SITE) => ({ site, target: targetOf(element) })
export const click = (element: Element) =>
  ({ do: 'click', ref: element.ref, target: targetOf(element) }) as const
export const type = (element: Element, text: string, enter = false) =>
  ({
    do: 'type',
    ...{ ref: element.ref, target: targetOf(element), text, enter },
    replaces: element.value !== undefined,
  }) as const
