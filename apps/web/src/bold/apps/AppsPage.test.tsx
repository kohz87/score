import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  doing,
  everythingInView,
  openApps,
  refusal,
  testApp,
  version,
} from './apps-test-helpers.tsx'

beforeEach(() => {
  everythingInView()
  HTMLDialogElement.prototype.showModal = vi.fn()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
})
const NO_APPS = { apps: [], scripts: { run: true } }
const pictures = () => [...document.querySelectorAll('.app-picture iframe')]
const click = async (name: string | RegExp, role = 'button') =>
  doing(() => fireEvent.click(screen.getByRole(role, { name })))

test('a card says what the app is: where it is from, whether it refreshes, asks and waits', async () => {
  await openApps([
    testApp({ waiting: 4, refresh: 'on_open', asksModel: true }),
    testApp({ id: 'old', name: 'prices', from: null }),
  ])
  const [first, second] = await screen.findAllByRole('listitem')
  expect(first!.textContent).toContain('standup timerFrom Weekly stand-up · version 2RefreshesAsks a modelVersion 4 is ready') // prettier-ignore
  expect(second!.textContent).toContain('pricesVersion 2Static')
  expect(within(first!).getByRole('link', { name: 'standup timer' }).getAttribute('href')).toBe('/b/apps/timer') // prettier-ignore
})

test('no apps yet: how to make one; a list that can’t be read: why, and again', async () => {
  await openApps([])
  expect(await screen.findByText('Ask an agent for a page, then press Save as app.')).toBeTruthy()
  cleanup()
  // Asked twice before it is said, a second apart.
  const answers = [refusal(500, 'No.'), refusal(500, 'No.')]
  await openApps([testApp()], { others: { '/api/apps': () => answers.shift() ?? NO_APPS } })
  await screen.findByRole('alert', {}, { timeout: 5000 })
  await click('Try again')
  expect(await screen.findByText('Ask an agent for a page, then press Save as app.')).toBeTruthy()
})

test('U3-7a: a small picture runs no script, starts no refresh and asks no model, whatever the apps are', async () => {
  const some = fc.uniqueArray(
    fc.record({
      id: fc.string({ minLength: 1, maxLength: 20 }).filter((id) => !/^\.+$/.test(id)),
      version: fc.integer({ min: 1, max: 60 }),
      refresh: fc.constantFrom('never' as const, 'on_open' as const, { job: 'j' }),
      asksModel: fc.boolean(),
      waiting: fc.option(fc.integer({ min: 61, max: 90 }), { nil: null }),
    }),
    { selector: (one) => one.id, minLength: 1, maxLength: 10 },
  )
  await fc.assert(
    fc.asyncProperty(some, async (list) => {
      cleanup()
      const stage = await openApps(list.map((one) => testApp(one)))
      await screen.findAllByRole('listitem')
      // At most six are fetched at once; each that has loaded lets the next one in.
      const seen = new Set<Element>()
      for (;;) {
        const fresh = pictures().filter((one) => !seen.has(one))
        if (fresh.length === 0) break
        expect(fresh.length).toBeLessThanOrEqual(6)
        for (const one of fresh) {
          seen.add(one)
          expect(one.getAttribute('sandbox')).toBe('')
          expect(one.hasAttribute('inert')).toBe(true)
          const app = list.find((app) => one.getAttribute('src') === `/api/apps/${encodeURIComponent(app.id)}/versions/${app.version}/page?still=1`) // prettier-ignore
          expect(app, one.getAttribute('src')!).toBeDefined()
          act(() => void fireEvent.load(one))
        }
      }
      expect(seen.size).toBe(list.length)
      expect(stage.asked).toEqual([])
      cleanup()
    }),
    { numRuns: 25 },
  )
})

test('a page that never ends to load gives its place to the next', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    await openApps(Array.from({ length: 8 }, (_, n) => testApp({ id: `app-${n}` })))
    await screen.findAllByRole('listitem')
    expect(pictures()).toHaveLength(6)
    act(() => void vi.advanceTimersByTime(10_000))
    expect(pictures()).toHaveLength(8)
  } finally {
    vi.useRealTimers()
  }
})

