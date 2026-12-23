// RT.U1-10: the Designer: the list on the left, the first workflow in place, and the example a new team starts from.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { workflowFixtures } from '../../../../e2e/workflow-fixtures.ts'
import { setUpRecipeTests } from './BoldRecipes-helpers.tsx'

const { json, mount, onRequest, phoneMedia, requests } = setUpRecipeTests()

type Item = { id: string; name: string; archivedAt: string | null; activeRuns: number }
const list = workflowFixtures['/api/workflows'] as { items: Item[] }
const serve = (change: (items: Item[]) => Item[]) =>
  onRequest((url, init) =>
    url === '/api/workflows' && (init?.method ?? 'GET') === 'GET'
      ? json({ ...list, items: change(list.items) })
      : undefined,
  )
const side = () => screen.findByRole('navigation', { name: 'Workflows' })

test('the page opens with the first workflow in place: its list, canvas and first step, one request for one workflow', async () => {
  const router = mount('/b/workflows')
  const nav = await side()
  const row = await within(nav).findByRole('link', { name: /^Release notes/ })
  expect(row.getAttribute('aria-current')).toBe('page')
  expect(row.getAttribute('href')).toBe('/b/workflows/wf-release')
  expect(await within(nav).findByRole('link', { name: /lead decides\s*Built in/ })).toBeTruthy()
  expect(await screen.findByDisplayValue('Release notes')).toBeTruthy()
  expect(router.state.location.pathname).toBe('/b/workflows')
  const form = screen.getByRole('complementary', { name: 'Selected step' })
  expect(within(form).getByRole('heading', { name: 'Step 1: Draft the notes' })).toBeTruthy()
  // The last run opens in its chat (`/b?run=`), not on a run page.
  expect(screen.getByRole('link', { name: /^last: Running/ }).getAttribute('href')).toBe(
    '/b?run=brief-wfrun-1',
  )
  // The list asks for no workflow of its own: only the open one is read.
  const read = requests
    .map(({ url }) => url)
    .filter((url) => /^\/api\/workflows\/wf-[^/]+$/.test(url))
  expect(new Set(read)).toEqual(new Set(['/api/workflows/wf-release']))
})

test('the workflow opened first stays, whatever the list says later: a draft is never swapped away', async () => {
  let items = list.items
  onRequest((url, init) =>
    url === '/api/workflows' && (init?.method ?? 'GET') === 'GET'
      ? json({ ...list, items })
      : url.endsWith('/archive')
        ? json(list.items.find((item) => item.id === 'wf-draft'))
        : undefined,
  )
  mount('/b/workflows')
  const name = await screen.findByDisplayValue('Release notes')
  fireEvent.change(name, { target: { value: 'Mine' } })
  // Another workflow is saved elsewhere, so it is first now; an archive makes the page read the list again.
  items = [...list.items].reverse()
  const before = requests.filter(({ url }) => url === '/api/workflows').length
  fireEvent.click(screen.getByRole('button', { name: 'More' }))
  fireEvent.click(screen.getByRole('button', { name: 'Archive' }))
  await waitFor(() =>
    expect(requests.filter(({ url }) => url === '/api/workflows').length).toBeGreaterThan(before),
  )
  const nav = await side()
  await waitFor(() =>
    expect(within(nav).getAllByRole('link')[1]!.textContent).not.toMatch(/^Release notes/),
  )
  expect(screen.getByDisplayValue('Mine')).toBeTruthy()
  expect(
    within(nav)
      .getByRole('link', { name: /^Release notes/ })
      .getAttribute('aria-current'),
  ).toBe('page')
})

