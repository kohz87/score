import type { ModelProvider } from '@score/contract'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import { KeyPanel } from './KeyPanel.tsx'
import { keyReadersQuery } from './provider-queries.ts'
import { readersLine } from './providers-model.ts'
import { button, field, provider, reader, refusal, serve } from './providers-test-utils.tsx'

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})

const KEY = 'sk-typed-by-a-person-0001'
const PASSWORD = 'typed-password-0002'
const PATH = 'PUT model-providers/demo/key'
const READERS = [reader('builder'), reader('reviewer', { engine: 'hermes' })]
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } })
const tick = () => screen.getByRole<HTMLInputElement>('checkbox', { name: 'I accept that' })

function open(
  answers: Parameters<typeof serve>[0] = {},
  item: ModelProvider = provider(),
  readers = READERS,
) {
  const server = serve({
    'GET model-providers/key-readers': () => Response.json({ items: readers }),
    [PATH]: () => Response.json(provider({ key: { source: 'stored', last4: '0001' } })),
    ...answers,
  })
  const onDone = vi.fn()
  const onClose = vi.fn()
  return {
    ...server,
    ...renderInRoom(<KeyPanel provider={item} onDone={onDone} onClose={onClose} />),
    onDone,
    onClose,
  }
}
async function fill() {
  await screen.findByText(/could read this key: builder/)
  type('API key', KEY)
  type('Security password', PASSWORD)
  fireEvent.click(tick())
}
/** Everywhere a typed secret could stay: fields, words, the query and mutation caches, both storages, the address. */
function whereIs(client: ReturnType<typeof open>['queryClient'], secret: string) {
  const at: string[] = []
  const has = (name: string, text: string) => text.includes(secret) && at.push(name)
  for (const input of document.querySelectorAll('input')) has('field', input.value)
  has('page', document.documentElement.outerHTML)
  has(
    'queries',
    JSON.stringify(
      client
        .getQueryCache()
        .getAll()
        .map((q) => [q.queryKey, q.state]),
    ),
  )
  has(
    'mutations',
    JSON.stringify(
      client
        .getMutationCache()
        .getAll()
        .map((m) => m.state),
    ),
  )
  has('storage', JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))
  has('address', location.href)
  return at
}

test('Save needs a whole key, the password and the tick: every other combination is off', async () => {
  open()
  await screen.findByText(/could read this key: builder/)
  for (const key of ['', 'too-short', `${KEY} with space`, KEY])
    for (const password of ['', PASSWORD])
      for (const agreed of [false, true]) {
        type('API key', key)
        type('Security password', password)
        if (tick().checked !== agreed) fireEvent.click(tick())
        expect(button('Save key').disabled, `${key}|${password}|${agreed}`).toBe(
          !(key === KEY && password !== '' && agreed),
        )
      }
})

test('without a list of readers there is no tick and no way to save', async () => {
  const { sent } = open({ 'GET model-providers/key-readers': () => refusal('agents_unknown', 503) })
  expect((await screen.findByRole('alert')).textContent).toMatch(/can’t say who could read/)
  type('API key', KEY)
  type('Security password', PASSWORD)
  expect(screen.queryByRole('checkbox')).toBeNull()
  fireEvent.submit(screen.getByRole('form'))
  expect(sent.every((item) => item.method === 'GET')).toBe(true)
  expect(button('Check again')).toBeDefined()
})

test('nobody could read it: no tick is asked for', async () => {
  const { by } = open({}, provider(), [])
  await screen.findByText('No agent can read it.')
  type('API key', KEY)
  type('Security password', PASSWORD)
  fireEvent.click(button('Save key'))
  await waitFor(() => expect(by('PUT')).toHaveLength(1))
  expect(by('PUT')[0]!.body).toEqual({ key: KEY, password: PASSWORD, acceptReaders: [] })
})

test('a saved key leaves nothing of itself or of the password behind', async () => {
  const { by, onDone, queryClient } = open()
  await fill()
  // While it is typed it is in its field alone, not in the page's markup.
  for (const secret of [KEY, PASSWORD]) expect(whereIs(queryClient, secret)).toEqual(['field'])
  fireEvent.click(button('Save key'))
  await waitFor(() => expect(onDone).toHaveBeenCalledWith('saved'))
  expect(by('PUT')).toMatchObject([
    { body: { key: KEY, password: PASSWORD, acceptReaders: ['builder', 'reviewer'] } },
  ])
  expect(by('PUT')[0]!.key).toBeTruthy()
  for (const secret of [KEY, PASSWORD]) expect(whereIs(queryClient, secret)).toEqual([])
})

test.each([
  ['wrong_password', 403, 'That isn’t the security password.'],
  ['too_many_attempts', 429, /Wait 15 minutes/],
  ['password_not_set', 409, /Set a security password/],
  ['agents_unknown', 503, /couldn’t list the agents/],
  ['security_store_unavailable', 503, /sealing\.key/],
  ['a_new_word', 500, '(a_new_word)'],
] as const)(
  'after %s both fields are empty, the tick is off and the reason stands there',
  async (code, status, words) => {
    const { queryClient, onDone } = open({ [PATH]: () => refusal(code, status) })
    await fill()
    fireEvent.click(button('Save key'))
    expect(await screen.findByText(words)).toBeDefined()
    for (const secret of [KEY, PASSWORD]) expect(whereIs(queryClient, secret)).toEqual([])
    expect(tick().checked).toBe(false)
    // A way out stands between the password and the tick only when it is the way.
    expect(screen.queryAllByRole('link')).toHaveLength(code === 'password_not_set' ? 1 : 0)
    expect(onDone).not.toHaveBeenCalled()
  },
)

