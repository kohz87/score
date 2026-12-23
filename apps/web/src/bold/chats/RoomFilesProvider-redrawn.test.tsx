import type { JobResults } from '@score/contract'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation, useNavigate } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import { FileLink } from '../../routes/chat/FileLink.tsx'
import { useRoomFiles } from '../../routes/chat/message-files.ts'
import { RoomFilesProvider } from './RoomFilesProvider.tsx'

// A click on a file reads the job's results first. The message may be drawn anew meanwhile (one just sent becomes the
// stored one), which takes the pressed link away: the file opens all the same, unless the person went elsewhere.
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const results: JobResults = { asOfSeq: 1, items: [], screens: [] }

function Name() {
  const files = useRoomFiles()!
  return (
    <FileLink
      row="r"
      addressFrom={(search) =>
        files.linkFor('job-1', { agentId: 'reviewer', path: 'README.md' }, search)
      }
      prepare={() => files.prepare('job-1')}
    >
      the readme
    </FileLink>
  )
}

function Where() {
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  return (
    <>
      <output>{pathname + search}</output>
      <button onClick={() => void navigate('/b?room=r2')}>Another chat</button>
    </>
  )
}

function chat() {
  let answer = () => {}
  vi.stubGlobal(
    'fetch',
    () =>
      new Promise<Response>((resolve) => {
        answer = () => resolve(Response.json(results))
      }),
  )
  const client = new QueryClient()
  const tree = (message: string, open = true) => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/b?room=r1']}>
        <Where />
        {open && (
          <RoomFilesProvider>
            <Name key={message} />
          </RoomFilesProvider>
        )}
      </MemoryRouter>
    </QueryClientProvider>
  )
  const view = render(tree('sent'))
  return {
    draw: (message: string, open?: boolean) => view.rerender(tree(message, open)),
    answer: () => act(async () => answer()),
  }
}
const address = () => screen.getByRole('status').textContent

test('a file pressed in a message that is drawn anew meanwhile still opens', async () => {
  const { draw, answer } = chat()
  fireEvent.click(screen.getByRole('link', { name: 'the readme' }))
  draw('stored')
  await answer()
  await vi.waitFor(() => expect(address()).toBe('/b?room=r1&work=file&file=reviewer%2FREADME.md'))
})

test('whoever went to another chat meanwhile, or closed this one, stays where they are', async () => {
  const { draw, answer } = chat()
  fireEvent.click(screen.getByRole('link', { name: 'the readme' }))
  fireEvent.click(screen.getByRole('button', { name: 'Another chat' }))
  draw('stored')
  await answer()
  expect(address()).toBe('/b?room=r2')

  cleanup()
  const second = chat()
  fireEvent.click(screen.getByRole('link', { name: 'the readme' }))
  second.draw('sent', false)
  await second.answer()
  expect(address()).toBe('/b?room=r1')
})