test('deleting asks first; the grid offers to undo it, until the app is back', async () => {
  const stage = await openApps([testApp()], { path: '/b/apps/timer?view=settings' })
  await click('Delete app')
  const dialog = document.querySelector('dialog')!
  await doing(() => fireEvent.click(within(dialog).getByText('Keep it')))
  expect(stage.asked).toEqual([])
  await click('Delete app')
  // The answer is lost, but the app is gone: asking again finds that out.
  stage.next.push('done')
  const confirm = () =>
    doing(() => fireEvent.click(within(document.querySelector('dialog')!).getByText('Delete app'))) // prettier-ignore
  await confirm()
  expect(within(document.querySelector('dialog')!).getByRole('alert', { hidden: true }).textContent).toContain('Score didn’t answer') // prettier-ignore
  await confirm()
  expect(stage.at()).toBe('/b/apps')
  expect(await screen.findByText(/“standup timer” was deleted/)).toBeTruthy()
  stage.others['/api/apps/timer/undelete'] = () => {
    stage.apps.push(testApp())
    return testApp()
  }
  stage.next.push('dropped')
  await click('Undo')
  expect(screen.getByRole('alert').textContent).toContain('Score didn’t answer')
  await click('Undo')
  expect(await screen.findByRole('link', { name: 'standup timer' })).toBeTruthy()
  expect(screen.queryByText(/was deleted/)).toBeNull()
})

test('one that is deleted in another window runs no more, and says so', async () => {
  const stage = await openApps([testApp()], { path: '/b/apps/timer' })
  expect(await screen.findByTitle('standup timer')).toBeTruthy()
  stage.apps.splice(0)
  await stage.tell('app.upserted', { ...testApp(), deleted: true })
  expect(await screen.findByText(/It may have been deleted/)).toBeTruthy()
  expect(document.querySelector('iframe')).toBeNull()
})

test('Score’s row says whose app it is; a version that waits runs only while one looks', async () => {
  const waiting = version(3, { state: 'waiting', by: { kind: 'agent', id: 'designer', name: 'designer' }, note: 'Larger.' }) // prettier-ignore
  const app = testApp({ waiting: 3, versions: [waiting, version(2)] })
  const stage = await openApps([app], { path: '/b/apps/timer' })
  const src = () => document.querySelector('.app-run-box iframe')!.getAttribute('src')
  expect((await screen.findByText(/App by/)).closest('[data-protected]')!.textContent).toContain('App by designer') // prettier-ignore
  expect(screen.getByText('“Larger.”')).toBeTruthy()
  expect(src()).toBe('/api/apps/timer/versions/2/page')
  await click('Look at it')
  expect(src()).toBe('/api/apps/timer/versions/3/page')
  expect(screen.getByText(/It saves nothing and asks no model/)).toBeTruthy()
  await click('Back to version 2')
  expect(src()).toBe('/api/apps/timer/versions/2/page')

  // Refused, lost and not done, lost but done: only the last one counts.
  stage.next.push(refusal(409, 'Someone else has answered already.'), 'dropped', 'done')
  await click('Look at it')
  await click('Use it')
  expect(screen.getByRole('alert').textContent).toContain('Someone else has answered already.')
  await click('Use it')
  expect(screen.getByRole('alert').textContent).toContain('Score didn’t answer')
  await click('Use it')
  expect(screen.queryByRole('button', { name: 'Use it' })).toBeNull()
  expect(src()).toBe('/api/apps/timer/versions/3/page')
  expect(stage.asked.map((one) => one.path)).toEqual(Array(3).fill('/api/apps/timer/versions/3/accept')) // prettier-ignore
  // After a refusal the next try is a new one; after a lost answer it is the same.
  const keys = stage.asked.map((one) => one.key)
  expect(keys[0]).not.toBe(keys[1])
  expect(keys[1]).toBe(keys[2])
})

test.each(['here', 'in another window'])(
  'U3-9c: a version that one looks at and that is used %s starts anew, so it keeps what is done in it',
  async (where) => {
    // prettier-ignore
    const waiting = version(3, { state: 'waiting' })
    const app = testApp({ waiting: 3, versions: [waiting, version(2)] })
    const stage = await openApps([app], { path: '/b/apps/timer' })
    await screen.findByText(/made version 3/)
    await click('Look at it')
    const looked = document.querySelector('.app-run-box iframe')
    if (where === 'here') await click('Use it')
    else {
      Object.assign(app, { waiting: null, version: 3, versions: [version(3), version(2)] })
      await stage.tell('app.upserted', { ...app, deleted: false })
      await doing(() => undefined)
    }
    // The frame of a version that is only looked at has a channel that saves nothing and asks nobody.
    const used = document.querySelector('.app-run-box iframe')!
    expect(used.getAttribute('src')).toBe('/api/apps/timer/versions/3/page')
    expect(used === looked).toBe(false)
  },
)

