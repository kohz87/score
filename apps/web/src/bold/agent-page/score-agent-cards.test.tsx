import type { AgentProfile } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { button, field, provider, refusal, serve } from '../providers/providers-test-utils.tsx'
import { disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import { coderDetail } from '../bold-team-fixtures.ts'
import { profileQuery } from './profile-queries.ts'
import { RunsOnScoreCard } from './RunsOnScoreCard.tsx'
import { ScoreProfileCard } from './ScoreProfileCard.tsx'

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})

const profile = (over: Partial<AgentProfile> = {}): AgentProfile => ({
  id: 'helper',
  name: 'helper',
  role: '',
  persona: { text: 'Kind.', revision: 1 },
  instructions: { text: '', revision: 0 },
  model: { providerId: 'demo', model: 'small' },
  effort: null,
  fallbacks: [],
  sandbox: 'docker',
  network: false,
  workspace: null,
  screen: false,
  desktop: false,
  webSearch: true,
  ...over,
})
const LISTED = [
  { model: 'small', label: 'Small', contextTokens: null },
  { model: 'large', label: 'Large', contextTokens: null },
]
function open(
  Card: typeof RunsOnScoreCard | typeof ScoreProfileCard,
  answers: Parameters<typeof serve>[0] = {},
  start = profile(),
) {
  let now = start
  const server = serve({
    'GET agents/helper/profile': () => Response.json(now),
    'GET model-providers': () =>
      Response.json({ items: [provider(), provider({ id: 'other', label: 'Other models' })] }),
    'GET model-providers/demo/models': () => Response.json({ items: LISTED }),
    'GET model-providers/other/models': () => refusal('provider_error', 502),
    'PATCH agents/helper/profile': (body) => {
      now = { ...now, ...(body as Partial<AgentProfile>) }
      return Response.json(now)
    },
    ...answers,
  })
  function Page() {
    const { data } = useQuery(profileQuery('helper'))
    if (!data) return null
    return Card === RunsOnScoreCard ? (
      <RunsOnScoreCard profile={data} agent={{ ...coderDetail, id: 'helper' }} />
    ) : (
      <ScoreProfileCard profile={data} />
    )
  }
  renderInRoom(<Page />)
  return server
}
const set = (name: string | RegExp, value: string) =>
  fireEvent.change(field(name), { target: { value } })

test('only the text that changed is saved, on top of the revision it was read at', async () => {
  const { by } = open(ScoreProfileCard, {
    'PUT agents/helper/profile/persona': (body) =>
      Response.json({ text: (body as { text: string }).text, revision: 2 }),
  })
  await screen.findByLabelText(/^Persona who/)
  expect(button('Save').disabled).toBe(true)
  set(/^Persona who/, 'Kind and short.')
  fireEvent.click(button('Save'))
  expect(await screen.findByText(/It counts from the next message/)).toBeDefined()
  expect(by('PUT').map((item) => [item.path, item.body])).toEqual([
    ['agents/helper/profile/persona', { text: 'Kind and short.', baseRevision: 1 }],
  ])
  expect(field(/^Persona who/).value).toBe('Kind and short.')
  expect(button('Save').disabled).toBe(true)
})

test('a text changed elsewhere: both stand there, nothing is saved until one is chosen', async () => {
  let stored = { text: 'Theirs.', revision: 5 }
  const { by } = open(ScoreProfileCard, {
    'PUT agents/helper/profile/persona': (body) => {
      const { text, baseRevision } = body as { text: string; baseRevision: number }
      if (baseRevision !== stored.revision) return refusal('conflict', 409, stored)
      stored = { text, revision: baseRevision + 1 }
      return Response.json(stored)
    },
  })
  await screen.findByLabelText(/^Persona who/)
  set(/^Persona who/, 'Mine.')
  fireEvent.click(button('Save'))
  const both = await screen.findByRole('alert', { name: 'Persona changed' })
  expect(both.textContent).toContain('Theirs.')
  expect(field(/^Persona who/).value).toBe('Mine.')
  expect(button('Save').disabled).toBe(true)
  fireEvent.click(within(both).getByRole('button', { name: 'Use the stored one' }))
  expect(field(/^Persona who/).value).toBe('Theirs.')
  fireEvent.click(button('Put my text back'))
  expect(field(/^Persona who/).value).toBe('Mine.')
  fireEvent.click(button('Save'))
  expect(await screen.findByText(/It counts from the next message/)).toBeDefined()
  expect(by('PUT').at(-1)!.body).toEqual({ text: 'Mine.', baseRevision: 5 })
  expect(stored).toEqual({ text: 'Mine.', revision: 6 })
})

