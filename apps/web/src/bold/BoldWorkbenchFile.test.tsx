import type { Workbench } from '@score/contract'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import fc from 'fast-check'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import { DraftFile } from './BoldWorkbenchFile.tsx'
import { playFrame } from '../routes/chat/played-frame.ts'
import { readableText } from './file-kind.ts'

type Draft = Workbench['drafts'][number]
const draft = (title: string, workspace = false): Draft => ({
  kind: 'draft',
  id: `draft:m1:${title}`,
  agentId: 'builder',
  title,
  target: workspace
    ? { kind: 'workspace', path: `out/${title}` }
    : { kind: 'document', mediaId: 'media-1' },
  at: '2026-12-23T08:00:00.000Z',
})

function show(item: Draft, body = '', type = 'text/plain; charset=utf-8', status = 200) {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(body, { status, headers: { 'content-type': type } }))),
  )
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <DraftFile draft={item} agent={undefined} />
      </MemoryRouter>
    </QueryClientProvider>,
  ).container
}
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

test('an HTML page lies in a frame that may only run its scripts; its source can be copied', async () => {
  const write = vi.fn(() => Promise.resolve())
  vi.stubGlobal('navigator', { clipboard: { writeText: write } })
  const container = show(draft('page.html'), '<h1>Jobs</h1>')
  const frame = (await screen.findByTitle('page.html')) as HTMLIFrameElement
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts')
  expect(frame.getAttribute('src')).toBe('/api/media/media-1?view=page&scripts=1')
  expect(container.querySelector('h1')).toBeNull()
  expect(screen.getByText('Sandboxed · no network')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Source' }))
  expect(container.querySelector('iframe')).toBeNull()
  expect(container.querySelector('pre')!.textContent).toBe('<h1>Jobs</h1>')
  fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
  await waitFor(() => expect(write).toHaveBeenCalledWith('<h1>Jobs</h1>'))
})

test('a page with a script can be stopped and started again; one without has nothing to stop', async () => {
  const stop = () => screen.queryByRole('button', { name: 'Stop the page' })
  for (const [page, has] of [
    ['<p>Jobs</p><script>go()</script>', true],
    ['<img src="x" onerror="go()">', true],
    ['<a href="javascript:go()">Go</a>', true],
    ['<h1>Our scripts, once = more</h1><p title="on">x</p>', false],
    ['<table><tr><td>JavaScript: 3</td></tr></table>', false],
  ] as const) {
    const container = show(draft('page.html'), page)
    await screen.findByTitle('page.html')
    expect(stop() !== null, page).toBe(has)
    if (has) {
      fireEvent.click(stop()!)
      // Its frame is gone, not hidden: that is what ends it.
      expect(container.querySelector('iframe')).toBeNull()
      expect(screen.getByRole('status').textContent).toContain('The page is stopped.')
      expect(stop()).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Start it again' }))
      expect(container.querySelector('iframe')).not.toBeNull()
    }
    fireEvent.click(screen.getByRole('button', { name: 'Source' }))
    expect(stop()).toBeNull()
    cleanup()
  }
})

test('a drawing is a picture, so its script never runs', async () => {
  const svg = '<svg><script>window.ran = 1</script></svg>'
  const container = show(draft('team.svg', true), svg)
  const picture = await screen.findByRole('img', { name: 'team.svg' })
  expect((await playFrame(picture.querySelector('iframe')!, { now: true })).hello).toBe(svg)
  expect(container.querySelector('.bold-file :is(svg, script)')).toBeNull()
})

test('Markdown, a table, code and plain text show as what they are', async () => {
  show(draft('notes.md'), '# Notes')
  expect(await screen.findByRole('heading', { name: 'Notes' })).toBeTruthy()
  cleanup()
  show(draft('jobs.csv'), 'day,jobs\nMon,3')
  expect(await screen.findByRole('columnheader', { name: 'jobs' })).toBeTruthy()
  cleanup()
  const code = show(draft('page.ts'), 'const a = 1')
  expect(await screen.findByRole('button', { name: 'Copy' })).toBeTruthy()
  expect(code.querySelector('.tok-keyword')!.textContent).toBe('const')
  // One Copy, in the file's own bar.
  expect(screen.getAllByRole('button', { name: /Copy/ })).toHaveLength(1)
  cleanup()
  const plain = show(draft('notes.txt'), 'words')
  await screen.findByRole('button', { name: 'Copy' })
  expect(plain.querySelector('[data-plain]')).toBeTruthy()
})

test('what can’t be shown says so and can be downloaded', async () => {
  show(draft('sound.bin', true), '{"binary":true,"size":4,"reason":"binary"}', 'application/json')
  expect(await screen.findByText(/can’t show this kind of file/)).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Download' }).getAttribute('href')).toContain(
    'download=1',
  )
  cleanup()
  show(draft('one.pdf'))
  expect(screen.getByText(/doesn’t show PDF files/)).toBeTruthy()
  cleanup()
  show(draft('gone.txt'), 'no', 'text/plain', 404)
  expect((await screen.findByRole('alert')).textContent).toBe(
    'This file isn’t there. It may have been moved or deleted.',
  )
})

