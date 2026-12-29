import type { GoalGit, GoalGitChoices, GoalGitLook } from '@score/contract'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { disposeRoomTest, jsonResponse } from '../room/room-test-utils.tsx'
import { button, madeUpGoal, openChat, refusal, workOf } from './goal-test-helpers.tsx'

// Git by default (decision 258): the row under the folder, the window, and Start.

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const place = (git: GoalGit) => ({
  ...{ notes: [], leftOut: [], leftOutMore: false, mayHoldKeys: [], git },
})
const look: GoalGitLook = {
  folder: '~/projects/website',
  names: ['.gitignore', 'package.json', 'public/a', 'public/b', 'public/c', 'public/d', 'src/a.ts'],
  maybe: [{ name: 'src/a.ts', why: 'password', isOut: false, isLoose: false }],
  ...{ outMore: 0, list: 'new', isSure: true },
  out: [
    { name: 'src/key.ts', count: 1, why: 'shape', canSave: false },
    { name: '.env.local', count: 1, why: 'key', canSave: true },
    { name: 'node_modules', count: 2, why: 'packages', canSave: false },
  ].map((one) => ({ ...one, isLoose: false, isSaved: false })) as GoalGitLook['out'],
  seen: 'a'.repeat(64),
}
const row = (dialog: HTMLElement, name: string | RegExp) =>
  within(dialog).getByRole('button', { name })
/** Name, note and button of each row. */
const rows = (dialog: HTMLElement) =>
  [...dialog.querySelectorAll('li')].map((li) => [...li.children].map((one) => one.textContent))
const start = () => button('Start') as HTMLButtonElement
const openWindow = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Set up Git here' }))
  return screen.findByRole('dialog', { name: 'Set up Git in this folder?' })
}
/** A window under 600 px, on a real phone or not. */
const narrow = (touch: boolean) => {
  vi.stubGlobal('screen', { width: 390, height: 844 })
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('coarse') ? touch : query.includes('width < 600px'),
    ...{ media: query, addEventListener: () => undefined, removeEventListener: () => undefined },
  }))
}

test('without Git, Start waits; the window shows what is saved and what not, and the press sends exactly that', async () => {
  let git: GoalGit = { state: 'none' }
  const { sent } = openChat(
    madeUpGoal(),
    ({ path }) =>
      path === '/git' ? jsonResponse({ state: 'set', files: 7, out: 3, loose: [] }) : undefined,
    {
      place: () => place(git),
      gitLook: () => jsonResponse(look),
    },
  )
  expect(await screen.findByText('No Git here yet')).toBeTruthy()
  expect(screen.getByText('A goal needs it to work in a copy.')).toBeTruthy()
  expect(start().disabled).toBe(true)
  const dialog = await openWindow()
  await within(dialog).findByText('~/projects/website')
  expect(rows(dialog)).toEqual([
    ['May hold a passwordSaved, unless you leave it out.1 ›'],
    ['Left outKeys, packages, and what your ignore list names.4 ›'],
    ['SavedEvery file of the first version.7 ›'],
  ])
  expect(dialog.textContent).toContain('What is left out is written into the new “.gitignore”, so it stays out. Everything stays on this computer, and Score can miss a key or password.') // prettier-ignore
  expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }))
  git = { state: 'ready' }
  fireEvent.click(within(dialog).getByRole('button', { name: 'Set up Git' }))
  expect(await screen.findByText('7 files saved. 3 left out.')).toBeTruthy()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(sent.at(-1)).toEqual({
    path: '/git',
    body: { seen: look.seen, starts: 'builder', save: [], leave: [] },
  })
  expect(start().disabled).toBe(false)
  // The row stays, so nothing on the card moves.
  await new Promise((done) => setTimeout(done, 20))
  expect(screen.getByText('Git is set up')).toBeTruthy()
})

test('a folder that changed in between is shown again, and only the new list is sent', async () => {
  const later = {
    ...look,
    names: Array.from({ length: 9 }, (_, n) => `later/${n}`),
    seen: 'b'.repeat(64),
  }
  let times = 0
  const { sent } = openChat(
    madeUpGoal(),
    ({ path }) => {
      if (path !== '/git') return undefined
      times += 1
      return jsonResponse(
        times === 1
          ? { state: 'changed', look: later }
          : { state: 'set', files: 1, out: 0, loose: [] },
      )
    },
    { place: place({ state: 'empty' }), gitLook: () => jsonResponse(look) },
  )
  expect(await screen.findByText('Nothing is saved in Git here yet')).toBeTruthy()
  const dialog = await openWindow()
  await within(dialog).findByText('Left out')
  const press = () => fireEvent.click(within(dialog).getByRole('button', { name: 'Set up Git' }))
  press()
  expect((await within(dialog).findByRole('alert')).textContent).toBe('The folder changed since you looked, so nothing was saved. This is how it is now.') // prettier-ignore
  expect(row(dialog, /^Saved/).textContent).toContain('9 ›')
  press()
  expect(await screen.findByText('1 file saved.')).toBeTruthy()
  expect(sent.map(({ body }) => body)).toEqual(
    [look, later].map(({ seen }) => ({ seen, starts: 'builder', save: [], leave: [] })),
  )
})

