import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { LINKS } from './app-words.ts'
import { doing, openApps, refusal, testApp, version, type Stage } from './apps-test-helpers.tsx'

const provider = (id: string) => ({
  ...{ id, kind: 'openai-compatible', label: id === 'here' ? 'This computer' : id },
  ...{ baseUrl: 'https://models.example', local: id === 'here', pricing: 'none', key: null },
  ...{ keyProblem: null, inUseBy: [] },
})
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = vi.fn()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
async function settings(over: Parameters<typeof testApp>[0] = {}) {
  const stage = await openApps([testApp(over)], {
    path: '/b/apps/timer?view=settings',
    others: {
      '/api/model-providers': () => ({ items: [provider('here')] }),
      '/api/model-providers/here/models': () => ({
        items: [{ model: 'small', label: 'Small', contextTokens: null }],
      }),
    },
  })
  await screen.findByText('Keeping it fresh')
  return stage
}
const press = (name: string | RegExp) =>
  doing(() => fireEvent.click(screen.getByRole('button', { name })))
const choose = (name: string, value: string) =>
  doing(() => fireEvent.change(screen.getByLabelText(name), { target: { value } }))
const bodies = (stage: Stage) => stage.asked.map((one) => one.body)
const LOST = 'Score didn’t answer, so this may not have been saved'

test('refresh: saved, refused, lost without being done, lost but done', async () => {
  const stage = await settings()
  stage.next.push(refusal(409, 'Score can’t renew an app on a schedule yet.'), 'dropped', 'done')
  const list = () => screen.getByLabelText<HTMLSelectElement>('Refresh its data')
  await choose('Refresh its data', '0 7 * * *')
  expect(screen.getByRole('alert').textContent).toContain('can’t renew an app on a schedule yet')
  expect(list().value).toBe('never')
  await choose('Refresh its data', 'on_open')
  expect(screen.getByRole('alert').textContent).toContain(LOST)
  expect(list().value).toBe('never')
  await choose('Refresh its data', 'on_open')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(list().value).toBe('on_open')
  expect(screen.getByText('Saved.')).toBeTruthy()
  await choose('Refresh its data', 'never')
  expect(list().value).toBe('never')
  expect(bodies(stage)).toEqual([
    { refresh: { schedule: '0 7 * * *', timezone: 'UTC' } },
    ...[{ refresh: 'on_open' }, { refresh: 'on_open' }, { refresh: 'never' }],
  ])
})

test('refresh at another time: nothing is sent before Save, and the job’s time is shown afterwards', async () => {
  const stage = await settings()
  await choose('Refresh its data', 'another')
  expect(stage.asked).toEqual([])
  await choose('Day', 'weekdays')
  await choose('Time', '09:30')
  await press('Save')
  expect(bodies(stage)).toEqual([{ refresh: { schedule: '30 9 * * 1-5', timezone: 'UTC' } }])
  expect(screen.queryByLabelText('Time')).toBeNull()
  expect(screen.getByRole('link', { name: 'See what is scheduled' })).toBeTruthy()
})

test('the switch of asking a model: saved at once; refused or lost, it stays where it was', async () => {
  const stage = await settings()
  const turn = () => doing(() => fireEvent.click(screen.getByRole('switch')))
  stage.next.push(refusal(409, 'Not now.'), 'dropped', 'done')
  for (const words of ['Not now.', LOST]) {
    await turn()
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false')
    expect(screen.getByRole('alert').textContent).toContain(words)
  }
  await turn()
  expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(bodies(stage)).toEqual(Array(3).fill({ asksModel: true }))
  expect(screen.getByRole('switch').closest('[data-protected]')!.className).toContain('app-asks')
})

test('limits and model: only what changed is sent; a limit that isn’t a number is not', async () => {
  const stage = await settings()
  await choose('Daily token limit', 'lots')
  await choose('Daily limit in US dollars', '1,50')
  await press('Save limits and model')
  expect(stage.asked).toEqual([])
  expect(screen.getAllByRole('alert')).toHaveLength(2)
  expect(screen.getByLabelText(/^Daily token limit/).getAttribute('aria-invalid')).toBe('true')
  // What was typed is still there to be put right.
  expect((screen.getByLabelText(/^Daily token limit/) as HTMLInputElement).value).toBe('lots')
  await doing(() => fireEvent.change(screen.getByLabelText(/^Daily token/), { target: { value: '50,000' } })) // prettier-ignore
  await doing(() => fireEvent.change(screen.getByLabelText(/^Daily limit/), { target: { value: '1.50' } })) // prettier-ignore
  stage.next.push(refusal(400, 'Say what to change.'), 'dropped', 'done')
  await press('Save limits and model')
  expect(screen.getByRole('alert').textContent).toContain('Say what to change.')
  await press('Save limits and model')
  expect(screen.getByRole('alert').textContent).toContain(LOST)
  expect((screen.getByLabelText('Daily token limit') as HTMLInputElement).value).toBe('50,000')
  await press('Save limits and model')
  expect(screen.getByText('Saved.')).toBeTruthy()
  expect(bodies(stage)).toEqual(Array(3).fill({ limits: { tokensPerDay: 50_000, moneyPerDay: 1.5 } })) // prettier-ignore

  await choose('Endpoint', 'here')
  await press('Save limits and model')
  expect(screen.getByRole('alert').textContent).toContain(
    'Choose an endpoint and one of its models.',
  )
  await screen.findByRole('option', { name: 'Small' })
  await choose('Model', 'small')
  await press('Save limits and model')
  expect(stage.asked.at(-1)!.body).toEqual({ model: { providerId: 'here', model: 'small' } })
  expect(screen.getByText(/What the app writes goes to This computer, model small/)).toBeTruthy()
})

