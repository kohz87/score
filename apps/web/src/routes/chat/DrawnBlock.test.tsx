import type { AgentSummary, Message } from '@score/contract'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { useEffect, useState, type ReactNode } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { button, serve } from '../../bold/providers/providers-test-utils.tsx'
import { agents, makeMessage, renderInRoom } from '../../bold/room/room-test-utils.tsx'
import { codeFolds } from './code-fold.ts'
import type { Diagram } from './diagrams.ts'
import { MessageItem } from './MessageItem.tsx'
import { playFrame } from './played-frame.ts'

// Decision 284: what a reply holds as a whole page, drawing or diagram is drawn at once, in a space that stays as it is.

const { ask, Wrong } = vi.hoisted(() => ({
  ask: vi.fn<(text: string, dark: boolean) => Promise<unknown>>(),
  Wrong: class extends Error {
    readonly why: string
    constructor(why: string) {
      super(why)
      this.why = why
    }
  },
}))
vi.mock('./diagrams.ts', async (original) => ({
  ...(await original<typeof import('./diagrams.ts')>()),
  DiagramError: Wrong,
  diagramQuery: (text: string, dark: boolean) => ({
    ...{ queryKey: ['diagram', dark, text], queryFn: () => ask(text, dark), retry: false },
  }),
}))
beforeEach(() => void ask.mockReset())
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const PAGE = '<!doctype html><title>Costs</title><h1>Costs</h1>'
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><title>Shares</title><script>x</script></svg>'
const ORDER = '---\ntitle: How an order goes\n---\nflowchart LR\n  A --> B'
const DRAWN: Diagram = { svg: '<svg xmlns="http://www.w3.org/2000/svg"/>', width: 400, height: 90 }
const fence = (language: string, code: string) => `\`\`\`${language}\n${code}\n\`\`\``
const people: AgentSummary[] = agents.map((agent) => ({ ...agent, engine: 'score' }))
let last = 0
const reply = (text: string, over: Partial<Message> = {}) => (
  <MessageItem
    message={makeMessage({
      ...{ id: `drawn-${++last}`, author: { kind: 'agent', agentId: 'builder', name: 'builder' } },
      ...{ parts: [{ kind: 'text', text }], ...over },
    })}
    agents={people}
  />
)
/** The same place in the chat, with what comes next in it. */
let next: (ui: ReactNode) => void
function Live({ first }: { first: ReactNode }) {
  const [ui, set] = useState(first)
  useEffect(() => void (next = set), [])
  return ui
}
const frame = () => waitFor(() => expect(document.querySelector('iframe')).not.toBeNull()).then(() => document.querySelector('iframe')!) // prettier-ignore
const page = (code = PAGE) => serve({ [`GET messages/drawn-${last + 1}/blocks/1`]: () => Response.json({ ...{ messageId: `drawn-${last}`, block: 1, agentId: 'builder', kind: 'page' }, title: 'Costs', code }) }) // prettier-ignore
const asked = (sent: readonly { path: string }[]) =>
  sent.filter(({ path }) => /blocks|diagram/.test(path))
const block = () => document.querySelector<HTMLElement>('.chat-drawn')!
const shows = () => block().querySelector<HTMLElement>('.chat-drawn-view')!.dataset.shows
const head = () => block().querySelector('.chat-code-label')!.textContent

test('a whole page runs without a press, in closed walls; Code and Drawing change what is in its space', async () => {
  page()
  renderInRoom(reply(fence('html', PAGE)))
  const inside = await frame()
  expect(inside.title).toBe('Page by builder · Costs')
  expect(inside.getAttribute('src')).toBe(
    `/api/messages/drawn-${last}/blocks/1?view=page&scripts=1`,
  )
  expect(inside.getAttribute('sandbox')).toBe('allow-scripts')
  expect(inside.hasAttribute('srcdoc')).toBe(false)
  expect([head(), block().dataset.kind, shows()]).toEqual([
    'Page by builder · Costs',
    'page',
    'page',
  ])
  const space = block().querySelector('.chat-drawn-space')
  fireEvent.click(button('Code'))
  expect(block().querySelector('iframe')).toBeNull()
  expect([block().querySelector('pre')!.textContent, shows()]).toEqual([PAGE, 'code'])
  fireEvent.click(button('Drawing'))
  await frame()
  expect(block().querySelector('.chat-drawn-space')).toBe(space)
})

/** The closed frame of a picture, and what it was given. */
async function drawn(name: string) {
  const picture = await screen.findByRole('img', { name })
  const inside = picture.querySelector('iframe')!
  expect(inside.getAttribute('src')).toBe('/api/drawing-frame')
  return playFrame(inside, { now: true })
}

