import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import { open, settingsState } from './BoldSettings-helpers.tsx'

// RT.U1-15: a live home that never saw a Hermes, without an agent. The whole app, over made-up answers.

const NOTICE = /Hermes was updated/
const answer = (body: unknown, status = 200) => Response.json(body, { status })
const inventory = {
  ...{ definitions: 0, versions: 0, bytes: 0 },
  ...{ maxDefinitions: 200, maxVersionsPerDefinition: 20 },
}
let teamRoomReads = 0
beforeEach(() => {
  settingsState.withoutHermes = true
  // The build isn't one Score has checked: there is none.
  settingsState.hermesTested = false
  teamRoomReads = 0
  const others = globalThis.fetch
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const { pathname } = new URL(String(input), 'http://x')
    if (pathname === '/api/agents') return Promise.resolve(answer({ asOfSeq: 0, items: [] }))
    if (pathname === '/api/model-providers') return Promise.resolve(answer({ items: [] }))
    if (pathname === '/api/routines') return Promise.resolve(answer({ items: [], unreadable: [] }))
    if (pathname === '/api/recipe-schedules') return Promise.resolve(answer({ items: [] }))
    if (pathname === '/api/workflows') return Promise.resolve(answer({ items: [], inventory }))
    if (pathname === '/api/team-room') {
      teamRoomReads += 1
      const error = { code: 'not_ready', message: 'The team room appears once there are agents.' }
      return Promise.resolve(answer({ error }, 404))
    }
    return others(input, init)
  })
})
/** What the page itself says, without the shell around it. */
const said = () => document.querySelector('.main')?.textContent ?? ''

test('the first page is the first run: an endpoint, then an agent, and no word of Hermes', async () => {
  open('/b')
  expect(
    await screen.findByRole('heading', { name: 'Where agents get their models' }),
  ).toBeDefined()
  expect(screen.getByRole('link', { name: 'Add a model endpoint' }).getAttribute('href')).toBe(
    '/b/settings/connections#api-endpoints',
  )
  expect(screen.getByRole('link', { name: 'Add your first agent' }).getAttribute('href')).toBe(
    '/b/agents?add=agent',
  )
  expect(screen.getByText(/Add an agent first\./)).toBeDefined()
  expect(document.body.textContent).not.toMatch(/Hermes/)
})

test('coming back to the first page looks for the team room again', async () => {
  const router = open('/b')
  await screen.findByRole('heading', { name: 'Where agents get their models' })
  await router.navigate('/b/agents')
  await screen.findByRole('heading', { name: 'No agents yet' })
  const before = teamRoomReads
  await router.navigate('/b')
  await waitFor(() => expect(teamRoomReads).toBeGreaterThan(before))
  expect(
    await screen.findByRole('heading', { name: 'Where agents get their models' }),
  ).toBeDefined()
})

test('Settings has no Hermes in its list, its engines, its updates and its version', async () => {
  const router = open('/b/settings/connections')
  expect(await screen.findByRole('row', { name: /Score runtime/ })).toBeDefined()
  await waitFor(() => expect(screen.queryByRole('button', { name: /^Advanced/ })).toBeNull())
  expect(said()).not.toMatch(/Hermes/)
  await router.navigate('/b/settings/system')
  expect(await screen.findByRole('heading', { name: 'Backups' })).toBeDefined()
  expect(said()).not.toMatch(/Hermes/)
  // An old link to the settings of Hermes lands where there is something.
  await router.navigate('/b/settings/advanced')
  await waitFor(() => expect(router.state.location.pathname).toBe('/b/settings/connections'))
})

test('Add an agent starts at Score’s own engine and offers nothing of Hermes', async () => {
  open('/b/agents?add=agent')
  const from = await screen.findByRole('radiogroup', { name: 'Start from' })
  await waitFor(() =>
    expect(
      within(from)
        .getAllByRole('radio')
        .map((one) => one.textContent?.trim()),
    ).toEqual(['A coding tool', expect.stringMatching(/^Score runtime/)]),
  )
  expect(
    within(from)
      .getByRole('radio', { name: /^Score runtime/ })
      .getAttribute('aria-checked'),
  ).toBe('true')
  fireEvent.click(within(from).getByRole('radio', { name: 'A coding tool' }))
  expect(screen.getByRole('dialog', { name: 'Add an agent' }).textContent).not.toMatch(/Hermes/)
})

test.each(['/b/agents', '/b/screens', '/b/workflows', '/b/workflows/scheduled'])(
  '%s says what to do next, and shows no notice',
  async (path) => {
    open(path)
    const link = await screen.findByRole('link', { name: /add your first agent/i })
    expect(link.getAttribute('href')).toBe('/b/agents?add=agent')
    expect(screen.queryByText(NOTICE)).toBeNull()
  },
)

test('a Hermes that was seen and changed still has its notice, above the page and never beside it', async () => {
  settingsState.withoutHermes = false
  open('/b/workflows')
  const notice = (await screen.findByText(NOTICE)).parentElement!
  expect(notice.getAttribute('data-protected')).toBe('flex')
  expect(notice.parentElement!.classList.contains('main')).toBe(true)
  const css = readFileSync(join(__dirname, 'bold-notices.css'), 'utf8')
  expect(css).toMatch(/\.main:has\(> \.bold-fence-notice\) \{\s*flex-direction: column;/)
})
