import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { diffRows } from './diff-lines.ts'
import { MessagePlaceContext } from './message-files.ts'
import type { ToolPart } from './message-item-types.ts'
import { StepDetail } from './StepDetail.tsx'

// RT.U1-12: the inside of an opened step.
const show = (tool: string, args: string, result: string | null) =>
  render(<StepDetail part={{ kind: 'tool', tool, args, result, status: 'ok' } as ToolPart} />)
    .container
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const DIFF = `--- current
+++ proposed
@@ -1,3 +1,4 @@
+PAGE_SIZE = 50
 def page(after):
-    rows = old(after)
+    rows = new(after)
     return rows
`

test('an edit is a change card: line numbers, lines in and lines out, and how many', () => {
  const box = show('patch', 'samples/feed.py', DIFF)
  const rows = [...box.querySelectorAll('.chat-diff-lines > div')]
  expect(rows.map((row) => [row.className, row.textContent])).toEqual([
    ['chat-diff-add', '1+PAGE_SIZE = 50'],
    ['chat-diff-same', '2 def page(after):'],
    ['chat-diff-del', '2−    rows = old(after)'],
    ['chat-diff-add', '3+    rows = new(after)'],
    ['chat-diff-same', '4     return rows'],
  ])
  expect(screen.getByText('2 added, 1 removed')).toBeTruthy()
  expect(box.textContent).not.toMatch(/patch|@@|proposed/)
})

test('code that was read has its colours; a command and its output have none', () => {
  const read = show('read_file', 'api/events.py', 'def page(after):\n    return 50')
  expect(read.querySelector('.tok-keyword')!.textContent).toBe('def')
  expect(screen.getByLabelText('Result').textContent).toBe('def page(after):\n    return 50')
  cleanup()
  const ran = show('terminal', 'cat a.py', 'def page(after):')
  expect(ran.querySelector('[class^="tok-"]')).toBeNull()
  expect(ran.querySelector('.chat-step-command')!.textContent).toBe('cat a.py')
})

