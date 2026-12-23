import { screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { coder, coderDetail } from '../bold-team-fixtures.ts'
import { MoveWhere } from '../move-from-hermes/MoveWhere.tsx'
import { provider, serve } from '../providers/providers-test-utils.tsx'
import { disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import { CodingSections } from './CodingSections.tsx'
import { SubagentsRow } from './SubagentsRow.tsx'

// RT.CC-2: no agent is changed or moved to Claude Code or Antigravity, or from them. Where the choice would be, one sentence
// says so.

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const NEW = 'For Claude Code or Antigravity, add a new agent.'

test.each([
  ['claude-code', 'Claude Code'],
  ['antigravity', 'Antigravity'],
  ['codex', null],
] as const)('the page of an agent on %s', async (runtime, label) => {
  serve({
    'GET coding-agents': () => Response.json({ items: [{ ...coder, runtime }] }),
    'GET model-providers': () => Response.json({ items: [] }),
  })
  const agent = { ...coderDetail, runtime, engine: runtime }
  renderInRoom(<CodingSections agent={agent} menu={null} files={null} onCloseFiles={() => {}} />)
  const row = (await waitFor(() => screen.getByText('Engine'))).closest('.bold-row')!
  expect(row.querySelector('select') === null).toBe(label !== null)
  expect(row.textContent).toContain(
    label === null ? NEW : `${label}This can’t be changed. For another engine, add a new agent.`,
  )
})

test('moving an agent from Hermes', () => {
  serve({ 'GET model-providers': () => Response.json({ items: [provider()] }) })
  renderInRoom(
    <MoveWhere
      to="codex"
      preview={null}
      model={{ providerId: '', model: '' }}
      onTarget={() => {}}
      onModel={() => {}}
    />,
  )
  expect(screen.getAllByRole('radio')).toHaveLength(2)
  expect(screen.getByText(NEW)).toBeDefined()
})

test.each([
  ['codex', 'Codex'],
  ['antigravity', 'Antigravity'],
] as const)(
  'without a subagent setting the row names the program of the agent: %s',
  async (runtime, label) => {
    serve({
      'GET agents/coder/subagents': () =>
        Response.json({
          ...{ agentId: 'coder', control: 'none', enabled: true, maxConcurrent: 1 },
          ...{ model: null, maxIterations: null, timeoutSeconds: null },
        }),
    })
    const agent = { ...coderDetail, runtime, engine: runtime }
    renderInRoom(<SubagentsRow agent={agent} open={false} onToggle={() => {}} />)
    expect(await screen.findByText(new RegExp(`follow them on ${label} yet`))).toBeDefined()
  },
)