test('laying out JSON never changes what it says', () => {
  expect(readableText('a.json', '{"a":[1]}')).toBe('{\n  "a": [\n    1\n  ]\n}')
  for (const text of ['{"id":12345678901234567890}', '{"a":1,"a":2}', '{broken'])
    expect(readableText('a.json', text)).toBe(text)
  fc.assert(
    fc.property(fc.json(), (text) => {
      expect(JSON.parse(readableText('a.json', text))).toEqual(JSON.parse(text))
    }),
    { numRuns: 150 },
  )
})

test('a file that isn’t in the agent’s folder says so, whatever its kind; one that is there doesn’t', async () => {
  const answer = JSON.stringify({ error: { code: 'not_found', message: 'Not found.' } })
  for (const name of ['gone.html', 'gone.md', 'gone.png', 'gone.pdf', 'gone.ts']) {
    show(draft(name, true), answer, 'application/json', 404)
    expect((await screen.findByRole('alert')).textContent, name).toMatch(/This file isn’t there/)
    cleanup()
  }
  show(draft('one.pdf', true))
  expect(await screen.findByText(/doesn’t show PDF files/)).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
})

// RT.U1-14: a browser that isn't paired was told that the file may have been moved or deleted.
test.each(['notes.md', 'photo.png', 'paper.pdf'])(
  'without pairing, %s of an agent’s folder says so and leads to pairing',
  async (name) => {
    const refused = JSON.stringify({ error: { code: 'not_paired', message: 'Pair first.' } })
    show(draft(name, true), refused, 'application/json', 401)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Pair this browser with Score to see this file.')
    expect(alert.textContent).not.toMatch(/moved|deleted/)
    expect(screen.getByRole('link', { name: 'Open the pairing page' }).getAttribute('href')).toBe(
      '/pair',
    )
  },
)

test('a picture that fails to draw is asked for once more: its own reason, or that it can’t be shown', async () => {
  for (const [status, says] of [
    [404, 'It may have been moved or deleted.'],
    [500, 'Something went wrong while Score loaded this file.'],
    [200, 'Score can’t show this picture.'],
  ] as const) {
    show(draft('photo.png'), '', 'image/png', status)
    fireEvent.error(await screen.findByAltText('photo.png'))
    expect((await screen.findByRole('alert')).textContent).toContain(says)
    cleanup()
  }
})

test('RF-5: a file of another folder is read there, and has no way to a file of that name in the agent’s own', async () => {
  const folder = 'a'.repeat(64)
  const target = { kind: 'workspace' as const, path: 'notes.md', folder }
  show({ ...draft('notes.md'), target }, 'From the project')
  expect(await screen.findByText('From the project')).toBeTruthy()
  expect(fetch).toHaveBeenCalledWith(
    expect.stringContaining(`workspace/file?path=notes.md&folder=${folder}`),
    expect.anything(),
  )
  expect(screen.queryByRole('link', { name: 'Open in Code' })).toBeNull()
  expect(screen.queryByRole('link', { name: 'Open in the workspace' })).toBeNull()
})