test('long output is folded: its first lines, Show all, and back; a short one is whole', () => {
  const lines = Array.from({ length: 30 }, (_, index) => `ok ${index + 1}`)
  show('terminal', 'pnpm test', lines.join('\n'))
  expect(screen.getByLabelText('Result').textContent).toBe(lines.slice(0, 8).join('\n'))
  const more = screen.getByRole('button', { name: 'Show all (30 lines)' })
  expect(more.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(more)
  expect(screen.getByLabelText('Result').textContent).toBe(lines.join('\n'))
  fireEvent.click(screen.getByRole('button', { name: 'Show less' }))
  expect(screen.getByLabelText('Result').textContent).toBe(lines.slice(0, 8).join('\n'))
  cleanup()
  show('terminal', 'pnpm test', lines.slice(0, 10).join('\n'))
  expect(screen.queryByRole('button')).toBeNull()
})

// Bug 298 (RT.U1-12): the server keeps 500 bytes of a result, and a cut one looked complete.
test('a result the server cut says so', () => {
  show('terminal', 'pnpm test', 'x'.repeat(500))
  expect(screen.getByText('Score keeps only the beginning of a long result.')).toBeTruthy()
  cleanup()
  show('terminal', 'pnpm test', 'x'.repeat(400))
  expect(screen.queryByText(/only the beginning/)).toBeNull()
})

const word = fc.constantFrom('', '-- a', '++ b', 'x', '@@ y', '  z', '\\ w', '--- q')
const change = fc.array(fc.tuple(fc.constantFrom(' ', '+', '-'), word), {
  minLength: 1,
  maxLength: 12,
})

test('property: every line of a change comes back once, in order, with its own number, whatever it says', () => {
  fc.assert(
    fc.property(change, fc.nat(50), fc.nat(50), (lines, was, now) => {
      const before = lines.filter(([mark]) => mark !== '+').length
      const after = lines.filter(([mark]) => mark !== '-').length
      const text = [
        '--- current',
        '+++ proposed',
        `@@ -${was},${before} +${now},${after} @@`,
        ...lines.map(([mark, body]) => mark + body),
      ].join('\n')
      const rows = diffRows(text)!
      const mark = { add: '+', del: '-', same: ' ', gap: '?', note: '?' }
      expect(rows.map((row) => [mark[row.kind], row.text])).toEqual(lines)
      const numbers = (kinds: string[]) =>
        rows.filter((row) => kinds.includes(row.kind)).map((row) => row.n)
      expect(numbers(['add', 'same'])).toEqual(Array.from({ length: after }, (_, i) => now + i))
      const removed = numbers(['del']) as number[]
      expect(removed.every((n) => n >= was && n < was + before)).toBe(true)
      expect([...new Set(removed)].sort((a, b) => a - b)).toEqual(removed)
      // Cut anywhere (the server keeps 500 bytes), what is left is still the beginning of the same change.
      const cut = diffRows(text.slice(0, text.length - 1))
      expect(cut!.length).toBeLessThanOrEqual(rows.length)
    }),
    { numRuns: 200 },
  )
})

test('two places, two files and words around a change are kept; a text without a change is none', () => {
  const hunk = '@@ -1 +1 @@\n-a\n+b\n'
  expect(diffRows(`Applied:\n--- a\n+++ b\n${hunk}${hunk.replace('1 +1', '9 +9')}`)).toEqual([
    { kind: 'note', n: null, text: 'Applied:' },
    { kind: 'del', n: 1, text: 'a' },
    { kind: 'add', n: 1, text: 'b' },
    { kind: 'gap', n: null, text: '' },
    { kind: 'del', n: 9, text: 'a' },
    { kind: 'add', n: 9, text: 'b' },
  ])
  const two = diffRows(`--- a/x\n+++ b/x\n${hunk}--- a/y\n+++ b/y\n${hunk}`)!
  expect(two.filter((row) => row.kind === 'note').map((row) => row.text)).toEqual(['x', 'y'])
  expect(diffRows('--- a\n+++ b\nno change')).toBeNull()
})

// RT.U1-13: the message holds 500 bytes; the rest is asked for once the step is open.
function openable(more: number, answer: () => Response) {
  const asked = vi.fn<(url: RequestInfo | URL) => Promise<Response>>(() =>
    Promise.resolve(answer()),
  )
  vi.stubGlobal('fetch', asked)
  const client = new QueryClient()
  const place = { roomId: 'r1', messageId: 'm1', jobId: null, agentId: 'builder' }
  const part = { kind: 'tool', tool: 'terminal', args: 'pnpm test', status: 'ok', more } as const
  const view = (open: boolean) => (
    <QueryClientProvider client={client}>
      <MessagePlaceContext value={place}>
        <StepDetail part={{ ...part, result: 'x'.repeat(500) }} open={open} />
      </MessagePlaceContext>
    </QueryClientProvider>
  )
  return { asked, view }
}

test('a long result is read when its step is opened, once, and not before', async () => {
  const whole = Array.from({ length: 40 }, (_, n) => `ok ${n + 1}`).join('\n')
  const { asked, view } = openable(103, () => Response.json({ text: whole }))
  const { rerender } = render(view(false))
  expect(asked).not.toHaveBeenCalled()
  rerender(view(true))
  expect(screen.getByRole('status').textContent).toBe('Loading the rest…')
  fireEvent.click(await screen.findByRole('button', { name: 'Show all (40 lines)' }))
  expect(screen.getByLabelText('Result').textContent).toBe(whole)
  expect(screen.queryByText(/only the beginning/i)).toBeNull()
  rerender(view(false))
  rerender(view(true))
  expect(asked.mock.calls.map(([url]) => String(url))).toEqual([
    '/api/rooms/r1/messages/m1/steps/103',
  ])
})

test('when the rest can’t be read, the beginning stays and says that it is one', async () => {
  const { view } = openable(1, () =>
    Response.json({ error: { code: 'not_found', message: 'Gone' } }, { status: 404 }),
  )
  render(view(true))
  expect(await screen.findByText(/^Only the beginning/)).toBeTruthy()
  expect(screen.getByLabelText('Result').textContent).toBe('x'.repeat(500))
})

test('the pages of a web search are links that open in a new tab and learn nothing of the chat', () => {
  const sources = [
    { url: 'https://example.com/a?b=1', title: 'A page', age: '3 December 2026' },
    { url: 'http://example.org/', title: '<b>Another</b>', age: null },
  ]
  const part = { kind: 'tool', tool: 'web_search', args: 'tides — High tide', result: 'Noon. [1]', status: 'ok', sources } // prettier-ignore
  render(<StepDetail part={part as ToolPart} />)
  const list = screen.getByRole('list', { name: 'Sources' })
  const links = [...list.querySelectorAll('a')]
  expect(links.map((link) => [link.href, link.textContent, link.target, link.rel])).toEqual([
    ['https://example.com/a?b=1', 'A page', '_blank', 'noopener noreferrer'],
    ['http://example.org/', '<b>Another</b>', '_blank', 'noopener noreferrer'],
  ])
  expect(list.textContent).toContain('example.com · 3 December 2026')
  expect(screen.getByLabelText('Arguments').textContent).toBe('tides — High tide')
})