test('each line opens its rows in the same place, a page at a time, and any name can be found (BUG LW-g-16)', async () => {
  const names = Array.from(
    { length: 20_000 },
    (_, n) => `src/file-${String(n).padStart(5, '0')}.ts`,
  )
  openChat(madeUpGoal(), undefined, {
    place: place({ state: 'none' }),
    gitLook: () => jsonResponse({ ...look, names }),
  })
  const dialog = await openWindow()
  await within(dialog).findByText('Left out')
  const press = (name: string | RegExp) => fireEvent.click(row(dialog, name))
  const shown = () => rows(dialog).map(([name]) => name)
  press(/^Left out/)
  expect(rows(dialog)).toEqual([
    ['src/key.ts', 'holds a key'],
    ['.env.local', 'may hold a key', 'Save it'],
    ['node_modules in 2 places', 'can be loaded again'],
  ])
  press('‹ Back')
  press(/^Saved/)
  expect(shown()).toEqual(names.slice(0, 7))
  expect(within(dialog).getByText('1–7 of 20,000')).toBeTruthy()
  press('Next')
  expect(shown()).toEqual(names.slice(7, 14))
  const search = within(dialog).getByRole('searchbox', { name: 'Find a file by its name' })
  fireEvent.change(search, { target: { value: 'FILE-1234' } })
  expect(within(dialog).getByText('1–7 of 10')).toBeTruthy()
  press('Next')
  expect(shown()).toEqual(names.slice(12_347, 12_350))
  expect((row(dialog, 'Next') as HTMLButtonElement).disabled).toBe(true)
  // From the first page it looks everywhere.
  press('‹ Back')
  fireEvent.change(search, { target: { value: 'env' } })
  expect(rows(dialog)).toEqual([['.env.local', 'may hold a key', 'Save it']])
  fireEvent.change(search, { target: { value: 'nowhere' } })
  expect(within(dialog).getByText('No file has this in its name.')).toBeTruthy()
})

test('“Leave out” and “Save it”: Score looks again with the choice, the row stays, and the press sends the same (BUG LW-g-14)', async () => {
  const asked: GoalGitChoices[] = []
  let refuses = false
  const { sent } = openChat(
    madeUpGoal(),
    ({ path }) =>
      path === '/git' ? jsonResponse({ state: 'set', files: 7, out: 4, loose: [] }) : undefined,
    {
      place: place({ state: 'none' }),
      gitLook: (choices) => {
        const { save, leave } = choices
        asked.push({ save, leave })
        if (refuses) return refusal('There is too much in this folder: more than 400 MB.')
        return jsonResponse({
          ...look,
          maybe: look.maybe.map((one) => ({ ...one, isOut: leave.includes(one.name) })),
          out: look.out.map((one) => ({ ...one, isSaved: save.includes(one.name) })),
          seen: String(asked.length).repeat(64),
        })
      },
    },
  )
  const dialog = await openWindow()
  await within(dialog).findByText('Left out')
  fireEvent.click(row(dialog, /^May hold a password/))
  expect(rows(dialog)).toEqual([['src/a.ts', 'may hold a password', 'Leave out']])
  fireEvent.click(row(dialog, 'Leave out: src/a.ts'))
  await within(dialog).findByText('left out')
  expect(rows(dialog)).toEqual([['src/a.ts', 'left out', 'Save it']])
  fireEvent.click(row(dialog, '‹ Back'))
  expect(row(dialog, /^May hold a password/).textContent).toContain('1 · 1 left out ›')
  fireEvent.click(row(dialog, /^Left out/))
  fireEvent.click(row(dialog, 'Save it: .env.local'))
  await within(dialog).findByText('saved')
  // One that Score refuses changes nothing.
  refuses = true
  fireEvent.click(row(dialog, 'Leave out: .env.local'))
  expect((await within(dialog).findByRole('alert')).textContent).toContain('more than 400 MB')
  expect(within(dialog).getByText('saved')).toBeTruthy()
  expect(asked).toEqual([
    { save: [], leave: [] },
    { save: [], leave: ['src/a.ts'] },
    { save: ['.env.local'], leave: ['src/a.ts'] },
    { save: [], leave: ['src/a.ts'] },
  ])
  fireEvent.click(within(dialog).getByRole('button', { name: 'Set up Git' }))
  await screen.findByText('7 files saved. 4 left out.')
  expect(sent.at(-1)!.body).toEqual({ starts: 'builder', save: ['.env.local'], leave: ['src/a.ts'], seen: '3'.repeat(64) }) // prettier-ignore
})

