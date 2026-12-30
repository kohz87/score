import type { Message } from '@score/contract'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { TestChats } from '../../boards/bar/board-test-chats.ts'
import { FEED_PATH, FILES, sampleCode } from '../code-test-server.ts'
import { editor, openCode, openFile, shownText, typeAll } from '../code-test-helpers.tsx'

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const at = `/b/code/${encodeURIComponent('project:score')}`
const FIRST = { part: 'agent' } as const
const button = (name: string | RegExp) => screen.findByRole('button', { name })
const press = async (name: string | RegExp) => fireEvent.click(await button(name))
const box = () => screen.findByRole<HTMLTextAreaElement>('combobox', { name: /^Message/ })
const chips = () =>
  within(screen.getByRole('list', { name: 'Goes along with your message' }))
    .queryAllByRole('button', { name: /^Don’t send/ })
    .map((one) => one.getAttribute('aria-label')!.slice('Don’t send '.length))
const readText = (path = FEED_PATH) =>
  screen.findByLabelText(`Text of ${path}`, {}, { timeout: 10_000 })
/** Whole lines, from 1. */
const choose = (from: number, to: number) =>
  act(() => {
    const { doc } = editor().state
    editor().dispatch({ selection: { anchor: doc.line(from).from, head: doc.line(to).to } })
  })
async function send(words: string) {
  fireEvent.change(await box(), { target: { value: words } })
  fireEvent.keyDown(await box(), { key: 'Enter' })
}
const messages = (chats: TestChats) =>
  chats.asked
    .filter(({ path }) => path.endsWith('/messages'))
    .map(({ path, body }) => ({ path, ...(body as { text: string; code?: object }) }))

test('the agent comes first, the part shown last is kept, and a folder without Git has it too', async () => {
  const { code } = sampleCode()
  const page = openCode(code, at, { part: null })
  const side = await screen.findByRole('complementary', { name: 'Agent and Git' })
  const row = await within(side).findByRole('group', { name: 'What to show' })
  expect(within(row).getAllByRole('button').map((one) => one.textContent)).toEqual(['Agent', 'Git', 'Review']) // prettier-ignore
  expect((await box()).placeholder).toBe('What should builder do here?')
  await press('Review')
  page.unmount()
  openCode(code, at, { part: null })
  expect((await button('Review')).getAttribute('aria-pressed')).toBe('true')
  cleanup()
  openCode(code, '/b/code/agent%3Areviewer', FIRST)
  expect((await box()).placeholder).toBe('What should reviewer do here?')
  await press('Git')
  expect(await screen.findByText('This folder has no Git repository.')).toBeTruthy()
}, 30_000)

test('folder, file and lines go along as chips, and each can be taken off and put back', async () => {
  const { code } = sampleCode()
  const { chats } = openCode(code, `${at}?path=${FEED_PATH}`, FIRST)
  await readText()
  await box()
  expect(chips()).toEqual(['score/', 'feed.ts'])
  choose(4, 5)
  await waitFor(() => expect(chips()).toEqual(['score/', 'feed.ts', 'lines 4–5']))
  expect(await button('Ask about lines 4–5')).toBeTruthy()
  await send('Why so?')
  await waitFor(() => expect(messages(chats)).toHaveLength(1))
  const root = '/work/score'
  const text = FILES[FEED_PATH]!.split('\n').slice(3, 5).join('\n')
  const lines = { from: 4, to: 5, text }
  expect(messages(chats)[0]).toMatchObject({
    ...{ path: 'POST /api/rooms/direct-builder/messages', text: 'Why so?' },
    code: { folder: 'project:score', root, path: FEED_PATH, lines },
  })
  // The bubble has the names, not the text of the lines.
  const bubble = (await screen.findByText('Why so?')).closest(
    'article, li, .msg, [data-message-id]',
  )!
  await waitFor(() => expect(bubble.textContent).toMatch(/score\/.*feed\.ts.*lines 4–5/))
  expect(bubble.textContent).not.toContain('loadFeed')
  // The next one isn't about the same lines.
  await waitFor(() => expect(chips()).toEqual(['score/', 'feed.ts']))
  await press('Don’t send feed.ts')
  expect(chips()).toEqual(['score/'])
  await press('Send feed.ts again')
  await press('Don’t send score/')
  expect(chips()).toEqual([])
  await send('Hello')
  await waitFor(() => expect(messages(chats)).toHaveLength(2))
  expect(messages(chats)[1]!.code).toBeUndefined()
  await press('Send score/ again')
  expect(chips()).toEqual(['score/', 'feed.ts'])
}, 30_000)

