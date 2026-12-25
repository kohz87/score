import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { openApp } from '../home/home-test-helpers.tsx'
import { choices, looking, lookOn, lookServer } from '../home/looking-test-helpers.ts'

// U5-1aj: the switches of looking around and of the brief, in Settings, Rules (RT.U5-1, step C).

const card = (name: string) => screen.findByRole('region', { name })
const choose = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } })
const isOn = (field: HTMLElement) => (field as HTMLInputElement).checked
const LOOK = 'Look around by itself'

test('U5-1aj: switching it on first says what it reads, how often and for how much; only "Turn on" saves', async () => {
  openApp('/b/settings/rules')
  const look = await card(LOOK)
  expect(look.getAttribute('data-protected')).toBe('flex')
  fireEvent.click(within(look).getByRole('checkbox'))
  expect(
    await within(look).findByText(
      'lead will read tasks, rooms, boards and apps and notes every hour between 08:00 and 20:00, for at most $0.50 a day.',
    ),
  ).toBeTruthy()
  fireEvent.click(within(look).getByRole('button', { name: 'Mail' }))
  choose(within(look).getByLabelText('How often'), '3')
  choose(within(look).getByLabelText('At most a day'), '1')
  expect(
    within(look).getByText(/notes and Mail every 3 hours .* at most \$1\.00 a day/),
  ).toBeTruthy()
  expect(lookServer.puts).toEqual([])
  fireEvent.click(within(look).getByRole('button', { name: 'Turn on' }))
  await waitFor(() => expect(lookServer.puts).toHaveLength(1))
  expect(lookServer.puts[0]).toMatchObject({
    agentId: 'lead',
    look: {
      ...{ on: true, everyHours: 3, usdPerDay: 1, sources: ['lists', 'notes', 'mcp:mail'] },
      model: { providerId: 'p1', model: 'small' },
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
  })
  expect(await within(look).findByText(/\$0\.00 used today/)).toBeTruthy()
  expect(isOn(within(look).getByRole('checkbox'))).toBe(true)
})

test('U5-1aj: Cancel leaves nothing behind', async () => {
  openApp('/b/settings/rules')
  const look = await card(LOOK)
  fireEvent.click(within(look).getByRole('checkbox'))
  fireEvent.click(await within(look).findByRole('button', { name: 'Cancel' }))
  expect(isOn(within(look).getByRole('checkbox'))).toBe(false)
  expect(document.activeElement).toBe(within(look).getByRole('checkbox'))
  expect(lookServer.puts).toEqual([])
})

test('U5-1aj: without a price it can’t be switched on, and the page says why; another model with a price can', async () => {
  const { models } = choices()
  lookServer.choices = choices({ models: models.filter(({ own }) => !own), cheapest: null })
  openApp('/b/settings/rules')
  const look = await card(LOOK)
  fireEvent.click(within(look).getByRole('checkbox'))
  expect((await within(look).findByRole('alert')).textContent).toMatch(/knows no price/)
  expect(within(look).getByRole('button', { name: 'Turn on' })).toHaveProperty('disabled', true)
  choose(within(look).getByLabelText('Model'), JSON.stringify(['p2', 'other']))
  expect(within(look).getByRole('button', { name: 'Turn on' })).toHaveProperty('disabled', false)
})

test('U5-1aj: when it is on each choice counts at once; one that can’t be kept isn’t sent; a refused one goes back', async () => {
  lookServer.main = looking({ look: lookOn(), usedToday: 0.12 })
  openApp('/b/settings/rules')
  const look = await card(LOOK)
  expect(await within(look).findByText(/^\$0\.12 used today/)).toBeTruthy()
  fireEvent.click(within(look).getByRole('button', { name: /Tasks, rooms/ }))
  expect(within(look).getByRole('alert').textContent).toContain(
    'Choose what it looks at. Not saved yet.',
  )
  expect(lookServer.puts).toEqual([])
  fireEvent.click(within(look).getByRole('button', { name: 'Notes' }))
  await waitFor(() => expect(lookServer.puts).toHaveLength(1))
  expect(lookServer.puts[0]!.look!.sources).toEqual(['notes'])
  lookServer.refuse = [{ status: 422, code: 'limit_low', message: 'One question can cost more.' }]
  choose(await within(look).findByLabelText('At most a day'), '0.25')
  expect((await within(look).findByRole('alert')).textContent).toContain(
    'One question can cost more.',
  )
  expect(within(look).getByLabelText('At most a day')).toHaveProperty('value', '0.5')
  fireEvent.click(within(look).getByRole('checkbox'))
  await waitFor(() => expect(lookServer.puts.at(-1)!.look!.on).toBe(false))
  await waitFor(() => expect(within(look).queryByLabelText('Model')).toBeNull())
})

test('U5-1aj: the brief: a time before noon, and Telegram only when it is linked', async () => {
  openApp('/b/settings/rules')
  const brief = await card('Morning brief')
  fireEvent.click(within(brief).getByRole('checkbox'))
  await waitFor(() => expect(lookServer.puts).toHaveLength(1))
  expect(lookServer.puts[0]).toMatchObject({ brief: { on: true, at: '08:00', telegram: false } })
  const time = await within(brief).findByLabelText('Time')
  fireEvent.change(time, { target: { value: '13:00' } })
  fireEvent.blur(time)
  expect(within(brief).getByRole('alert').textContent).toContain('Choose a time before 12:00')
  expect(lookServer.puts).toHaveLength(1)
  fireEvent.change(time, { target: { value: '07:30' } })
  fireEvent.blur(time)
  await waitFor(() => expect(lookServer.puts.at(-1)!.brief!.at).toBe('07:30'))
  expect(within(brief).queryByText(/Telegram/)).toBeNull()
})

test('U5-1aj: the switch for Telegram', async () => {
  const { brief: off } = looking()
  lookServer.main = looking({ telegramLinked: true, brief: { ...off, on: true } })
  openApp('/b/settings/rules')
  const brief = await card('Morning brief')
  fireEvent.click(within(brief).getByRole('checkbox', { name: /Telegram/ }))
  await waitFor(() => expect(lookServer.puts[0]?.brief?.telegram).toBe(true))
})
