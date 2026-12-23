import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { jsonResponse, mockFetch, renderInRoom } from '../room/room-test-utils.tsx'
import { CommitAuthorCard } from './CommitAuthorCard.tsx'
import { CommitForm } from './CommitForm.tsx'
import { sampleCode } from './code-test-server.ts'
import type { GitActs } from './use-git-acts.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function serve(author: { name: string; email: string } | null) {
  // jsdom doesn't open a dialog.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  const { code } = sampleCode()
  code.author = author
  vi.stubGlobal(
    'fetch',
    mockFetch((url, init) => {
      const { status, json } = code.answer(init.method ?? 'GET', new URL(url, 'http://x'), (init.body as string) ?? null, null) // prettier-ignore
      return jsonResponse(json, status)
    }),
  )
  return code
}

test('the name on commits is one value: changed in Settings, it is the one that Code shows', async () => {
  const code = serve({ name: 'Ana Lee', email: 'ana@example.com' })
  const { git } = code.folders.find(({ about }) => about.ref === 'project:score')!
  renderInRoom(
    <>
      <CommitAuthorCard />
      <CommitForm
        {...{ folder: 'project:score\n/work/score' as never, git: git!, waits: false }}
        {...{ acts: { busy: null } as unknown as GitActs, agent: undefined, onDraft: vi.fn() }}
      />
    </>,
  )
  expect(await screen.findByText('Ana Lee · ana@example.com')).toBeTruthy()
  expect(screen.getByText(/You commit as Ana Lee/)).toBeTruthy()
  fireEvent.click(screen.getAllByRole('button', { name: 'Change' })[0]!)
  const email = screen.getByLabelText('E-mail address')
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Ana B. Lee' } })
  fireEvent.change(email, { target: { value: 'no address' } })
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true)
  fireEvent.change(email, { target: { value: 'lee@example.com' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByText('Ana B. Lee · lee@example.com')).toBeTruthy()
  expect(screen.getByText(/You commit as Ana B. Lee/)).toBeTruthy()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(code.calls).toEqual([
    { what: 'PUT /api/code/author', body: { name: 'Ana B. Lee', email: 'lee@example.com' }, key: null }, // prettier-ignore
  ])
})

test('no name yet is said; a Score without Code has no such line, and one that didn’t answer can be asked again', async () => {
  const code = serve(null)
  code.broken.add('/author')
  const view = renderInRoom(<CommitAuthorCard />)
  expect(await screen.findByRole('alert')).toBeTruthy()
  code.broken.clear()
  fireEvent.click(screen.getByRole('button', { name: /again/i }))
  expect(await screen.findByText(/No name yet/)).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Add your name' })).toBeTruthy()
  view.unmount()
  vi.stubGlobal('fetch', mockFetch(() => jsonResponse({ error: { code: 'not_found', message: 'No.' } }, 404))) // prettier-ignore
  const { container } = renderInRoom(<CommitAuthorCard />)
  await waitFor(() => expect(container.textContent).toBe(''))
})
