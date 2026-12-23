import type { HermesLeftResponse } from '@score/contract'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { button, refusal } from '../providers/providers-test-utils.tsx'
import { renderInRoom } from '../room/room-test-utils.tsx'
import { BackToHermes } from './BackToHermes.tsx'
import { HermesLeft } from './HermesLeft.tsx'
import { LeaveInstead } from './LeaveInHermes.tsx'
import { leadFree } from './move-fixtures.ts'
import { answer, moved, toLast, fakeDialogs, world } from './move-test-utils.tsx'

// "Leave in Hermes", "Take back", the way back, and the card on Settings › Connections.

fakeDialogs()
const LEFT = 'GET settings/hermes-left'
const state = (over: Partial<HermesLeftResponse> = {}): HermesLeftResponse => ({
  onHermes: [
    { agentId: 'lead', name: 'lead' },
    { agentId: 'designer', name: 'designer' },
  ],
  ...{ left: [], lastMove: null, onTwice: [], unreadable: [] },
  ...over,
})
const show = (answers: Parameters<typeof world>[0]) => {
  const server = world(answers)
  renderInRoom(<HermesLeft />)
  return server
}
const changes = (sent: ReturnType<typeof world>['sent']) =>
  sent.filter(({ method }) => method !== 'GET').map(({ method, path }) => `${method} ${path}`)

test('a server without the move shows no card; an error is said and can be asked again', async () => {
  const { sent } = show({})
  await waitFor(() => expect(sent).toHaveLength(1))
  await waitFor(() => expect(screen.queryByText('Agents on Hermes')).toBeNull())
})

test('an error is said and asked again; nobody left on Hermes is said, too', async () => {
  let reads = 0
  show({
    [LEFT]: () =>
      ++reads === 1 ? refusal('internal', 500) : Response.json(state({ onHermes: [] })),
  })
  expect((await screen.findByRole('alert')).textContent).toBe('(internal)')
  fireEvent.click(button('Try again'))
  expect(await screen.findByText('No agent of the team runs on Hermes.')).toBeDefined()
})

test('"Leave in Hermes" and "Take back" send only their own request, never a removal', async () => {
  const leftAt = '2026-12-20T09:00:00.000Z'
  let now = state()
  const { sent } = show({
    [LEFT]: () => Response.json(now),
    'PUT agents/designer/left-in-hermes': () => {
      now = state({
        onHermes: [now.onHermes[0]!],
        left: [{ agentId: 'designer', name: 'designer', leftAt }],
      })
      return Response.json(now.left[0])
    },
    'DELETE agents/designer/left-in-hermes': () => {
      now = state()
      return new Response(null, { status: 204 })
    },
  })
  fireEvent.click(await screen.findByRole('button', { name: 'Leave designer in Hermes' }))
  const dialog = screen.getByRole('dialog', { name: 'Leave designer in Hermes' })
  expect(dialog.textContent).toContain(
    'designer leaves Score’s team. Its chats stay here. Nothing changes in Hermes: its profile, jobs and gateway go on.',
  )
  expect(changes(sent)).toEqual([])
  const leave = within(dialog).getByRole('button', { name: 'Leave in Hermes' })
  fireEvent.click(leave)
  fireEvent.click(leave)
  fireEvent.click(await screen.findByRole('button', { name: 'Take designer back' }))
  await screen.findByRole('button', { name: 'Leave designer in Hermes' })
  expect(changes(sent)).toEqual([
    'PUT agents/designer/left-in-hermes',
    'DELETE agents/designer/left-in-hermes',
  ])
})

test('an agent that is still working can’t leave, and the reasons are listed', async () => {
  show({
    [LEFT]: () => Response.json(state()),
    'PUT agents/lead/left-in-hermes': () =>
      refusal('engine_change_blocked', 409, {
        blockers: [{ kind: 'workflow', id: 'w1', label: 'Release', target: 'workflow' }],
      }),
  })
  fireEvent.click(await screen.findByRole('button', { name: 'Leave lead in Hermes' }))
  fireEvent.click(button('Leave in Hermes'))
  const link = await screen.findByRole('link', { name: 'Release' })
  expect(link.getAttribute('href')).toBe('/b/workflows/w1')
  fireEvent.click(button('Cancel'))
  await waitFor(() => expect(document.activeElement).toBe(button('Leave lead in Hermes')))
})

test('jobs that are on twice, the last move, and "Move" from the card', async () => {
  const { by } = show({
    [LEFT]: () =>
      Response.json(
        state({
          onTwice: [{ agentId: 'builder', jobId: 'j1', title: 'Nightly check' }],
          unreadable: ['reviewer'],
          lastMove: {
            ...{ agentId: 'builder', at: '2026-12-20T09:00:00.000Z' },
            waitUntil: '2027-01-03T09:00:00.000Z',
          },
        }),
      ),
    'GET agents/lead/hermes-copy': answer(leadFree()),
    'POST agents/lead/hermes-copy': () => moved(),
  })
  const twice = await screen.findByRole('alert')
  expect(twice.getAttribute('data-protected')).toBe('block')
  expect(twice.textContent).toContain('Nightly check')
  expect(screen.getByText(/Couldn’t read the jobs of reviewer/)).toBeDefined()
  expect(screen.getByText(/stays open until 3 January 2027/)).toBeDefined()
  fireEvent.click(button('Move lead'))
  await toLast()
  fireEvent.click(button('Move lead to Score'))
  await screen.findByText('lead now runs on Score')
  expect(by('POST')).toHaveLength(1)
})

