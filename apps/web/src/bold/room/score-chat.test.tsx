import type { AgentSummary, Message } from '@score/contract'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { ContextMeter } from '../../routes/chat/ContextMeter.tsx'
import { RewindDialog } from '../../routes/chat/RewindDialog.tsx'
import { useModelChoices } from '../models/use-model-choices.ts'
import { ByAgentTable } from '../BoldUsageAgentTable.tsx'
import { scoreCan } from '../engine-can-test-helpers.ts'
import { provider, refusal, serve } from '../providers/providers-test-utils.tsx'
import { reportFixture } from '../../test/reports-fixtures.ts'
import { BoldMessage } from './BoldMessage.tsx'
import { agents, disposeRoomTest, makeMessage, renderInRoom } from './room-test-utils.tsx'
import { SCORE_FAILURES } from './score-failures.ts'

// A direct chat with a Score agent: what it offers after a failure, and what it never offers.

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const helper: AgentSummary = {
  ...agents[1]!,
  id: 'helper',
  name: 'helper',
  runtime: 'score',
  engine: 'score',
  model: { id: 'small', label: 'Small' },
}
const roster = [...agents, helper]

function show(message: Message, canRetry = true) {
  return renderInRoom(
    <BoldMessage
      message={message}
      agents={roster}
      versions={[]}
      onView={() => undefined}
      pinned={false}
      pinBusy={false}
      onTogglePin={() => undefined}
      className="bold-dm-message"
      canRetry={canRetry}
    />,
  )
}
/** The row's own controls; MessageItem's older row is in the page too, hidden. */
const row = () => within(document.querySelector<HTMLElement>('.bold-acts')!)
const LINKS = {
  connections: ['Open Settings, Connections', '/b/settings/connections'],
  agent: ['Open the agent’s page', '/b/agents/helper#agent-model'],
} as const

test('NEW-2: every failure of the Score engine offers Retry, and the page where it can be put right', () => {
  serve({})
  for (const [sentence, remedy] of Object.entries(SCORE_FAILURES)) {
    const { unmount } = show(
      makeMessage({
        author: { kind: 'agent', agentId: 'helper' },
        parts: [{ kind: 'text', text: sentence }],
      }),
    )
    expect(row().getByRole('button', { name: 'Retry reply from helper' }), sentence).toBeDefined()
    expect(row().queryByRole('button', { name: /Try another/ })).toBeNull()
    const links = row()
      .queryAllByRole('link')
      .map((link) => [link.textContent, link.getAttribute('href')])
    expect(links, sentence).toEqual(
      remedy === 'connections' || remedy === 'agent' ? [LINKS[remedy]] : [],
    )
    unmount()
  }
})

test('an answer that ends early is an answer: Try another, no link', () => {
  serve({})
  show(
    makeMessage({
      author: { kind: 'agent', agentId: 'helper' },
      parts: [{ kind: 'text', text: 'The reply reached its length limit and stops here.' }],
    }),
  )
  expect(row().getByRole('button', { name: 'Try another reply from helper' })).toBeDefined()
  expect(row().queryByRole('link')).toBeNull()
})

test('NEW-4: its models are those of its endpoints, each with its endpoint; no route of a coding program is asked', async () => {
  const model = (name: string) => ({ model: name, label: name.toUpperCase(), contextTokens: null })
  const { sent } = serve({
    'GET model-providers': () =>
      Response.json({
        items: [
          provider(),
          provider({ id: 'other', label: 'Other models' }),
          provider({ id: 'down', label: 'Down' }),
        ],
      }),
    'GET model-providers/demo/models': () =>
      Response.json({ items: [model('small'), model('large')] }),
    'GET model-providers/other/models': () => Response.json({ items: [model('small')] }),
    'GET model-providers/down/models': () => refusal('provider_error', 502),
  })
  function Probe({ query }: { query: string }) {
    const { models, aliases, ready } = useModelChoices(helper, query)
    return ready ? <output>{JSON.stringify([aliases, models])}</output> : null
  }
  renderInRoom(<Probe query="small" />)
  const shown = await screen.findByRole('status')
  await waitFor(() =>
    expect(JSON.parse(shown.textContent!)).toEqual([
      [],
      [
        { value: 'small', label: 'small', provider: 'demo', detail: 'Demo models · its own' },
        { value: 'small', label: 'small', provider: 'other', detail: 'Other models · its own' },
      ],
    ]),
  )
  expect(
    sent.map((item) => item.path).filter((path) => !path.startsWith('model-providers')),
  ).toEqual([])
})

test('NEW-5: its context has no Compact, and the words are not Hermes’s', async () => {
  serve({
    'GET agents/helper/sessions/s1/context': () => Response.json(context),
  })
  const context = {
    asOfSeq: 1,
    window: 128_000,
    used: 120_000,
    measuredAt: '2026-10-11T10:00:00.000Z',
    model: 'small',
    source: 'provider_usage',
    parts: null,
    autoCompactAt: null,
    compactions: 0,
  }
  renderInRoom(
    <ContextMeter
      roomId="r"
      agentId="helper"
      name="helper"
      finishedReplies={0}
      sessionId="s1"
      canCompact={false}
      confirmSignal={{ words: '' }}
    />,
  )
  fireEvent.click(await screen.findByRole('button', { name: /helper context/ }))
  const panel = screen.getByRole('dialog', { name: 'helper context details' })
  expect(panel.textContent).toContain('120,000 tokens used')
  expect(panel.textContent).not.toMatch(/compact|Hermes/i)
})

// Since RT.R4-9 a Score agent can be taken back: the rule is for an engine that can't.
describe('with an engine that never rewinds', () => {
  scoreCan({ rewind: 'no' })
  test('NEW-5: deleting a message offers the one thing there is: hiding it in Score', async () => {
    const { by } = serve({
      'GET rooms/r/messages/m/rewind-plan': () => Response.json(plan),
      'GET rooms/r/shares': () => Response.json({ items: [] }),
      'POST rooms/r/messages/m/rewind': () => Response.json({}),
    })
    const plan = {
      hiddenCount: 2,
      agents: [{ agentId: 'helper', turns: 1, cannot: 'no_session' }],
      blocked: null,
    }
    renderInRoom(
      <RewindDialog
        roomId="r"
        messageId="m"
        mode="delete"
        agents={roster}
        onDone={() => undefined}
        onClose={() => undefined}
      />,
    )
    expect(await screen.findByText(/helper will still remember it/)).toBeDefined()
    expect(screen.queryByRole('button', { name: /Rewind/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Hide in Score' }))
    await waitFor(() => expect(by('POST')).toHaveLength(1))
    expect(by('POST')[0]!.body).toMatchObject({ scoreOnly: true })
  })
})

test('NEW-6: missing cache figures are laid at the engine that gave none', () => {
  const report = reportFixture('7d')
  const row = { ...report.byAgent[0]!, cacheHitRate: null }
  serve({})
  renderInRoom(
    <ByAgentTable
      agents={roster}
      money={String}
      report={{
        ...report,
        byAgent: [
          { ...row, agentId: 'helper', runtime: 'score' },
          { ...row, agentId: 'builder', runtime: 'hermes' },
          // GATE-1b: a Score agent without runs in the range has no engine in its row, and Reports blamed Hermes.
          { ...row, agentId: 'reviewer' },
        ],
      }}
    />,
  )
  expect(screen.getByLabelText('No cache figures in this range')).toBeDefined()
  expect(screen.getByLabelText('Score gave no cache figures')).toBeDefined()
  expect(screen.getByLabelText('Hermes gave no cache figures')).toBeDefined()
})
