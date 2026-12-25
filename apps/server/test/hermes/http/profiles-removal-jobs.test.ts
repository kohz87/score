import { AgentPreviewSchema } from '@score/contract'
import { expect, test } from 'vitest'
import { createRepeating, jobsOf, patchRepeating } from '../../../src/domain/repeating/store.ts'
import {
  createProfile,
  mutateProfiles,
  profilesTestSuite,
  waitForFinished,
  type ProfilesTestState,
} from './profiles-helpers.ts'

let s: ProfilesTestState
profilesTestSuite(
  (state) => (s = state),
  () => s,
)
const preview = async () =>
  AgentPreviewSchema.parse(
    (await mutateProfiles(s, '/api/agents/preview', { kind: 'delete', agentId: 'helper' })).json(),
  )

test('the removal says which repeating jobs it turns off, and turns off just those', async () => {
  await waitForFinished(s, (await createProfile(s)).id)
  expect(JSON.stringify(await preview())).not.toContain('repeating')
  const { sqlite } = s.env.db
  const start = Date.now()
  let made = 0
  const now = () => new Date(start + ++made).toISOString()
  const make = (agentId: string, title: string) =>
    s.env.db.tx(() =>
      createRepeating(
        sqlite,
        agentId,
        { title, prompt: 'Sum up.', schedule: '0 9 * * *', timezone: 'UTC' },
        now(),
      ),
    )
  for (let i = 1; i <= 7; i += 1) make('helper', `Job ${i}`)
  const off = make('helper', 'Already off')
  s.env.db.tx(() => patchRepeating(sqlite, off.id, { enabled: false }, now()))
  const other = make('builder', 'Not its')

  const told = await preview()
  expect(told.pendingWork.disposition).toContain(
    'Turn off its repeating jobs: “Job 1”, “Job 2”, “Job 3”, “Job 4”, “Job 5” and 2 more.',
  )
  const gone = await mutateProfiles(
    s,
    '/api/agents/helper',
    { typedName: 'helper', previewHash: told.hash },
    'DELETE',
  )
  expect((await waitForFinished(s, gone.json().id)).state).toBe('completed')
  const left = jobsOf(sqlite, 'helper')
  expect(left).toHaveLength(8)
  expect(left.every(({ enabled }) => !enabled)).toBe(true)
  expect(left[0]!.pausedReason).toBe('This agent was removed.')
  expect(jobsOf(sqlite, 'builder')).toMatchObject([{ id: other.id, enabled: true }])
})
