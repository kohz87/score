import type { OutsideFolder } from '@score/contract'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import { boldTasksState as state, card, detailOf, json, mount, posts, task } from './BoldTasks-helpers.tsx' // prettier-ignore

// RT.U5-6: work that waits for the person's Start: its whole text before every Start, its time, and the folders whose files held it up.

const FOLDER = '/work/shop'
const start = (more: object = {}) => ({ wanted: false, at: null, timezone: null, by: 'lead', rule: 'done', after: [], late: null, ...more }) // prettier-ignore
const asking = (id: string, more: object = {}, need: object = {}) => {
  const one = task(id, {
    ...{ by: 'score', column: 'needs_you', roomId: null, hermesStatus: 'todo', start: start() },
    need: { kind: 'start', why: 'Read it before you start it.', choices: [], ...need },
    ...more,
  })
  state.details[id] = detailOf(one, { body: `All of ${id}.` })
  return one
}
const inTwoHours = () => new Date(Date.now() + 26 * 3_600_000).toISOString()
const bodies = () => posts().map((item) => JSON.parse(String(item.init!.body)) as unknown)
const block = () => screen.findByLabelText('Needs you', { selector: 'div' })

let folders: OutsideFolder[] = []
const cleared: unknown[] = []
beforeEach(() => {
  folders = []
  cleared.length = 0
  const before = fetch
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    if (url === '/api/workspaces/outside') return Promise.resolve(json({ folders }))
    if (url === '/api/workspaces/outside/clear') {
      cleared.push(JSON.parse(String(init!.body)))
      folders = []
      return Promise.resolve(new Response(null, { status: 204 }))
    }
    return before(url, init)
  })
})

test('Start on the board opens the details, where the whole text stands; it starts nothing yet', async () => {
  state.tasks = [asking('t1')]
  mount()
  await screen.findByRole('button', { name: 'T1 Task t1' })
  fireEvent.click(within(card('t1')).getByRole('button', { name: 'Start: Task t1' }))
  await within(await block()).findByText('All of t1.')
  expect(posts()).toEqual([])
})

test('late work shows its whole text too before “Start now”, on the board and in the details', async () => {
  const need = { kind: 'late', why: 'Its time passed, and Score couldn’t start it then.' }
  const late = { hermesStatus: 'blocked', start: start({ late: '2026-12-24T09:00:00.000Z' }) }
  state.tasks = [asking('t1', late, need)]
  mount()
  await screen.findByRole('button', { name: 'T1 Task t1' })
  fireEvent.click(within(card('t1')).getByRole('button', { name: 'Start now: Task t1' }))
  await within(await block()).findByText('All of t1.')
  expect(posts()).toEqual([])
})

test('a time that is still to come is said on its button, with “Start now” beside it', async () => {
  state.tasks = [asking('t1', { start: start({ at: inTwoHours() }) })]
  mount('/b/tasks/t1')
  const one = within(await block())
  await one.findByText('All of t1.')
  const names = one.getAllByRole('button').map(({ textContent }) => textContent)
  expect(names).toEqual([expect.stringMatching(/^Start (tomorrow|\w+day) \d+:\d\d$/), 'Start now', 'Leave it']) // prettier-ignore
  fireEvent.click(one.getByRole('button', { name: 'Start now' }))
  await waitFor(() => expect(bodies()).toEqual([expect.objectContaining({ action: 'start_now' })]))
})

test('“Start several” shows the whole text of each, and starts none that could not be read', async () => {
  state.tasks = [asking('t1'), asking('t2'), asking('t3')]
  delete state.details['t3']
  mount()
  fireEvent.click(await screen.findByRole('button', { name: 'Start several (3)' }))
  const list = within(screen.getByRole('list', { name: 'Tasks that wait for your Start' }))
  await list.findByText('All of t1.')
  await list.findByText('All of t2.')
  await list.findByText(/Couldn’t load the text/)
  const press = () => screen.getByRole<HTMLButtonElement>('button', { name: /^Start \d$/ })
  expect(press().disabled).toBe(true)
  fireEvent.click(list.getByRole('checkbox', { name: /^T3/ }))
  expect(press().disabled).toBe(false)
  fireEvent.click(press())
  await screen.findByText('Started 2.')
  const seen = state.tasks[0]!.updatedAt
  expect(bodies()).toEqual([
    { action: 'start', from: 'needs_you', seen },
    { action: 'start', from: 'needs_you', seen },
  ])
})

test('a task that waits for work it gave out says which, and what holds that', async () => {
  const gaveOut = [
    { id: 't8', key: 'T-8', at: inTwoHours(), after: [], asks: false, paused: false },
    { id: 't9', key: 'T-9', at: null, after: [], asks: true, paused: false },
  ]
  state.tasks = [task('t1', { by: 'score', badge: { kind: 'waits_for_work', label: 'Waits' }, gaveOut })] // prettier-ignore
  mount()
  await screen.findByRole('button', { name: 'T1 Task t1' })
  expect(card('t1').textContent).toMatch(
    /Waits for T-8, which starts (tomorrow|\w+day) \d+:\d\d, and for T-9, which needs you\./,
  )
})

test('the folder that held it up: what is known of each file, “This folder is fine”, and still no start by itself', async () => {
  const at = '2026-12-20T08:00:00.000Z'
  folders = [
    {
      ...{ folder: FOLDER, more: 3, working: false, seen: at },
      files: [
        { path: 'notes.md', source: 'strangers', at, how: 'written' },
        { path: '', source: 'web', at, how: 'changed' },
      ],
    },
  ]
  state.tasks = [asking('t1', {}, { folders: [FOLDER] })]
  mount('/b/tasks/t1')
  const one = within(await block())
  expect(one.getByText(/^The words came from files in/).textContent).toContain(FOLDER)
  fireEvent.click(one.getByRole('button', { name: 'Look at the files' }))
  const files = await one.findByRole('list', { name: 'Files from outside' })
  expect(files.textContent).toMatch(/notes\.mdWritten by an agent that had read mail or words of other people, /) // prettier-ignore
  expect(files.textContent).toMatch(/The whole folder \(too many files to look through\)Changed while an agent worked here that had read the web, /) // prettier-ignore
  expect(files.textContent).toContain('And 3 more.')
  expect(one.getByRole('group', { name: FOLDER }).getAttribute('data-protected')).toBe('flex')
  fireEvent.click(one.getByRole('button', { name: 'This folder is fine' }))
  await one.findByText(
    /Nothing from outside stands in \/work\/shop any more\. This task still waits/,
  )
  expect(cleared).toEqual([{ folder: FOLDER, seen: at }])
  expect(posts().filter(({ url }) => url.includes('/actions'))).toEqual([])
})