test('a refused save keeps the text and says why', async () => {
  open(ScoreProfileCard, {
    'PUT agents/helper/profile/instructions': () => refusal('too_large', 413),
  })
  await screen.findByLabelText(/^Instructions how/)
  set(/^Instructions how/, 'Long.')
  fireEvent.click(button('Save'))
  expect((await screen.findByRole('alert')).textContent).toMatch(/longer than 256 KB/)
  expect(field(/^Instructions how/).value).toBe('Long.')
})

test('the model is changed with its endpoint; a list that can’t be read takes a typed name', async () => {
  const { by } = open(RunsOnScoreCard)
  fireEvent.click(await screen.findByRole('button', { name: 'Change the model' }))
  await screen.findByRole('option', { name: 'Large' })
  set('Endpoint', 'other')
  expect(button('Save').disabled).toBe(true)
  expect(await screen.findByText(/Type the model’s name instead/)).toBeDefined()
  expect(screen.getAllByText(/has no key Score can use/).length).toBeGreaterThan(0)
  set('Model', 'their-model')
  fireEvent.click(button('Save'))
  expect(await screen.findByText(/It counts from the next message/)).toBeDefined()
  expect(by('PATCH')[0]!.body).toEqual({ model: { providerId: 'other', model: 'their-model' } })
  expect(screen.getByText('their-model')).toBeDefined()
})

test('up to three fallbacks, in order; the refusal of a double one is said', async () => {
  const two = [
    { providerId: 'demo', model: 'large' },
    { providerId: 'other', model: 'x' },
  ]
  let refuse = true
  const { by } = open(
    RunsOnScoreCard,
    {
      'PATCH agents/helper/profile': (body) =>
        refuse
          ? refusal('bad_request', 400, undefined, 'A fallback is there twice.')
          : Response.json({ ...profile(), ...(body as object) }),
    },
    profile({ fallbacks: two }),
  )
  await screen.findByText('x · Other models')
  expect(
    screen.getAllByRole('listitem').map((item) => item.querySelector('span')!.textContent),
  ).toEqual(['large · Demo models', 'x · Other models'])
  fireEvent.click(button('Add a fallback model'))
  await screen.findByRole('option', { name: 'Large' })
  set('Model', 'small')
  fireEvent.click(button('Add'))
  expect((await screen.findByRole('alert')).textContent).toBe('A fallback is there twice.')
  refuse = false
  fireEvent.click(button('Add'))
  expect(await screen.findByText('3 is the most')).toBeDefined()
  expect(by('PATCH').at(-1)!.body).toEqual({
    fallbacks: [...two, { providerId: 'demo', model: 'small' }],
  })
  expect(screen.queryByRole('button', { name: 'Add a fallback model' })).toBeNull()
  fireEvent.click(button('Remove large'))
  await waitFor(() => expect(by('PATCH')).toHaveLength(3))
  expect(by('PATCH').at(-1)!.body).toEqual({
    fallbacks: [two[1], { providerId: 'demo', model: 'small' }],
  })
})

test('an effort that this model doesn’t take is shown as not sent; a model without any shows no choice', async () => {
  let levels = ['low', 'high']
  const answers = {
    'GET agents/helper/efforts': () =>
      Response.json({ agentId: 'helper', own: null, levels, chats: [] }),
  }
  open(RunsOnScoreCard, answers, profile({ effort: 'max' }))
  expect(await screen.findByText(/“max” is kept, but not sent/)).toBeDefined()
  fireEvent.click(button('Change the effort'))
  const choice = field('Effort') as unknown as HTMLSelectElement
  expect([choice.value, [...choice.options].map(({ value }) => value)]).toEqual([
    '',
    ['', 'low', 'high'],
  ])
  disposeRoomTest()
  levels = []
  open(RunsOnScoreCard, answers, profile({ effort: 'max' }))
  await screen.findByRole('button', { name: 'Change the model' })
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: 'Change the effort' })).toBeNull(),
  )
})
