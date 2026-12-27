import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { ApiError } from '../../data/api.ts'
import { createKnowledgeHarness } from './knowledge-test-helpers.tsx'
import { knowledgeFailure } from './knowledge-queries.ts'

// What the server refuses or changes on its own is said in plain words (second review of decision 238).

vi.mock('../../shell/use-needs-you.ts', () => ({ useNeedsYou: vi.fn(() => false) }))

const bindings = {
  ...{ calls: [], notes: new Map(), history: [], putStatus: 200, router: null, registry: null },
  ...{ holdPut: null, failNoteReads: false, controls: new Set(), unversioned: new Set() },
  historyUpdated: true,
} as unknown as Parameters<typeof createKnowledgeHarness>[0]
const { openEditor, openProperties, type } = createKnowledgeHarness(bindings)

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
/** The server as the harness has it, with an answer of ours first. */
const answer = (own: (url: string, method: string) => Response | null) => {
  const fetching = vi.mocked(fetch)
  const usual = fetching.getMockImplementation()!
  fetching.mockImplementation(
    async (input, init) => own(String(input), init?.method ?? 'GET') ?? usual(input, init),
  )
}
const UTF8 = 'This file isn’t written in UTF-8, so Score would spoil it.'
const STILL = 'Score couldn’t take this line out for good.'

test('a save that would spoil the file says why, in the server’s words', async () => {
  const view = await openEditor()
  answer((_url, method) =>
    method === 'PUT' ? json({ error: { code: 'read_only', message: UTF8 } }, 409) : null,
  )
  type(view, 'mine')
  expect(await screen.findByText(UTF8, { exact: false }, { timeout: 3000 })).toBeDefined()
  expect(screen.queryByText(/Couldn’t save the note/)).toBeNull()
})

test('so does everything else that is refused so: tags, a restore, forgetting', () => {
  const said = (code: string, message: string) =>
    knowledgeFailure(new ApiError(409, code, message), 'forget it')
  expect(said('read_only', UTF8)).toBe(UTF8)
  expect(said('not_forgotten', STILL)).toBe(STILL)
  expect(said('other', 'x')).toBe('Couldn’t forget it. Try again.')
})

test.each([
  ['none', 'Agents can’t read this note now.'],
  ['edit', 'Agents can read this note.'],
])(
  'after a restore the page says what agents may (%s), and where to change it',
  async (access, words) => {
    await openEditor()
    const { path } = { path: 'projects/Plan.md' }
    let isBack = false
    answer((url, method) => {
      if (url.endsWith('/restore')) isBack = true
      if (!isBack || method !== 'GET' || !url.endsWith('/notes/projects/Plan.md')) return null
      const note = { title: 'Plan', frontmatter: {}, body: 'Old goals', etag: 'restored', mtime: '2026-01-01T00:00:00Z' } // prettier-ignore
      return json({ path, ...note, links: [], backlinks: [], lastAuthor: 'you', tags: [], access })
    })
    expect(screen.queryByTestId('after-restore')).toBeNull()
    const sheet = within(await openProperties())
    fireEvent.click(sheet.getByRole('button', { name: 'History' }))
    fireEvent.click(await sheet.findByRole('button', { name: 'Create Plan' }))
    fireEvent.click(await sheet.findByRole('button', { name: 'Restore this version' }))
    const line = await screen.findByTestId('after-restore')
    await waitFor(() => expect(line.textContent).toBe(`${words} You can change that in Properties, under “Agents may”.`)) // prettier-ignore
    expect((await openProperties()).textContent).toContain('Agents may')
  },
)
