import { screen, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { chatsState, open } from './chats-test-helpers.tsx'

vi.mock('../../notifications/NotificationBridge.tsx', () => ({ NotificationBridge: () => null }))
vi.mock('../../pwa/UpdateBanner.tsx', () => ({ UpdateBanner: () => null }))

const title = (name: string) => screen.findByRole('heading', { level: 1, name })

// RT.U1-0: every `/b?` parameter still opens what it did, at a wide window and a phone's.
for (const width of [1440, 390]) {
  test(`at ${width}px: room, job, message, with and chat open their chats`, async () => {
    chatsState.width = width
    for (const [path, name] of [
      ['/b?room=feed', 'Feed crew'],
      ['/b?job=j-old', 'Team room'],
      ['/b?message=m-1', 'Team room'],
      ['/b?with=builder', 'builder'],
      ['/b?with=builder&chat=c-builder', 'builder'],
    ] as const) {
      const view = open(path)
      expect(await title(name)).toBeDefined()
      expect(view.router.state.location.pathname).toBe('/b')
      view.dispose()
    }
  })

  test(`at ${width}px: work, file, jobs and command do what they did`, async () => {
    chatsState.width = width
    const work = open('/b?room=feed&work=draft&file=x')
    await title('Feed crew')
    expect(await screen.findByRole('button', { name: 'All results' })).toBeDefined()
    expect(document.querySelector('#bold-side-panel .bold-panel-file')).not.toBeNull()
    work.dispose()

    const jobs = open('/b?room=feed&jobs=1')
    expect(await screen.findByRole('heading', { name: /Past jobs/ })).toBeDefined()
    await waitFor(() => expect(jobs.router.state.location.search).toBe('?room=feed'))
    jobs.dispose()

    const command = open('/b?command=assign')
    const composer = () => screen.getByRole('combobox', { name: /^Message/ }) as HTMLTextAreaElement
    await waitFor(() => expect(composer().value).toBe('/assign '))
    expect(command.router.state.location.search).toBe('')
  })
}