test('what another window saves shows here, but not over what is being typed', async () => {
  const stage = await settings()
  await choose('Daily token limit', '7')
  stage.apps[0]!.limits = { tokensPerDay: 9000, moneyPerDay: 3 }
  await stage.tell('app.upserted', { ...stage.apps[0], deleted: false })
  expect(await screen.findByDisplayValue('3')).toBe(screen.getByLabelText('Daily limit in US dollars')) // prettier-ignore
  expect((screen.getByLabelText('Daily token limit') as HTMLInputElement).value).toBe('7')
})

test('versions: going back, and deleting an old one after asking; refused, lost and done', async () => {
  const stage = await settings({ version: 3, versions: [version(3), version(2), version(1)] })
  const old = () => screen.getByText('Version 1').closest('li')!
  expect(within(screen.getByText('Version 3 · now').closest('li')!).queryAllByRole('button')).toEqual([]) // prettier-ignore
  stage.next.push(refusal(409, 'This app has 50 versions. Delete an old one first.'), 'dropped', 'done') // prettier-ignore
  await press('Go back to version 1')
  expect(screen.getByRole('alert').textContent).toContain('Delete an old one first.')
  await press('Go back to version 1')
  expect(screen.getByRole('alert').textContent).toContain(LOST)
  await press('Go back to version 1')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(await screen.findByText('Version 4 · now')).toBeTruthy()
  expect(stage.asked.map((one) => one.path)).toEqual(Array(3).fill('/api/apps/timer/versions/1/restore')) // prettier-ignore

  await doing(() => fireEvent.click(within(old()).getByText('Delete')))
  expect(stage.asked).toHaveLength(3)
  await doing(() => fireEvent.click(within(document.querySelector('dialog')!).getByText('Delete version'))) // prettier-ignore
  expect(stage.asked.at(-1)).toMatchObject({ method: 'DELETE', path: '/api/apps/timer/versions/1' })
  expect(screen.queryByText('Version 1')).toBeNull()
})

test('a long list is cut, but never without the version that runs', async () => {
  const many = Array.from({ length: 12 }, (_, index) => version(12 - index, index === 0 ? { state: 'waiting' } : {})) // prettier-ignore
  await settings({ version: 2, waiting: 12, versions: many })
  expect(screen.getByText('Version 2 · now')).toBeTruthy()
  expect(screen.queryByText('Version 6')).toBeNull()
  await press('Show all 12 versions')
  expect(screen.getByText('Version 6')).toBeTruthy()
})

test('what the app can’t do is said in sentences', async () => {
  await settings({ problems: ['A picture comes from another site.'] })
  expect(screen.getByText('What doesn’t work in this page')).toBeTruthy()
  expect(screen.getByText('A picture comes from another site.')).toBeTruthy()
  expect(screen.getByText('None. The app cannot reach the network.')).toBeTruthy()
  expect(screen.getByText(LINKS)).toBeTruthy()
})

test('another name: sent without its outer spaces, refused in words, and shown everywhere at once', async () => {
  const stage = await settings()
  const field = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' })
  const rename = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Rename' })
  const type = (value: string) => doing(() => fireEvent.change(field(), { target: { value } }))
  expect(field().value).toBe('standup timer')
  expect(rename().disabled).toBe(true)
  for (const same of ['', '   ', ' standup timer ']) {
    await type(same)
    expect(rename().disabled).toBe(true)
  }
  stage.next.push(refusal(409, 'Not now.'))
  await type(' Our timer ')
  await press('Rename')
  expect(screen.getByRole('alert').textContent).toBe('Not now.')
  expect(field().value).toBe(' Our timer ')
  await press('Rename')
  expect(bodies(stage)).toEqual([{ name: 'Our timer' }, { name: 'Our timer' }])
  expect(field().value).toBe('Our timer')
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Our timer')
  expect(screen.getByText('Saved.')).toBeTruthy()
})

test('what went wrong with the last refresh is said in the server’s own sentence', async () => {
  await settings({ refresh: 'on_open', refreshProblem: 'Work is paused.' })
  expect(screen.getByText('Work is paused.')).toBeTruthy()
})
