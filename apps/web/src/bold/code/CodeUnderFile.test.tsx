import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { FEED_PATH, sampleCode } from './code-test-server.ts'
import { openCode, typeAll } from './code-test-helpers.tsx'

// What stands under a file: the comments on its lines, and the terminal.

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const button = (name: string | RegExp) => screen.findByRole('button', { name })
const press = async (name: string | RegExp) => fireEvent.click(await button(name))
async function open(onLeft?: () => void) {
  const sample = sampleCode()
  const page = openCode(
    sample.code,
    `/b/code/project%3Ascore?path=${FEED_PATH}`,
    onLeft && { onLeft },
  )
  await screen.findByLabelText(`Text of ${FEED_PATH}`, {}, { timeout: 10_000 })
  return { ...sample, ...page }
}
const comments = () => screen.findByRole('region', { name: 'Comments on this file' })

test('comments say where they stand and how old they are, and are answered, done and opened again', async () => {
  const { score, tell } = await open()
  const list = await comments()
  // One commit of the log is younger than the comment.
  expect(await within(list).findByText('1 commit ago')).toBeTruthy()
  expect(within(list).getByRole('button', { name: 'on line 5' })).toBeTruthy()
  const by = { kind: 'agent', id: 'builder', name: 'builder' } as const
  score.comment({ answerTo: 'comment-1', by, text: 'Added in feed.test.ts.' })
  score.comment({ place: 'moved', line: 9, text: 'Moved with its line.' })
  score.comment({ place: 'gone', lineText: '  let old = 1', text: 'Not needed.' })
  tell('line-comment.upserted', { folder: 'project:score', id: 'comment-2' })
  expect(await screen.findByText('Added in feed.test.ts.')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'on line 9, moved' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'on line 5, which is gone' }).hasAttribute('disabled')).toBe(true) // prettier-ignore
  expect(screen.getByText('let old = 1')).toBeTruthy()
  fireEvent.click(within(list).getAllByRole('button', { name: 'Done' })[0]!)
  await press('1 done')
  expect(score.comments[0]!.resolvedAt).not.toBeNull()
  await press('Open it again')
  await waitFor(() => expect(score.comments[0]!.resolvedAt).toBeNull())
}, 30_000)

test('a comment goes to an agent of the folder or stays one’s own, and only on a saved line', async () => {
  const { code, score } = await open()
  await press('Comment on line 1')
  const words = await screen.findByRole('textbox', { name: 'Comment on line 1' })
  fireEvent.change(words, { target: { value: 'Why here?' } })
  const who = screen.getByLabelText<HTMLSelectElement>('Who gets it')
  // designer can't read this folder.
  await waitFor(() => expect([...who.options].map(({ text }) => text)).toEqual(['To builder', 'To reviewer', 'Only for me'])) // prettier-ignore
  fireEvent.change(who, { target: { value: '' } })
  typeAll('changed\n')
  expect(await screen.findByText(/Save the file first/)).toBeTruthy()
  expect((await button('Add comment')).hasAttribute('disabled')).toBe(true)
  await press('Save')
  await waitFor(() => expect(screen.queryByText(/Save the file first/)).toBeNull())
  await press('Add comment')
  expect(await screen.findByText('Only for you')).toBeTruthy()
  expect(score.comments.at(-1)).toMatchObject({ text: 'Why here?', lineText: 'changed', sent: null }) // prettier-ignore
  await press('Send to reviewer')
  expect(await screen.findByText('Sent to reviewer')).toBeTruthy()
  // Every request that may be sent twice has a key.
  expect(code.calls.filter(({ what }) => /comments/.test(what)).every(({ key }) => key)).toBe(true)
}, 30_000)

test('the words of a comment survive a refusal and a look at another page', async () => {
  const { code, router } = await open()
  await press('Comment on line 1')
  const type = (value: string) =>
    fireEvent.change(screen.getByRole('textbox', { name: 'Comment on line 1' }), {
      target: { value },
    })
  type('Mine')
  code.broken.add('/comments')
  await press('Add comment')
  expect(await screen.findByText('The comment wasn’t added. Try again.')).toBeTruthy()
  await router.navigate('/b')
  await router.navigate('/b/code')
  expect(await screen.findByRole('textbox', { name: 'Comment on line 1' })).toHaveProperty(
    'value',
    'Mine',
  )
  await press('Close feed.ts')
  expect(screen.getByText('The comment you began on it goes with the tab.')).toBeTruthy()
}, 30_000)

const field = () => screen.getByLabelText<HTMLInputElement>('Command')
function give(line: string) {
  fireEvent.change(field(), { target: { value: line } })
  fireEvent.submit(field().form!)
}