test('what is sent names what was shown when Send was pressed, whatever is opened or chosen meanwhile', async () => {
  const paths = [FEED_PATH, 'package.json', 'CHANGELOG.md']
  const { code } = sampleCode()
  const { chats } = openCode(code, `${at}?path=${FEED_PATH}`, FIRST)
  for (const path of ['package.json', 'CHANGELOG.md', FEED_PATH]) await openFile(path)
  await box()
  let count = 0
  const step = fc.record({
    ...{ go: fc.nat(2), then: fc.nat(2), from: fc.integer({ min: 1, max: 3 }) },
    ...{ lines: fc.boolean(), off: fc.constantFrom(null, null, 'folder', 'file') },
    answer: fc.constantFrom<number | 'cut' | null>(null, null, 503, 'cut'),
  })
  const show = async (path: string) => {
    fireEvent.click(screen.getByRole('tab', { name: new RegExp(`^${path.split('/').at(-1)}`) }))
    await readText(path)
  }
  await fc.assert(
    fc.asyncProperty(step, async ({ go, then, from, lines, off, answer }) => {
      await show(paths[go]!)
      if (lines) choose(from, from + 1)
      const back = screen.queryByRole('button', { name: /^Send .* again$/ })
      if (back) fireEvent.click(back)
      const name = paths[go]!.split('/').at(-1)!
      if (off) await press(`Don’t send ${off === 'folder' ? 'score/' : name}`)
      const shown = chips()
      let free = () => {}
      chats.gate = new Promise((resolve) => (free = resolve))
      if (answer !== null) chats.fail.push(answer)
      const words = `Ask ${++count}`
      const before = messages(chats).length
      await send(words)
      await show(paths[then]!)
      await act(async () => free())
      await waitFor(() => expect(messages(chats)).toHaveLength(before + 1))
      const sent = messages(chats).at(-1)! as {
        text: string
        code?: { folder: string; path: string | null; lines: { from: number; to: number } | null }
      }
      expect(sent.text).toBe(words)
      const named = sent.code
        ? [
            'score/',
            ...(sent.code.path === null ? [] : [sent.code.path.split('/').at(-1)!]),
            ...(sent.code.lines ? [`lines ${sent.code.lines.from}–${sent.code.lines.to}`] : []),
          ]
        : []
      expect(named).toEqual(shown)
      if (answer !== null) await waitFor(async () => expect((await box()).value).toBe(words))
      else await waitFor(async () => expect((await box()).value).toBe(''))
      fireEvent.change(await box(), { target: { value: '' } })
    }),
    { numRuns: 25 },
  )
}, 60_000)

test('a text that isn’t saved: said over the box, and saved from there', async () => {
  const { code, score } = sampleCode()
  openCode(code, `${at}?path=${FEED_PATH}`, FIRST)
  await readText()
  await box()
  expect(screen.queryByText(/The agent sees the saved file/)).toBeNull()
  typeAll('mine\n')
  const note = await screen.findByText(/The agent sees the saved file/)
  fireEvent.click(within(note).getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(score.files.get(FEED_PATH)).toBe('mine\n'))
  await waitFor(() => expect(screen.queryByText(/The agent sees the saved file/)).toBeNull())
}, 30_000)

test('an agent that may only read says so, and gives its answer to one that may write', async () => {
  const { code } = sampleCode()
  const chats = new TestChats()
  const page = openCode(code, `${at}?path=${FEED_PATH}`, { ...FIRST, chats })
  await readText()
  await box()
  fireEvent.change(screen.getByRole('combobox', { name: 'Agent' }), {
    target: { value: 'reviewer' },
  })
  expect(await screen.findByText(/reviewer can read this folder, not change it/)).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Change under Agents' }).getAttribute('href')).toBe('/b/agents/reviewer') // prettier-ignore
  expect(screen.getByRole('link', { name: 'Open in Chats' }).getAttribute('href')).toContain('with=reviewer') // prettier-ignore
  await send('Is this right?')
  await waitFor(() => expect(messages(chats)).toHaveLength(1))
  const author: Message['author'] = { kind: 'agent', agentId: 'reviewer' }
  act(() => void chats.say('direct-reviewer', { author, parts: [{ kind: 'text', text: 'Sort by seq.' }] })) // prettier-ignore
  await press('Ask builder to change it')
  await waitFor(() => expect(messages(chats)).toHaveLength(2))
  expect(messages(chats)[1]).toMatchObject({
    path: 'POST /api/rooms/direct-builder/messages',
    text: 'Do what reviewer suggests:\n\n> Sort by seq.',
    code: { folder: 'project:score', path: FEED_PATH },
  })
  // Whoever was asked last is there again, in this folder only.
  page.unmount()
  openCode(code, at, { ...FIRST, chats })
  await waitFor(async () => expect((await box()).placeholder).toContain('builder'))
}, 30_000)

