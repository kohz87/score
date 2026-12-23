import type { AgentSummary, Workbench } from '@score/contract'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render as renderPlain, screen, within } from '@testing-library/react'
import fc from 'fast-check'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import { openItem } from './bold-workbench-model.ts'
import { PanelFile } from './PanelFile.tsx'

let read: { workbench: Workbench | undefined; pending: boolean; failed: boolean }
const retry = vi.fn(() => Promise.resolve())
vi.mock('./bold-workbench-queries.ts', () => ({ useBoldWorkbench: () => ({ ...read, retry }) }))

function render(view: ReactNode) {
  const client = new QueryClient()
  return renderPlain(view, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
}

const builder: AgentSummary = {
  id: 'builder',
  name: 'builder',
  role: 'Builds features',
  style: { color: '#19C39A', shape: 'triangle' },
  status: 'working',
  activity: 'Waiting for your OK',
  model: { id: 'fake-model', label: 'Demo model' },
  served: true,
}

const reviewer: AgentSummary = {
  id: 'reviewer',
  name: 'reviewer',
  role: 'Reviews changes',
  style: { color: '#FFB61E', shape: 'diamond' },
  status: 'idle',
  activity: null,
  model: { id: 'fake-model', label: 'Demo model' },
  served: true,
}

const agents = [builder, reviewer]

const workbench: Workbench = {
  asOfSeq: 12,
  files: [
    {
      path: 'api/events.py',
      language: 'python',
      exact: false,
      lines: [
        { n: 1, text: 'PAGE_SIZE = 50', by: 'builder' },
        { n: 2, text: 'def page(after):', by: 'builder' },
        { n: 3, text: '    return rows[:PAGE_SIZE]', by: 'builder' },
      ],
      cursors: [{ agentId: 'builder', line: 3, at: '2026-10-24T10:04:00.000Z' }],
      comments: [
        {
          id: 'note-send-back',
          by: 'reviewer',
          line: null,
          originalLine: 2,
          text: 'Two events in one millisecond: the second is skipped.',
          outdated: true,
          exchangeId: 'exchange-1',
          kind: 'send_back',
          at: '2026-10-24T09:15:00.000Z',
        },
        {
          id: 'note-approve',
          by: 'reviewer',
          line: 3,
          originalLine: 3,
          text: 'Nice: the page size is one constant.',
          outdated: false,
          exchangeId: 'exchange-2',
          kind: 'approve',
          at: '2026-10-24T09:20:00.000Z',
        },
      ],
      editedBy: ['builder'],
      lastEditAt: '2026-10-24T09:10:00.000Z',
    },
    {
      path: 'api/test_events.py',
      language: 'python',
      exact: true,
      lines: [{ n: 1, text: 'def test_same_millisecond():', by: 'builder' }],
      cursors: [],
      comments: [],
      editedBy: ['builder'],
      lastEditAt: '2026-10-24T09:10:00.000Z',
    },
  ],
  looseComments: [
    {
      id: 'note-loose',
      by: 'reviewer',
      line: 4,
      originalLine: 4,
      path: 'docs/other.md',
      text: 'This sentence can be shorter.',
      outdated: false,
      exchangeId: null,
      kind: 'review',
      at: '2026-10-24T09:30:00.000Z',
    },
  ],
  drafts: [
    {
      kind: 'draft',
      id: 'draft-empty-states',
      agentId: 'reviewer',
      title: 'Empty states',
      target: { kind: 'workspace', path: 'docs/writing/empty-states.md' },
      at: '2026-10-24T09:40:00.000Z',
    },
  ],
  screens: [
    {
      live: true,
      frame: {
        seq: 12,
        at: '2026-10-24T10:05:00.000Z',
        agentId: 'builder',
        runId: 'run-1',
        surface: 'terminal',
        terminal: {
          cwd: '~/app',
          command: 'pnpm test api/events',
          output: 'ok  keeps same-millisecond events',
          status: 'running',
        },
        caption: 'Ran pnpm test api/events',
      },
    },
  ],
}

afterEach(() => {
  cleanup()
  retry.mockClear()
})

const onBack = vi.fn()
function view(work: string, file: string | null = null, jobId: string | null = 'job-feed') {
  return (
    <MemoryRouter>
      <PanelFile
        jobId={jobId}
        work={work}
        file={file}
        agents={agents}
        agentIds={[]}
        visible
        onBack={onBack}
      />
    </MemoryRouter>
  )
}
function open(work: string, file: string | null = null, data: Workbench = workbench) {
  read = { workbench: data, pending: false, failed: false }
  return render(view(work, file))
}
const title = () => screen.getByRole('heading', { level: 2 }).textContent

test('a changed file shows builder’s colour bar, both reviewer notes and the cursor without an editor', () => {
  open('code')
  const panel = screen.getByTestId('panel-file')
  const code = within(panel).getByRole('region', { name: 'Code in api/events.py' })
  const authored = code.querySelectorAll('[data-by="builder"]')
  expect(authored.length).toBeGreaterThanOrEqual(3)
  expect((authored[0] as HTMLElement).style.getPropertyValue('--line-colour')).toBe('#19C39A')
  expect((authored[0] as HTMLElement).querySelector('.bold-bench-bar')).not.toBeNull()
  expect((authored[0] as HTMLElement).getAttribute('title')).toBe('Written by builder')
  expect((authored[0] as HTMLElement).querySelector('.bold-bench-sr')?.textContent).toBe(
    'Written by builder',
  )

  const sendBack = code.querySelector('[data-comment="send_back"]') as HTMLElement
  expect(sendBack.textContent).toContain('Two events in one millisecond')
  expect(sendBack.textContent).toContain('Outdated · was line 2')
  expect(sendBack.getAttribute('data-outdated')).toBe('true')
  expect(code.querySelector('[data-line="2"] + .bold-bench-comment-row')).not.toBeNull()

  const approve = code.querySelector('[data-comment="approve"]') as HTMLElement
  expect(approve.textContent).toContain('Nice: the page size is one constant.')
  expect(approve.textContent).toContain('Approved')
  expect(code.querySelector('[data-cursor="builder"]')).not.toBeNull()
  expect(within(code).getByText('Authorship may be incomplete for this file.')).toBeDefined()
  expect(within(panel).getByRole('link', { name: 'Files' }).getAttribute('href')).toBe(
    '/b/agents/builder#agent-workspace',
  )
  expect(within(panel).getByText('This sentence can be shorter.')).toBeDefined()
  expect(panel.querySelector('input, textarea, [contenteditable="true"]')).toBeNull()
})

test('every kind has its name, the way back and its tools in one bar', () => {
  open('code')
  expect(title()).toBe('api/events.py')
  expect(screen.getByRole('button', { name: 'Copy' })).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: 'All results' }))
  expect(onBack).toHaveBeenCalled()

  cleanup()
  open('screen')
  expect(title()).toBe('builder’s screen')
  const stage = screen.getByRole('region', { name: 'builder’s screen' })
  expect(screen.getByText('Read-only · you’re watching')).toBeDefined()
  expect(within(stage).getByText('pnpm test api/events')).toBeDefined()
  expect(
    screen.getByRole('link', { name: 'Open full screen and replay' }).getAttribute('href'),
  ).toBe('/b/screen/builder')
  expect(stage.querySelector('input, textarea, [contenteditable="true"]')).toBeNull()
  expect(screen.getByRole('button', { name: 'All results' })).toBeDefined()

  cleanup()
  open('draft')
  expect(title()).toBe('Empty states')
  expect(screen.getByText('reviewer')).toBeDefined()
  expect(screen.getByRole('link', { name: 'Download' })).toBeDefined()
  expect(screen.getByRole('button', { name: 'All results' })).toBeDefined()
  expect(screen.getByRole('link', { name: 'Open in Code' }).getAttribute('href')).toBe(
    '/b/code/agent%3Areviewer?path=docs%2Fwriting%2Fempty-states.md',
  )
  expect(screen.getByRole('link', { name: 'Open in the workspace' }).getAttribute('href')).toBe(
    '/b/agents/reviewer?path=docs%2Fwriting%2Fempty-states.md#agent-workspace',
  )
})

