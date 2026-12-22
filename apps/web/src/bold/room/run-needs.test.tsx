import type { WorkflowNeedsYou, WorkflowRunSummary } from '@score/contract'
import { screen } from '@testing-library/react'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { runSnapshot, workflowFixtures } from '../../../../../e2e/workflow-fixtures.ts'
import { WorkflowNeeds } from '../../routes/workflows/WorkflowDecisions.tsx'
import { WorkflowRoomPanel } from '../../routes/workflows/WorkflowRoomPanel.tsx'
import { workflowThread } from '../bold-runs-model.ts'
import { TopicInfo } from '../chats/TopicInfo.tsx'
import {
  disposeRoomTest,
  jsonResponse,
  makeJob,
  mockFetch,
  renderInRoom,
} from './room-test-utils.tsx'
import { RunCard } from './RunCard.tsx'
import { recipeNeeds } from './thread-model.ts'

// docs/bugs/v2.md: a stopped or ended workflow run still lists a retry the server would refuse; nothing may say "Needs you".

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})

type WorkflowRunStatus = WorkflowRunSummary['status']

const retry: WorkflowNeedsYou[] = [{ kind: 'retry', nodeId: 'n1', attemptsLeft: 2 }]
const ENDED: WorkflowRunStatus[] = [
  'stopping',
  'finishing',
  'succeeded',
  'finished_with_unresolved',
  'stopped',
  'failed',
]

const [listed] = (workflowFixtures['/api/workflow-runs'] as { items: WorkflowRunSummary[] }).items
const summary = (status: WorkflowRunStatus): WorkflowRunSummary => ({
  ...listed!,
  id: 'wf-run',
  title: 'Morning brief',
  status,
  needsYou: retry,
})

function stub(status: WorkflowRunStatus) {
  vi.stubGlobal(
    'fetch',
    mockFetch((url) =>
      url === '/api/workflow-runs'
        ? jsonResponse({ asOfSeq: 1, items: [summary(status)] })
        : jsonResponse({ asOfSeq: 0, items: [] }),
    ),
  )
}

const recipe = { kind: 'workflow', ref: 'wf-run' } as const

describe.each(ENDED)('a %s run with a retry still listed', (status) => {
  test('the run card does not say it waits', async () => {
    stub(status)
    renderInRoom(
      <RunCard
        job={{ id: 'job-1', title: 'T' }}
        recipe={recipe}
        agents={[]}
        onShowGraph={vi.fn()}
      />,
    )
    await screen.findByText('Run · Morning brief')
    expect(document.body.textContent).not.toMatch(/waiting for you/i)
  })

  test('the job info has no "Needs you"', async () => {
    stub(status)
    renderInRoom(<TopicInfo roomId="room-1" job={makeJob({ recipe })} agents={[]} />)
    await screen.findByText('Morning brief')
    expect(document.body.textContent).not.toMatch(/needs you/i)
  })

  test('the room panel has no "Needs you" and stays folded', async () => {
    stub(status)
    renderInRoom(<WorkflowRoomPanel summary={summary(status)} agents={[]} />)
    expect(screen.queryByText(/Needs you/)).toBeNull()
    const toggle = screen.getByRole('button', { name: /Workflow run/ })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
  })

  test('no decision card and no waiting step', () => {
    const run = {
      ...runSnapshot.run,
      status,
      needsYou: [
        {
          kind: 'retry' as const,
          nodeId: runSnapshot.run.definition.nodes[0]!.id,
          attemptsLeft: 2,
        },
      ],
      nodeStates: runSnapshot.run.nodeStates.map((state) => ({
        ...state,
        state: 'gate_open' as const,
      })),
    }
    stub(status)
    renderInRoom(<WorkflowNeeds run={run} agents={[]} actions={{} as never} />)
    expect(screen.queryByLabelText('Needs you')).toBeNull()
    expect(workflowThread(run).filter((step) => step.waitsOnYou)).toEqual([])
  })
})

// The control: the same places do say it while the run can still be decided on.
test('a running run with a retry says so in every place', async () => {
  stub('running')
  renderInRoom(
    <>
      <RunCard
        job={{ id: 'job-1', title: 'T' }}
        recipe={recipe}
        agents={[]}
        onShowGraph={vi.fn()}
      />
      <TopicInfo roomId="room-1" job={makeJob({ recipe })} agents={[]} />
      <WorkflowRoomPanel summary={summary('running')} agents={[]} />
    </>,
  )
  expect(await screen.findByText('This run is waiting for you')).toBeDefined()
  expect(await screen.findAllByText('Needs you (1)')).toHaveLength(2)
  expect(recipeNeeds({ kind: 'workflow', summary: summary('running') })).toBe(1)
})

// Every read of a `needsYou` field in the web app, per file. A new one fails: a workflow run's list goes through
// `workflowNeeds` (run-safety-entries.ts), never raw. A text check: destructuring and a renamed list are not seen.
const READS: Record<string, [count: number, why: string]> = {
  'bold/room/run-safety-entries.ts': [4, 'the one workflow filter, and the lead-run entries'],
  'bold/room/thread-model.ts': [1, 'recipeNeeds: the lead-run branch'],
  'bold/workflows/runs-model.ts': [1, 'lead runs, which list no retry'],
  'bold/bold-runs-model.ts': [1, 'the lead-run thread'],
  'routes/orchestrations/RoomRunPanel.tsx': [1, 'a lead run'],
  'routes/orchestrations/RunDecisions.tsx': [5, 'a lead run'],
  'bold/chats/ChatList.tsx': [2, "a chat row's own flag: its dot and its tag"],
  'bold/chats/ChatSelect.tsx': [1, "a chat's own flag, in its option label"],
  'bold/chats/chat-model.ts': [1, "a job's flag"],
  'bold/chats/ChatInfo.tsx': [3, "a job's flag"],
  'bold/direct/DirectInfo.tsx': [1, "a chat's flag"],
  'bold/needs/needs-model.ts': [1, "a job's flag"],
  'bold/room/JobBar.tsx': [4, "a job's flag"],
  'bold/room/room-model.ts': [1, "a job's flag"],
  'bold/room/topic-divider.tsx': [1, "a job's flag"],
}

test('no other place reads a `needsYou` list', () => {
  const root = join(__dirname, '../..')
  const found: Record<string, number> = {}
  for (const name of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
    if (!/\.tsx?$/.test(name) || /\.(test|property)\.|fixtures|helpers|test-/.test(name)) continue
    const code = readFileSync(join(root, name), 'utf8')
      .split('\n')
      .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
      .join('\n')
    const count = code.match(/\.needsYou\b|\[['"]needsYou['"]\]/g)?.length
    if (count) found[relative(root, join(root, name)).split(sep).join('/')] = count
  }
  expect(found).toEqual(Object.fromEntries(Object.entries(READS).map(([file, [n]]) => [file, n])))
})
