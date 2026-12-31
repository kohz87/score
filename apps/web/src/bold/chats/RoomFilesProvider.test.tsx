import type { AgentSummary, JobResults, Message, MessagePart } from '@score/contract'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import fc from 'fast-check'
import { useLayoutEffect } from 'react'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { MessageItem } from '../../routes/chat/MessageItem.tsx'
import { jobResultsKey } from '../bold-results-queries.ts'
import { isViewerWork } from './panel-model.ts'
import { RoomFilesProvider } from './RoomFilesProvider.tsx'

// RT.U1-13: a file named anywhere in a chat opens in the panel of that chat.
// What the server says of the names in a text, known at once: every one inside the folder is there, but for "missing".
vi.mock('./named-files.ts', () => ({
  NamedFiles: class {
    subscribe = () => () => undefined
    show = () => () => undefined
    folderOf = (_: string, _name: string, folder?: string) => folder && 'f'.repeat(64)
    refresh = () => undefined
    pathOf = (_: string, name: string) => {
      const path = name.replace(/^\/workspace\//, '')
      return /^[/~]|missing/.test(path) ? null : path
    }
  },
}))
beforeEach(() => {
  vi.stubGlobal('fetch', () => Promise.resolve(new Response(null, { status: 503 })))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const at = '2026-12-23T08:00:00.000Z'
const agents = ['builder', 'reviewer', 'coder'].map((id) => ({
  ...{ id, name: id, style: { color: '#19C39A', shape: 'triangle' } },
  ...(id === 'coder' ? { runtime: 'claude-code' } : {}),
})) as unknown as AgentSummary[]
const results: JobResults = {
  asOfSeq: 1,
  items: [
    {
      ...{ kind: 'change', id: 'c1', title: 'Feed', authors: ['builder'], state: 'working', at },
      whatChanged: [],
      files: [{ path: 'samples/feed.py', added: 1, removed: 0, by: ['builder'] }],
    },
    {
      ...{ kind: 'draft', id: 'draft:m0:out/page.html', agentId: 'builder', at },
      ...{ title: 'out/page.html', target: { kind: 'workspace', path: 'out/page.html' } },
    },
  ],
  screens: [],
}

let place = { pathname: '', search: '' }
function Place() {
  const location = useLocation()
  useLayoutEffect(() => {
    place = location
  }, [location])
  // The panel's own read, which waits while the panel is closed.
  useQuery({ queryKey: jobResultsKey('job-1'), queryFn: () => results, enabled: false })
  return null
}

function show(
  address: string,
  parts: MessagePart[],
  { jobId = 'job-1', readOnly = false, read = true, by = 'builder' } = {},
) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
  if (read) client.setQueryData(jobResultsKey('job-1'), results)
  const message = {
    ...{ id: 'm1', roomId: 'r1', author: { kind: 'agent', agentId: by }, to: [], refs: [] },
    ...{ parts, createdAt: at, streaming: false, jobId },
  } as Message
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[address]}>
        <Place />
        <RoomFilesProvider>
          <MessageItem message={message} agents={agents} bold readOnly={readOnly} />
        </RoomFilesProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  ).container
}
const text = (words: string): MessagePart => ({ kind: 'text', text: words })
const opened = () => {
  const params = new URLSearchParams(place.search)
  return [params.get('work'), params.get('file')]
}

test('a link, a name in code letters, a chip and a step open the file they name', async () => {
  const click = async (parts: MessagePart[], name: string) => {
    cleanup()
    show('/b?room=r1', parts)
    // The steps of a finished reply are folded under their line. The same reply stays open once it was opened.
    const run = document.querySelector('.chat-step-head[aria-expanded="false"]')
    if (run) fireEvent.click(run)
    fireEvent.click(screen.getByRole('link', { name }))
    await waitFor(() => expect(place.search).toContain('work='))
    return opened()
  }
  const page = 'samples/jobs-this-week.html'
  const own = ['file', `builder/${page}`]
  expect(await click([text(`[the page](workspace://${page})`)], 'the page')).toEqual(own)
  expect(await click([text(`It is in \`${page}\`.`)], page)).toEqual(own)
  // Its job's result, by the whole path or by the name alone.
  expect(await click([text('See `samples/feed.py:6`.')], 'samples/feed.py:6')).toEqual(['code', 'samples/feed.py']) // prettier-ignore
  expect(await click([text('See `page.html`.')], 'page.html')).toEqual(['draft', 'draft:m0:out/page.html']) // prettier-ignore
  const chip = (agentId: string): MessagePart => ({ kind: 'workspace', agentId, path: page })
  expect(await click([chip('builder')], `Open ${page}`)).toEqual(['draft', `draft:m1:${page}`])
  expect(await click([chip('reviewer')], `Open ${page}`)).toEqual(['file', `reviewer/${page}`])
  const step = (tool: string, args: string, result: string): MessagePart => ({
    ...{ kind: 'tool', tool, args, result, status: 'ok' },
  })
  expect(await click([step('read_file', 'Makefile', 'all:')], 'Makefile')).toEqual(['file', 'builder/Makefile']) // prettier-ignore
  expect(await click([step('search_files', 'cursor in api/', 'api/a.py:6\nnone')], 'api/a.py:6')).toEqual(['file', 'builder/api/a.py']) // prettier-ignore
})

