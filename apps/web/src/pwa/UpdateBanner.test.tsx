import { CONTRACT_VERSION } from '@score/contract'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { StreamContext } from '../data/query-client.ts'
import type { StreamQueryRegistry } from '../data/resync.ts'
import type { StreamClient, StreamControl } from '../data/stream.ts'
import { clearUnreadApprovals, readApproval } from '../data/unread-approvals.ts'
import { UpdateBanner } from './UpdateBanner.tsx'
import { setWaitingWorker } from './service-worker.ts'

afterEach(() => {
  cleanup()
  act(() => setWaitingWorker(undefined))
  act(clearUnreadApprovals)
  vi.unstubAllGlobals()
})

test('a waiting worker shows "Update available · Reload", and Reload asks it to take over', () => {
  const postMessage = vi.fn()
  vi.stubGlobal('navigator', { ...navigator, serviceWorker: { addEventListener: vi.fn() } })
  render(<UpdateBanner />)
  expect(screen.queryByText('Update available')).toBeNull()
  act(() => setWaitingWorker({ postMessage } as unknown as ServiceWorker))
  expect(screen.getByText('Update available')).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: 'Reload' }))
  expect(postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' })
})

const banner = () => screen.queryByRole('status')
const health = (contract: number) =>
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async () => Response.json({ ok: true, contract })),
  )

test('a server with a newer contract offers a reload, and an equal or older one doesn’t', async () => {
  for (const contract of [CONTRACT_VERSION, CONTRACT_VERSION - 1, CONTRACT_VERSION + 1]) {
    health(contract)
    render(<UpdateBanner />)
    await waitFor(() => expect(fetch).toHaveBeenCalled())
    await act(async () => {})
    if (contract > CONTRACT_VERSION)
      expect(banner()!.textContent).toContain('Score was updated. Reload to use the new version.')
    else expect(banner()).toBeNull()
    cleanup()
  }
})

test('it asks again when the stream connects again, not for its first connection', async () => {
  health(CONTRACT_VERSION)
  let control: (value: StreamControl) => void = () => {}
  const client = {
    onControl: (listener: typeof control) => {
      control = listener
      return () => {}
    },
  } as unknown as StreamClient
  render(
    <StreamContext.Provider value={{ client, queries: {} as StreamQueryRegistry }}>
      <UpdateBanner />
    </StreamContext.Provider>,
  )
  await act(async () => {})
  health(CONTRACT_VERSION + 1)
  await act(async () => control({ first: true } as StreamControl))
  expect(fetch).not.toHaveBeenCalled()
  await act(async () => control({ first: false } as StreamControl))
  expect(banner()!.textContent).toContain('Score was updated.')
})

test('it says how many approvals can’t be shown, is protected then, and Reload loads the page again', async () => {
  health(CONTRACT_VERSION)
  const reload = vi.fn()
  vi.stubGlobal('location', { ...window.location, reload })
  render(<UpdateBanner />)
  await act(async () => {})
  expect(banner()).toBeNull()
  act(() => void readApproval({ id: 'a', status: 'pending', origin: 'later' }))
  expect(banner()!.textContent).toContain('1 approval can’t be shown here. Reload to see it.')
  expect(banner()!.getAttribute('data-protected')).toBe('flex')
  act(() => void readApproval({ id: 'b', status: 'pending', origin: 'later' }))
  expect(banner()!.textContent).toContain('2 approvals can’t be shown here. Reload to see them.')
  fireEvent.click(screen.getByRole('button', { name: 'Reload' }))
  expect(reload).toHaveBeenCalledOnce()
})
