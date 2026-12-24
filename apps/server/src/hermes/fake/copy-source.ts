import type { HermesJob, HermesSource, HermesTask } from '../../domain/hermes-copy/types.ts'
import { HttpError } from '../../errors.ts'
import type { HermesPort } from '../port.ts'
import { clean, cleanItem, cleanSkill } from '../live/copy-safe.ts'

// Three made-up agents to copy from Hermes (RT.R7-2), for fake mode and the tests of the move: `lead` has something of everything,
// `builder` signs in with ChatGPT, `designer` was never changed. `keeper`, the one that fake mode has on Hermes, is as `lead`. Their texts go through the same cleaning as real ones.

type Found = { [K in keyof HermesSource]: Awaited<ReturnType<HermesSource[K]>> }

/** Made up, and put together here: no text shaped like a key sits in the repository. */
export const PLANTED_KEY = ['sk-', 'q7RmadeUpForTests0', 'm4TmadeUpForTests1'].join('')

const skill = (description: string, body: string) =>
  `---\nname: release-notes\ndescription: ${description}\n---\n${body}\n`
const job = (id: string, name: string, more: Partial<HermesJob>): HermesJob => ({
  id,
  name,
  prompt: 'Read the open tasks and write three lines about each.',
  schedule: { text: '0 9 * * 1-5', at: null },
  timezone: 'Europe/Berlin',
  enabled: false,
  runsLeft: null,
  model: null,
  left: [],
  ...more,
})
const task = (id: string, title: string, more: Partial<HermesTask>): HermesTask => ({
  board: 'default',
  id,
  title,
  body: '',
  status: 'todo',
  assignee: 'lead',
  note: null,
  createdAt: '2026-12-01T09:00:00.000Z',
  completedAt: null,
  comments: [],
  waitsFor: [],
  left: [],
  ...more,
})
const paragraph =
  'The team writes down what it decided, who does it and when it is looked at again. '

