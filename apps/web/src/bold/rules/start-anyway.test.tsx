import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { openApp, server } from '../home/home-test-helpers.tsx'

// RT.U5-6: Settings › Rules, whose work starts also after mail or the web, and whether results are looked at.

const part = () => screen.findByRole('group', { name: 'After reading mail or the web' })
const box = (name: RegExp) => screen.getByRole<HTMLInputElement>('checkbox', { name })

test('U5-6i: a tick takes the password and says the risk; one with too many rights can’t be ticked; off needs nothing', async () => {
  server.anyway = [
    { agentId: 'builder', on: false, problem: null },
    { agentId: 'reviewer', on: false, problem: 'It has full access to this computer.' },
  ]
  openApp('/b/settings/rules')
  const one = await part()
  expect(box(/reviewer/).disabled).toBe(true)
  expect(one.textContent).toContain('It has full access to this computer.')
  fireEvent.click(box(/builder/))
  expect(box(/builder/).checked).toBe(false)
  expect(server.posts).toEqual([])
  expect(one.textContent).toMatch(/An order hidden in a mail or a page could then make builder/)
  const field = () => within(one).getByLabelText('Security password')
  fireEvent.change(field(), { target: { value: 'wrong' } })
  fireEvent.click(screen.getByRole('button', { name: 'Start it anyway' }))
  await within(one).findByRole('alert')
  expect(box(/builder/).checked).toBe(false)
  fireEvent.change(field(), { target: { value: 'right' } })
  fireEvent.click(screen.getByRole('button', { name: 'Start it anyway' }))
  await waitFor(() => expect(box(/builder/).checked).toBe(true))
  fireEvent.click(box(/builder/))
  await waitFor(() => expect(box(/builder/).checked).toBe(false))
  expect(server.posts.at(-1)!.body).toEqual({ giver: 'lead', agentId: 'builder', on: false })
})

test('U5-6f: looking at every result is off until the person wants it', async () => {
  openApp('/b/settings/rules')
  const name = /I want to check every result/
  await screen.findByRole('checkbox', { name })
  expect(box(name).checked).toBe(false)
  fireEvent.click(box(name))
  await waitFor(() => expect(box(name).checked).toBe(true))
  expect(server.posts.map(({ body }) => body)).toEqual([{ check: true }])
})
