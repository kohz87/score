import type { CodeRunChanges, Message, MessagePart } from '@score/contract'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { jsonResponse, makeMessage, mockFetch, renderInRoom } from '../room/room-test-utils.tsx'
import { STEP_CAP } from '../../routes/chat/step-model.ts'
import { CodeHereContext, type CodeHere } from './agent/code-here.ts'
import { mayHaveChanged } from './change-queries.ts'
import { ChangeCard, OpenRunFile } from './ChangeCard.tsx'
import { RunDiffView } from './RunDiffView.tsx'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const tool = (name: string): MessagePart => ({
  ...{ kind: 'tool', tool: name, args: 'a.md', result: 'Done', status: 'ok' },
})
const answer = (over: Partial<Message> = {}) =>
  makeMessage({
    ...{ id: 'm 1', author: { kind: 'agent', agentId: 'builder' }, parts: [tool('patch')] },
    ...over,
  })
const changes: CodeRunChanges = {
  ...{ folder: 'agent:builder', count: 2, state: 'stands', reason: null, commands: false },
  files: [
    { path: 'docs/up.md', inside: true, lines: [' ## Up', '-Run it.', '+Back up first.'], more: false, added: 1, removed: 1 }, // prettier-ignore
    { path: 'CHANGELOG.md', inside: true, lines: ['+## 2.4'], more: true, added: 9, removed: 0 },
  ],
}
function serve(first: CodeRunChanges | null, onPost?: (to: string) => Response) {
  const place = { now: first, posts: [] as string[], reads: 0 }
  vi.stubGlobal(
    'fetch',
    mockFetch((url, init) => {
      expect(url).toContain('/api/code/messages/m%201/changes')
      if (init.method === 'POST') {
        const { to } = JSON.parse(init.body as string) as { to: 'undone' | 'stands' }
        place.posts.push(to)
        if (onPost) return onPost(to)
        place.now = { ...place.now!, state: to }
        // As the server: this answer is stored there, so no line of a file is in it.
        const files = place.now.files.map((file) => ({ ...file, lines: [], more: true }))
        return jsonResponse({ ...place.now, files })
      } else place.reads += 1
      return place.now
        ? jsonResponse(place.now)
        : jsonResponse({ error: { code: 'not_found', message: 'No.' } }, 404)
    }),
  )
  return place
}

test('the files, the way into Code, undo and redo', async () => {
  const place = serve(changes)
  renderInRoom(<ChangeCard message={answer()} readOnly={false} />)
  expect(await screen.findByText('Changed 2 files')).toBeTruthy()
  expect(screen.getByText('docs/up.md · CHANGELOG.md')).toBeTruthy()
  expect(screen.getByText('+Back up first.').getAttribute('data-sign')).toBe('+')
  expect(screen.getByText('More lines in Code')).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Open in Code' }).getAttribute('href')).toBe(
    '/b/code/agent%3Abuilder?path=docs%2Fup.md',
  )
  const undo = screen.getByRole('button', { name: 'Undo these changes' })
  undo.focus()
  // Pressed twice at once is once.
  fireEvent.click(undo)
  fireEvent.click(undo)
  expect(await screen.findByText('Changes undone')).toBeTruthy()
  expect(screen.queryByText('+Back up first.')).toBeNull()
  // The focus stays, and one key press brings it back.
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Redo' }))
  fireEvent.click(screen.getByRole('button', { name: 'Redo' }))
  expect(await screen.findByText('Changed 2 files')).toBeTruthy()
  // Its lines are there again without being asked for.
  expect(screen.getByText('+Back up first.')).toBeTruthy()
  expect([place.posts, place.reads]).toEqual([['undone', 'stands'], 1])
})

