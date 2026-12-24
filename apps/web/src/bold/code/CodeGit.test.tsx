import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { letStand } from './ask-test-helpers.tsx'
import { change } from './code-test-git.ts'
import { openCode, openFile } from './code-test-helpers.tsx'
import { FEED_PATH, id40, sampleCode, TestFolder } from './code-test-server.ts'

// RT.U4-8 on the page: what is ticked is what is committed, and an ask that is answered in one place is closed in the other.

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.localStorage.clear()
  window.sessionStorage.clear()
})
const SCORE = '/b/code/project%3Ascore'
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const box = (path: string) => screen.findByRole<HTMLInputElement>('checkbox', { name: `Stage ${path}` }) // prettier-ignore
const message = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Commit message' })
const changed = { folder: 'project:score' }
/** Buttons wait while the state is read. */
const calm = () =>
  waitFor(() => {
    expect(document.querySelector('.code-side-in')!.getAttribute('aria-busy')).toBe('false')
    expect(button('Push').getAttribute('aria-disabled')).toBeNull()
  })
const done = (code: ReturnType<typeof sampleCode>['code'], act: string) =>
  code.calls.filter(({ what }) => what.endsWith(act)).map(({ body }) => body)

test('a tick stages that file as it was seen, and Commit names what is staged', async () => {
  const { code, score } = sampleCode()
  score.git!.changes.push(change('docs/a.md'))
  openCode(code, SCORE)
  fireEvent.click(await box('docs/a.md'))
  await waitFor(() => expect(done(code, '/git/stage')).toEqual([
    { head: id40('4f2a91c'), files: [{ path: 'docs/a.md', entry: 'docs/a.md 1' }] },
  ])) // prettier-ignore
  await waitFor(async () => expect((await box('docs/a.md')).checked).toBe(true))
  expect((await box(FEED_PATH)).checked).toBe(false)
  await calm()
  fireEvent.click(button('Commit staged'))
  expect(screen.getByText('Write a commit message.')).toBeTruthy()
  fireEvent.change(message(), { target: { value: 'Notes' } })
  fireEvent.click(button('Commit staged'))
  expect(await screen.findByText('Committed 1 file.')).toBeTruthy()
  expect(done(code, '/git/commit')).toEqual([
    { head: id40('4f2a91c'), files: [{ path: 'docs/a.md', entry: 'docs/a.md 1+' }], message: 'Notes' }, // prettier-ignore
  ])
  expect(message().value).toBe('')
  expect(screen.queryByRole('checkbox', { name: 'Stage docs/a.md' })).toBeNull()
})

test('U4-8d: a new state between the look and the commit: nothing is committed, and the page says what is different', async () => {
  const { code, score } = sampleCode()
  Object.assign(score.git!.changes[0]!, { staged: true, unstaged: false })
  openCode(code, SCORE)
  await box(FEED_PATH)
  await calm()
  fireEvent.change(message(), { target: { value: 'Sort' } })
  // An agent stages another version of it, and one file more.
  score.git!.changes = [
    change(FEED_PATH, { staged: true, unstaged: false, entry: 'e2' }),
    change('new.ts', { kind: 'added', staged: true, unstaged: false }),
  ]
  fireEvent.click(button('Commit staged'))
  const news = await screen.findByText(/changed since you looked, so nothing was done/)
  const card = news.closest<HTMLElement>('.code-news')!
  await within(card).findByText('new.ts')
  expect(within(card).getByText(FEED_PATH)).toBeTruthy()
  expect(done(code, '/git/commit')).toMatchObject([{ files: [{ path: FEED_PATH, entry: 'e1' }] }])
  expect(score.git!.log).toHaveLength(3)
  expect(message().value).toBe('Sort')
  expect(await box('new.ts')).toBeTruthy()
})