test('other readers meanwhile: the new list is shown, the tick is gone, the key stays to be sent again', async () => {
  const now = [...READERS, reader('designer')]
  let answers = 0
  const { by, onDone } = open({
    [PATH]: () =>
      answers++ === 0
        ? refusal('readers_changed', 409, now)
        : Response.json(provider({ key: { source: 'stored', last4: '0001' } })),
  })
  await fill()
  fireEvent.click(button('Save key'))
  await screen.findByText(readersLine(now))
  expect(screen.getByRole('alert').textContent).toMatch(/have changed/)
  expect(tick().checked).toBe(false)
  expect(field('API key').value).toBe(KEY)
  expect(button('Save key').disabled).toBe(true)
  fireEvent.click(tick())
  fireEvent.click(button('Save key'))
  await waitFor(() => expect(onDone).toHaveBeenCalled())
  expect(by('PUT')[1]!.body).toMatchObject({ acceptReaders: ['builder', 'reviewer', 'designer'] })
})

test('a stored key is removed with the password alone; a key from elsewhere has no such button', async () => {
  const stored = provider({ key: { source: 'stored', last4: '0001' } })
  const { by, onDone, unmount } = open(
    { 'DELETE model-providers/demo/key': () => Response.json(provider()) },
    stored,
  )
  await screen.findByText(/could read this key: builder/)
  expect(button('Remove this key').disabled).toBe(true)
  type('Security password', PASSWORD)
  fireEvent.click(button('Remove this key'))
  await waitFor(() => expect(onDone).toHaveBeenCalledWith('removed'))
  expect(by('DELETE')[0]!.body).toEqual({ password: PASSWORD })
  unmount()
  open()
  await screen.findByText(/could read this key: builder/)
  expect(screen.queryByRole('button', { name: 'Remove this key' })).toBeNull()
})

// R2-13i and R2-13j: any order of readers changing, ticks and saves.
type Step = 'tick' | 'refetch' | 'save' | number
test('a key is sent only with the list that stood there at the tick, and never outlives the panel', async () => {
  const lists = [[], [reader('builder')], READERS, [READERS[0]!, reader('reviewer')]]
  const step: fc.Arbitrary<Step> = fc.oneof(
    fc.constantFrom('tick' as const, 'refetch' as const, 'save' as const),
    fc.nat(lists.length - 1),
  )
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 4, maxLength: 14 }), async (steps) => {
      let now = READERS
      const { by, queryClient, unmount, onDone } = open({
        'GET model-providers/key-readers': () => Response.json({ items: now }),
        [PATH]: (body) => {
          const asked = (body as { acceptReaders: string[] }).acceptReaders
          return asked.join() === now.map((item) => item.agentId).join()
            ? Response.json(provider())
            : refusal('readers_changed', 409, now)
        },
      })
      try {
        const box = () => screen.queryByRole<HTMLInputElement>('checkbox')
        const shown = () =>
          screen.getByRole('group', { name: 'Who could read this key' }).textContent
        const seen = () => lists.find((list) => shown()!.includes(readersLine(list)))
        await waitFor(() => expect(seen()).toBeDefined())
        let agreed: (typeof lists)[number] | null = null
        let saved = false
        for (const one of steps) {
          if (saved) break
          type('API key', KEY)
          type('Security password', PASSWORD)
          if (typeof one === 'number') now = lists[one]!
          else if (one === 'refetch') {
            await act(() => queryClient.refetchQueries({ queryKey: keyReadersQuery.queryKey }))
            await waitFor(() => expect(shown()).toContain(readersLine(now)))
          } else if (one === 'tick') {
            if (!box()) continue
            fireEvent.click(box()!)
            agreed = box()!.checked ? seen()! : null
          } else {
            const before = by('PUT').length
            const list = seen()!
            await act(async () => fireEvent.click(button('Save key')))
            await waitFor(() => expect(screen.queryByText('Working…')).toBeNull())
            const requests = by('PUT').slice(before)
            // Sent exactly when what stands there is what was agreed to; an empty list needs no tick.
            const may =
              list.length === 0 || (agreed !== null && readersLine(agreed) === readersLine(list))
            expect(requests).toHaveLength(may ? 1 : 0)
            if (!may) continue
            expect(requests[0]!.body).toMatchObject({
              acceptReaders: list.map((item) => item.agentId),
            })
            saved = onDone.mock.calls.length > 0
            agreed = null
          }
        }
        unmount()
        for (const secret of [KEY, PASSWORD]) expect(whereIs(queryClient, secret)).toEqual([])
      } finally {
        cleanup()
      }
    }),
    { numRuns: 40 },
  )
}, 60_000)
