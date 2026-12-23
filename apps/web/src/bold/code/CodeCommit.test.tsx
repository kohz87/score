import { CODE_OWN_PROGRAMS } from '@score/contract'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { change } from './code-test-git.ts'
import { openCode, openFile, shownText, typeAll } from './code-test-helpers.tsx'
import { FEED_PATH, id40, sampleCode } from './code-test-server.ts'

// RT.U4-11 on the page: "All", a commit with a text that isn't saved, the ways back from any browser, and the quiet sentences.

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.localStorage.clear()
  window.sessionStorage.clear()
})
const SCORE = '/b/code/project%3Ascore'
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const box = (name: string | RegExp) => screen.findByRole<HTMLInputElement>('checkbox', { name })
const calm = () =>
  waitFor(() => {
    expect(document.querySelector('.code-side-in')!.getAttribute('aria-busy')).toBe('false')
    expect(button('Push').getAttribute('aria-disabled')).toBeNull()
  })
const done = (code: ReturnType<typeof sampleCode>['code'], act: string) =>
  code.calls.filter(({ what }) => what.endsWith(act)).map(({ body }) => body)

test('U4-11j: “All” stages every file in one request, but none that may hold a key, and says so', async () => {
  const { code, score } = sampleCode()
  score.git!.changes = [
    change('a.ts'),
    change('b.ts', { staged: true, unstaged: false }),
    change('deploy/server.pem'),
    change('both.ts', { kind: 'conflict' }),
    change('c.ts'),
  ]
  openCode(code, SCORE)
  const all = await box(/^All/)
  await calm()
  expect([all.checked, all.indeterminate]).toEqual([false, true])
  fireEvent.click(all)
  await waitFor(() => expect(done(code, '/git/stage')).toHaveLength(1))
  expect(done(code, '/git/stage')[0]!.files).toEqual([
    { path: 'a.ts', entry: 'a.ts 1' },
    { path: 'c.ts', entry: 'c.ts 1' },
  ])
  expect(await screen.findByText(/“server\.pem” isn’t staged, for it may hold a key/)).toBeTruthy()
  await waitFor(async () => expect((await box(/^All/)).checked).toBe(true))
  await calm()
  fireEvent.click(await box(/^All/))
  await waitFor(() => expect(done(code, '/git/unstage')).toHaveLength(1))
  expect(done(code, '/git/unstage')[0]!.files).toHaveLength(3)
  await waitFor(async () => expect((await box(/^All/)).checked).toBe(false))
})

async function typedAndStaged() {
  const { code, score } = sampleCode()
  Object.assign(score.git!.changes[0]!, { staged: true, unstaged: false })
  const page = openCode(code, SCORE)
  await openFile(FEED_PATH)
  typeAll('mine\n')
  await calm()
  fireEvent.change(screen.getByRole('textbox', { name: 'Commit message' }), { target: { value: 'Sort' } }) // prettier-ignore
  fireEvent.click(button('Commit staged'))
  const dialog = await screen.findByRole('dialog', {
    name: 'feed.ts has changes you haven’t saved',
  })
  expect(done(code, '/git/commit')).toEqual([])
  const press = (name: string) => fireEvent.click(within(dialog).getByRole('button', { name }))
  return { code, score, page, press }
}

test('U4-11g: a staged file with a text that isn’t saved: Commit asks; Cancel does nothing, “without it” leaves the text', async () => {
  const { code, score, press } = await typedAndStaged()
  press('Cancel')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(done(code, '/git/commit')).toEqual([])
  fireEvent.click(button('Commit staged'))
  fireEvent.click(await screen.findByRole('button', { name: 'Commit without it' }))
  expect(await screen.findByText('Committed 1 file.')).toBeTruthy()
  expect(score.files.get(FEED_PATH)).not.toBe('mine\n')
  expect(shownText()).toBe('mine\n')
})

test('U4-11g: “Save and commit” saves first and commits the version that was saved', async () => {
  const { code, score, press } = await typedAndStaged()
  press('Save and commit')
  expect(await screen.findByText('Committed 1 file.')).toBeTruthy()
  expect(score.files.get(FEED_PATH)).toBe('mine\n')
  const order = code.calls.flatMap(({ what }) => /PUT .*\/file|\/git\/(?:commit)$/.exec(what)?.[0] ?? []) // prettier-ignore
  expect(order).toHaveLength(2)
  expect(order[1]).toBe('/git/commit')
})

test('U4-11f: what another browser discarded has its way back here; “×” hides it only on this device', async () => {
  const { code, score } = sampleCode()
  for (const n of [1, 2, 3, 4, 5])
    score.discarded.set(`undo-${n}`, { change: change(`f${n}.ts`), text: `${n}` })
  const first = openCode(code, SCORE)
  await box(`Stage ${FEED_PATH}`)
  const ways = () => screen.queryAllByRole('button', { name: 'Undo' }).length
  await waitFor(() => expect(ways()).toBe(3))
  fireEvent.click(button('Show 2 more discarded'))
  expect(ways()).toBe(5)
  fireEvent.click(button('Hide the way back of f5.ts'))
  expect(ways()).toBe(4)
  first.unmount()
  openCode(code, SCORE)
  expect(await screen.findByText('f4.ts')).toBeTruthy()
  expect(screen.queryByText('f5.ts')).toBeNull()
  cleanup()
  window.localStorage.clear()
  openCode(code, SCORE)
  expect(await screen.findByText('f5.ts')).toBeTruthy()
  await calm()
  const row = screen.getByText('f5.ts').closest<HTMLElement>('.code-undo')!
  fireEvent.click(within(row).getByRole('button', { name: 'Undo' }))
  await box('Stage f5.ts')
  await waitFor(() => expect(screen.queryByText('f5.ts', { selector: 'code' })).toBeNull())
  expect(score.git!.changes.map(({ path }) => path)).toContain('f5.ts')
})

test('U4-11e: a repository that can start programs is named once on the Git side, and an ordinary one isn’t', async () => {
  const { code, score } = sampleCode()
  openCode(code, SCORE)
  await box(`Stage ${FEED_PATH}`)
  expect(screen.queryByText(CODE_OWN_PROGRAMS)).toBeNull()
  cleanup()
  score.git!.programs = true
  openCode(code, SCORE)
  expect(await screen.findAllByText(CODE_OWN_PROGRAMS)).toHaveLength(1)
  expect(score.git!.head).toBe(id40('4f2a91c'))
})

test('U4-11j: staged, Pull and Push are explained in one quiet line each', async () => {
  const { code } = sampleCode()
  openCode(code, SCORE)
  expect(
    await screen.findByText('Ticked files are staged: they go into your next commit.'),
  ).toBeTruthy()
  expect(
    screen.getByText('Pull brings the remote’s new commits here. Push sends yours there.'),
  ).toBeTruthy()
})
