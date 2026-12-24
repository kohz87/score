import { cleanup, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { open } from '../BoldShell-helpers.tsx'
import { shellFetch } from '../BoldShell-fetch.ts'

// RT.R3-10: a sign-in that ended is one card under the bell, also when two connectors share it.

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const google = (id: string, label: string, state: string) => ({
  ...{ id, label, url: `https://${id}.googleapis.com/mcp/v1self`, local: false, auth: 'none' },
  ...{ headerName: null, hasSecret: false, agentIds: [], tools: [] },
  signIn: {
    ...{ state, group: 'google:', with: 'google', host: 'accounts.google.com', typesClient: true },
    ...{ clientId: 'made-up', clientKept: true, rights: [] },
    ...{ elsewhere: false, wider: null, trouble: null, stillCovers: [] },
    since: state === 'again' ? '2026-12-24T08:00:00.000Z' : null,
  },
})
const serve = (state: string) =>
  vi.stubGlobal('fetch', async (input: string) =>
    new URL(input, 'http://x').pathname === '/api/mcp-servers'
      ? Response.json({
          items: [google('gmail', 'Gmail', state), google('days', 'Calendar', state)],
        })
      : shellFetch(input),
  )

test('two connectors of one ended sign-in are one card that leads to the connector', async () => {
  serve('again')
  open('/b/connectors')
  const bells = await screen.findAllByRole('button', { name: 'Needs you, 1 waiting' })
  bells[0]!.click()
  const card = await screen.findByRole('article', {
    name: 'Needs you: Sign in again to Gmail and Calendar',
  })
  expect(card.hasAttribute('data-protected')).toBe(true)
  expect(screen.getByRole('link', { name: 'Open the connector' }).getAttribute('href')).toBe(
    '/b/connectors?connector=gmail',
  )
})

test('one that is signed in, or never was, doesn’t ask', async () => {
  serve('needed')
  open('/b/connectors')
  await screen.findAllByText('Gmail')
  await waitFor(() => expect(screen.queryByRole('button', { name: /Needs you, \d/ })).toBeNull())
})