test('changed since: no undo, also when it changed between the look and the press', async () => {
  const place = serve(changes, () => {
    place.now = { ...changes, state: 'changed' }
    return jsonResponse({ error: { code: 'conflict', message: 'Changed since. Look in Code.' } }, 409) // prettier-ignore
  })
  renderInRoom(<ChangeCard message={answer()} readOnly={false} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Undo these changes' }))
  await waitFor(() => expect(screen.queryByRole('button')).toBeNull())
  expect(screen.getByRole('status').textContent).toBe('Changed since. Look in Code.')
  expect(screen.getByRole('link', { name: 'Open in Code' })).toBeTruthy()
})

test('the folder changed: the card looks again', async () => {
  const place = serve(changes)
  const { emit } = renderInRoom(<ChangeCard message={answer()} readOnly={false} />)
  await screen.findByText('Changed 2 files')
  place.now = { ...changes, state: 'changed' }
  const event = (folder: string) =>
    emit({ seq: 1, ts: '2026-12-23T08:00:00.000Z', type: 'code.folder.changed', data: { folder } } as never) // prettier-ignore
  event('agent:other')
  expect(place.reads).toBe(1)
  event('agent:builder')
  expect(await screen.findByText('Changed since. Look in Code.')).toBeTruthy()
})

test('nobody knows how to undo it, or the chat can only be read: no undo is offered', async () => {
  serve({ ...changes, state: 'unknown' })
  const { unmount } = renderInRoom(<ChangeCard message={answer()} readOnly={false} />)
  await screen.findByText('Changed 2 files')
  expect(screen.queryByRole('button')).toBeNull()
  expect(screen.getByRole('status', { hidden: true }).textContent).toBe('')
  unmount()
  serve(changes)
  renderInRoom(<ChangeCard message={answer()} readOnly />)
  await screen.findByText('Changed 2 files')
  expect(screen.queryByRole('button')).toBeNull()
})

test('only a finished answer that wrote files is asked about, and nothing is shown when it changed none', async () => {
  const text: MessagePart = { kind: 'text', text: 'Done.' }
  expect(mayHaveChanged(answer())).toBe(true)
  for (const name of [
    'Edit',
    'write_file',
    'MultiEdit',
    'mcp__files__edit_file',
    'apply_patch',
    'NotebookEdit',
  ])
    // prettier-ignore
    expect(mayHaveChanged(answer({ parts: [text, tool(name)] })), name).toBe(true)
  expect(mayHaveChanged(answer({ parts: [{ kind: 'file', path: 'a', added: 1, removed: 0 }] }))).toBe(true) // prettier-ignore
  // The message leaves out steps past the cap.
  expect(mayHaveChanged(answer({ parts: Array.from({ length: STEP_CAP }, () => tool('Read')) }))).toBe(true) // prettier-ignore
  for (const parts of [[text], [tool('Read')], [tool('terminal')]])
    expect(mayHaveChanged(answer({ parts }))).toBe(false)
  expect(mayHaveChanged(answer({ streaming: true }))).toBe(false)
  expect(mayHaveChanged(answer({ author: { kind: 'you' } }))).toBe(false)
  // One card for a turn whose reply goes on further down: under its newest part, though the files were written above it.
  expect(mayHaveChanged(answer({ goesOn: true }))).toBe(false)
  expect(mayHaveChanged(answer({ beganAbove: true, goesOn: true }))).toBe(false)
  expect(mayHaveChanged(answer({ beganAbove: true, parts: [text] }))).toBe(true)
  expect(mayHaveChanged(answer({ beganAbove: true, streaming: true }))).toBe(false)
  const place = serve(null)
  const { container } = renderInRoom(<ChangeCard message={answer()} readOnly={false} />)
  await waitFor(() => expect(place.reads).toBe(1))
  expect(container.textContent).toBe('')
})

test('a job’s file opens in Code where the server says it lies', async () => {
  const asked: string[] = []
  vi.stubGlobal(
    'fetch',
    mockFetch((url) => {
      asked.push(url)
      return jsonResponse({ folder: 'project:p1', path: 'src/a.ts' })
    }),
  )
  renderInRoom(
    <>
      <OpenRunFile runId="run/1" path="/work/p/src/a.ts" />
      <OpenRunFile runId={undefined} path="b.ts" />
    </>,
  )
  const link = await screen.findByRole('link', { name: 'Open in Code' })
  expect(link.getAttribute('href')).toBe('/b/code/project%3Ap1?path=src%2Fa.ts')
  expect(asked).toEqual(['/api/code/runs/run%2F1/place?path=%2Fwork%2Fp%2Fsrc%2Fa.ts'])
})

test('U4-11h: what commands changed isn’t in the list, and the card says so, also when it is undone', async () => {
  const sentence = 'Files changed by commands aren’t in this list.'
  for (const state of ['stands', 'undone'] as const) {
    serve({ ...changes, state, commands: true })
    renderInRoom(<ChangeCard message={answer()} readOnly={false} />)
    expect(await screen.findByText(sentence)).toBeTruthy()
    cleanup()
  }
  serve(changes)
  renderInRoom(<ChangeCard message={answer()} readOnly={false} />)
  await screen.findByText('Changed 2 files')
  expect(screen.queryByText(sentence)).toBeNull()
})

test('U4-11j: when nothing can be undone the card says why, to those who could', async () => {
  const reason = 'Can’t be undone here: the agent hasn’t finished.'
  serve({ ...changes, state: 'unknown', reason })
  renderInRoom(<ChangeCard message={answer()} readOnly={false} />)
  expect(await screen.findByText(reason)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Undo these changes' })).toBeNull()
  cleanup()
  serve({ ...changes, state: 'unknown', reason })
  renderInRoom(<ChangeCard message={answer()} readOnly />)
  await screen.findByText('Changed 2 files')
  expect(screen.queryByText(reason)).toBeNull()
})

test('what can’t be compared says why, and lines that nobody recorded are not counted as none', async () => {
  const why = '“a.md” may hold a key, so Score kept no copy of it.'
  const show = async (diff: string) => {
    vi.stubGlobal(
      'fetch',
      mockFetch(() => jsonResponse({ path: 'a.md', diff, why })),
    )
    renderInRoom(<RunDiffView messageId="m1" path="a.md" onBack={() => undefined} />)
    expect(await screen.findByText(why)).toBeTruthy()
    const lines = screen.queryByRole('group', { name: 'Lines' })?.textContent ?? null
    expect(screen.queryByText(/No line was changed/)).toBeNull()
    cleanup()
    return lines
  }
  expect(await show('@@ -0,0 +1 @@\n+fine')).toContain('added: fine')
  expect(await show('Edited a.md')).toBeNull()
})

test('U4-13k: beside the files a row has its numbers, and none where nobody recorded the lines', async () => {
  const [first, last] = changes.files
  serve({ ...changes, files: [first!, { ...last!, lines: [], added: null, removed: null }] })
  const here = { isHere: () => true, onChanges: vi.fn() } as unknown as CodeHere
  renderInRoom(
    <CodeHereContext value={here}>
      <ChangeCard message={answer()} readOnly={false} />
    </CodeHereContext>,
  )
  const rows = await screen.findAllByRole('button', { name: /See changes/ })
  expect(rows.map((row) => row.textContent)).toEqual([
    'up.md, added lines: +1, removed lines: −1See changes ›',
    'CHANGELOG.mdSee changes ›',
  ])
})