test('"Remove agent" says that the profile goes, only for an agent on Hermes', async () => {
  world({ [LEFT]: () => Response.json(state()) })
  renderInRoom(
    <>
      <LeaveInstead agentId="lead" name="lead" onLeft={() => {}} />
      <LeaveInstead agentId="coder" name="coder" onLeft={() => {}} />
    </>,
  )
  expect(await screen.findByText(/Removing lead deletes its profile in Hermes, too/)).toBeDefined()
  expect(screen.queryByText(/Removing coder/)).toBeNull()
})

const PASSWORD = 'made-up-password-0077'
const ENGINE = 'agents/lead/engine'
const free = { from: 'score', to: 'hermes', blockers: [], instructions: null, access: null }
test('back to Hermes: what it doesn’t know, then the commands exactly as they came', async () => {
  const command = 'hermes -p lead cron resume a1b2c3d4e5f6'
  const { by } = world({
    [`GET ${ENGINE}`]: () => Response.json(free),
    [`PUT ${ENGINE}`]: (body) =>
      (body as { password?: string }).password !== PASSWORD
        ? refusal('wrong_password', 403)
        : Response.json({
            ...{ engine: 'hermes', reset: ['network'], taken: [] },
            back: {
              ...{ turns: 4, texts: ['persona'], jobsOff: ['Morning overview'] },
              openTasks: [{ id: 'st_1', key: 'T-7', title: 'Release notes', agentId: 'reviewer' }],
              commands: [{ why: 'Turn “Morning overview” on again.', command }],
            },
          }),
  })
  renderInRoom(<BackToHermes agentId="lead" name="lead" asks />)
  fireEvent.click(await screen.findByRole('button', { name: 'Back to Hermes' }))
  const dialog = screen.getByRole('dialog')
  expect(dialog.textContent).toContain('What was said and done here since the move.')
  const go = within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Back to Hermes' })
  await waitFor(() => expect(screen.queryByText(/^Checking whether/)).toBeNull())
  // Not without the password.
  expect(go.disabled).toBe(true)
  const field = within(dialog).getByLabelText<HTMLInputElement>('Security password')
  fireEvent.change(field, { target: { value: 'not it' } })
  fireEvent.click(go)
  expect((await within(dialog).findByRole('alert')).textContent).toMatch(/password/i)
  expect([field.value, go.disabled]).toEqual(['', true])
  fireEvent.change(field, { target: { value: PASSWORD } })
  fireEvent.click(go)
  expect(await screen.findByText('lead runs on Hermes again')).toBeDefined()
  expect(by('PUT').map(({ body }) => body)).toEqual([
    { engine: 'hermes', confirm: true, password: 'not it' },
    { engine: 'hermes', confirm: true, password: PASSWORD },
  ])
  const done = screen.getByRole('dialog').textContent
  expect(done).toContain('Hermes doesn’t know the last 4 turns it made in Score.')
  expect(done).toContain('Hermes still has the old persona.')
  expect(done).toContain('T-7, Release notes: given to reviewer')
  expect(screen.getByText(command).tagName).toBe('CODE')
})

test('before going back: how many turns, which texts and which jobs', async () => {
  const back = {
    ...{ turns: 4, texts: ['role', 'persona'], jobsOff: ['Morning overview'], commands: [] },
    openTasks: [{ id: 'st_1', key: 'T-7', title: 'Release notes', agentId: null }],
  }
  const { by } = world({ [`GET ${ENGINE}`]: () => Response.json({ ...free, back }) })
  renderInRoom(<BackToHermes agentId="lead" name="lead" asks />)
  fireEvent.click(await screen.findByRole('button', { name: 'Back to Hermes' }))
  const dialog = screen.getByRole('dialog')
  await waitFor(() => expect(dialog.textContent).toContain('since the move: 4 turns.'))
  expect(dialog.textContent).toContain('Hermes still has the old role and persona.')
  expect(dialog.textContent).toContain('that came along. On now: Morning overview.')
  expect(dialog.textContent).toContain('T-7, Release notes: nobody’s yet')
  expect(by('PUT')).toEqual([])
})

test('no open move, or an agent on Hermes: no way back is shown', async () => {
  const { sent } = world({ [`GET ${ENGINE}`]: () => refusal('unsupported_agent', 422) })
  renderInRoom(
    <>
      <BackToHermes agentId="lead" name="lead" asks />
      <BackToHermes agentId="builder" name="builder" asks={false} />
    </>,
  )
  await waitFor(() => expect(sent).toHaveLength(1))
  expect(screen.queryByText('Moved from Hermes')).toBeNull()
})

test('an open wait blocks the way back until it is looked at again', async () => {
  let reads = 0
  world({
    [`GET ${ENGINE}`]: () =>
      Response.json({
        ...free,
        blockers:
          ++reads === 2 ? [{ kind: 'run', id: 'x', label: 'Fix the build', target: null }] : [],
      }),
  })
  renderInRoom(<BackToHermes agentId="lead" name="lead" asks />)
  fireEvent.click(await screen.findByRole('button', { name: 'Back to Hermes' }))
  expect(await screen.findByText('Fix the build')).toBeDefined()
  fireEvent.click(button('Look again'))
  await waitFor(() => expect(screen.queryByText('Fix the build')).toBeNull())
})