const lead: Found = {
  texts: {
    role: `Plans the work of the team. Its old key was ${PLANTED_KEY}.`,
    soul: `You are calm and brief.\nNever show ${PLANTED_KEY} to anybody.\n`,
    agents: `# How we work\n\nAsk before you spend money. Use ${PLANTED_KEY} for the tracker.\n`,
  },
  model: {
    provider: 'openrouter',
    model: 'example/large',
    fallbacks: [{ provider: 'openrouter', model: 'example/small' }],
    signIn: 'key',
  },
  notes: [
    { about: 'work', text: `The tracker takes ${PLANTED_KEY}.` },
    { about: 'work', text: paragraph.repeat(70).slice(0, 4999) + '.' },
    { about: 'person', text: 'Prefers short answers.' },
  ],
  skills: [
    {
      name: 'release-notes',
      builtin: false,
      files: [
        { path: 'SKILL.md', text: skill('Writes release notes.', 'List what changed.') },
        { path: 'references/style.md', text: `Short lines. Key: ${PLANTED_KEY}\n` },
      ],
      left: [{ path: 'logo.png', why: 'It isn’t text.' }],
    },
    {
      name: 'plan',
      builtin: true,
      files: [
        { path: 'SKILL.md', text: '---\nname: plan\ndescription: Makes a plan.\n---\nPlan it.\n' },
      ],
      left: [],
    },
  ],
  jobs: [
    job('a1b2c3d4e5f6', 'Morning overview', {
      prompt: `Look at the tracker with ${PLANTED_KEY}.`,
      enabled: true,
    }),
    job('b2c3d4e5f6a1', 'Clean the folder', { prompt: '', left: ['script', 'no_agent'] }),
    job('c3d4e5f6a1b2', 'Say hello once', {
      schedule: { text: 'once at 2027-01-04 09:00', at: '2027-01-04T08:00:00.000Z' },
      runsLeft: 1,
    }),
  ],
  tasks: [
    task('t_plan', 'Write the plan', {
      status: 'done',
      note: 'The plan is in the folder.',
      completedAt: '2026-12-20T09:00:00.000Z',
    }),
    task('t_build', 'Check the plan', {
      body: `The tracker takes ${PLANTED_KEY}.`,
      status: 'blocked',
      note: 'Which budget?',
      comments: [
        { author: 'you', at: '2026-12-21T09:00:00.000Z', text: `Not with ${PLANTED_KEY}.` },
      ],
      waitsFor: [{ board: 'default', id: 't_plan', title: 'Write the plan' }],
      left: ['priority'],
    }),
    task('t_nobody', 'Tidy the notes', { status: 'triage', assignee: null }),
  ],
  extras: {
    approvals: ['Mode: smart', `Always allowed: curl with ${PLANTED_KEY}`, 'Never allowed: rm *'],
    tools: ['Web search', 'Terminal'],
    channels: ['Telegram'],
    outsideSessions: 2,
    gateway: 'on',
  },
}
const builder: Found = {
  ...lead,
  texts: { role: 'Builds what was planned.', soul: 'You test what you build.\n', agents: null },
  model: { provider: 'openai-codex', model: 'example-codex', fallbacks: [], signIn: 'chatgpt' },
  notes: [],
  skills: [
    {
      name: 'release-notes',
      builtin: false,
      files: [
        { path: 'SKILL.md', text: skill('Collects changes.', 'Run scripts/collect.sh.') },
        { path: 'scripts/collect.sh', text: '#!/bin/sh\ngit log --oneline\n' },
      ],
      left: [],
    },
  ],
  jobs: [],
  tasks: [
    task('t_run', 'Build the page', { status: 'running', assignee: 'builder' }),
    ...lead.tasks.filter(({ assignee }) => assignee === null),
  ],
  extras: {
    approvals: ['Mode: manual'],
    tools: [],
    channels: [],
    outsideSessions: 0,
    gateway: 'off',
  },
}
const designer: Found = {
  texts: { role: '', soul: null, agents: null },
  model: null,
  notes: [],
  skills: [],
  jobs: [],
  tasks: lead.tasks.filter(({ assignee }) => assignee === null),
  extras: {
    approvals: ['Mode: smart'],
    tools: ['Web search'],
    channels: [],
    outsideSessions: null,
    gateway: 'unknown',
  },
}
const keeper: Found = {
  ...lead,
  tasks: lead.tasks.map((one) => (one.assignee === 'lead' ? { ...one, assignee: 'keeper' } : one)),
}
const agents = new Map<string, Found>(Object.entries({ lead, builder, designer, keeper }))

/** The jobs of the fake port as the copy reads them, for moving one by hand in fake mode. */
export const jobsOfPort = (port: Pick<HermesPort, 'listRoutines'>): Pick<HermesSource, 'jobs'> => ({
  jobs: async (id) =>
    (await port.listRoutines(id)).map((one) =>
      cleanItem(
        job(one.id.slice(id.length + 1), one.title, {
          ...{ prompt: one.description, schedule: { text: one.schedule, at: null } },
          ...{ timezone: one.timezone ?? null, enabled: one.enabled },
          model: one.model ? { model: one.model, provider: one.provider ?? null } : null,
        }),
      ),
    ),
})

export function createFakeCopySource(): HermesSource {
  const found = (id: string): Found => {
    const agent = agents.get(id)
    if (!agent) throw new HttpError(404, 'not_found', 'Couldn’t find that agent in Hermes.')
    return agent
  }
  return {
    texts: async (id) => clean(found(id).texts),
    model: async (id) => clean(found(id).model),
    notes: async (id) => clean(found(id).notes),
    skills: async (id) => found(id).skills.map(cleanSkill),
    jobs: async (id) => found(id).jobs.map(cleanItem),
    tasks: async (id) => found(id).tasks.map(cleanItem),
    extras: async (id) => clean(found(id).extras),
  }
}
