import type { OutsideFolder } from '@score/contract'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { OutsideFoldersCard } from './OutsideFolders.tsx'
import { disposeRoomTest, jsonResponse, mockFetch, renderInRoom } from './room/room-test-utils.tsx'

// RT.U5-6: Settings › Workspaces, the folders with files from the web, mail or other people.

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const at = '2026-12-20T08:00:00.000Z'
const one = (folder: string, more: Partial<OutsideFolder> = {}): OutsideFolder => ({
  ...{ folder, more: 0, working: false, seen: at },
  files: [{ path: 'a.md', source: 'web', at, how: 'written' }],
  ...more,
})
let folders: OutsideFolder[] | null = []
const cleared: unknown[] = []
function open(refusal?: string) {
  cleared.length = 0
  vi.stubGlobal(
    'fetch',
    mockFetch((url, init) => {
      if (url.endsWith('/api/workspaces/outside'))
        return folders === null ? jsonResponse({}, 500) : jsonResponse({ folders })
      cleared.push(JSON.parse(String(init.body)))
      if (refusal) return jsonResponse({ error: { code: 'conflict', message: refusal } }, 409)
      folders = folders!.slice(1)
      return jsonResponse({}, 200)
    }),
  )
  renderInRoom(<OutsideFoldersCard />)
}
const folder = (name: string) => screen.findByRole('group', { name })

test('each folder is cleared by itself, with what was seen; the other one stays', async () => {
  folders = [one('/work/a'), one('/work/b')]
  open()
  const first = within(await folder('/work/a'))
  expect(first.getByText(/“This folder is fine” says that you looked/)).toBeTruthy()
  fireEvent.click(first.getByRole('button', { name: 'This folder is fine' }))
  await waitFor(() => expect(screen.queryByRole('group', { name: '/work/a' })).toBeNull())
  expect(cleared).toEqual([{ folder: '/work/a', seen: at }])
  expect(await folder('/work/b')).toBeTruthy()
})

test('while an agent works there with such words nothing can be cleared, and a refusal is shown', async () => {
  folders = [one('/work/a', { working: true }), one('/work/b')]
  open('More files have come since you looked. Look at them first.')
  const busy = within(await folder('/work/a'))
  expect(busy.queryByRole('button')).toBeNull()
  expect(busy.getByText(/An agent works here now with words from outside/)).toBeTruthy()
  const other = within(await folder('/work/b'))
  fireEvent.click(other.getByRole('button', { name: 'This folder is fine' }))
  expect((await other.findByRole('alert')).textContent).toContain('More files have come')
  // It was read again: the person may press once more.
  await waitFor(() => expect(other.getByRole<HTMLButtonElement>('button').disabled).toBe(false))
})

test('without such a folder there is nothing to see; a list that can’t be read says so', async () => {
  folders = []
  open()
  await waitFor(() => expect(fetch).toHaveBeenCalled())
  expect(screen.queryByText('Folders with files from outside')).toBeNull()
  disposeRoomTest()
  folders = null
  open()
  expect((await screen.findByRole('alert')).textContent).toContain('Couldn’t load which folders')
})
