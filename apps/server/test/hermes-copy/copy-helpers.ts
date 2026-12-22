import fc from 'fast-check'
import type { Found, Have } from '../../src/domain/hermes-copy/plan.ts'
import { STANDARD_SOULS } from '../../src/domain/hermes-copy/standard-texts.ts'
import type { HermesJob, HermesSource, HermesTask } from '../../src/domain/hermes-copy/types.ts'

// Made-up finds for the plan and the preview, and stand-ins for what RT.R7-5 makes of a job and a task.

type Values = { [K in keyof HermesSource]: Awaited<ReturnType<HermesSource[K]>> }

export const NOTHING: Values = {
  texts: { role: '', soul: null, agents: null },
  model: null,
  notes: [],
  skills: [],
  jobs: [],
  tasks: [],
  extras: { approvals: [], tools: [], channels: [], outsideSessions: 0, gateway: 'off' },
}
export const foundOf = (values: Partial<Values> = {}): Found => {
  const all = { ...NOTHING, ...values }
  return Object.fromEntries(
    Object.entries(all).map(([name, value]) => [name, { value }]),
  ) as unknown as Found
}

export const mappers: Pick<Have, 'mapJob' | 'mapTask'> = {
  mapJob: (job) =>
    job.prompt === ''
      ? { result: 'left', why: 'It runs a script, not the agent.', text: null }
      : job.left.length > 0
        ? { result: 'changed', why: `Not copied: ${job.left.join(', ')}.`, text: null }
        : { result: 'copied', why: null, text: null },
  mapTask: (task) =>
    task.status === 'archived'
      ? { result: 'left', why: 'It is archived.', text: null }
      : { result: 'copied', why: null, text: null },
}
export const haveOf = (have: Partial<Have> = {}): Have => ({
  ...{ agentId: 'lead', providers: [], codexModels: [], skills: [], notes: [] },
  ...{ standardSouls: STANDARD_SOULS, last: false, ...mappers, ...have },
})

export const jobOf = (over: Partial<HermesJob> = {}): HermesJob => ({
  ...{ id: 'job-1', name: 'Morning report', prompt: 'Write it', timezone: null, enabled: false },
  ...{ schedule: { text: '0 9 * * *', at: null }, runsLeft: null, model: null, left: [], ...over },
})
export const taskOf = (over: Partial<HermesTask> = {}): HermesTask => ({
  ...{ board: 'main', id: 't-1', title: 'Release notes', body: 'Write them', status: 'todo' },
  ...{ assignee: 'lead', note: null, createdAt: null, completedAt: null, comments: [] },
  ...{ waitsFor: [], left: [], ...over },
})
export const skillOf = (name: string, body = 'Do it.', over: object = {}) => ({
  ...{ name, builtin: false, left: [] },
  files: [
    { path: 'SKILL.md', text: `---\nname: ${name}\ndescription: What it does\n---\n${body}` },
  ],
  ...over,
})

const words = fc
  .array(fc.constantFrom('one', 'two', 'three', '\n\n', '\n', '. ', '😀', 'é', '[redacted]'), {
    maxLength: 12,
  })
  .map((parts) => parts.join(' '))
const text = fc.oneof(
  { weight: 4, arbitrary: words },
  { weight: 1, arbitrary: fc.string({ unit: 'binary', maxLength: 40 }) },
  {
    weight: 2,
    arbitrary: fc.tuple(words, fc.integer({ min: 1, max: 400 })).map(([one, n]) => one.repeat(n)),
  },
)
const names = fc.array(fc.constantFrom('terminal', 'web', 'browser', 'telegram', 'discord'), {
  maxLength: 4,
})
const ref = fc.record({
  provider: fc.constantFrom('anthropic', 'openrouter', 'openai-codex', 'somewhere'),
  model: fc.constantFrom('example-large', 'example-small'),
})
const values: fc.Arbitrary<Values> = fc.record({
  texts: fc.record({
    role: text,
    soul: fc.option(text, { nil: null }),
    agents: fc.option(text, { nil: null }),
  }),
  model: fc.option(
    fc
      .tuple(
        ref,
        fc.array(ref, { maxLength: 5 }),
        fc.constantFrom('key' as const, 'chatgpt' as const, 'other' as const),
      )
      .map(([main, fallbacks, signIn]) => ({ ...main, fallbacks, signIn })),
    { nil: null },
  ),
  notes: fc.array(fc.record({ about: fc.constantFrom('work' as const, 'person' as const), text }), {
    maxLength: 12,
  }),
  skills: fc.array(
    fc
      .record({
        name: fc.constantFrom('research', 'review', 'Bad Name'),
        body: fc.constantFrom('First.', 'Second.', '[redacted]'),
        builtin: fc.boolean(),
        left: fc.array(fc.record({ path: fc.constant('a.png'), why: fc.constant('No text.') }), {
          maxLength: 1,
        }),
      })
      .map(({ name, body, ...over }) => skillOf(name, body, over)),
    { maxLength: 6 },
  ),
  jobs: fc.array(
    fc
      .record({
        id: fc.constantFrom('a1', 'b2', 'x; rm'),
        prompt: fc.constantFrom('', 'Write', '[redacted]'),
        enabled: fc.boolean(),
        left: fc.constantFrom<string[]>([], ['script']),
      })
      .map(jobOf),
    { maxLength: 4 },
  ),
  tasks: fc.array(
    fc
      .record({
        id: fc.constantFrom('t1', 't2', 't3'),
        status: fc.constantFrom('todo', 'ready', 'running', 'done', 'archived', 'unheard-of'),
        assignee: fc.constantFrom('lead', 'builder', null),
      })
      .map(taskOf),
    { maxLength: 4 },
  ),
  extras: fc.record({
    ...{ approvals: names, tools: names, channels: names },
    outsideSessions: fc.option(fc.nat(3), { nil: null }),
    gateway: fc.constantFrom('on' as const, 'off' as const, 'unknown' as const),
  }),
})
export const anyValues = values
export const PROVIDERS = [
  { id: 'claude', kind: 'anthropic', origin: 'https://api.anthropic.com', hasKey: true },
  { id: 'router', kind: 'openai-compatible', origin: 'https://openrouter.ai', hasKey: true },
] as const

export const sourceOf = (values: Partial<Values>): HermesSource => {
  const all = { ...NOTHING, ...values }
  return Object.fromEntries(
    Object.entries(all).map(([name, value]) => [name, () => Promise.resolve(value)]),
  ) as unknown as HermesSource
}
