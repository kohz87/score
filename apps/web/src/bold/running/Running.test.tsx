import type { AgentSummary, ChatRunning, LongWorkOutput } from '@score/contract'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import {
  agents,
  disposeRoomTest,
  jsonResponse,
  mockFetch,
  renderInRoom,
} from '../room/room-test-utils.tsx'
import type { ResultsPlace } from '../work-status/work-place.ts'
import { ResultsPlaceContext, showSteps } from '../work-status/work-place.ts'
import { StatusCard } from '../work-status/StatusCard.tsx'
import { StepsWindow } from '../work-status/StepsWindow.tsx'
import { agentOf, itemOf as item, min, workOf } from '../work-status/work-samples.ts'
import { RunningWindow } from './RunningWindow.tsx'
import { WorkStrip } from './WorkStrip.tsx'

afterEach(() => {
  showSteps(false)
  vi.useRealTimers()
  disposeRoomTest()
  vi.unstubAllGlobals()
})

const running = (over: Partial<ChatRunning> = {}): ChatRunning => ({
  ...{ at: min(101), itemsLeft: 0, items: [], over: [] },
  turns: [
    {
      ...{ runId: 'run', state: 'working', now: 'Bash: pnpm lint', stepsLeft: 0 },
      steps: [],
      ...{ agentId: 'builder', roomId: 'direct-builder', messageId: 'm1', startedAt: min(0) },
    },
  ],
  ...over,
})
const coder: AgentSummary = { ...agents[0]!, id: 'builder', name: 'builder', runtime: 'claude-code' } // prettier-ignore

function openChat(
  first: ChatRunning,
  {
    output = { text: 'line one\n', cut: false } as LongWorkOutput | null,
    refuse = null as string | null,
    place = 'behind' as ResultsPlace,
    agent = coder,
  } = {},
) {
  let now = first
  const sent: string[] = []
  const asked: string[] = []
  vi.stubGlobal(
    'fetch',
    mockFetch((url, init) => {
      if (init.method === 'POST') {
        sent.push(url)
        return refuse && url.endsWith('/stop')
          ? jsonResponse({ error: { code: 'conflict', message: refuse } }, 409)
          : new Response(null, { status: 204 })
      }
      asked.push(url)
      if (url.includes('/at-work')) return jsonResponse({ asOfSeq: 1, running: now })
      if (url.includes('/work-status')) {
        const { turns, items, itemsLeft, over } = now
        const beside = { items, itemsLeft, over }
        const agents = turns.map(() => agentOf('builder', []))
        const show = beside.items.length > 0
        return jsonResponse({ asOfSeq: 1, work: workOf(agents, [], { show, running: beside }) })
      }
      return output
        ? jsonResponse(output)
        : jsonResponse({ error: { code: 'not_found', message: 'x' } }, 404)
    }),
  )
  const at = { roomId: 'direct-builder', jobId: 'chat' }
  const rest = { agents: [agent], onAnswer: vi.fn() }
  const view = renderInRoom(
    <>
      <RunningWindow {...at} agents={[agent]} />
      <StepsWindow {...at} {...rest} />
      <StatusCard {...at} {...rest} />
      <ResultsPlaceContext value={place}>
        <WorkStrip {...at} agent={agent} />
      </ResultsPlaceContext>
    </>,
    ['/b?with=builder'],
  )
  let seq = 1
  const set = async (next: ChatRunning) => {
    now = next
    seq += 1
    await act(async () => {
      view.emit({ seq, type: 'long-work.changed', at: min(0), data: { runId: 'run', state: 'working', now: null, updatedAt: min(0) } } as never) // prettier-ignore
      await Promise.resolve()
    })
  }
  /** Changed on the server, and nobody said so. */
  const quietly = (next: ChatRunning, said = output) => {
    now = next
    output = said
  }
  return { sent, asked, set, quietly, view }
}
const card = () => screen.findByRole('region', { name: 'Work status' })
const strip = () => screen.findByRole('region', { name: 'Work in progress' })
const press = (root: HTMLElement, name: string | RegExp) =>
  fireEvent.click(within(root).getByRole('button', { name }))

test('the card says what runs, for how long, and offers Stop only where there is one', async () => {
  openChat(
    running({
      items: [
        item('0', { name: 'pnpm dev' }),
        item('88', { kind: 'agent', name: 'Read the docs', canStop: false }),
        item('90', { name: 'pnpm test', state: 'failed', exitCode: 1, endedAt: min(91) }),
      ],
    }),
  )
  const rows = within(await card()).getAllByRole('listitem')
  expect(rows.map((row) => row.textContent)).toEqual([
    'pnpm devOutputStop1 h 41 min',
    'Read the docsOpen13 min',
    '×pnpm testOutputFailed',
  ])
})