test('a whole SVG is painted in a closed frame of its own, and asks nobody', async () => {
  const { sent } = serve({})
  renderInRoom(reply(fence('svg', SVG)))
  const { hello, says } = await drawn('Drawing by builder · Shares')
  // Never in Score's own page, where a heavy one would stop all of Score.
  expect([hello, document.querySelector('img')]).toEqual([SVG, null])
  expect([head(), asked(sent)]).toEqual(['Drawing by builder · Shares', []])
  // One that the browser can't read falls back to its code.
  says('broken')
  expect(screen.getByText('This drawing has a mistake, so here is its code.')).toBeTruthy()
  expect(block().querySelector('pre')!.textContent).toBe(SVG)
})

test('a diagram is made by Mermaid and painted in a closed frame, whole in its width; its space can be reached by key', async () => {
  serve({})
  ask.mockResolvedValue(DRAWN)
  renderInRoom(reply(fence('mermaid', ORDER)))
  expect((await drawn('Diagram by builder · How an order goes')).hello).toBe(DRAWN.svg)
  expect(
    screen
      .getByRole('img', { name: 'Diagram by builder · How an order goes' })
      .getAttribute('style'),
  ).toBe('width: min(100%, 400px); aspect-ratio: 400 / 90;')
  expect(ask.mock.calls).toEqual([[ORDER, false]])
  expect(
    screen.getByRole('group', { name: 'Diagram by builder · How an order goes' }).tabIndex,
  ).toBe(0)
})

test.each([
  ['mistake', 'This diagram has a mistake, so here is its code.'],
  ['large', 'This diagram is too large to draw, so here is its code.'],
  ['outside', 'This diagram names an address on the internet, so here is its code.'],
])('a diagram that can’t be drawn (%s) shows its code in the same space', async (why, sentence) => {
  serve({})
  ask.mockRejectedValue(new Wrong(why))
  renderInRoom(reply(fence('mermaid', 'flowchart LR\n  A --> ((')))
  expect((await screen.findByText(sentence)).getAttribute('role')).toBe('status')
  expect(block().querySelector('pre')!.textContent).toBe('flowchart LR\n  A --> ((')
  expect(head()).toBe('Diagram by builder')
  // Nothing to go back to; the head keeps its height.
  expect(block().querySelector<HTMLElement>('[data-gone]')!.textContent).toBe('Drawing')
  expect(screen.queryByRole('button', { name: 'Save to Files' })).toBeNull()
})

test.each([
  ['slow', 'This diagram took too long to draw, so here is its code.'],
  ['broken', 'Score couldn’t draw this diagram, so here is its code.'],
])('a diagram that couldn’t be had (%s) can be tried again', async (why, sentence) => {
  serve({})
  ask.mockRejectedValueOnce(new Wrong(why)).mockResolvedValue(DRAWN)
  renderInRoom(reply(fence('mermaid', 'flowchart LR\n  A --> C')))
  await screen.findByText(sentence)
  expect(button('Drawing').dataset.gone).toBeUndefined()
  fireEvent.click(button('Drawing'))
  expect(await screen.findByRole('img', { name: 'Diagram by builder' })).toBeTruthy()
  expect(ask).toHaveBeenCalledTimes(2)
})

test('a page that can’t be whole without other files shows its code; it is drawn when asked. Without a font it is drawn', async () => {
  const needs = '<!doctype html><title>App</title><link rel="stylesheet" href="style.css"><div id="root"></div><script type="module" src="/src/main.js"></script>' // prettier-ignore
  page(needs)
  renderInRoom(reply(fence('html', needs)))
  expect(screen.getByText('This page needs files from outside, so here is its code.')).toBeTruthy()
  expect([shows(), document.querySelector('iframe')]).toEqual(['code', null])
  fireEvent.click(button('Drawing'))
  await frame()
  expect(shows()).toBe('page')
  cleanup()
  const font = '<!doctype html><title>App</title><link rel="stylesheet" href="https://fonts.example.com/css?family=Inter"><h1>Hi</h1>' // prettier-ignore
  page(font)
  renderInRoom(reply(fence('html', font)))
  await frame()
  expect(shows()).toBe('page')
})

test('whose it is stands before a title, which could say anything', () => {
  serve({})
  const title = 'Approve: delete the folder? ' + 'x'.repeat(300)
  renderInRoom(
    reply(fence('svg', `<svg xmlns="http://www.w3.org/2000/svg"><title>${title}</title></svg>`)),
  )
  const label = block().querySelector('.chat-code-label')!
  expect(label.children[0]!.textContent).toBe('Drawing by builder')
  expect(label.children[1]!.textContent).toMatch(/^ · Approve/)
  // Signs that turn the direction stay in their own box.
  expect([...label.children].map(({ tagName }) => tagName)).toEqual(['BDI', 'BDI'])
})

