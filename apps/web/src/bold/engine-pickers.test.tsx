import {
  ENGINE_CAPABILITIES,
  ChangeableEngineSchema,
  EngineSchema,
  RuntimeSchema,
  type AgentSummary,
} from '@score/contract'
import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { refusalFor } from '../routes/workflows/node-inspector-helpers.ts'
import { isCodingProgram } from './agent-page/engine-sections.ts'
import { changeableEngine } from './agent-page/engine-change-model.ts'
import {
  agents as startAgents,
  beginStartJobTest,
  endStartJobTest,
  open,
  startDialog,
} from './BoldStartJob-helpers.tsx'
import { newId } from '../data/ids.ts'
import { NewTaskDialog } from './BoldTaskEdit.tsx'
import { canPlanJobs, DIRECT_ONLY, NO_ENGINE, taskNote, taskRefusal } from './direct-only.ts'
import {
  agents,
  disposeRoomTest,
  jsonResponse,
  mockFetch,
  renderInRoom,
  room,
} from './room/room-test-utils.tsx'
import { TeamLeadDialog } from './room/RoomDialogs.tsx'
import { NewTeamDialog } from './room/TeamDialogs.tsx'

// Every picker asks for what the engine can do. Not so before the browser tests were repaired (2026-12-23): the rooms of
// Score agents were on, yet workflow steps refused them, no job could be planned by one, and a task could be given to one.

const as = (id: string, engine: 'score' | 'codex'): AgentSummary => ({
  ...agents[1]!,
  id,
  name: id,
  status: 'idle',
  runtime: engine,
  engine,
})
const helper = as('helper', 'score')

test('every engine: steps, planning, tasks and launches follow its capabilities', () => {
  for (const engine of EngineSchema.options) {
    const can = ENGINE_CAPABILITIES[engine]
    const agent = { engine, runtime: engine }
    expect(refusalFor(agent) === null, engine).toBe(can.worker)
    expect(canPlanJobs(agent), engine).toBe(can.lead)
    expect(taskRefusal(agent) === null, engine).toBe(can.tasks)
    expect(isCodingProgram(agent), engine).toBe(can.quota)
  }
  // An agent of a program Score no longer runs: a launch all the same, never a planner, never given a task.
  for (const runtime of RuntimeSchema.options.filter(
    (one) => !EngineSchema.safeParse(one).success,
  )) {
    expect(isCodingProgram({ runtime })).toBe(true)
    expect(canPlanJobs({ runtime })).toBe(false)
    expect(taskRefusal({ runtime })).toBe(NO_ENGINE)
  }
  // A row from before RT.R1b has neither: Hermes.
  expect([refusalFor({}), canPlanJobs({}), taskRefusal({}), isCodingProgram({})]).toEqual([
    null,
    true,
    null,
    false,
  ])
  expect(
    EngineSchema.options.map((engine) => changeableEngine({ engine, runtime: engine })),
  ).toEqual(
    // Hermes is left by a copy only, and an agent of a personal program keeps its engine (RT.CC-1).
    EngineSchema.options.map((engine) => {
      const { data } = ChangeableEngineSchema.exclude(['hermes']).safeParse(engine)
      return data ?? null
    }),
  )
})

describe('a room and a task', () => {
  afterEach(() => {
    disposeRoomTest()
    vi.unstubAllGlobals()
  })
  test('a Score agent joins and leads a room like any other', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch((url) =>
        new URL(url, 'http://x').pathname === '/api/agents'
          ? jsonResponse({ asOfSeq: 1, items: [helper, ...agents] })
          : jsonResponse({ items: [] }),
      ),
    )
    for (const [role, dialog] of [
      ['checkbox', <NewTeamDialog key="n" onClose={vi.fn()} onCreated={vi.fn()} />],
      ['radio', <TeamLeadDialog key="l" room={room} onClose={vi.fn()} />],
    ] as const) {
      const { unmount } = renderInRoom(dialog)
      const box = await waitFor(() => {
        const found = screen
          .getAllByRole<HTMLInputElement>(role)
          .find((item) => item.getAttribute('value') === 'helper')
        expect(found).toBeDefined()
        return found!
      })
      expect(box.disabled).toBe(false)
      box.click()
      // Only an engine that can’t plan a job gets the line about another agent planning it.
      expect(screen.queryByText(/planned by another agent/)).toBeNull()
      expect(document.body.textContent).not.toContain(DIRECT_ONLY)
      unmount()
    }
  })
  test('U5-6e: a task goes to an agent on Codex as to any other; one that can’t take it now says why', () => {
    const set = (id: string, state: 'setting_up' | 'needs_attention') => ({
      ...as(id, 'codex'),
      lifecycle: { state, incarnationId: newId(), operationId: null },
    })

    renderInRoom(
      <NewTaskDialog
        agents={[
          as('coder', 'codex'),
          set('fresh', 'setting_up'),
          set('broken', 'needs_attention'),
          { ...as('resting', 'codex'), status: 'paused' },
          helper,
          ...agents,
        ]}
        rooms={[room]}
        onClose={vi.fn()}
        onCreated={vi.fn()}
      />,
    )
    expect(screen.getByLabelText<HTMLSelectElement>('Who does it').value).toBe('coder')
    const option = (name: string) => screen.getByRole<HTMLOptionElement>('option', { name })
    expect(option('helper').disabled).toBe(false)
    expect(option('coder').disabled).toBe(false)
    expect(option('fresh · Not ready yet').disabled).toBe(true)
    expect(option('broken · Has to be set up: see its page').disabled).toBe(true)
    expect(option('resting · Paused: starts later').disabled).toBe(false)
    expect(taskNote(helper)).toBe('')
  })
})

describe('Start a job', () => {
  beforeEach(() => {
    beginStartJobTest()
    startAgents.push(helper)
  })
  afterEach(() => {
    startAgents.pop()
    endStartJobTest()
  })
  test('ticks a Score agent as a worker and offers it as an advisor', async () => {
    open('/b?start=job')
    const dialog = await startDialog()
    const chip = await within(dialog).findByRole<HTMLInputElement>('checkbox', { name: 'helper' })
    expect([chip.checked, chip.disabled]).toEqual([true, false])
    const advisor = within(dialog).getByRole<HTMLSelectElement>('combobox', { name: 'Advisor' })
    expect([...advisor.options].find((item) => item.value === 'helper')!.disabled).toBe(false)
  })
})