test('a picture in a link to a file is the link’s: one press opens one thing (NEW RP-3)', async () => {
  show('/b?room=r1', [text('[![small](b.png)](samples/jobs-this-week.html) [![two](c.png)](workspace://a.html)')]) // prettier-ignore
  for (const name of ['small', 'two']) {
    const link = screen.getByRole('link', { name })
    expect(link.querySelector('img')).not.toBeNull()
    expect(link.querySelector('button')).toBeNull()
  }
  fireEvent.click(screen.getByRole('img', { name: 'small' }))
  await waitFor(() => expect(place.search).toContain('work='))
  expect(screen.queryByRole('dialog', { name: 'small' })).toBeNull()
})

test('RF-5: a file that a coding agent names opens where its turn worked, another agent’s in that one’s folder', () => {
  const drawn = show(
    '/b?room=r1',
    [
      text(
        '[one](workspace://a.html), `b.html`, [two](workspace://reviewer/c.html) ![p](workspace://d.png)',
      ),
    ],
    { by: 'coder' },
  )
  const files = [...drawn.querySelectorAll('a')].map((link) =>
    new URLSearchParams(link.getAttribute('href')!.split('?')[1]).get('file'),
  )
  expect(files).toEqual(['coder@of:m1/a.html', `coder@${'f'.repeat(64)}/b.html`, 'reviewer/c.html'])
  expect(drawn.querySelector('img.chat-md-picture')?.getAttribute('src')).toBe(
    '/api/agents/coder/workspace/picture?path=d.png&folder=of%3Am1',
  )
})

test('NEW U1-22b: the path a command wrote to is a link in every way of writing it, and a missing file is none', () => {
  const saved = 'I saved the page as `/workspace/coffee.html`, see [it](/workspace/coffee.html) or /workspace/coffee.html. Not missing.html, `missing.html` or `/workspace/missing.html`.' // prettier-ignore
  const links = [...show('/b?room=r1', [text(saved)]).querySelectorAll('a')]
  expect(links.map((link) => link.textContent)).toEqual([
    ...['/workspace/coffee.html', 'it', '/workspace/coffee.html'],
  ])
  for (const link of links)
    expect(new URLSearchParams(link.getAttribute('href')!.split('?')[1]).get('file')).toBe(
      'builder/coffee.html',
    )
  // The sentence reads as before.
  expect(screen.getByRole('article').textContent).toContain(
    'I saved the page as /workspace/coffee.html, see it or /workspace/coffee.html. Not missing.html, missing.html or /workspace/missing.html.',
  )
})

test('a page handed over is a card that says where it opens; other files stay chips', () => {
  const document = (name: string): MessagePart => ({
    ...{ kind: 'document', mediaId: 'm', name, size: 6100, contentType: 'text/plain' },
  })
  const card = (container: HTMLElement) => container.querySelector('.chat-page-card')
  const costs = show('/b?room=r1', [document('costs.html')])
  expect(card(costs)!.textContent).toMatch(/^HTMLcosts\.htmlOpens on the right6(\.0)? kBOpen$/)
  fireEvent.click(screen.getByRole('link', { name: 'Open costs.html' }))
  expect(card(costs)!.textContent).toMatch(/Showing$/)
  cleanup()
  const table = show('/b?room=r1', [document('costs.csv')])
  expect(card(table)).toBeNull()
  expect(table.querySelector('.chat-file-chip')).not.toBeNull()
})

