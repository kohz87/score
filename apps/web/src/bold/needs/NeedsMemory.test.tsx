import { cleanup, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { open } from '../BoldShell-helpers.tsx'
import { shellFetch } from '../BoldShell-fetch.ts'

// RT.U2-13: suggestions about memory are a quiet row for each agent under the bell. They can wait, so no number counts them.

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const waits = { at: '2026-12-24T08:00:00.000Z', count: 1 }

test('one row for each agent leads to its folder, and the bell counts none of them', async () => {
  const items = [
    { ...waits, agentId: 'lead', count: 3, folder: 'Memory/lead', note: 'Memory/lead/a.md' },
    { ...waits, agentId: 'builder', folder: 'Memory/builder', note: null },
  ]
  vi.stubGlobal('fetch', async (input: string) =>
    new URL(input, 'http://x').pathname === '/api/memory-suggestions'
      ? Response.json({ items })
      : shellFetch(input),
  )
  open('/b/needs-you')
  expect(await screen.findByText(/suggests 3 changes to what it remembers\.$/)).toBeDefined()
  expect(screen.getByText(/suggests one change to what it remembers\.$/)).toBeDefined()
  const links = screen.getAllByRole('link', { name: /^Look at what .* suggests$/ })
  expect(links.map((link) => link.getAttribute('href'))).toEqual([
    '/b/knowledge?note=Memory%2Flead%2Fa.md',
    '/b/agents/builder#agent-memory',
  ])
  expect(links[0]!.closest('[data-protected]')).not.toBeNull()
  expect(screen.queryByText('Nothing waiting.')).toBeNull()
  const urgent = Array.from({ length: 4 }, (_, n) => `Needs you, ${n + 3} waiting`)
  for (const name of urgent) expect(screen.queryByRole('button', { name })).toBeNull()
})