test('a deleted workflow leaves the list at once, and the next one opens', async () => {
  // The list read again after the delete never answers here: the row must not wait for it.
  let deleted = false
  onRequest((url, init) => {
    if (url === '/api/workflows/wf-release/delete-with-runs') {
      deleted = true
      return json({ deletedRuns: 2 })
    }
    if (url !== '/api/workflows' || (init?.method ?? 'GET') !== 'GET') return undefined
    const items = list.items.map((item) => ({ ...item, used: true }))
    return deleted
      ? json({ error: { code: 'x', message: 'later' } }, 500)
      : json({ ...list, items })
  })
  mount('/b/workflows')
  await screen.findByDisplayValue('Release notes')
  fireEvent.click(screen.getByRole('button', { name: 'More' }))
  fireEvent.click(screen.getByRole('button', { name: 'Delete with runs…' }))
  const dialog = await screen.findByRole('alertdialog')
  fireEvent.change(within(dialog).getByLabelText(/Type the workflow/), {
    target: { value: 'Release notes' },
  })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete workflow and runs' }))
  expect(await screen.findByText('Deleted the workflow.')).toBeTruthy()
  expect(await screen.findByDisplayValue('Release checks (draft)')).toBeTruthy()
  expect(screen.queryByRole('link', { name: /^Release notes/ })).toBeNull()
})

test('closing a run opened over the Designer keeps the draft under it', async () => {
  const router = mount('/b/workflows?run=brief-wfrun-1')
  const name = await screen.findByDisplayValue('Release notes')
  fireEvent.change(name, { target: { value: 'Mine' } })
  const sheet = await screen.findByRole('dialog', { name: /^Run:/, hidden: true })
  fireEvent.click(within(sheet).getByRole('button', { name: 'Close the run', hidden: true }))
  await waitFor(() => expect(router.state.location.search).toBe(''))
  expect(screen.getByDisplayValue('Mine')).toBeTruthy()
})

test('what was done to one workflow is not said on the next one opened', async () => {
  mount('/b/workflows/wf-release')
  fireEvent.change(await screen.findByDisplayValue('Release notes'), { target: { value: 'Mine' } })
  const save = screen.getByRole('button', { name: /^Save as version/ }) as HTMLButtonElement
  await waitFor(() => expect(save.disabled).toBe(false))
  fireEvent.click(save)
  expect(await screen.findByText('Saved as version 2.')).toBeTruthy()
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  fireEvent.click(within(await side()).getByRole('link', { name: /^Release checks/ }))
  expect(await screen.findByDisplayValue(/Release checks/)).toBeTruthy()
  expect(screen.queryByText('Saved as version 2.')).toBeNull()
})

test('with no workflow yet there is an example on the canvas, unsaved, that Score accepts as it stands', async () => {
  serve(() => [])
  mount('/b/workflows')
  expect(
    await screen.findByText('An example to start from. Change it to fit, then save it.'),
  ).toBeTruthy()
  expect(
    await screen.findByRole('button', { name: /Agent step Write the notes, builder/ }),
  ).toBeTruthy()
  expect(screen.getByRole('button', { name: /Agent step Check the notes, reviewer/ })).toBeTruthy()
  const save = screen.getByRole('button', { name: 'Save as version 1' }) as HTMLButtonElement
  await waitFor(() => expect(save.disabled).toBe(false))
  // A run uses a saved version, and the button says so.
  const run = screen.getByRole('button', { name: 'Run now' }) as HTMLButtonElement
  expect(run.disabled).toBe(true)
  expect(run.title).toMatch(/Save the workflow first/)
})

test('+ starts a new workflow; lead decides explains itself and starts a job', async () => {
  const router = mount('/b/workflows')
  fireEvent.click(await screen.findByRole('link', { name: 'New workflow' }))
  await waitFor(() => expect(router.state.location.pathname).toBe('/b/workflows/new'))
  expect(await screen.findByDisplayValue('Untitled workflow')).toBeTruthy()
  cleanup()
  mount('/b/workflows/lead-decides')
  expect(await screen.findByRole('heading', { name: 'lead decides' })).toBeTruthy()
  expect(screen.getByText(/nothing to edit here/)).toBeTruthy()
  expect(screen.getByRole('link', { name: /Run now/ }).getAttribute('href')).toBe('/b?start=job')
})