test('nothing runs: no card, no strip; and an agent whose program tells nothing isn’t asked about', async () => {
  const { asked } = openChat(running({ turns: [] }))
  await waitFor(() => expect(asked).not.toEqual([]))
  expect(screen.queryByRole('region')).toBeNull()
  disposeRoomTest()
  const other = openChat(running({ items: [item('1')] }), {
    agent: { ...coder, runtime: 'score' } as AgentSummary,
  })
  await act(async () => Promise.resolve())
  expect(other.asked.filter((url) => url.includes('/at-work'))).toEqual([])
})

test('five lines, then the rest over the page: from the card and from the strip', async () => {
  const items = Array.from({ length: 7 }, (_, n) => item(String(n)))
  openChat(running({ items }))
  const root = await card()
  expect(within(root).getAllByRole('listitem')).toHaveLength(5)
  const steps = () => screen.findByRole('dialog', { name: 'Work status' })
  const more = within(root).getByRole('button', { name: '2 more' })
  more.focus()
  fireEvent.click(more)
  expect(within(await steps()).getAllByRole('listitem')).toHaveLength(7)
  expect(within(root).getAllByRole('listitem')).toHaveLength(5)
  // The output opens in front of it, and leads back.
  press(await steps(), 'Output: pnpm 6')
  const output = await screen.findByRole('dialog', { name: 'pnpm 6' })
  press(output, 'Back')
  expect(screen.queryByRole('dialog', { name: 'pnpm 6' })).toBeNull()
  press(await steps(), 'Close')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(more)
  press(await strip(), /7 commands running/)
  expect(within(await steps()).getAllByRole('listitem')).toHaveLength(7)
})

test('one that is done stays a moment, a failure stays, one that was stopped goes', async () => {
  const { set } = openChat(running({ items: [item('1'), item('2'), item('3')] }))
  await card()
  vi.useFakeTimers({ shouldAdvanceTime: true })
  const failed = item('2', { state: 'failed', endedAt: min(9) })
  const over = [
    item('1', { state: 'done', endedAt: min(9) }),
    failed,
    item('3', { state: 'stopped', endedAt: min(9) }),
    // It was over before anybody looked.
    item('4', { state: 'done', endedAt: min(5) }),
  ]
  await set(running({ items: [failed], over }))
  const words = async () =>
    within(await card())
      .getAllByRole('listitem')
      .map((row) => row.textContent)
  await waitFor(async () => expect(await words()).toEqual(['✓pnpm 1OutputDone', '×pnpm 2OutputFailed'])) // prettier-ignore
  await act(() => vi.advanceTimersByTimeAsync(8_100))
  expect(await words()).toEqual(['×pnpm 2OutputFailed'])
})

test('Stop asks for this one; what the program didn’t do is said in its line', async () => {
  const { sent } = openChat(running({ items: [item('1'), item('2')] }), {
    refuse: 'The program didn’t stop it.',
  })
  const root = await card()
  press(root, 'Stop: pnpm 2')
  expect(within(root).getByRole('button', { name: 'Stopping: pnpm 2' })).toHaveProperty(
    'disabled',
    true,
  )
  expect((await within(root).findByRole('alert')).textContent).toBe('The program didn’t stop it.')
  expect(sent).toEqual(['/api/coding-agents/runs/run/tasks/2/stop'])
  expect(within(root).getByRole('button', { name: 'Stop: pnpm 2' })).toHaveProperty(
    'disabled',
    false,
  )
})

