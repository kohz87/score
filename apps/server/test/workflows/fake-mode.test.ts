import { afterEach, expect, test } from 'vitest'
import { notDispatched } from '../../src/domain/engine/dispatch-marks.ts'
import { HttpError } from '../../src/errors.ts'
import {
  agent,
  branch,
  definition,
  edge,
  end,
  join,
  node,
  run,
  start,
  wfHarness,
  type Harness,
} from './wf-harness.ts'

let h: Harness | undefined
afterEach(async () => {
  await h?.close()
  h = undefined
})
const done =
  (id: string, status = 'succeeded') =>
  (): boolean =>
    run(h!, id).status === status

// The scripted team runs workflows exactly like the live one, with markers in the step text.

test('scripted team: a review loop branches on the scripted verdict and a failure routes to a repair', async () => {
  h = await wfHarness()
  const id = await start(
    h,
    definition(
      [
        agent('build', { onFailure: 'route', instruction: '[fake:fail] build it' }),
        agent('repair', { instruction: 'repair it' }),
        agent('review', { instruction: '[fake:verdict:changes_requested] review it' }),
        branch('route', 'review', [{ id: 'good', when: { kind: 'verdict', is: 'passed' } }]),
        agent('ship'),
        agent('rework'),
        join('merge'),
        end(),
      ],
      [
        edge('build', 'review'),
        edge('build', 'repair', 'failed'),
        edge('repair', 'review', 'ok'),
        edge('review', 'route'),
        edge('route', 'ship', 'good'),
        edge('route', 'rework', 'default'),
        edge('ship', 'merge'),
        edge('rework', 'merge'),
        edge('merge', 'done'),
      ],
    ),
  )
  await h.until(done(id), 240_000)
  expect(node(h, id, 'build').state).toBe('failed')
  expect(node(h, id, 'repair').state).toBe('succeeded')
  expect(node(h, id, 'review').verdict?.verdict).toBe('changes_requested')
  expect(node(h, id, 'rework').state).toBe('succeeded')
  expect(node(h, id, 'ship').state).toBe('skipped')
  expect(h.errors).toEqual([])
})

test('scripted team: a scripted outage is waited out without a new attempt', async () => {
  h = await wfHarness()
  const send = h.engine.startRun.bind(h.engine)
  let refusals = 2
  h.engine.startRun = async (req) => {
    if (refusals-- > 0) throw notDispatched(new HttpError(503, 'hermes_unavailable', 'Not now'))
    return send(req)
  }
  const id = await start(
    h,
    definition([agent('a', { instruction: 'go' }), end()], [edge('a', 'done')]),
  )
  await h.until(done(id), 240_000)
  expect(run(h, id).attempts).toHaveLength(1)
  expect(
    h.rows<{ refused_total: number }>('SELECT refused_total FROM orc_attempts')[0]!.refused_total,
  ).toBe(2)
})
