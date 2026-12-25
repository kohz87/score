import type { AgentSummary, PriceStatus } from '@score/contract'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { agents, disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import { EndpointsCard } from './EndpointsCard.tsx'
import { PricesCard } from './PricesCard.tsx'
import { button, field, provider, reader, refusal, serve } from './providers-test-utils.tsx'

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const change = (name: string, value: string) => fireEvent.change(field(name), { target: { value } })
const team: AgentSummary[] = agents

test('an endpoint is added under the ID its name makes, and its key is asked for next', async () => {
  let items = [provider()]
  const made = provider({ id: 'openrouter', label: 'OpenRouter' })
  const { by } = serve({
    'GET model-providers': () => Response.json({ items }),
    'GET model-providers/key-readers': () => Response.json({ items: [reader('builder')] }),
    'POST model-providers': () => {
      items = [...items, made]
      return Response.json(made, { status: 201 })
    },
  })
  renderInRoom(<EndpointsCard agents={team} />)
  await screen.findByText('Demo models')
  fireEvent.click(button('Add endpoint'))
  fireEvent.click(button('OpenRouter'))
  expect(field('Name').value).toBe('OpenRouter')
  expect(field('What it costs').value).toBe('list')
  fireEvent.click(button('Add endpoint'))
  expect(await screen.findByRole('form', { name: 'Key for OpenRouter' })).toBeDefined()
  expect(by('POST')).toMatchObject([
    {
      body: {
        id: 'openrouter',
        kind: 'openai-compatible',
        baseUrl: 'https://openrouter.ai/api/v1',
        local: false,
        pricing: 'list',
      },
    },
  ])
})

test('a lost answer is asked for again with the same request; another draft is another request', async () => {
  const answers = [
    () => Promise.reject(new TypeError('lost')),
    () => refusal('conflict'),
    () => refusal('bad_address', 400, undefined, 'Plain http needs a local address.'),
  ]
  const { by } = serve({
    'GET model-providers': () => Response.json({ items: [] }),
    'POST model-providers': () => answers.shift()!(),
  })
  renderInRoom(<EndpointsCard agents={team} />)
  await screen.findByText(/None yet/)
  fireEvent.click(button('Add endpoint'))
  change('Name', 'My server')
  change('Address', 'https://models.example.com/v1')
  fireEvent.click(button('Add endpoint'))
  expect((await screen.findByRole('alert')).textContent).toMatch(/didn’t answer/)
  fireEvent.click(button('Add endpoint'))
  expect(await screen.findByText(/This name’s ID is or was used/)).toBeDefined()
  change('Name', 'My other server')
  fireEvent.click(button('Add endpoint'))
  expect(await screen.findByText('Plain http needs a local address.')).toBeDefined()
  const [first, again, other] = by('POST').map((item) => item.key)
  expect(first).toBeTruthy()
  expect(again).toBe(first)
  expect(other).not.toBe(first)
  // What was typed is still there.
  expect(field('Address').value).toBe('https://models.example.com/v1')
})

test('a local address says that nothing protects the key on its way, and may be free', async () => {
  serve({ 'GET model-providers': () => Response.json({ items: [] }) })
  renderInRoom(<EndpointsCard agents={team} />)
  await screen.findByText(/None yet/)
  fireEvent.click(button('Add endpoint'))
  const prices = () => [...field('What it costs').querySelectorAll('option')].map((o) => o.value)
  expect(prices()).toEqual(['person', 'none'])
  expect(screen.queryByRole('note')).toBeNull()
  fireEvent.click(field(/runs on this computer/))
  expect(screen.getByRole('note').textContent).toMatch(/cross the network unprotected/)
  expect(prices()).toEqual(['free', 'person', 'none'])
  change('What it costs', 'free')
  fireEvent.click(field(/runs on this computer/))
  expect(field('What it costs').value).toBe('person')
})

test('an endpoint in use names the agents, before and after the server says so', async () => {
  const { by } = serve({
    'GET model-providers': () =>
      Response.json({ items: [provider({ inUseBy: ['lead', 'builder'] })] }),
    'DELETE model-providers/demo': () => refusal('provider_in_use', 409, ['lead', 'reviewer']),
  })
  renderInRoom(<EndpointsCard agents={team} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Remove Demo models' }))
  const panel = await screen.findByRole('group', { name: /Remove Demo models/ })
  expect(panel.textContent).toContain('lead and builder use this endpoint.')
  fireEvent.click(within(panel).getByRole('button', { name: /^Remove/ }))
  expect(await screen.findByText(/lead and reviewer use this endpoint\./)).toBeDefined()
  expect(by('DELETE')).toHaveLength(1)
})

test('a key from the environment has no key button', async () => {
  serve({
    'GET model-providers': () =>
      Response.json({ items: [provider({ key: { source: 'environment', last4: 'wxyz' } })] }),
  })
  renderInRoom(<EndpointsCard agents={team} />)
  expect(await screen.findByText('Key …wxyz, from the environment')).toBeDefined()
  expect(screen.queryByRole('button', { name: /key/i })).toBeNull()
})

const status: PriceStatus = {
  source: 'the price list',
  fetchedAt: '2026-12-03T09:00:00.000Z',
  stale: false,
  held: 2,
  updateDaily: true,
  lastProblem: null,
}
test('Prices: their day, what was held, the daily switch and a check now', async () => {
  const { by } = serve({
    'GET settings/prices': () => Response.json(status),
    'GET model-providers': () => Response.json({ items: [provider({ pricing: 'list' })] }),
    'PUT settings/prices': (body) => Response.json({ ...status, ...(body as object) }),
    'POST settings/prices/check': () => refusal('provider_error', 502),
  })
  renderInRoom(<PricesCard />)
  expect(await screen.findByText('Prices from 3 December 2026.')).toBeDefined()
  expect(screen.getByText(/^2 prices were kept at their old value/)).toBeDefined()
  // No fields for prices where they come from the list.
  expect(screen.queryByRole('group', { name: /Prices of/ })).toBeNull()
  const daily = screen.getByRole<HTMLInputElement>('switch', { name: 'Update prices every day' })
  fireEvent.click(daily)
  await waitFor(() => expect(daily.checked).toBe(false))
  expect(by('PUT')[0]!.body).toEqual({ updateDaily: false })
  fireEvent.click(button('Check prices now'))
  expect((await screen.findByRole('alert')).textContent).toMatch(/The old prices stay/)
})

test('a typed price: an empty cache price stays unknown, never 0, and a wrong one can’t be saved', async () => {
  const { by } = serve({
    'GET settings/prices': () => Response.json(status),
    'GET model-providers': () => Response.json({ items: [provider()] }),
    'GET model-providers/demo/prices': () => Response.json({ items: [] }),
    'PUT model-providers/demo/prices': (body) => Response.json(body),
  })
  renderInRoom(<PricesCard />)
  expect(await screen.findByText(/is “not known” in Reports/)).toBeDefined()
  fireEvent.click(button('Add a price'))
  change('Model', 'large-1')
  change('Input', '3')
  expect(button('Save price').disabled).toBe(true)
  change('Output', '15 dollars')
  expect(button('Save price').disabled).toBe(true)
  expect(screen.getByText(/A price is a number/)).toBeDefined()
  change('Output', '15')
  fireEvent.click(button('Save price'))
  expect(await screen.findByText('Saved the price of large-1.')).toBeDefined()
  expect(by('PUT')[0]!.body).toEqual({
    model: 'large-1',
    inputUsd: 3,
    outputUsd: 15,
    cacheReadUsd: null,
    cacheWriteUsd: null,
  })
})

test('whether a model takes pictures: shown, and sent only when the person says so', async () => {
  const price = { model: 'large-1', inputUsd: 3, outputUsd: 15, cacheReadUsd: null, cacheWriteUsd: null } // prettier-ignore
  const { by } = serve({
    'GET settings/prices': () => Response.json(status),
    'GET model-providers': () => Response.json({ items: [provider()] }),
    'GET model-providers/demo/prices': () =>
      Response.json({ items: [price, { ...price, model: 'small-1' }], pictures: ['large-1'] }),
    'PUT model-providers/demo/prices': (body) => Response.json(body),
  })
  renderInRoom(<PricesCard />)
  expect(await screen.findAllByText(/takes pictures/)).toHaveLength(1)
  const takes = () => screen.getByRole<HTMLInputElement>('checkbox', { name: 'This model takes pictures' }) // prettier-ignore
  fireEvent.click(button('Change the price of large-1'))
  expect(takes().checked).toBe(true)
  fireEvent.click(button('Save price'))
  expect(await screen.findByText('Saved the price of large-1.')).toBeDefined()
  expect(by('PUT')[0]!.body).toEqual(price)

  fireEvent.click(button('Change the price of small-1'))
  expect(takes().checked).toBe(false)
  fireEvent.click(takes())
  fireEvent.click(button('Save price'))
  expect(await screen.findByText('Saved the price of small-1.')).toBeDefined()
  expect(by('PUT')[1]!.body).toEqual({ ...price, model: 'small-1', pictures: true })
})

test('S6-3: a context length is typed beside the price, shown, and sent only when it changes', async () => {
  const price = {
    model: 'large-1',
    inputUsd: 3,
    outputUsd: 15,
    cacheReadUsd: null,
    cacheWriteUsd: null,
  }
  const { by } = serve({
    'GET settings/prices': () => Response.json(status),
    'GET model-providers': () => Response.json({ items: [provider()] }),
    'GET model-providers/demo/prices': () =>
      Response.json({ items: [price], contextTokens: [{ model: 'large-1', tokens: 32000 }] }),
    'PUT model-providers/demo/prices': () => new Response(null, { status: 204 }),
  })
  renderInRoom(<PricesCard />)
  expect(await screen.findByText(/context 32,000 tokens/)).toBeDefined()
  const open = () => fireEvent.click(button('Change the price of large-1'))
  open()
  expect(field('Context length, in tokens').value).toBe('32000')
  expect(screen.getByText(/summarise a long chat in time and to limit how long/)).toBeDefined()
  fireEvent.click(button('Save price'))
  await screen.findByText('Saved the price of large-1.')
  open()
  change('Context length, in tokens', 'a lot')
  expect(button('Save price').disabled).toBe(true)
  expect(screen.getByText(/A context length is a whole number/)).toBeDefined()
  change('Context length, in tokens', '128k')
  fireEvent.click(button('Save price'))
  await waitFor(() => expect(by('PUT')).toHaveLength(2))
  expect(by('PUT').map((put) => put.body)).toEqual([price, { ...price, contextTokens: 128_000 }])
})