test('a command runs, its output grows, one at a time, and Stop ends it', async () => {
  const { code, score, tell } = await open()
  const output = screen.getByRole('log', { name: 'Output' })
  await waitFor(() => expect(output.textContent).toContain('$ pnpm test feed'))
  give('sleep 60')
  await waitFor(() => expect(output.textContent).toContain('$ sleep 60'))
  expect(field().value).toBe('')
  const command = score.commands.at(-1)!
  for (const piece of ['one\n', 'two\n']) {
    command.output += piece
    tell('code.command.updated', { folder: 'project:score', id: command.id })
    await waitFor(() => expect(output.textContent).toContain(piece))
  }
  expect(output.textContent!.match(/one/g)).toHaveLength(1)
  give('ls')
  expect(screen.getByText('One command at a time. Wait for the last one, or stop it.')).toBeTruthy()
  expect(field().value).toBe('ls')
  await press('Stop')
  await waitFor(() => expect(output.textContent).toContain('You stopped it.'))
  expect(code.calls.map(({ what }) => what)).toEqual([
    'POST /api/code/folders/project:score/commands',
    `POST /api/code/folders/project:score/commands/${command.id}/stop`,
  ])
}, 30_000)

test('arrow up brings the last lines back, and clear empties only this screen', async () => {
  const { code } = await open()
  const output = screen.getByRole('log', { name: 'Output' })
  await waitFor(() => expect(output.textContent).toContain('pnpm test feed'))
  fireEvent.change(field(), { target: { value: 'half' } })
  fireEvent.keyDown(field(), { key: 'ArrowUp' })
  expect(field().value).toBe('pnpm test feed')
  fireEvent.keyDown(field(), { key: 'ArrowDown' })
  expect(field().value).toBe('half')
  give('clear')
  await waitFor(() => expect(output.textContent).not.toContain('pnpm test feed'))
  expect(code.calls).toEqual([])
}, 30_000)

test('a command that asks first says that it waits', async () => {
  const { hold } = await open()
  // Until its card can be read, the sentence stands alone.
  const free = hold('/api/code/asks')
  give('rm -rf dist')
  expect(await screen.findByText(/“rm -rf dist” asks first, and waits for your answer/)).toBeTruthy() // prettier-ignore
  free()
  expect(await screen.findByRole('dialog', { name: 'Command needs your approval' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Later' }))
  expect(screen.getByText('Command waits for your answer.')).toBeTruthy()
  give('ls')
  expect(screen.getByText('One command at a time. The last one waits for your answer.')).toBeTruthy() // prettier-ignore
}, 30_000)

test('nothing of the page listens any more once it is left (e2e-2)', async () => {
  const on = vi.spyOn(EventTarget.prototype, 'addEventListener')
  const off = vi.spyOn(EventTarget.prototype, 'removeEventListener')
  const { router, code, tell } = await open()
  const mine = (calls: unknown[][], targets: unknown[], what: string) =>
    calls.filter(([type], at) => type === what && [window, document].includes(targets[at] as never)).length // prettier-ignore
  await router.navigate('/b')
  await screen.findByText('Another page')
  for (const what of ['keydown', 'focus', 'pointerdown', 'focusin'])
    expect(mine(off.mock.calls, off.mock.instances, what)).toBeGreaterThanOrEqual(
      mine(on.mock.calls, on.mock.instances, what),
    )
  on.mockRestore()
  off.mockRestore()
  const asked = vi.spyOn(code, 'answer')
  tell('code.folder.changed', { folder: 'project:score' })
  window.dispatchEvent(new Event('focus'))
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(asked).not.toHaveBeenCalled()
}, 30_000)

test('nothing of the page listens in the moment another page is there (S5-2)', async () => {
  let asked = ['never left']
  const page = await open(() => {
    const answer = vi.spyOn(page.code, 'answer')
    asked = []
    answer.mockImplementation((method, url) => {
      asked.push(`${method} ${url.pathname}`)
      return { status: 404, json: {} }
    })
    page.tell('code.folder.changed', { folder: 'project:score' })
    page.tell('line-comment.upserted', { folder: 'project:score', id: 'comment-1' })
    page.tell('code.command.updated', { folder: 'project:score', id: 'command-9' })
    page.tell('code.ask.updated', { folder: 'project:score', id: 'ask-1' })
    window.dispatchEvent(new Event('focus'))
  })
  await page.router.navigate('/b')
  await screen.findByText('Another page')
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(asked).toEqual([])
}, 30_000)
