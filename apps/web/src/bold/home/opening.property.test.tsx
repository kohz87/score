import { act, cleanup } from '@testing-library/react'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { emit, mainIs, openApp, server } from './home-test-helpers.tsx'

// RT.U5-1: where Score opens, for any address, any moment of Home's answer and whatever happens before and after it.

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 15)))
const step = fc.constantFrom('rewrite', 'click', 'choose', 'clear', 'answer')
const met = { home: 0, chats: 0, late: 0, chosenLater: 0 }

test('Home opens at a bare address with a main agent and no click before; nothing that comes later moves the person', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom('/', '/b', '/b?room=r1', '/b?with=builder', '/b/tasks'),
      fc.boolean(),
      fc.boolean(),
      fc.array(step, { maxLength: 6 }),
      async (address, hasMain, knows, steps) => {
        window.localStorage.removeItem('score:has-main-agent')
        if (knows) window.localStorage.setItem('score:has-main-agent', '1')
        server.home = mainIs(hasMain ? 'lead' : null)
        let answer = () => {}
        server.homeAfter = new Promise((resolve) => (answer = resolve))
        const router = openApp(address)
        const place = () => router.state.location.pathname
        await settle()
        const bare = address === '/' || address === '/b'
        let asked = !bare
        /** Where the person is once Home has answered. */
        let stands: string | null = null
        const answered = async () => {
          answer()
          server.homeAfter = null
          await settle()
          const main = server.home.main !== null
          const opens = !asked && main
          stands = opens
            ? '/b/home'
            : address === '/b/tasks' && place() !== '/b'
              ? '/b/tasks'
              : '/b'
          expect(place(), `${address} ${main} ${asked}`).toBe(stands)
          met[opens ? 'home' : 'chats'] += 1
        }
        try {
          for (const one of steps) {
            if (one === 'answer') {
              if (stands === null) await answered()
            } else if (one === 'choose' || one === 'clear') {
              const id = one === 'choose' ? 'lead' : null
              server.home = mainIs(id)
              if (stands !== null) {
                // In another window.
                act(() => emit('home.changed', { main: id }))
                if (id !== null) met.chosenLater += 1
              }
            } else if (stands === null && place() === '/b') {
              met.late += 1
              await act(() => router.navigate('/b?job=j1', { replace: one === 'rewrite' }))
              await act(() => router.navigate('/b', { replace: one === 'rewrite' }))
              if (one === 'click') asked = true
            }
            await settle()
            if (stands !== null) expect(place()).toBe(stands)
          }
          if (stands === null) await answered()
        } finally {
          cleanup()
        }
      },
    ),
    { numRuns: 60 },
  )
  expect(Math.min(...Object.values(met)), JSON.stringify(met)).toBeGreaterThan(3)
}, 60_000)