// Bug 297 (RT.U1-12): the names had the agents' own bright colours, pale on the light panel.
test('an agent’s name has its readable colour of the theme, never its mark’s colour', () => {
  open('code')
  for (const name of document.querySelectorAll<HTMLElement>('.bold-bench-agent'))
    expect(name.style.color).toMatch(/^var\(--agent-\w+-name\)$/)
  expect(document.querySelectorAll('.bold-bench-agent').length).toBeGreaterThan(2)
})

test('the open file keeps its nodes and the focus when the agent’s next frame arrives', () => {
  const { rerender } = open('screen')
  const back = screen.getByRole('button', { name: 'All results' })
  const stage = screen.getByRole('region', { name: 'builder’s screen' })
  back.focus()
  const frame = { ...workbench.screens[0]!.frame, seq: 13, caption: 'Ran the tests again' }
  read = { ...read, workbench: { ...workbench, screens: [{ live: true, frame }] } }
  rerender(view('screen'))
  expect(screen.getByText(/Ran the tests again/)).toBeDefined()
  expect(screen.getByRole('region', { name: 'builder’s screen' })).toBe(stage)
  expect(document.activeElement).toBe(back)
})

test('a cursor on a line Score never saw lands on the nearest known line, or above the code', () => {
  const file = workbench.files[0]!
  const cursorAt = (line: number | null): Workbench => ({
    ...workbench,
    files: [{ ...file, cursors: [{ ...file.cursors[0]!, line }] }],
  })
  open('code', null, cursorAt(99))
  const code = screen.getByRole('region', { name: 'Code in api/events.py' })
  expect(code.querySelector('[data-line="3"] [data-cursor="builder"]')).not.toBeNull()

  cleanup()
  open('code', null, cursorAt(null))
  const header = screen.getByRole('region', { name: 'Code in api/events.py' })
  expect(header.querySelector('.bold-bench-head-cursors [data-cursor="builder"]')).not.toBeNull()
})