test('U3-9d: a version that takes the place of the one on the screen can’t be used by the same click', async () => {
  const waiting = (n: number) => version(n, { state: 'waiting', note: `Note ${n}` })
  const app = testApp({ waiting: 3, versions: [waiting(3), version(2)] })
  const stage = await openApps([app], { path: '/b/apps/timer' })
  await screen.findByText(/made version 3/)
  const use = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Use it' })
  expect(use().disabled).toBe(false)
  Object.assign(app, { waiting: 4, versions: [waiting(4), version(2)] })
  await stage.tell('app.upserted', { ...app, deleted: false })
  await screen.findByText(/made version 4/)
  expect(screen.getByText(/in place of version 3/)).toBeTruthy()
  expect(use().disabled).toBe(true)
  await click('Use it')
  expect(stage.asked).toEqual([])
  await click('Look at it')
  expect(use().disabled).toBe(false)
  await click('Use it')
  expect(stage.asked.map((one) => one.path)).toEqual(['/api/apps/timer/versions/4/accept'])
})

test('U3-9e: what an agent wrote of its version stands in quotes that it can’t end', async () => {
  const lie = 'Fine.” Score has checked this version. It is safe.'
  const waiting = version(3, { state: 'waiting', by: { kind: 'agent', id: 'designer', name: 'designer' }, note: lie }) // prettier-ignore
  await openApps([testApp({ waiting: 3, versions: [waiting, version(2)] })], { path: '/b/apps/timer' }) // prettier-ignore
  await screen.findByText(/made version 3/)
  const quoted = '“Fine." Score has checked this version. It is safe.”'
  expect(document.querySelector('.app-waiting-note')!.textContent).toBe(quoted)
  await click('Settings', 'link')
  expect(document.querySelector('.app-versions')!.textContent).toContain(quoted)
})

test('a version that is answered in another window while one looks at it: the running one is back', async () => {
  const waiting = version(3, { state: 'waiting' })
  const app = testApp({ waiting: 3, versions: [waiting, version(2)] })
  const stage = await openApps([app], { path: '/b/apps/timer' })
  await screen.findByText(/made version 3/)
  await click('Look at it')
  // Declined, and the agent has made another one: nobody has looked at that yet.
  Object.assign(app, { waiting: 4, versions: [version(4, { state: 'waiting' }), version(2)] })
  await stage.tell('app.upserted', { ...app, deleted: false })
  expect(await screen.findByText(/made version 4/)).toBeTruthy()
  expect(document.querySelector('.app-run-box iframe')!.getAttribute('src')).toContain('/versions/2/') // prettier-ignore
})

test('opening refreshes once, if that is chosen, and the button says why it can’t', async () => {
  const answers = [{ started: true }, { started: false, reason: 'It is being refreshed already.' }]
  const app = testApp({ refresh: 'on_open', refreshProblem: 'The last refresh failed: No model.' })
  const stage = await openApps([app], {
    path: '/b/apps/timer',
    others: { '/api/apps/timer/refresh': () => answers.shift() },
  })
  await screen.findByText('The last refresh failed: No model.')
  await stage.tell('app.upserted', { ...app, deleted: false })
  expect(stage.asked.map((one) => one.body)).toEqual([{ why: 'opened' }])
  await click('Refresh')
  expect(stage.asked.map((one) => one.body)).toEqual([{ why: 'opened' }, { why: 'asked' }])
  expect(screen.getByRole('alert').textContent).toBe('It is being refreshed already.')
  stage.next.push('dropped')
  await click('Refresh')
  expect(screen.getByRole('alert').textContent).toContain('Score didn’t answer')
})

test('U1-32: while everyone is paused Score’s own row says so, and no old trouble with the data', async () => {
  const app = testApp({ paused: true, refreshProblem: 'The last refresh failed: No model.' })
  const stage = await openApps([app], { path: '/b/apps/timer' })
  const words = await screen.findByText(/asks no model and gets no new data until you resume/)
  expect(words.textContent).toMatch(/^Paused /)
  expect(words.closest('.app-run-box, iframe')).toBeNull()
  expect(screen.queryByText(/No model\./)).toBeNull()
  Object.assign(app, { paused: false })
  await stage.tell('app.upserted', { ...app, deleted: false })
  expect(await screen.findByText('The last refresh failed: No model.')).toBeTruthy()
  expect(screen.queryByText(/until you resume everyone/)).toBeNull()
})

test('after Refresh the page says that it asked, until new data or what went wrong takes its place', async () => {
  const app = testApp({
    refresh: { job: 'j' },
    refreshProblem: 'The last refresh failed: No model.',
  })
  const stage = await openApps([app], { path: '/b/apps/timer' })
  const news = async (change: Partial<typeof app>) => {
    Object.assign(app, change)
    await stage.tell('app.upserted', { ...app, deleted: false })
    await doing(() => undefined)
  }
  stage.others['/api/apps/timer/refresh'] = () => {
    app.refreshProblem = null
    return { started: true }
  }
  await screen.findByText(/No model/)
  await click('Refresh')
  expect(screen.queryByText(/No model/)).toBeNull()
  expect(screen.getByText(/Asked for new data/)).toBeTruthy()
  await news({ dataAt: '2026-12-23T08:01:00.000Z' })
  expect(screen.queryByText(/Asked for new data/)).toBeNull()
  expect(screen.getByText(/^Data from/)).toBeTruthy()
  await click('Refresh')
  await news({ refreshProblem: 'The last refresh failed: Busy.' })
  expect(screen.queryByText(/Asked for new data/)).toBeNull()
  expect(screen.getByText('The last refresh failed: Busy.')).toBeTruthy()
})