test('U4-8d: ticks go out one by one, each with its own file, whatever moves in the list meanwhile', async () => {
  const { code, score } = sampleCode()
  score.git!.changes = ['a', 'b', 'c'].map((path) => change(path))
  const { hold, tell } = openCode(code, SCORE)
  await box('a')
  const free = hold('/git/stage')
  fireEvent.click(await box('b'))
  fireEvent.click(await box('c'))
  expect((await box('b')).checked).toBe(true)
  score.git!.changes.unshift(change('0'))
  tell('code.folder.changed', changed)
  await box('0')
  free()
  await waitFor(() => expect(done(code, '/git/stage')).toHaveLength(2))
  expect(done(code, '/git/stage').map((body) => body!.files)).toEqual([
    [{ path: 'b', entry: 'b 1' }],
    [{ path: 'c', entry: 'c 1' }],
  ])
  await waitFor(async () => {
    const boxes = await Promise.all(['0', 'a', 'b', 'c'].map(box))
    expect(boxes.map(({ checked }) => checked)).toEqual([false, false, true, true])
  })
})

test('U4-8e: a file whose name suggests a key is staged only after a question, and never opened', async () => {
  const { code, score } = sampleCode()
  score.git!.changes = [change('deploy/server.pem', { kind: 'added' })]
  openCode(code, SCORE)
  fireEvent.click(await box('deploy/server.pem'))
  const dialog = await screen.findByRole('dialog', { name: 'This file may hold a key' })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Don’t stage it' }))
  expect(done(code, '/git/stage')).toEqual([])
  expect(screen.queryByRole('button', { name: /Discard changes/ })).toBeNull()
  expect(screen.queryByRole('button', { name: /^deploy/ })).toBeNull()
  fireEvent.click(await box('deploy/server.pem'))
  fireEvent.click(await screen.findByRole('button', { name: 'Stage it anyway' }))
  await waitFor(() => expect(done(code, '/git/stage')).toHaveLength(1))
})

test('Discard asks once, and Undo is there, also after the page was left', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-23T08:00:00.000Z') })
  const { code, score } = sampleCode()
  const first = openCode(code, SCORE)
  await box(FEED_PATH)
  await calm()
  fireEvent.click(button(`Discard changes to ${FEED_PATH}`))
  expect(done(code, '/git/discard')).toEqual([])
  fireEvent.click(button('Discard'))
  expect(await screen.findByText('No changes.')).toBeTruthy()
  first.unmount()
  openCode(code, SCORE)
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))
  await box(FEED_PATH)
  expect(score.git!.changes).toHaveLength(1)
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  vi.useRealTimers()
})

test('the first commit asks for the name once, and commits what was ticked then', async () => {
  const { code, score } = sampleCode()
  code.author = null
  Object.assign(score.git!.changes[0]!, { staged: true, unstaged: false })
  openCode(code, SCORE)
  await box(FEED_PATH)
  await calm()
  fireEvent.change(message(), { target: { value: 'Sort' } })
  fireEvent.click(button('Commit staged'))
  fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Ana Lee' } })
  expect((button('Save and commit') as HTMLButtonElement).disabled).toBe(true)
  fireEvent.change(screen.getByLabelText('E-mail address'), {
    target: { value: 'ana@example.com' },
  })
  fireEvent.click(button('Save and commit'))
  expect(await screen.findByText('Committed 1 file.')).toBeTruthy()
  expect(code.author).toEqual({ name: 'Ana Lee', email: 'ana@example.com' })
  expect(screen.getByText(/You commit as Ana Lee/)).toBeTruthy()
})

