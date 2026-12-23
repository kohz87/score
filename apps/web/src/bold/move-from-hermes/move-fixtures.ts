import type { CopyItem, CopyPart, HermesCopyPreview, HermesCopyTarget } from '@score/contract'

// The three made-up agents of the server's fake source (RT.R7-2), as its preview shows them. For tests and e2e.

const item = (
  id: string,
  label: string,
  result: CopyItem['result'] = 'copied',
  why: string | null = null,
  text: string | null = null,
): CopyItem => ({ id, label, text, bytes: text?.length ?? 0, result, why })

const KEY = 'A key was removed from this text.'
const NAMES: readonly CopyPart[] = [
  ...(['role', 'persona', 'instructions', 'model', 'notes', 'skills'] as const),
  ...(['jobs', 'tasks', 'approvals', 'tools', 'channels', 'sessions'] as const),
]
export const digestOf = (letter: string) => letter.repeat(64)

type Found = Partial<Record<CopyPart, CopyItem[] | string>>
export function madeUp(
  agentId: string,
  to: HermesCopyTarget,
  found: Found,
  more: Partial<HermesCopyPreview> = {},
): HermesCopyPreview {
  return {
    ...{ agentId, to, digest: digestOf(to === 'score' ? 'a' : 'c') },
    parts: NAMES.map((part) => {
      const of = found[part] ?? []
      return typeof of === 'string'
        ? { part, items: [], failed: of }
        : { part, items: of, failed: null }
    }),
    ...{ blockers: [], first: [], changedInScore: [] },
    model: { suggested: { providerId: 'demo', model: 'small' }, signIn: 'key' },
    ...more,
  }
}

const leadParts: Found = {
  role: [
    item('role', 'Role', 'changed', KEY, 'Plans the work of the team. Its old key was [redacted].'),
  ],
  persona: [
    item('soul', 'Persona', 'changed', KEY, '# You are calm\nNever show [redacted] to anybody.'),
  ],
  instructions: [item('agents', 'Instructions', 'copied', null, 'Ask before you spend money.')],
  model: [
    item('model', 'openrouter · example/large'),
    item('spare', 'openrouter · example/small', 'left', 'The agent has this model already.'),
  ],
  notes: [
    item(
      ...(['n1', 'The team writes down…', 'changed'] as const),
      ...([
        'It is longer than a note in Score, so it becomes 3 notes.',
        'The team writes.',
      ] as const),
    ),
    item('n2', 'Prefers short answers.', 'copied', null, 'Prefers short answers.'),
    item(
      ...(['n3', 'The tracker takes [redacted].', 'left'] as const),
      ...([
        'This looks like a key or password. Score doesn’t keep those in memory.',
        'The tracker takes [redacted].',
      ] as const),
    ),
  ],
  skills: [
    item('s1', 'release-notes', 'changed', '“logo.png” isn’t copied: It isn’t text.', 'Lists.'),
    item('s2', 'plan', 'left', 'It came with Hermes.', 'Plan it.'),
  ],
  jobs: [
    item(
      ...(['j1', 'Morning overview', 'copied', null] as const),
      'Look at the tracker.\n\nRuns weekdays at 09:00, time zone Europe/Berlin. Next: 24 Dec 2026, 08:00; 25 Dec 2026, 08:00; 28 Dec 2026, 08:00 (UTC).',
    ),
    item('j2', 'Clean the folder', 'left', 'It runs a script, not the agent.'),
  ],
  tasks: [
    item('t1', 'Write the plan', 'copied', null, 'The plan is in the folder.'),
    item('t2', 'Tidy the notes', 'left', 'It is nobody’s. The last agent that moves can take it.'),
  ],
  approvals: ['Mode: smart', 'Never allowed: rm *'].map((name) =>
    item(name, name, 'left', 'Score asks again. You can allow things for a job as they come up.'),
  ),
  tools: ['Terminal', 'Web search'].map((name) =>
    item(name, name, 'left', 'Turn on what it needs on its page.'),
  ),
  channels: [item('t', 'Telegram', 'left', 'It can’t be reached on Telegram any more.')],
  sessions: [
    item(
      ...(['o', '2 chats outside Score', 'left'] as const),
      'Import the ones you want to keep on its page before you move it.',
    ),
  ],
}
export const PAUSE = {
  why: 'Pause “Morning overview”, or it would go on in Hermes too.',
  command: 'hermes -p lead cron pause a1b2c3d4e5f6',
}
export const HOLD = {
  why: 'Hold “Read the plan”, or Hermes can start it too.',
  command: 'hermes -p default kanban --board default schedule t_ready',
}
export const STOP = {
  why: 'After the move: stop its gateway in Hermes.',
  command: 'hermes -p lead gateway stop',
}

/** Something of everything, with a job that is still on. */
export const leadBlocked = (): HermesCopyPreview =>
  madeUp('lead', 'score', leadParts, {
    blockers: [
      { kind: 'run', id: 'room-1', label: 'Team room', target: 'room' },
      { kind: 'hermes_job', id: 'a1b2c3d4e5f6', label: 'Morning overview' },
      { kind: 'hermes_ready', id: 't_ready', label: 'Read the plan' },
    ],
    first: [PAUSE, HOLD, STOP],
  })
export const leadFree = (more: Partial<HermesCopyPreview> = {}): HermesCopyPreview =>
  madeUp('lead', 'score', leadParts, { digest: digestOf('b'), first: [STOP], ...more })

const stays = (why: string, ...names: string[]) =>
  names.map((name) => item(name, name, 'left', why))
/** Signs in with ChatGPT, so it fits Codex. */
export const builder = (to: HermesCopyTarget): HermesCopyPreview =>
  madeUp(
    ...(['builder', to] as const),
    {
      role: [item('role', 'Role', 'copied', null, 'Builds what was planned.')],
      persona: [item('soul', 'Persona', 'copied', null, 'You test what you build.')],
      skills: stays('Codex can’t use Score’s skills.', 'release-notes'),
      approvals: stays('Score asks again.', 'Mode: manual'),
    },
    { model: { suggested: null, signIn: 'chatgpt' } },
  )
/** Never changed in Hermes; its model couldn't be read. */
export const designer = (): HermesCopyPreview =>
  madeUp(
    ...(['designer', 'score'] as const),
    {
      model: 'Its settings aren’t readable.',
      tools: stays('Turn on what it needs on its page.', 'Web search'),
      sessions: 'Score couldn’t count the chats outside Score.',
    },
    { model: { suggested: null, signIn: 'other' } },
  )