test('loading, failure, no job and an empty job each have a clear state, with the way back', () => {
  const empty = { asOfSeq: 1, files: [], looseComments: [], drafts: [], screens: [] }
  read = { workbench: undefined, pending: true, failed: false }
  const { rerender } = render(view('code'))
  expect(screen.getByRole('status').textContent).toContain('Loading')
  read = { workbench: undefined, pending: false, failed: true }
  rerender(view('code'))
  expect(screen.getByRole('alert').textContent).toContain('Couldn’t load this file')
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(retry).toHaveBeenCalledTimes(1)
  rerender(view('code', null, null))
  expect(screen.getByText('Pick a job in the chat to see what it made.')).toBeDefined()
  read = { workbench: empty, pending: false, failed: false }
  rerender(view('workbench'))
  expect(screen.getByText('Nothing to show in this job yet.')).toBeDefined()
  expect(screen.getByRole('button', { name: 'All results' })).toBeDefined()
})

// Bug 293 (RT.U1-11): every draft row opened the first draft.
test('the draft named in the address opens, not the first one', () => {
  const drafts = ['a', 'b'].map((id) => ({
    ...workbench.drafts[0]!,
    id: `draft:${id}`,
    title: `File ${id}`,
  }))
  open('draft', 'draft:b', { ...workbench, drafts })
  expect(title()).toBe('File b')
})

// Bug 296 (RT.U1-12): a name nothing had opened the first file, as if it were the one asked for.
test('a file that isn’t there is looked for once more, then said to be missing; no other opens', async () => {
  open('draft', 'draft:gone')
  expect(screen.getByRole('status').textContent).toBe('Loading…')
  expect((await screen.findByRole('alert')).textContent).toContain('isn’t among the job’s results')
  expect(retry).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('heading')).toBeNull()
})

test('property: a named address opens the item of that name or nothing, however its path is written', () => {
  const id = fc.constantFrom('a', 'b', 'c', 'd')
  const some = fc.uniqueArray(id, { maxLength: 4 })
  fc.assert(
    fc.property(some, some, some, id, fc.constantFrom('', './', '/'), (f, s, d, name, lead) => {
      const made: Workbench = {
        ...workbench,
        files: f.map((path) => ({ ...workbench.files[0]!, path })),
        screens: s.map((agentId) => ({
          live: false,
          frame: { ...workbench.screens[0]!.frame, agentId },
        })),
        drafts: d.map((draft) => ({ ...workbench.drafts[0]!, id: draft })),
      }
      const code = openItem(made, 'code', `${lead}${name}`)
      expect(code?.kind === 'code' ? code.file.path : null).toBe(f.includes(name) ? name : null)
      const shot = openItem(made, 'screen', name)
      expect(shot?.kind === 'screen' ? shot.screen.frame.agentId : null).toBe(
        s.includes(name) ? name : null,
      )
      const draft = openItem(made, 'draft', name)
      expect(draft?.kind === 'draft' ? draft.draft.id : null).toBe(d.includes(name) ? name : null)
      expect(openItem(made, 'workbench', null) === null).toBe(f.length + s.length + d.length === 0)
    }),
    { numRuns: 200 },
  )
})
