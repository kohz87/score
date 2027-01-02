import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { refusal, serve } from '../../bold/providers/providers-test-utils.tsx'
import { renderInRoom } from '../../bold/room/room-test-utils.tsx'
import { Markdown } from './Markdown.tsx'
import { playFrame } from './played-frame.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const PATH = 'GET agents/builder/workspace/picture'
const shown = (streaming = false) => <Markdown text="![Costs](out/costs.html)" pictures={{ agentId: 'builder', agentName: 'builder' }} streaming={streaming} /> // prettier-ignore

test('a saved page that a reply names is shown in closed walls, under its own title (decision 284)', async () => {
  const { sent } = serve({
    [PATH]: () => Response.json({ kind: 'page', title: 'Monthly costs', needsFiles: false }),
  })
  let end!: () => void
  function Live() {
    const [streaming, set] = useState(true)
    end = () => set(false)
    return shown(streaming)
  }
  renderInRoom(<Live />)
  expect(screen.getByText('Drawing when the reply is done')).toBeTruthy()
  expect(sent.filter(({ path }) => path.includes('picture'))).toEqual([])
  act(() => end())
  await waitFor(() =>
    expect(document.querySelector('iframe')?.title).toBe('Page by builder · Monthly costs'),
  )
  const frame = document.querySelector('iframe')!
  expect(frame.getAttribute('src')).toBe('/api/agents/builder/workspace/picture?path=out%2Fcosts.html&view=page&scripts=1') // prettier-ignore
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts')
  expect(document.querySelector('.chat-drawn-label')!.textContent).toBe(
    'Page by builder · Monthly costs',
  )
  // It stands in a paragraph: a block in it would be torn out by the browser.
  expect(frame.closest('p')!.querySelector('div, figure')).toBeNull()
})

test('a page that may not be shown says why in its space', async () => {
  serve({ [PATH]: () => refusal('not_found', 404) })
  renderInRoom(shown())
  const why = await screen.findByRole('status')
  expect(why.textContent).toMatch(/\w/)
  expect(why.closest('.chat-drawn-space')).not.toBeNull()
  expect(document.querySelector('iframe')).toBeNull()
})

test('one that needs other files says so, and is shown when asked; Open larger shows it over the page', async () => {
  serve({ [PATH]: () => Response.json({ kind: 'page', title: 'App', needsFiles: true }) })
  renderInRoom(shown())
  expect((await screen.findByRole('status')).textContent).toMatch(
    /^This page needs files from outside\./,
  )
  expect(document.querySelector('iframe')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Show it without them' }))
  const small = document.querySelector('.chat-drawn-space')!
  expect(small.querySelector('iframe')!.title).toBe('Page by builder · App')
  expect(screen.getByRole('group', { name: 'Page by builder · App' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Open larger' }))
  expect([small.querySelector('iframe'), screen.getByRole('dialog').querySelector('iframe')!.title]).toEqual([null, 'Page by builder · App']) // prettier-ignore
})

test('a saved drawing that a reply names is painted in a closed frame, as wide as it is, and opens large', async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>'
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(svg))),
  )
  renderInRoom(
    <Markdown
      text="![Shares](out/shares.svg)"
      pictures={{ agentId: 'builder', agentName: 'Ada' }}
    />,
  )
  const picture = await screen.findByRole('img', { name: 'Drawing by Ada · Shares' })
  const { hello, says } = await playFrame(picture.querySelector('iframe')!, { now: true })
  expect(hello).toBe(svg)
  says({ width: 200, height: 50 })
  const press = screen.getByRole('button', { name: 'Open the picture: Drawing by Ada · Shares' })
  expect(press.style.width).toBe('min(100%, 200px, calc(var(--picture-height) * 4))')
  expect(document.querySelector('p')!.querySelector('div, figure')).toBeNull()
  fireEvent.click(press)
  const large = screen.getByRole('dialog', { name: 'Drawing by Ada · Shares' })
  expect(large.textContent).toContain('Drawing by Ada · Shares')
  expect([press.querySelector('iframe'), large.querySelector('iframe') !== null]).toEqual([null, true]) // prettier-ignore
})

test('a saved drawing that can’t be shown says why in its place', async () => {
  const error = {
    error: { code: 'payload_too_large', message: 'This picture is too large to show here.' },
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(Response.json(error, { status: 413 }))),
  )
  renderInRoom(<Markdown text="![Shares](out/shares.svg)" pictures={{ agentId: 'builder' }} />)
  await waitFor(() => expect(document.querySelector('.chat-md-frame')?.textContent).toBe('Shares (This picture is too large to show here)')) // prettier-ignore
})
