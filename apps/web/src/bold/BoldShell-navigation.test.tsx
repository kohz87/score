import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { expect, test } from 'vitest'
import { open, shellState } from './BoldShell-helpers.tsx'

test('the Terminal button shows only when the server offers a terminal, and Back returns', async () => {
  shellState.terminalFixture = { terminal: true, terminalUnavailable: null }
  const router = open('/b')
  fireEvent.click(await screen.findByRole('button', { name: 'Terminal' }))
  await waitFor(() => expect(router.state.location.pathname).toBe('/b/terminal'))
  fireEvent.click(await screen.findByRole('button', { name: '← Back' }))
  await waitFor(() => expect(router.state.location.pathname).toBe('/b'))
})

test('no Terminal button when the terminal is off or unavailable', async () => {
  shellState.terminalFixture = { terminal: true, terminalUnavailable: 'The terminal needs HTTPS.' }
  open('/b')
  await screen.findByRole('button', { name: 'Settings' })
  await new Promise((resolve) => setTimeout(resolve, 30))
  expect(screen.queryByRole('button', { name: 'Terminal' })).toBeNull()
  cleanup()
  shellState.terminalFixture = { terminal: false, terminalUnavailable: null }
  open('/b')
  await new Promise((resolve) => setTimeout(resolve, 30))
  expect(screen.queryByRole('button', { name: 'Terminal' })).toBeNull()
})

test('Ctrl+` opens the terminal and returns, but not while typing', async () => {
  shellState.terminalFixture = { terminal: true, terminalUnavailable: null }
  const router = open('/b')
  // The chat list's button says that the server offers one; the keys are for every page.
  await screen.findByRole('button', { name: 'Terminal' })
  fireEvent.click(screen.getByRole('button', { name: 'Agents' }))
  await waitFor(() => expect(router.state.location.pathname).toBe('/b/agents'))
  const field = document.body.appendChild(document.createElement('input'))
  fireEvent.keyDown(field, { key: '`', ctrlKey: true })
  expect(router.state.location.pathname).toBe('/b/agents')
  field.remove()
  fireEvent.keyDown(document.body, { key: '`', ctrlKey: true })
  await waitFor(() => expect(router.state.location.pathname).toBe('/b/terminal'))
  fireEvent.keyDown(document.body, { key: '`', metaKey: true })
  await waitFor(() => expect(router.state.location.pathname).toBe('/b/agents'))
})

test('Ctrl+` pressed the moment Back has left the terminal opens it again', async () => {
  shellState.terminalFixture = { terminal: true, terminalUnavailable: null }
  const router = open('/b')
  fireEvent.click(await screen.findByRole('button', { name: 'Terminal' }))
  await screen.findByRole('button', { name: '← Back' })
  // As in a browser: act() would run every effect before the key, and hide a listener that is a step behind the page.
  const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  const before = env.IS_REACT_ACT_ENVIRONMENT
  env.IS_REACT_ACT_ENVIRONMENT = false
  try {
    const pressed = new Promise<void>((resolve) => {
      const watch = new MutationObserver(() => {
        if (document.querySelector('.bold-terminal-back')) return
        watch.disconnect()
        document.body.dispatchEvent(
          new KeyboardEvent('keydown', { key: '`', ctrlKey: true, bubbles: true }),
        )
        resolve()
      })
      watch.observe(document.body, { childList: true, subtree: true })
    })
    void router.navigate('/b/agents')
    await pressed
    await waitFor(() => expect(router.state.location.pathname).toBe('/b/terminal'))
  } finally {
    env.IS_REACT_ACT_ENVIRONMENT = before
  }
})

// was: 'opening the same run again after the phone sheet was closed opens the sheet again'
test('an old ?run= address lands on the Recipes page’s run every time, even the same one again', async () => {
  shellState.phone = true
  const router = open('/b?run=brief-x')
  await waitFor(() => expect(router.state.location.pathname).toBe('/b/workflows'))
  expect(router.state.location.search).toBe('?run=brief-x')
  await act(async () => {
    await router.navigate('/b')
  })
  await act(async () => {
    await router.navigate('/b?run=brief-x')
  })
  await waitFor(() => expect(router.state.location.pathname).toBe('/b/workflows'))
  expect(router.state.location.search).toBe('?run=brief-x')
  // The side sheet is not what opens for a run any more.
  expect(screen.queryByRole('complementary', { name: 'Side panel' })).toBeNull()
})

// was: 'a Library note request is consumed and can be repeated after another mode'
test('?note= and ?library=1 open Knowledge instead, and can be repeated', async () => {
  const router = open('/b?note=Decisions%2FSource.md')
  await waitFor(() => expect(router.state.location.pathname).toBe('/b/knowledge'))
  expect(router.state.location.search).toBe('?note=Decisions%2FSource.md')
  expect(await screen.findByLabelText('Contents of Decisions/Source.md')).toBeDefined()

  await act(async () => {
    await router.navigate('/b')
  })
  await act(async () => {
    await router.navigate('/b?note=Decisions%2FSource.md')
  })
  await waitFor(() => expect(router.state.location.pathname).toBe('/b/knowledge'))
  expect(router.state.location.search).toBe('?note=Decisions%2FSource.md')

  await act(async () => {
    await router.navigate('/b')
  })
  await act(async () => {
    await router.navigate('/b?library=1')
  })
  await waitFor(() => expect(router.state.location.pathname).toBe('/b/knowledge'))
  expect(router.state.location.search).toBe('')
})

test('/runs/:id opens the run on the Recipes page, keeping other parameters', async () => {
  const router = open('/runs/brief-x?from=search')
  await waitFor(() => expect(router.state.location.pathname).toBe('/b/workflows'))
  expect(new URLSearchParams(router.state.location.search).get('run')).toBe('brief-x')
  expect(new URLSearchParams(router.state.location.search).get('from')).toBe('search')
})
