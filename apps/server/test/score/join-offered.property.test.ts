import fc from 'fast-check'
import { expect, test } from 'vitest'
import { mcpSecrets } from '../../src/domain/mcp-servers/store.ts'
import { createTask } from '../../src/domain/score-tasks/store.ts'
import { setCeiling } from '../../src/domain/subagents.ts'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import { DELEGATE } from '../../src/runtimes/score/sub-agents/delegate.ts'
import { createHelpers } from '../../src/runtimes/score/sub-agents/helpers.ts'
import { modelName } from '../../src/runtimes/score/tools/names.ts'
import type { ModelRequest } from '../../src/runtimes/score/types.ts'
import { buildScoreTools } from '../../src/start-server-score-tools.ts'
import { defaultRootPolicy } from '../../src/workspace/policy.ts'
import { save, skillFiles, tick as giveSkill } from '../skills/skills-helpers.ts'
import { closeAll, copyOf, ended, engineOn, engineSuite, realClock, turnFor } from './engine-helpers.ts' // prettier-ignore
import { delegate, isHelper, resultsOf } from './sub-agents-helpers.ts'
import { step } from './tools-loop-helpers.ts'

// R4-9a: the tools a model is told about are exactly those the gate knows in that turn, on the tools as the server joins them.

engineSuite()

const NO_TOOL = 'There is no tool with this name.'
const ONLY = ['remember', 'forget', 'load_skill', DELEGATE] as const

test('R4-9a: for a helper or not, from outside or not, with a skill or not, with helpers or not: offered is what the gate knows', async () => {
  let cases = 0
  await fc.assert(
    fc.asyncProperty(
      fc.record({
        helper: fc.boolean(),
        outside: fc.constantFrom(
          null,
          'schedule',
          'task',
          'task of an agent',
          'trigger',
          'before R5',
        ),
        skill: fc.boolean(),
        helpers: fc.boolean(),
      }),
      async ({ helper, outside, skill, helpers: on }) => {
        // Without helpers there is no turn of one.
        fc.pre(on || !helper)
        const made = copyOf()
        const { db } = made
        save(db, skillFiles('notes'))
        if (skill) giveSkill(db, 'builder', 'notes')
        // A job names the task it is for.
        const ofTask = outside?.startsWith('task')
          ? db.tx((sqlite) =>
              createTask(
                sqlite,
                {
                  ...{ title: 'Look', createdBy: 'lead', wanted: false },
                  origin: outside === 'task' ? 'person' : 'agent',
                },
                '2026-12-22T00:00:00.000Z',
              ),
            ).task.id
          : null
        if (outside)
          db.sqlite.prepare("UPDATE jobs SET source = ? WHERE room_id = 'direct-builder'").run(
            JSON.stringify({
              // Stored before RT.R5 a source had no kind, and was a trigger.
              ...(outside === 'before R5' ? {} : { kind: ofTask ? 'task' : outside }),
              ...{
                app: 'Tickets',
                ref: 'T-1',
                title: null,
                link: null,
                triggerId: ofTask ?? 'x-1',
              },
              missing: [],
            }),
          )
        setCeiling(db.sqlite, 'builder', { enabled: on })
        const errors: unknown[] = []
        const onError = (error: unknown) => void errors.push(error)
        const priceCall = () => ({ kind: 'reported' as const, usd: 0, priceVersion: null })
        const helpers = createHelpers({ ...made, clock: realClock, priceCall, onError })
        const tools = buildScoreTools({
          ...{ ...made, clock: realClock, home: '/nowhere', fake: true, installationId: null },
          ...{ policy: defaultRootPolicy(['/nowhere']), helpers, onError, onNote: () => undefined },
          secrets: mcpSecrets(() => {
            throw new Error('No secret here')
          }),
        })
        const asked: ModelRequest[] = []
        const everyCall = (): FakeStep[] =>
          step(
            '',
            { callId: 'c1', name: modelName('remember'), args: { text: 'A fact', about: 'work' } },
            { callId: 'c2', name: modelName('forget'), args: { note: 'A fact' } },
            { callId: 'c3', name: modelName('load_skill'), args: { name: 'notes' } },
            // Not one that would start anything: only whether the name is known counts.
            { callId: 'c4', name: modelName(DELEGATE), args: { tasks: [] } },
          )
        const { engine, errors: failed } = engineOn(made, {
          runTurn: helpers.runTurn,
          tools: (hooks) => tools.engineTools(hooks),
          scripts(request) {
            if (isHelper(request) !== helper)
              return resultsOf(request).length > 0 || !helper
                ? step('Done.')
                : step('', delegate(['Look']))
            asked.push(request)
            return asked.length === 1 ? everyCall() : step('Done.')
          },
        })
        const { runId } = await engine.startRun(turnFor(db))
        expect((await ended(db, runId))['status']).toBe('completed')

        const [first, second] = asked
        const offered = ONLY.filter((name) =>
          first!.tools.some((tool) => tool.name === modelName(name)),
        )
        const known = ONLY.filter((_, i) => resultsOf(second!)[i]!.text !== NO_TOOL)
        expect(known).toEqual(offered)
        const may = { memory: !helper && (outside === null || /^(schedule|task)$/.test(outside)) }
        expect(offered).toEqual([
          ...(may.memory ? ['remember', 'forget'] : []),
          ...(skill ? ['load_skill'] : []),
          ...(on && !helper ? [DELEGATE] : []),
        ])
        expect([errors, failed]).toEqual([[], []])
        cases += 1
        await engine.close()
        await closeAll()
      },
    ),
    { numRuns: 45 },
  )
  expect(cases).toBeGreaterThan(30)
}, 60_000)