test('a question at once is about what is chosen, and leaves what is being written', async () => {
  const { code } = sampleCode()
  const { chats } = openCode(code, `${at}?path=${FEED_PATH}`, FIRST)
  await readText()
  fireEvent.change(await box(), { target: { value: 'Half a thought' } })
  choose(2, 3)
  await press('Explain lines 2–3')
  await waitFor(() => expect(messages(chats)).toHaveLength(1))
  expect(messages(chats)[0]).toMatchObject({
    ...{ text: 'Explain lines 2–3', code: { lines: { from: 2, to: 3 } } },
  })
  expect((await box()).value).toBe('Half a thought')
}, 30_000)

test('its change is in the open file at once and marked; under the answer its lines and the way back', async () => {
  const { code, score } = sampleCode()
  const { chats, tell } = openCode(code, `${at}?path=${FEED_PATH}`, FIRST)
  await readText()
  await send('Add a line')
  await waitFor(() => expect(messages(chats)).toHaveLength(1))
  score.files.set(FEED_PATH, `${FILES[FEED_PATH]}// new\n`)
  tell('code.folder.changed', { folder: 'project:score' })
  await waitFor(() => expect(shownText()).toContain('// new'))
  expect([...document.querySelectorAll('.cm-fresh')].map((one) => one.textContent)).toContain('// new') // prettier-ignore
  const file = {
    path: FEED_PATH,
    inside: true,
    lines: ['+// new'],
    more: false,
    added: 1,
    removed: 0,
  }
  const message = {
    ...{ author: { kind: 'agent' as const, agentId: 'builder' } },
    parts: [
      {
        kind: 'tool' as const,
        tool: 'Edit',
        args: FEED_PATH,
        result: 'Done',
        status: 'ok' as const,
      },
      { kind: 'text' as const, text: 'It is there.' },
    ],
  }
  const changes = {
    ...{ folder: 'project:score', count: 1, state: 'stands' as const, reason: null },
    ...{ commands: false, files: [file] },
  }
  // Known before the message comes, as on the server.
  for (let id = 1; id < 9; id++) code.changes.set(`message-${id}`, changes)
  act(() => void chats.say('direct-builder', message))
  expect(await screen.findByText('Changed 1 file')).toBeTruthy()
  const row = await button(/^feed\.ts.*added lines: ?\+?1.*removed lines: ?−?0.*See changes/)
  const diff = '@@ -11,1 +11,2 @@\n }\n+// new\n'
  code.diffs.set(FEED_PATH, { path: FEED_PATH, diff, why: null })
  fireEvent.click(row)
  expect(
    await screen.findByRole('region', { name: `What was changed in ${FEED_PATH}` }),
  ).toBeTruthy()
  await waitFor(() => expect(screen.getByRole('group', { name: 'Lines' }).textContent).toContain('added: // new')) // prettier-ignore
  await press('Back to editor')
  await readText()
}, 30_000)

test('the keyboard asks about lines and sets the width of the side', async () => {
  const { code } = sampleCode()
  openCode(code, `${at}?path=${FEED_PATH}`, { part: 'git' })
  await readText()
  const edge = await screen.findByRole('separator', { name: 'Width of the side' })
  expect(edge.getAttribute('aria-valuenow')).toBe('400')
  fireEvent.keyDown(edge, { key: 'ArrowLeft' })
  expect(edge.getAttribute('aria-valuenow')).toBe('424')
  fireEvent.keyDown(edge, { key: 'Home' })
  expect(edge.getAttribute('aria-valuenow')).toBe('320')
  expect(window.localStorage.getItem('score.code.sideWidth')).toBe('320')
  choose(1, 3)
  fireEvent.keyDown(editor().contentDOM, { key: 'i', code: 'KeyI', keyCode: 73, ctrlKey: true })
  const field = await box()
  await waitFor(() => expect(document.activeElement).toBe(field))
  expect(chips()).toEqual(['score/', 'feed.ts', 'lines 1–3'])
}, 30_000)

test('RF-8: a project with nobody to ask doesn’t say that no agent works there: a room’s agents may', async () => {
  const { code } = sampleCode()
  code.folders.find(({ about }) => about.ref === 'project:score')!.offered = []
  openCode(code, at, FIRST)
  const said = await screen.findByText(/^Nobody to ask here yet/)
  expect(said.textContent).toBe(
    'Nobody to ask here yet. Put a coding agent in this project, and you can ask it here.',
  )
})