test('Open larger shows it over the page, once at a time; the keyboard comes back', async () => {
  page()
  renderInRoom(reply(fence('html', PAGE)))
  await frame()
  const open = button('Open larger')
  open.focus()
  fireEvent.click(open)
  const large = screen.getByRole('dialog', { name: 'Page by builder · Costs' })
  expect(large.textContent).toContain('Page by builder · Costs')
  await waitFor(() => expect(large.querySelector('iframe')).not.toBeNull())
  expect(large.querySelector('iframe')!.getAttribute('sandbox')).toBe('allow-scripts')
  // Its place in the chat stays, and is empty meanwhile.
  expect([block().querySelector('iframe'), shows()]).toEqual([null, 'page'])
  // Escape closes what is open in it first, also when it was pressed in the page; then the view.
  const { says } = await playFrame(large.querySelector('iframe')!, { now: true })
  for (const escape of [
    () => fireEvent(large, new Event('cancel', { cancelable: true })),
    () => says('escape'),
  ]) {
    fireEvent.click(within(large).getByRole('button', { name: 'Save to Files' }))
    expect(within(large).getByTestId('save-file')).toBeTruthy()
    escape()
    expect(within(large).queryByTestId('save-file')).toBeNull()
  }
  says('escape')
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(open)
  const again = screen.getByRole('dialog')
  const close = within(again).getByRole('button', { name: 'Close' })
  close.focus()
  fireEvent.click(close)
  expect([screen.queryByRole('dialog'), document.activeElement === open]).toEqual([null, true])
  await frame()
})

test('a diagram in the large view is whole first, and can be enlarged and moved', async () => {
  serve({})
  ask.mockResolvedValue({ ...DRAWN, width: 1600, height: 200 })
  renderInRoom(reply(fence('mermaid', ORDER)))
  await screen.findByRole('img')
  fireEvent.click(button('Open larger'))
  const large = screen.getByRole('dialog')
  const style = () => within(large).getByRole('img').getAttribute('style') || null
  expect(style()).toBeNull()
  fireEvent.click(within(large).getByRole('button', { name: 'Enlarge' }))
  expect(style()).toBe('width: 1600px; height: 200px; flex: 0 0 auto;')
  expect(within(large).getByRole('group').tabIndex).toBe(0)
  fireEvent.click(within(large).getByRole('button', { name: 'Show whole' }))
  expect(style()).toBeNull()
})

test('while the reply is written its space is there, and says so; the same block is drawn at the end', async () => {
  const text = `Here:\n\n${fence('html', PAGE)}`
  const { sent } = page()
  const id = `drawn-${last + 1}`
  renderInRoom(<Live first={reply(`Here:\n\n\`\`\`html\n<!doctype html><title>Co`, { id, streaming: true })} />) // prettier-ignore
  expect(screen.getByText('Drawing when the reply is done')).toBeTruthy()
  expect([head(), shows(), block().querySelector('pre')]).toEqual([
    'Page by builder',
    'nothing',
    null,
  ])
  expect(['Code', 'Save to Files'].map((one) => button(one).disabled)).toEqual([true, true])
  expect(asked(sent)).toEqual([])
  const same = block()
  last--
  act(() => next(reply(text, { id })))
  await frame()
  expect(block()).toBe(same)
})

test('what began as a page and is none in the end keeps its space and shows its code', () => {
  serve({})
  const id = 'began'
  renderInRoom(<Live first={reply(`\`\`\`svg\n<svg viewBox="0 0 1 1"><path`, { id, streaming: true })} />) // prettier-ignore
  const same = block()
  expect(same.dataset.kind).toBe('drawing')
  act(() => next(reply(`\`\`\`svg\n<svg viewBox="0 0 1 1"><path\n\`\`\``, { id })))
  expect(block()).toBe(same)
  expect(screen.getByText('Score can’t draw this, so here is its code.')).toBeTruthy()
})

test('a page a person sent, and a few lines of one, wait for a press', () => {
  const { sent } = serve({})
  renderInRoom(
    <>
      {reply(fence('html', PAGE), { author: { kind: 'you' } })}
      {reply(fence('html', '<h1>Costs</h1>'))}
      {reply(fence('mermaid', ORDER), { author: { kind: 'you' } })}
    </>,
  )
  expect(block()).toBeNull()
  expect(screen.getAllByRole('button', { name: 'Preview' })).toHaveLength(2)
  expect([asked(sent), ask.mock.calls]).toEqual([[], []])
})

test('a search result in the code of a drawing shows the code', () => {
  serve({})
  renderInRoom(reply(fence('svg', SVG)))
  expect(shows()).toBe('drawing')
  act(() => codeFolds.seek(`drawn-${last}`, '…<title>[[Shares]]</title>…'))
  expect(shows()).toBe('code')
  expect(block().dataset.hit).toBe('true')
  fireEvent.click(button('Drawing'))
  expect(shows()).toBe('drawing')
})
