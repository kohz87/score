import type { AgentProfile } from '@score/contract'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { button, field, refusal, serve } from '../providers/providers-test-utils.tsx'
import { renderInRoom } from '../room/room-test-utils.tsx'
import { NoFolder } from './NoFolder.tsx'

// RT.U1-21b: an agent without a folder gets one in one press, where the missing folder is noticed.

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const profile: AgentProfile = {
  ...{ id: 'helper', name: 'Helper', role: '', effort: null, fallbacks: [] },
  persona: { text: '', revision: 0 },
  instructions: { text: '', revision: 0 },
  model: { providerId: 'demo', model: 'small' },
  ...{ sandbox: 'docker', network: false, workspace: null, screen: false, desktop: false },
  webSearch: true,
}
const open = (answers: Parameters<typeof serve>[0]) => {
  const server = serve(answers)
  renderInRoom(
    <NoFolder agentId="helper" name="Helper">
      <p>The reason</p>
    </NoFolder>,
  )
  return server
}
const GET = 'GET agents/helper/profile'
const MAKE = 'POST agents/helper/profile/workspace'

test('one press makes it, and the offer is gone', async () => {
  const { by } = open({
    [GET]: () => Response.json(profile),
    [MAKE]: () => Response.json({ ...profile, workspace: '/data/helper' }),
  })
  fireEvent.click(await screen.findByRole('button', { name: 'Make a folder' }))
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Make a folder' })).toBeNull())
  expect(by('POST').map(({ body }) => body)).toEqual([{}])
})

test('an agent whose commands run on this computer needs the password, and a wrong one is said', async () => {
  const { by } = open({
    [GET]: () => Response.json({ ...profile, sandbox: 'local' }),
    [MAKE]: () => refusal('wrong_password', 403),
  })
  await screen.findByRole('region', { name: 'Make a folder' })
  expect(button('Make a folder').disabled).toBe(true)
  fireEvent.change(field('Security password'), { target: { value: 'made-up' } })
  fireEvent.click(button('Make a folder'))
  expect(await screen.findByRole('alert')).toBeDefined()
  expect(by('POST').map(({ body }) => body)).toEqual([{ password: 'made-up' }])
})

test('the server’s reason stands there when none can be made', async () => {
  open({
    [GET]: () => Response.json(profile),
    [MAKE]: () => refusal('workspace_unavailable', 422, undefined, 'Something is there already.'),
  })
  fireEvent.click(await screen.findByRole('button', { name: 'Make a folder' }))
  expect((await screen.findByRole('alert')).textContent).toContain('Something is there already.')
  expect(screen.getByRole('link', { name: /Where it works/ }).getAttribute('href')).toBe(
    '/b/agents/helper#agent-where',
  )
})

test('an agent that has one, or isn’t Score’s, is offered none: only the reason stands there', async () => {
  open({ [GET]: () => Response.json({ ...profile, workspace: '/gone' }) })
  await screen.findByText('The reason')
  cleanup()
  open({ [GET]: () => refusal('conflict') })
  await screen.findByText('The reason')
  expect(screen.queryByRole('button')).toBeNull()
})
