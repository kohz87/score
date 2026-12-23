import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { MadeUpNode, FakePage } from '../../../src/desks/browser/fake-pages.ts'
import { targetOf } from '../../../src/desks/browser/page-text.ts'
import type { Element } from '../../../src/desks/browser/types.ts'
import { click, expects, go, named, onPage, SITE, type } from './helpers.ts'

// R6-5a: between the reading, the card and the click a page can do anything. The element that was named is hit, or none.

const form = (): MadeUpNode[] => [
  { role: 'button', name: 'Send', box: [10, 10, 100, 30] },
  { role: 'button', name: 'Delete', box: [10, 60, 100, 30] },
  { role: 'textbox', name: 'To', box: [10, 110, 100, 30], attributes: { type: 'text' } },
  { role: 'textbox', name: 'Password', box: [10, 160, 100, 30], attributes: { type: 'password' } },
  { role: 'button', name: 'Far', box: [10, 3000, 100, 30] },
]

const byName = (page: FakePage, name: string) => page.children.find((node) => node.name === name)
const CHANGES: Record<string, (page: FakePage, name: string) => void> = {
  rename: (page, name) => void Object.assign(byName(page, name) ?? {}, { name: 'Buy now' }),
  'hidden character': (page, name) =>
    void Object.assign(byName(page, name) ?? {}, { name: `${name}\u200B` }),
  role: (page, name) => void Object.assign(byName(page, name) ?? {}, { role: 'link' }),
  remove: (page, name) => void (page.children = page.children.filter((one) => one.name !== name)),
  swap: (page, name) => {
    const [one, other] = [byName(page, name), page.children.find((node) => node.name !== name)]
    if (one && other) [one.box, other.box] = [other.box!, one.box!]
  },
  replace: (page, name) => {
    page.children = page.children.map((node) =>
      node.name === name ? { ...node, name: 'Buy now' } : node,
    )
  },
  cover: (page, name) => {
    const box = byName(page, name)?.box
    if (box) page.children.push({ role: 'generic', box: [...box], children: [] })
  },
  password: (page, name) =>
    void Object.assign(byName(page, name) ?? {}, { attributes: { type: 'password' } }),
}

const target = fc.constantFrom('Send', 'Delete', 'To', 'Far')
/** What an element of the made-up page is called now. */
const called = (node: MadeUpNode): string =>
  targetOf({
    name: node.name ?? '',
    kind:
      node.role === 'link'
        ? 'link'
        : node.role === 'button'
          ? 'button'
          : node.attributes?.['type'] === 'password'
            ? 'password'
            : 'field',
  })

test('whatever changes, and whenever: the element that was named, or none', async () => {
  let done = 0
  let refused = 0
  await fc.assert(
    fc.asyncProperty(
      target,
      fc.constantFrom(...Object.keys(CHANGES)),
      fc.nat(28),
      async (name, change, moment) => {
        const { browser, fake, reading } = await onPage(form())
        const element = named(reading, name)
        const wanted = expects(element)
        let messages = 0
        let changedAt = Infinity
        let looked = 0
        const alter = () => {
          CHANGES[change]!(fake.page, name)
          changedAt = messages
        }
        const hits: { called: string; late: boolean }[] = []
        fake.onMessage = (method, params) => {
          if (moment > 0 && messages === moment) alter()
          messages++
          // The last look starts when the pointer has arrived, and before the typing with the page's frames.
          if (params['type'] === 'mouseMoved') looked = messages
          if (method === 'Page.getFrameTree' && fake.did.some((one) => one.do === 'click'))
            looked = messages - 1
          if (params['type'] === 'mouseReleased' || method === 'Input.insertText') {
            const at = fake.did.length
            queueMicrotask(() => {
              const did = fake.did[at]
              if (did?.node) hits.push({ called: called(did.node), late: changedAt >= looked })
            })
          }
        }
        if (moment === 0) alter()
        const action = element.kind === 'field' ? type(element, 'hello') : click(element)
        const error = await browser.act(action, wanted, go()).then(
          () => null,
          (e: Error) => e,
        )
        if (error) refused++
        else done++
        for (const hit of hits) if (!hit.late) expect(hit.called).toBe(wanted.target)
        expect(byName(fake.page, 'Password')?.value).toBeUndefined()
      },
    ),
    { numRuns: 150 },
  )
  expect(done).toBeGreaterThan(10)
  expect(refused).toBeGreaterThan(10)
})

test('open counterexample: a change in the moment between the last look and the press isn’t seen', async () => {
  const { browser, fake, reading } = await onPage(form())
  fake.onMessage = (_, params) => {
    if (params['type'] === 'mousePressed') CHANGES['swap']!(fake.page, 'Send')
  }
  const send = named(reading, 'Send')
  await browser.act(click(send), expects(send), go())
  expect(fake.did[0]?.node?.name).toBe('Delete')
})

test('what the permission names must be what the action names, and the site too', async () => {
  const { browser, fake, reading } = await onPage(form())
  const send = named(reading, 'Send')
  const other = named(reading, 'Delete')
  for (const [action, expected] of [
    [click(send), expects(other)],
    [{ ...click(send), target: 'button “Delete”' }, expects(other)],
    [click(send), { ...expects(send), site: 'https://bank.example:443' }],
  ] as const)
    await expect(browser.act(action, expected, go())).rejects.toThrow('The page changed before')
  await browser.read(go())
  await expect(browser.act(click(send), expects(send), go())).rejects.toThrow(
    'The page has changed. Read it again.',
  )
  expect(fake.did).toEqual([])
})

