import { act, cleanup, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { refusal, serve } from '../../bold/providers/providers-test-utils.tsx'
import { renderInRoom } from '../../bold/room/room-test-utils.tsx'
import { Markdown } from './Markdown.tsx'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const PATH = 'GET agents/builder/workspace/picture'
const shown = (streaming = false) => <Markdown text="![Costs](out/costs.html)" pictures={{ agentId: 'builder' }} streaming={streaming} /> // prettier-ignore

test('a saved page that a reply names is shown in closed walls, under its own title (decision 284)', async () => {
  const { sent } = serve({ [PATH]: () => Response.json({ kind: 'page', title: 'Monthly costs' }) })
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
  await waitFor(() => expect(document.querySelector('iframe')?.title).toBe('Monthly costs'))
  const frame = document.querySelector('iframe')!
  expect(frame.getAttribute('src')).toBe('/api/agents/builder/workspace/picture?path=out%2Fcosts.html&view=page&scripts=1') // prettier-ignore
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts')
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