test('a long list can be searched; a short one has no field', async () => {
  mount('/b/workflows')
  await side()
  expect(screen.queryByRole('searchbox', { name: 'Find a workflow' })).toBeNull()
  cleanup()
  serve((items) => [
    ...items,
    ...Array.from({ length: 8 }, (_, n) => ({ ...items[0]!, id: `wf-x${n}`, name: `Extra ${n}` })),
  ])
  mount('/b/workflows')
  const nav = await side()
  const find = await screen.findByRole('searchbox', { name: 'Find a workflow' })
  fireEvent.change(find, { target: { value: 'release n' } })
  expect(within(nav).getByRole('link', { name: /^Release notes/ })).toBeTruthy()
  expect(within(nav).queryByRole('link', { name: /^Extra/ })).toBeNull()
  expect(within(nav).queryByRole('link', { name: /^lead decides/ })).toBeNull()
  fireEvent.change(find, { target: { value: 'zzz' } })
  expect(screen.getByText('No workflow matches “zzz”.')).toBeTruthy()
})

test('runs going are said in words, and archived workflows sit behind "Archived workflows · N"', async () => {
  serve((items) =>
    items.map((item) =>
      item.id === 'wf-draft'
        ? { ...item, archivedAt: '2026-11-01T10:00:00.000Z' }
        : item.id === 'wf-release'
          ? { ...item, activeRuns: 2 }
          : item,
    ),
  )
  mount('/b/workflows')
  const nav = await side()
  expect(
    await within(nav).findByRole('link', { name: /^Release notes\s*2 runs going/ }),
  ).toBeTruthy()
  expect(within(nav).queryByRole('link', { name: /Release checks/ })).toBeNull()
  fireEvent.click(within(nav).getByRole('button', { name: 'Archived workflows · 1' }))
  const archived = within(nav).getByRole('list', { name: 'Archived workflows' })
  expect(within(archived).getByRole('link', { name: 'Release checks (draft)' })).toBeTruthy()
  expect(
    within(archived).getByRole('button', { name: 'Unarchive Release checks (draft)' }),
  ).toBeTruthy()
})

test('a text button on these pages is the shell’s link: the class they once named had no style', () => {
  const here = join(__dirname)
  const files = readdirSync(here, { recursive: true, encoding: 'utf8' })
  const sources = files.filter((file) => /\.tsx$/.test(file) && !/\.test\.tsx$/.test(file))
  expect(sources.length).toBeGreaterThan(50)
  for (const file of sources)
    expect(readFileSync(join(here, file), 'utf8'), file).not.toMatch(/['"\s]bold-link['"\s]/)
  expect(readFileSync(join(here, 'bold-page.css'), 'utf8')).toMatch(/\.link\b/)
})

test('a narrow page is the list, then the workflow with a way back', async () => {
  phoneMedia()
  const router = mount('/b/workflows')
  const row = await within(await side()).findByRole('link', { name: /^Release notes/ })
  expect(screen.queryByRole('region', { name: 'Workflow editor' })).toBeNull()
  fireEvent.click(row)
  await waitFor(() => expect(router.state.location.pathname).toBe('/b/workflows/wf-release'))
  expect(await screen.findByDisplayValue('Release notes')).toBeTruthy()
  expect(screen.queryByRole('navigation', { name: 'Workflows' })).toBeNull()
  // No form covers the canvas until something is picked.
  expect(screen.queryByRole('complementary')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /^starts/ }))
  expect(screen.getByRole('complementary', { name: 'How it starts' }).className).toContain(
    'bold-rp-sheet',
  )
  expect(screen.getByRole('link', { name: '‹ Workflows' }).getAttribute('href')).toBe(
    '/b/workflows',
  )
})

test('the form changes what a step is, and keeps what it says', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  mount('/b/workflows/wf-release')
  const form = await screen.findByRole('complementary', { name: 'Selected step' })
  const said = (within(form).getByRole('combobox', { name: 'Instruction' }) as HTMLTextAreaElement)
    .value
  fireEvent.change(within(form).getByRole('combobox', { name: 'Type' }), {
    target: { value: 'gate' },
  })
  expect(
    (within(form).getByRole('combobox', { name: 'Question' }) as HTMLTextAreaElement).value,
  ).toBe(said)
  expect(screen.getByRole('button', { name: /^Gate Draft the notes/ })).toBeTruthy()
})