const refuses = async (children: MadeUpNode[], name: string, reason: string | RegExp) => {
  const { browser, fake, reading } = await onPage(children)
  const element = named(reading, name)
  await expect(browser.act(click(element), expects(element), go())).rejects.toThrow(reason)
  expect(fake.did).toEqual([])
}

test('laid over, without a size, inside another thing to press: nothing is done', async () => {
  const box: [number, number, number, number] = [10, 10, 100, 30]
  await refuses(
    [
      { role: 'button', name: 'A', box },
      { role: 'generic', box: [0, 0, 500, 500] },
    ],
    'A',
    'Something else lies over',
  )
  await refuses([{ role: 'button', name: 'A', box: [10, 10, 0, 0] }], 'A', 'can’t be seen')
  await refuses(
    [{ role: 'link', name: 'A', box, children: [{ role: 'button', name: 'Buy', box }] }],
    'A',
    'Something else lies over',
  )
  await refuses(
    [
      { role: 'button', name: 'A', box },
      {
        role: 'Iframe',
        box,
        frame: { url: 'https://ads.example/', children: [], ownProcess: true },
      },
    ],
    'A',
    'Something else lies over',
  )
})

test('a picture inside a button is the button; one far down is scrolled to', async () => {
  const { browser, fake, reading } = await onPage([
    {
      role: 'button',
      name: 'A',
      box: [10, 5000, 90, 30],
      children: [{ role: 'image', box: [10, 5000, 90, 30] }],
    },
  ])
  const a = named(reading, 'A')
  const state = await browser.act(click(a), expects(a), go())
  expect(state).toMatchObject({ site: SITE, notes: [] })
  expect(fake.did.map((one) => one.do)).toEqual(['click'])
})

test('an element that keeps moving isn’t clicked; one that comes to rest is', async () => {
  for (const [moves, clicks] of [
    [3, 1],
    [1000, 0],
  ] as const) {
    const { browser, fake, reading } = await onPage([
      { role: 'button', name: 'A', box: [10, 10, 50, 20] },
    ])
    let left: number = moves
    fake.onMessage = (method) => {
      if (method === 'DOM.getContentQuads' && left-- > 0) fake.page.children[0]!.box![0] += 5
    }
    const a = named(reading, 'A')
    const error = await browser.act(click(a), expects(a), go()).then(
      () => '',
      (e: Error) => e.message,
    )
    expect(error).toMatch(clicks ? /^$/ : /keeps moving|lies over/)
    expect(fake.did).toHaveLength(clicks)
  }
})

test('typing: as given, in place of what is there; Enter only while the field has the focus', async () => {
  const { browser, fake, reading } = await onPage([
    {
      role: 'textbox',
      name: 'To',
      value: 'a',
      attributes: { type: 'text' },
      does: { say: 'sent' },
    },
  ])
  const to = named(reading, 'To')
  const state = await browser.act(type(to, ' “b”\n{c}', true), expects(to), go())
  expect(fake.page.children[0]!.value).toBe(' “b”\n{c}')
  expect(state.notes).toEqual(['The page showed a message: “sent”. It was answered with “no”.'])
  expect(fake.answered).toEqual([{ message: 'sent', accept: false }])
})

test('a page that takes the focus away gets no text and no Enter', async () => {
  for (const when of ['a', 'Input.insertText']) {
    const { browser, fake, reading } = await onPage(form())
    const to = named(reading, 'To')
    fake.onMessage = (method, params) => {
      // The focus follows a click of the page's own.
      if (method === when || (params['key'] === when && params['type'] === 'keyUp'))
        queueMicrotask(() => fake.focus(byName(fake.page, 'Password')!))
    }
    await expect(browser.act(type(to, 'hello', true), expects(to), go())).rejects.toThrow(
      when === 'a'
        ? 'The field was clicked, but nothing was typed'
        : 'The text was typed, but Enter wasn’t pressed',
    )
    expect(byName(fake.page, 'Password')!.value).toBeUndefined()
    expect(fake.did.some((one) => one.text === 'Enter')).toBe(false)
  }
})

test('R6-5c: nothing is typed into a password field, not by a key either', async () => {
  const { browser, fake, reading } = await onPage(form())
  const password = named(reading, 'Password')
  await expect(browser.act(type(password, 'x'), expects(password), go())).rejects.toThrow(
    'Only a person can type a password',
  )
  await browser.act(click(password), expects(password), go())
  for (const key of ['Space', 'Backspace', 'Delete'] as const)
    await expect(browser.act({ do: 'key', key }, { site: SITE, target: '' }, go())).rejects.toThrow(
      'Only a person',
    )
  await browser.act({ do: 'key', key: 'Tab' }, { site: SITE, target: '' }, go())
  expect(fake.did.map((one) => one.text)).toEqual([undefined, 'Tab'])
})

test('a key goes to a page of the site it was allowed for, and to nothing unknown', async () => {
  const { browser, fake } = await onPage(form())
  await expect(
    browser.act({ do: 'key', key: 'Tab' }, { site: 'https://other.example:443', target: '' }, go()),
  ).rejects.toThrow('The page changed')
  // The focus is in a part of the page that comes from another site.
  fake.focus({ role: 'textbox' })
  await expect(
    browser.act({ do: 'key', key: 'Enter' }, { site: SITE, target: '' }, go()),
  ).rejects.toThrow('Nobody can say')
  expect(fake.did).toEqual([])
})

test('the name on the card can’t end its quotes', () => {
  fc.assert(
    fc.property(fc.string({ unit: 'binary' }), (name) => {
      const said = targetOf({ kind: 'button', name } as Element)
      if (name) expect(said.slice('button “'.length, -1)).not.toMatch(/[“”"]/)
    }),
  )
  expect(targetOf({ kind: 'link', name: '' })).toBe('link without a name')
})