test('what an ignore list lets in again is said before the press, and what only Git found right after it (BUG LW-g-6)', async () => {
  openChat(
    madeUpGoal(),
    ({ path }) =>
      path === '/git'
        ? jsonResponse({ state: 'set', files: 7, out: 3, loose: ['x/.env'] })
        : undefined,
    {
      place: place({ state: 'none' }),
      gitLook: () =>
        jsonResponse({
          ...look,
          isSure: false,
          out: [{ name: 'sub/.env', count: 1, why: 'key', isLoose: true, isSaved: false, canSave: true }], // prettier-ignore
        }),
    },
  )
  const dialog = await openWindow()
  fireEvent.click(await within(dialog).findByRole('button', { name: /^Left out/ }))
  expect(within(dialog).getByText('may hold a key, another list lets it in')).toBeTruthy()
  expect(dialog.textContent).toContain(
    'Another ignore list lets 1 of these in again, so a later save could take it.',
  )
  expect(dialog.textContent).toContain('Score couldn’t read your own ignore list for all projects')
  expect(dialog.textContent).not.toContain('so it stays out')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Set up Git' }))
  expect((await within(dialog).findByRole('alert')).textContent).toBe(
    'Git is set up. But your ignore lists don’t keep out “x/.env”, so a later save could take it.',
  )
  fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
  expect(await screen.findByText('7 files saved. 3 left out.')).toBeTruthy()
})

test('Cancel changes nothing, and what can’t be looked at is said in the window', async () => {
  const words = 'There is too much in this folder: more than 20,000 files.'
  const { sent } = openChat(madeUpGoal(), undefined, {
    place: place({ state: 'none' }),
    gitLook: () => refusal(words),
  })
  const dialog = await openWindow()
  expect((await within(dialog).findByRole('alert')).textContent).toBe(words)
  expect((within(dialog).getByRole('button', { name: 'Set up Git' }) as HTMLButtonElement).disabled).toBe(true) // prettier-ignore
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(sent).toEqual([])
  expect(start().disabled).toBe(true)
})