test('a name in another link, in a person’s own words, or outside the folder is no link of its own', () => {
  const links = (container: HTMLElement) => container.querySelectorAll('[data-files-row]').length
  const nested = show('/b', [
    text('[`a.html`](https://example.com) [`b.html`](workspace://b.html)'),
  ])
  expect(nested.querySelectorAll('a a')).toHaveLength(0)
  expect(links(nested)).toBe(1)
  cleanup()
  expect(links(show('/b', [text('`/srv/app/feed.py` `~/notes.md` `example.com`')]))).toBe(0)
})

// On a phone the panel is closed, so nothing has read the job's results before the click.
test('results that nobody read yet are read at the click, not before', async () => {
  const asked = vi.fn(() => Promise.resolve(Response.json(results)))
  vi.stubGlobal('fetch', asked)
  show('/b?room=r1', [text('`samples/feed.py`')], { read: false })
  expect(asked).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('link', { name: 'samples/feed.py' }))
  await waitFor(() => expect(opened()).toEqual(['code', 'samples/feed.py']))
  expect(asked).toHaveBeenCalledTimes(1)
})

test('Ctrl and middle click are the browser’s; the page here stays', () => {
  show('/b?room=r1', [text('`a.html`')])
  const link = screen.getByRole('link', { name: 'a.html' })
  // jsdom would try to follow it: only the handler counts here.
  link.addEventListener('click', (event) => event.preventDefault())
  fireEvent.click(link, { ctrlKey: true })
  expect(place.search).toBe('?room=r1')
})

const name = fc.constantFrom('a.html', 'samples/feed.py', 'out/page.html', 'page.html', 'gone.md', 'x/y.csv') // prettier-ignore
const part = fc.oneof(
  name.map((path) => text(`[file](workspace://${path})`)),
  name.map((path) => text(`[file](workspace://reviewer/${path})`)),
  name.map((path) => text(`Look at \`${path}\` and \`${path}:3\`.`)),
  fc.tuple(name, fc.constantFrom('builder', 'reviewer')).map(([path, agentId]): MessagePart => ({ kind: 'workspace', agentId, path })), // prettier-ignore
  name.map((path): MessagePart => ({ kind: 'file', path, added: 1, removed: 0 })),
  fc
    .tuple(name, fc.constantFrom('Read', 'patch', 'write_file', 'Grep'))
    .map(([path, tool]): MessagePart => ({ kind: 'tool', tool, args: path, result: `${path}:1: x`, status: 'ok' })), // prettier-ignore
  name.map((path): MessagePart => ({ kind: 'shared', text: `[file](workspace://${path})`, from: { agentId: 'builder' } }) as MessagePart), // prettier-ignore
)
const CHAT = ['room', 'with', 'chat', 'message', 'ref']
const address = fc.constantFrom('/b', '/b?room=r1', '/b?room=r1&job=job-1', '/b?with=builder&chat=c1', '/b?with=builder&ref=j&work=graph', '/b?room=r1&message=m1&work=draft&file=x') // prettier-ignore

// Bug 319: a file's name left the chat for the agent's page.
test('property: whatever is pressed in a chat to see a file, the address stays the chat’s', async () => {
  await fc.assert(
    fc.asyncProperty(
      address,
      fc.array(part, { minLength: 1, maxLength: 3 }),
      fc.record({ jobId: fc.constantFrom('job-1', 'job-2'), readOnly: fc.boolean() }),
      async (from, parts, how) => {
        cleanup()
        const before = new URLSearchParams(from.split('?')[1])
        const count = show(from, parts, how).querySelectorAll('a').length
        expect(count).toBeGreaterThan(0)
        for (let index = 0; index < count; index++) {
          cleanup()
          const link = show(from, parts, how).querySelectorAll('a')[index]!
          fireEvent.click(link)
          await waitFor(() => expect(isViewerWork(opened()[0]!)).toBe(true))
          await waitFor(() => expect(link.getAttribute('href')).toBe(place.pathname + place.search))
          expect(place.pathname).toBe('/b')
          const after = new URLSearchParams(place.search)
          for (const key of CHAT) expect(after.get(key), key).toBe(before.get(key))
          // The job is the message's own, or what it was.
          expect([before.get('job'), how.jobId]).toContain(after.get('job'))
          expect(opened()[1]).toBeTruthy()
        }
      },
    ),
    { numRuns: 40 },
  )
})