test('the window shows output as text, says when only the end is kept, and a failure was seen', async () => {
  const failed = item('1', { state: 'failed', exitCode: 2, startedAt: min(1), endedAt: min(4) })
  const { sent, set } = openChat(running({ items: [failed] }), {
    output: { text: '<b>bold</b> & more\n', cut: true },
  })
  const root = await card()
  expect(sent).toEqual([])
  press(root, 'Output: pnpm 1')
  const window = await screen.findByRole('dialog', { name: 'pnpm 1' })
  const lines = within(window).getByLabelText('The last lines')
  await waitFor(() => expect(lines.textContent).toBe('<b>bold</b> & more\n'))
  expect(lines.children).toHaveLength(0)
  expect(window.textContent).toContain('failed with exit code 2 after 3 min · only the end is kept')
  expect(within(window).queryByRole('button', { name: 'Stop' })).toBeNull()
  await waitFor(() => expect(sent).toEqual(['/api/coding-agents/runs/run/tasks/1/seen']))
  // Its line goes, the window stays until it is closed.
  await set(running({ over: [failed] }))
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Work status' })).toBeNull())
  expect(screen.getByRole('dialog')).toBe(window)
  press(window, 'Close')
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('Escape closes the window and nothing beneath it, also after a press on Stop', async () => {
  openChat(running({ items: [item('1')] }))
  const beneath = vi.fn()
  document.addEventListener('keydown', beneath)
  press(await card(), 'Output: pnpm 1')
  const window = await screen.findByRole('dialog')
  press(window, 'Stop')
  expect(within(window).getByRole('button', { name: 'Stopping…' })).toHaveProperty('disabled', true)
  fireEvent.keyDown(document.body, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(beneath).not.toHaveBeenCalled()
  document.removeEventListener('keydown', beneath)
})

test('Score was killed and is back: the page reads again, though nothing tells it to', async () => {
  const { quietly, view } = openChat(running({ items: [item('1')] }))
  await card()
  await strip()
  quietly(running({ turns: [], over: [item('1', { state: 'stopped', endedAt: min(4) })] }))
  await act(async () => {
    view.reconnect()
    await Promise.resolve()
  })
  await waitFor(() => expect(screen.queryByRole('region')).toBeNull())
})

test('what it writes is read again while it runs, and not after its end', async () => {
  const { asked, quietly, set } = openChat(running({ items: [item('1')] }))
  press(await card(), 'Output: pnpm 1')
  const lines = await screen.findByLabelText('The last lines')
  await waitFor(() => expect(lines.textContent).toBe('line one\n'))
  quietly(running({ items: [item('1')] }), { text: 'line two\n', cut: false })
  await waitFor(() => expect(lines.textContent).toBe('line two\n'), { timeout: 3_000 })
  const reads = () => asked.filter((url) => url.endsWith('/output')).length
  await set(running({ over: [item('1', { state: 'done', endedAt: min(4) })] }))
  await waitFor(() => expect(screen.getByRole('dialog').textContent).toContain('done after'))
  await act(() => new Promise((done) => setTimeout(done, 100)))
  const before = reads()
  await act(() => new Promise((done) => setTimeout(done, 1_800)))
  expect(reads()).toBe(before)
}, 10_000)

test('the focus goes to the next line when its own is gone, else to the heading, else to the strip', async () => {
  const failed = item('1', { state: 'failed', exitCode: 1, endedAt: min(4) })
  const { set } = openChat(running({ items: [failed, item('2'), item('3')] }))
  const at = (name: string | RegExp) =>
    waitFor(() =>
      expect(
        document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent,
      ).toMatch(name),
    )
  const go = async (name: string) => {
    const button = within(await card()).getByRole('button', { name })
    button.focus()
    fireEvent.click(button)
  }
  // A failure that was looked at.
  await go('Output: pnpm 1')
  const window = await screen.findByRole('dialog')
  await set(running({ items: [item('2'), item('3')], over: [failed] }))
  await waitFor(() => expect(screen.queryByText('Failed')).toBeNull())
  press(window, 'Close')
  await at('Output: pnpm 2')
  // One that was stopped: its line is gone.
  await go('Stop: pnpm 2')
  await set(running({ items: [item('3')], over: [item('2', { state: 'stopped', endedAt: min(5) })] })) // prettier-ignore
  await at('Output: pnpm 3')
  // The last one: the card is gone too.
  await go('Stop: pnpm 3')
  await set(running({ over: [item('3', { state: 'stopped', endedAt: min(6) })] }))
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Work status' })).toBeNull())
  await at(/^Stop$/)
})

test('the focus stays where the person put it', async () => {
  const { set } = openChat(running({ items: [item('1'), item('2')] }))
  within(await card())
    .getByRole('button', { name: 'Stop: pnpm 1' })
    .focus()
  const elsewhere = within(await strip()).getByRole('button', { name: /running/ })
  elsewhere.focus()
  await set(running({ items: [item('2')] }))
  await waitFor(() => expect(within(document.body).queryByText('pnpm 1')).toBeNull())
  expect(document.activeElement).toBe(elsewhere)
})

test('on a phone the strip says "2 running": the word between is what is left out', async () => {
  openChat(running({ items: [item('1'), item('2')] }))
  const count = within(await strip()).getByRole('button', { name: /running/ })
  const word = count.querySelector('.run-wide')!
  expect(word.textContent).toBe('commands')
  word.remove()
  expect(count.textContent?.replace(/\s+/g, ' ')).toBe('2 running')
  const css = readFileSync(join(import.meta.dirname, 'running.css'), 'utf8').replace(/\s+/g, ' ')
  expect(css).toContain("@media (max-width: 600px) { [data-ui='bold'] .run-wide { display: none; }")
})

test('one of which Score has nothing says so', async () => {
  openChat(running({ items: [item('1')] }), { output: null })
  press(await card(), 'Output: pnpm 1')
  const window = await screen.findByRole('dialog')
  await waitFor(() => expect(window.textContent).toContain('Score has nothing of what it wrote.'))
  expect(within(window).getByRole('button', { name: 'Copy' })).toHaveProperty('disabled', true)
})

test('the strip: how long, what it does now, and what runs beside it, unless Results says it', async () => {
  const { sent } = openChat(running({ items: [item('1'), item('2')] }))
  const root = await strip()
  expect(root.textContent).toContain('Working for 1 h 41 min')
  expect(root.textContent).toContain('Runs pnpm lint')
  await within(root).findByRole('button', { name: /2 commands running/ })
  press(root, 'Stop')
  await waitFor(() => expect(sent.some((url) => url.includes('m1'))).toBe(true))
  disposeRoomTest()
  openChat(running({ items: [item('1'), item('2')] }), { place: 'seen' })
  await card()
  expect(within(await strip()).queryByRole('button', { name: /running/ })).toBeNull()
})