test('where Score can’t set it up, the row says why and looks again when asked', async () => {
  let git: GoalGit = { state: 'cant', why: 'This folder lies inside another Git repository.' }
  openChat(madeUpGoal(), undefined, {
    place: () => place(git),
  })
  expect(await screen.findByText('This folder lies inside another Git repository.')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Set up Git here' })).toBeNull()
  expect(start().disabled).toBe(true)
  git = { state: 'none' }
  fireEvent.click(button('Look again'))
  await waitFor(() => expect(button('Set up Git here')).toBeTruthy())
})

test('a folder that Score made says so in the row; one with Git has the same row, with what is known of it', async () => {
  openChat(madeUpGoal(), undefined, { place: place({ state: 'made' }) })
  expect(await screen.findByText('Score made this folder.')).toBeTruthy()
  expect(start().disabled).toBe(false)
  disposeRoomTest()
  openChat(madeUpGoal(), undefined, { place: { ...place({ state: 'ready' }), notes: ['Known.'] } })
  fireEvent.click(await screen.findByRole('button', { name: '1 note' }))
  expect(screen.getByText('Known.')).toBeTruthy()
  expect(screen.getByRole('group', { name: 'This folder has Git' })).toBeTruthy()
})

// docs/bugs/v2.md: what came late stood between the last setting and Start, and pushed Start down (NEW GG-9).
test.each(['none', 'ready'] as const)(
  'what is known of a folder comes into the row that is there from the start (%s)',
  async (first) => {
    let state: GoalGit['state'] = first
    let answer = () => {}
    const wait = new Promise<void>((done) => (answer = done))
    const known = { notes: ['Known.'], leftOut: ['data.csv'], mayHoldKeys: ['.mcp.json'] }
    openChat(
      madeUpGoal(),
      ({ path }) => {
        if (path !== '/git') return undefined
        state = 'ready'
        return jsonResponse({ state: 'set', files: 24, out: 3, loose: [] })
      },
      {
        async place() {
          await wait
          const now = place({ state } as GoalGit)
          return state === 'ready' ? { ...now, ...known } : now
        },
        gitLook: () => jsonResponse(look),
      },
    )
    expect(await screen.findByText('Looking at this folder…')).toBeTruthy()
    // docs/bugs/v2.md: a goal could begin before anybody saw which files its copy won't have.
    expect(start().disabled).toBe(true)
    const parts = () => [...start().closest('section')!.children].map(({ className }) => className)
    const before = parts()
    answer()
    if (first === 'none') {
      const dialog = await openWindow()
      await within(dialog).findByText('Left out')
      fireEvent.click(within(dialog).getByRole('button', { name: 'Set up Git' }))
      await screen.findByText('24 files saved. 3 left out.')
    }
    const link = await screen.findByRole('button', { name: 'Not in its copy: 2' })
    expect(link.closest('.goal-git')).toBeTruthy()
    fireEvent.click(link)
    expect(screen.getByRole('checkbox', { name: '.mcp.json' })).toBeTruthy()
    expect(parts()).toEqual(before)
    expect(start().disabled).toBe(false)
  },
)

test('a folder that couldn’t be looked at keeps its row, and is looked at again when asked', async () => {
  let fails = true
  openChat(madeUpGoal(), undefined, {
    place: () => {
      if (fails) throw new Error('away')
      return place({ state: 'ready' })
    },
  })
  // It says what that means, and doesn't hold the person up.
  expect(await screen.findByText('Score couldn’t look, so its copy may miss files.')).toBeTruthy()
  // Start asks once more by itself.
  expect(start().disabled).toBe(false)
  fails = false
  fireEvent.click(button('Look again'))
  expect(await screen.findByText('This folder has Git')).toBeTruthy()
})

// docs/bugs/v2.md: any narrow window counted as a phone, and a phone held sideways as none.
test('a real phone says that it is set up on a computer, and says nothing else; a narrow window has the button', async () => {
  narrow(true)
  openChat(madeUpGoal(), undefined, { place: place({ state: 'none' }) })
  expect(await screen.findByText('Set it up on a computer.')).toBeTruthy() // prettier-ignore
  expect(screen.queryByRole('button', { name: 'Set up Git here' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Start' })).toBeNull()
  expect(screen.queryByText(/Start it on a computer/)).toBeNull()
  disposeRoomTest()
  // With Git the phone is the only reason left.
  openChat(madeUpGoal(), undefined, { place: place({ state: 'ready' }) })
  expect(await screen.findByText(/Start it on a computer. The card waits here./)).toBeTruthy()
  disposeRoomTest()
  narrow(false)
  openChat(madeUpGoal(), undefined, { place: place({ state: 'none' }) })
  expect(await screen.findByRole('button', { name: 'Set up Git here' })).toBeTruthy()
  expect(start().disabled).toBe(true)
  expect(screen.queryByText(/on a computer/)).toBeNull()
})

test('a pause for missing Git says what to do, not that it waits for an answer, and goes on after the press (BUG LW-g-1)', async () => {
  const note =
    'This folder has no Git yet, and a goal needs it to work in a copy. Press “Set up Git here” first.'
  const paused = { reason: 'problem' as const, note, at: '2026-10-24T09:00:00.000Z' }
  const { sent } = openChat(
    madeUpGoal({ state: 'paused', round: 1, paused }),
    ({ path }) =>
      path === '/git' ? jsonResponse({ state: 'set', files: 7, out: 3, loose: [] }) : undefined,
    { place: place({ state: 'none' }), gitLook: () => jsonResponse(look), work: workOf() },
  )
  const card = (await screen.findByRole('heading', { name: 'It can’t go on yet, so it paused' })).closest('section')! // prettier-ignore
  await within(card).findByText('No Git here yet')
  expect(card.textContent).toContain(note)
  expect(card.textContent).not.toMatch(/answer/)
  const goOn = () => within(card).getByRole('button', { name: 'Go on' }) as HTMLButtonElement
  expect(goOn().disabled).toBe(true)
  const dialog = await openWindow()
  await within(dialog).findByText('Left out')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Set up Git' }))
  await within(card).findByText('7 files saved. 3 left out.')
  expect(card.textContent).not.toContain(note)
  fireEvent.click(goOn())
  await waitFor(() => expect(sent.at(-1)?.path).toBe('/go-on'))
})
