import type { WatchFrame } from '@score/contract'
import { cleanup, render, screen, within } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test } from 'vitest'
import { RecordedDesk, SmallDesk } from './Desk.tsx'
import { deskAt, lastLines } from './desk-lines.ts'

// RT.U1-16: the desktop drawn from recorded steps. Its promises come from the older Watch windows it replaces.

afterEach(cleanup)

const base = { agentId: 'builder', runId: null }
const terminal: WatchFrame = {
  ...base,
  seq: 3,
  at: '2026-10-08T21:31:02.000Z',
  surface: 'terminal',
  terminal: {
    cwd: '/srv/app',
    command: 'npm install ws@8',
    output: 'added 1 package',
    status: 'paused',
  },
  caption: 'Tried to install',
}
const editor: WatchFrame = {
  ...base,
  seq: 2,
  at: '2026-10-08T21:30:00.000Z',
  surface: 'editor',
  editor: {
    path: 'api/events.py',
    language: 'python',
    diff: '@@ -1,2 +1,2 @@\n keep\n-old line\n+new line\n',
  },
  caption: 'Edited events',
}
const browser: WatchFrame = {
  ...base,
  seq: 1,
  at: '2026-10-08T21:29:00.000Z',
  surface: 'browser',
  browser: { url: 'http://localhost:5173/activity', title: 'Activity', imageUrl: null },
  caption: 'Opened the page',
}

test('the terminal shows its folder, command, output and status', () => {
  render(<RecordedDesk step={deskAt([terminal])!} />)
  const pane = within(screen.getByRole('group', { name: 'Terminal' }))
  expect(pane.getByText('terminal · /srv/app')).toBeTruthy()
  expect(pane.getByText('npm install ws@8')).toBeTruthy()
  expect(pane.getByText('added 1 package')).toBeTruthy()
  expect(pane.getByText('paused: waiting for approval').className).toBe('bold-desk-paused')
})

test('earlier commands stay visible above the current one', () => {
  const before: WatchFrame = {
    ...terminal,
    seq: 2,
    terminal: { ...terminal.terminal!, command: 'pytest -q', output: 'all passed', status: 'ok' },
  }
  render(<RecordedDesk step={deskAt([before, terminal])!} />)
  const text = screen.getByRole('group', { name: 'Terminal' }).textContent
  expect(text.indexOf('pytest -q')).toBeGreaterThan(-1)
  expect(text.indexOf('all passed')).toBeLessThan(text.indexOf('npm install'))
})

test('the editor marks added and removed lines and numbers them', () => {
  render(<RecordedDesk step={deskAt([editor])!} />)
  const pane = within(screen.getByLabelText('Changes to api/events.py'))
  const added = pane.getByText('+new line').closest('.bold-desk-row')!
  expect(added.className).toContain('add')
  expect(added.querySelector('.bold-desk-number')?.textContent).toBe('2')
  expect(pane.getByText('-old line').closest('.bold-desk-row')!.className).toContain('del')
})

test('the browser shows its screenshot, or says there is none', () => {
  const { rerender } = render(<RecordedDesk step={deskAt([browser])!} />)
  const pane = screen.getByRole('group', { name: 'Browser' })
  expect(within(pane).getByText('http://localhost:5173/activity')).toBeTruthy()
  expect(within(pane).queryByRole('img')).toBeNull()
  expect(pane.textContent).toContain('no picture of this page')
  const shot = { ...browser, browser: { ...browser.browser!, imageUrl: '/api/media/shot-1' } }
  rerender(<RecordedDesk step={deskAt([shot])!} />)
  expect(screen.getByRole('img', { name: 'Screenshot of Activity' }).getAttribute('src')).toBe(
    '/api/media/shot-1',
  )
})

test('the newest step is in front, and a chosen window comes before it', () => {
  const frames = [browser, editor, terminal]
  expect(deskAt(frames)!.front).toBe(terminal)
  expect(deskAt(frames, 2)!.front).toBe(editor)
  const chosen = deskAt(frames, null, 'browser')!
  expect(chosen.front).toBe(browser)
  expect(chosen.behind).toEqual([terminal, editor])
  expect(deskAt([])).toBeNull()
})

// Invariant U1-16b: a card never shows a line the agent's steps don't hold.
test('the last lines of a card are recorded lines, the newest last, never a filler', () => {
  const step = fc.record({
    cwd: fc.constant('~'),
    command: fc.string(),
    output: fc.array(fc.string()).map((lines) => lines.join('\n')),
    status: fc.constant('ok' as const),
  })
  fc.assert(
    fc.property(
      fc.array(step, { maxLength: 4 }),
      step,
      fc.integer({ min: 1, max: 12 }),
      (history, current, count) => {
        const lines = lastLines(history, current, count)
        expect(lines.length).toBeLessThanOrEqual(count)
        const known = new Set(
          [...history, current].flatMap((entry) => [
            `$ ${entry.command}`,
            ...entry.output.split('\n'),
          ]),
        )
        for (const line of lines) expect(known.has(line)).toBe(true)
        const end = current.output.replace(/\n+$/, '').split('\n').at(-1)
        expect(lines.at(-1)).toBe(end || `$ ${current.command}`)
      },
    ),
  )
})

test('the small desktop holds nothing to press and draws the diff’s own lines', () => {
  render(<SmallDesk step={deskAt([editor])!} />)
  expect(document.querySelector('button, a, input')).toBeNull()
  expect(document.querySelector('.bold-desk-text')!.textContent).toBe(' keep-old line+new line')
})

test('a step on a Linux desktop is one of a desktop, not of a page without an address (decision 263)', () => {
  const step = (imageUrl: string | null): WatchFrame => ({
    ...base,
    seq: 9,
    at: '2026-12-30T09:00:00.000Z',
    surface: 'browser',
    browser: { url: '', title: null, desktop: true, imageUrl },
    caption: 'Clicked in “Portal”',
  })
  const { rerender } = render(<RecordedDesk step={deskAt([step('/api/media/one')])!} />)
  expect(screen.getByRole('group', { name: 'Linux desktop' })).toBeDefined()
  expect(screen.getByRole('img', { name: 'The desktop: Clicked in “Portal”' })).toBeDefined()
  rerender(<RecordedDesk step={deskAt([step(null)])!} />)
  expect(screen.getByText('Clicked in “Portal”')).toBeDefined()
  expect(screen.getByText('Score has no picture of this step.')).toBeDefined()
  expect(screen.queryByText('about:blank')).toBeNull()
})