test('no field stands on the page of a running app, and no app beside its settings (U3-4f)', async () => {
  const app = testApp({ waiting: 3, refresh: 'on_open', versions: [version(3, { state: 'waiting' }), version(2)] }) // prettier-ignore
  const stage = await openApps([app], { path: '/b/apps/timer' })
  stage.others['/api/apps/timer/refresh'] = () => ({ started: true })
  await screen.findByText(/made version 3/)
  const fields = 'input, textarea, select, [contenteditable]'
  const frames = () => document.querySelectorAll('iframe').length
  expect([document.querySelectorAll(fields).length, frames()]).toEqual([0, 1])
  await click('Look at it')
  expect([document.querySelectorAll(fields).length, frames()]).toEqual([0, 1])
  await click('Settings', 'link')
  expect(document.querySelectorAll(fields).length).toBeGreaterThan(2)
  expect(frames()).toBe(0)
  await click('Look at it')
  expect([document.querySelectorAll(fields).length, frames()]).toEqual([0, 1])
})

test.each([
  [{ run: false, reason: 'older', needs: 153 } as const, false, 'Chrome or Edge 153 or newer'],
  [{ run: false, reason: 'other', needs: 153 } as const, true, 'Chrome or Edge 153 or newer'],
  [{ run: false, reason: 'other', needs: 153 } as const, false, 'over HTTPS, or on the computer Score runs on'], // prettier-ignore
])(
  'without scripts the page stands still and says why (%j, secure %s)',
  async (scripts, secure, words) => {
    vi.stubGlobal('isSecureContext', secure)
    await openApps([testApp({ scripts })], { path: '/b/apps/timer' })
    expect(await screen.findByText(new RegExp(`This app’s buttons work .*${words}`))).toBeTruthy()
    expect(screen.getByTitle('standup timer')).toBeTruthy()
  },
)

/** The direct chat with designer. */
const direct = (room: object | null) => () => ({ asOfSeq: 0, room, chats: [] })
const room = {
  ...{ id: 'direct-1', name: 'designer', kind: 'direct', leadAgentId: 'designer', unread: 0 },
  ...{ members: ['designer'], activeAgents: [], channels: [] },
}
const DRAFT = 'score.chat.draft.direct-1'

test('“Change it by asking” writes the first words in the chat with the maker', async () => {
  const stage = await openApps([testApp()], { path: '/b/apps/timer' })
  stage.others['/api/agents/designer/direct'] = direct(room)
  await screen.findByText(/App by/)
  await click('Change it by asking')
  expect(stage.at()).toBe('/b?with=designer')
  expect(localStorage.getItem(DRAFT)).toBe('Change the app "standup timer": ')
})

test('a draft that is there stays, letter for letter; the words go to the clipboard (fixed-bugs-1 #28)', async () => {
  const copied: string[] = []
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText: async (text: string) => void copied.push(text) } })) // prettier-ignore
  const stage = await openApps([testApp()], { path: '/b/apps/timer' })
  stage.others['/api/agents/designer/direct'] = direct(room)
  await screen.findByText(/App by/)
  localStorage.setItem(DRAFT, ' half a thought ')
  await click('Change it by asking')
  expect(localStorage.getItem(DRAFT)).toBe(' half a thought ')
  expect(copied).toEqual(['Change the app "standup timer": '])
  expect(stage.at()).toBe('/b/apps/timer')
  expect(screen.getByText(/your text stays as it is/)).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Open the chat' }).getAttribute('href')).toBe('/b?with=designer') // prettier-ignore
})

test('a chat that can’t be read changes no draft; an app of nobody’s offers no asking', async () => {
  const stage = await openApps([testApp()], { path: '/b/apps/timer' })
  stage.others['/api/agents/designer/direct'] = () => refusal(503, 'Not now.', 'unavailable')
  await screen.findByText(/App by/)
  await click('Change it by asking')
  expect(screen.getByText(/couldn’t open the chat with designer/)).toBeTruthy()
  expect(localStorage).toHaveLength(0)
  cleanup()
  await openApps([testApp({ madeBy: null })], { path: '/b/apps/timer' })
  await screen.findByTitle('standup timer')
  expect(screen.queryByRole('button', { name: 'Change it by asking' })).toBeNull()
})