test('Push only asks; the card, the row and the next press show one question', async () => {
  const { code } = sampleCode()
  openCode(code, SCORE)
  await box(FEED_PATH)
  await calm()
  fireEvent.click(button('Push'))
  const dialog = await screen.findByRole('dialog', { name: 'Push needs your approval' })
  expect(done(code, '/git/push')).toEqual([{ head: id40('4f2a91c'), branch: 'release/2.4' }])
  fireEvent.click(within(dialog).getByRole('button', { name: 'Later' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByText('Push waits for your answer.')).toBeTruthy()
  await calm()
  fireEvent.click(button('Push'))
  await screen.findByRole('dialog', { name: 'Push needs your approval' })
  expect(done(code, '/git/push')).toHaveLength(1)
  letStand()
  fireEvent.click(button('Push 1 commit'))
  expect((await screen.findAllByText('You said yes. Pushing…')).length).toBeGreaterThan(0)
  expect(done(code, '/answer')).toEqual([{ choice: 'allow', digest: code.asks.all[0]!.digest }])
})

test('two windows answer at once: one wins, and the other says so', async () => {
  const { code } = sampleCode()
  const { tell } = openCode(code, SCORE)
  await box(FEED_PATH)
  await calm()
  fireEvent.click(button('Push'))
  await screen.findByRole('dialog')
  letStand()
  // The other window was a moment earlier.
  code.asks.all[0]!.state = 'refused'
  fireEvent.click(button('Push 1 commit'))
  expect(
    await screen.findByText(/answered in another place first\. You said no\. Nothing was pushed\./),
  ).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Refuse' })).toBeNull()
  // And one that is only looked at closes by itself.
  fireEvent.click(button('Close'))
  await calm()
  fireEvent.click(button('Pull'))
  await screen.findByRole('dialog', { name: 'Pull needs your approval' })
  code.asks.all[1]!.state = 'expired'
  tell('code.ask.updated', { ...changed, id: 'ask-2' })
  expect(await screen.findByText('This question has expired. Nothing was pulled.')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Refuse' })).toBeNull()
})

test('a risky command opens its card; no leaves the command refused in the terminal', async () => {
  const { code } = sampleCode()
  const { tell } = openCode(code, SCORE)
  const field = await screen.findByRole('textbox', { name: 'Command' })
  fireEvent.change(field, { target: { value: 'rm -rf dist' } })
  fireEvent.submit(field.closest('form')!)
  const dialog = await screen.findByRole('dialog', { name: 'Command needs your approval' })
  expect(within(dialog).getByText('rm -rf dist')).toBeTruthy()
  expect(within(dialog).getByText('It runs in the box, without network.')).toBeTruthy()
  expect(screen.getByText('Command waits for your answer.')).toBeTruthy()
  letStand()
  fireEvent.click(button('Refuse'))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  tell('code.command.updated', { ...changed, id: 'command-2' })
  expect(await screen.findByText('You said no, so it didn’t run.')).toBeTruthy()
  expect(screen.queryByText('Command waits for your answer.')).toBeNull()
})

test('a folder without Git, linked, or without a box has its sentence in the place of Git', async () => {
  const off = { state: 'off', reason: 'Docker isn’t ready on this computer.' } as const
  const reasons = {
    none: 'This folder has no Git repository.',
    linked: 'This folder is a linked worktree, so Git doesn’t work here.',
  }
  for (const over of [
    { git: { state: 'none', reason: reasons.none } },
    { git: { state: 'linked', reason: reasons.linked } },
    { box: off },
  ] as const) {
    const { code } = sampleCode()
    code.folders.splice(0, 9, new TestFolder({ ref: 'project:score', name: 'score', ...over }))
    openCode(code, SCORE)
    const side = await screen.findByRole('complementary', { name: 'Agent and Git' })
    expect(await within(side).findByText(over.git?.reason ?? off.reason)).toBeTruthy()
    // The agent is there without Git too (RT.U4-13); of Git itself nothing can be pressed.
    const names = within(side)
      .queryAllByRole('button')
      .map(({ textContent }) => textContent)
    expect(names).toEqual(['Agent', 'Git'])
    cleanup()
  }
})

test('while Git is read anew the old state stays, and a press on Commit or Push waits', async () => {
  const { code } = sampleCode()
  const { hold, tell } = openCode(code, SCORE)
  await box(FEED_PATH)
  await calm()
  const free = hold('/git?')
  tell('code.folder.changed', changed)
  await waitFor(() => expect(button('Push').getAttribute('aria-disabled')).toBe('true'))
  fireEvent.click(button('Push'))
  fireEvent.click(button('Commit staged'))
  expect(await box(FEED_PATH)).toBeTruthy()
  expect(done(code, '/git/push')).toEqual([])
  expect(screen.queryByText('Tick the files to commit first.')).toBeNull()
  free()
  await calm()
})

test('the name of a change opens its lines with signs; a tab goes back to the text', async () => {
  const { code } = sampleCode()
  openCode(code, SCORE)
  await openFile('package.json')
  await calm()
  fireEvent.click(button(FEED_PATH))
  const view = await screen.findByRole('region', { name: `Changes of ${FEED_PATH}` })
  await within(view).findByText('removed:')
  const rows = [...view.querySelectorAll('[data-kind]')].map((row) => row.textContent)
  expect(rows).toContain('6−removed:   return rows.sort((a, b) => a.at - b.at)')
  expect(rows).toContain('6+added:   return rows.sort((a, b) => a.at - b.at || a.seq - b.seq)')
  fireEvent.click(screen.getByRole('tab', { name: 'package.json' }))
  expect(await screen.findByLabelText('Text of package.json')).toBeTruthy()
})

test('both sides changed: the page says how to go on; checks that don’t run are named', async () => {
  const { code, score } = sampleCode()
  Object.assign(score.git!, { ahead: 1, behind: 2, hooks: true })
  openCode(code, SCORE)
  expect(await screen.findByText(/The remote’s commits are in this folder already/)).toBeTruthy()
  expect(screen.getByText('1 commit to push, 2 commits to pull')).toBeTruthy()
  expect(screen.getByText('Repository checks (hooks) don’t run here.')).toBeTruthy()
  await calm()
  fireEvent.click(button('Ask builder to merge them'))
  expect(await screen.findByText('Another page')).toBeTruthy()
  expect(JSON.stringify({ ...window.localStorage, ...window.sessionStorage })).toContain('merge the remote’s commits into the branch `release/2.4`') // prettier-ignore
})

test('a review: only those who can read the folder, the commit that was seen, and its findings at their lines', async () => {
  const { code, score } = sampleCode()
  openCode(code, SCORE)
  await box(FEED_PATH)
  fireEvent.click(button('Review'))
  const reviewer = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Reviewer' })
  // The designer isn't in this project.
  expect([...reviewer.options].map(({ text }) => text)).toEqual(['builder', 'reviewer'])
  await waitFor(() => expect(button('Ask reviewer').getAttribute('aria-disabled')).toBeNull())
  fireEvent.click(button('Ask reviewer'))
  expect(await screen.findByText(/hasn’t begun/)).toBeTruthy()
  expect(done(code, '/reviews')).toEqual([
    { branch: 'release/2.4', base: 'main', commitId: id40('4f2a91c'), reviewer: 'reviewer' },
  ])
  cleanup()
  Object.assign(score.reviews[0]!, { state: 'answered', commitId: id40('1b7e0aa') })
  score.comments[0]!.reviewId = score.reviews[0]!.id
  score.comment({ line: 6 })
  openCode(code, SCORE)
  await box(FEED_PATH)
  fireEvent.click(button('Review'))
  expect(await screen.findByText(/, 2 commits ago/)).toBeTruthy()
  const under = within((await screen.findByText(/, 2 commits ago/)).closest('li')!)
  expect(await under.findByRole('button', { name: /feed\.ts on line 5/ })).toBeTruthy()
  // Of no review that is shown: it is there all the same.
  const older = await screen.findByRole('region', { name: 'Older findings' })
  expect(screen.getAllByRole('button', { name: /feed\.ts on line/ })).toHaveLength(2)
  fireEvent.click(within(older).getByRole('button', { name: /feed\.ts on line 6/ }))
  expect(await screen.findByLabelText(`Text of ${FEED_PATH}`, {}, { timeout: 10_000 })).toBeTruthy()
})
