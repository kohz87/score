import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { summaryText, useUploadFlow } from './UploadFlow.tsx'

// NEW LW-s-28: files dropped while others were still being added were lost without a word.
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function Page() {
  const [said, setSaid] = useState<string[]>([])
  const flow = useUploadFlow((summary) => setSaid((all) => [...all, summaryText(summary)]))
  const add = (name: string) => void flow.start([{ name, blob: new Blob(['a']) }], '')
  return (
    <>
      <button onClick={() => add('first.csv')}>First</button>
      <button onClick={() => add('second.csv')}>Second</button>
      <p data-testid="said">{said.join(' ')}</p>
      {flow.dialogs}
    </>
  )
}

const json = (body: unknown, status: number) => Response.json(body, { status })

test('files that come while others are being added wait, and are asked about like any', async () => {
  const sent: string[] = []
  let finish = () => undefined as void
  const held = new Promise<void>((resolve) => (finish = resolve))
  vi.stubGlobal('fetch', async (input: string) => {
    const url = new URL(input, 'http://x')
    const path = url.pathname.split('/').pop()!
    sent.push(`${path} ${url.searchParams.get('onConflict')}`)
    if (path === 'first.csv') await held
    else if (url.searchParams.get('onConflict') === 'ask') {
      const existing = [{ path, mtime: '2026-01-01T00:00:00Z', size: 1 }]
      return json({ error: { code: 'exists', message: 'It exists.', details: { existing } } }, 409)
    }
    return json({ path, kind: 'document', replaced: false }, 201)
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Page />
    </QueryClientProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'First' }))
  fireEvent.click(screen.getByRole('button', { name: 'Second' }))
  await waitFor(() => expect(sent).toEqual(['first.csv ask']))
  finish()
  await screen.findByRole('dialog', { name: /second\.csv.* already exists/ })
  fireEvent.click(screen.getByRole('button', { name: 'Keep both' }))
  await waitFor(() =>
    expect(screen.getByTestId('said').textContent).toBe(
      'Added first.csv at the top level. Added second.csv at the top level.',
    ),
  )
  expect(sent).toEqual(['first.csv ask', 'second.csv ask', 'second.csv keep'])
})
